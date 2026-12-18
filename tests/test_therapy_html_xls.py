"""Synthetic ERP HTML-in-XLS regression. Run with python tests/test_therapy_html_xls.py."""
from contextlib import ExitStack
from functools import partial
from html import escape
from http.server import ThreadingHTTPServer
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from playwright.sync_api import expect, sync_playwright

from test_therapy_upload import QuietFiles, ROOT


PRICES = {"ESWT": (31000, 47000, 61000), "DOSU": (55000, 77000, 95000, 111000, 123000)}
MODES = {"ESWT": "체외충격파", "DOSU": "도수치료"}
HEADERS = ("번호", "환자명", "차트번호", "성별/연령", "신/재", "치료부위", "치료타입", "회차", "금액", "방문일")


def section_rows(mode):
    low, mid, high, *extras = PRICES[mode]
    # Each tuple is one printed row. A's first day contains two prices and two body parts.
    first = [
        ("A", 1, "신환", "어깨", 1, low), ("A", 1, "신환", "무릎", 2, high),
        ("A", 1, "신환", "어깨", 1, low), ("A", 4, "재진", "어깨", 3, high),
        ("B", 2, "신환", "어깨", 1, low), ("C", 2, "신환", "", 1, high),
    ]
    second = [
        ("D", 1, "신환", "허리", 1, None), ("D", 3, "재진", "허리", 2, high),
        ("E", 1, "신환", "어깨", 1, 0), ("E", 2, "재진", "어깨", 2, high),
        ("F", 2, "신환", "무릎", 1, mid), ("F", 5, "재진", "어깨", 2, low),
        ("J", 2, "기타여부", "어깨", 1, mid), ("J", 8, "재진", "어깨", 2, high),
    ]
    second += [(ident, 2, "신환", "어깨", 1, price) for ident, price in zip("GH", extras)]
    return first, second


def html_xls(encoding="utf-8", *, export="ESWT", missing_amount_cell=False, copies=1, positive_only=False):
    def render_section(mode, sequence, header, rows):
        title = f'<tr><td colspan="{len(header)}">합성{sequence} 치료사 환자 현황</td></tr>'
        labels = "<tr>" + "".join(f"<th>{name}</th>" for name in header) + "</tr>"
        body = []
        for i, (ident, day, flag, part, visit, price) in enumerate(rows, 1):
            if positive_only and (price is None or price == 0):
                continue
            data = dict(zip(HEADERS, (i, "합성"+ident, mode+"-00"+ident, "여/36", flag, part,
                                         MODES[mode], visit, price, f"2026-10-{day:02d}")))
            cells = []
            for key in header:
                if key == "금액":
                    if missing_amount_cell and ident == "D" and price is None:
                        continue
                    content = "" if price is None else f'<span>&#8361;</span>{price:,}원'
                else:
                    content = escape(str(data[key]))
                cells.append(f"<td>{content}</td>")
            body.append("<tr>"+"".join(cells)+"</tr>")
        return title + labels + "".join(body)

    tables = []
    mode = export
    first, second = section_rows(mode)
    # A later printed header puts both the date and price in different positions.
    second_header = ("방문일", "신/재", "차트번호", "치료부위", "금액",
                     "회차", "환자명", "치료타입", "번호", "성별/연령")
    tables.append("<table>"+render_section(mode, "가", HEADERS, first)
                  + render_section(mode, "나", second_header, second)+"</table>")
    content = f'<!doctype html><html><head><meta charset="{encoding}"></head><body>'
    content += '<table><tr><td>합성 진료 내역</td></tr></table>'+"".join(tables)*copies+"</body></html>"
    return content.encode(encoding)


def won(value):
    return f"{value:,}원"


def open_xls(page, name, content, *, repeated=False):
    with page.expect_file_chooser() as dialog:
        page.locator("#dropZone").click()
    dialog.value.set_files({"name": name, "mimeType": "application/vnd.ms-excel", "buffer": content})
    expect(page.locator("#statusText")).to_contain_text(name)
    if repeated:
        expect(page.locator("#duplicateHold")).to_be_visible()
        expect(page.locator("#dashArea")).to_be_hidden()
        expect(page.locator("#mainContent")).to_be_hidden()
    else:
        expect(page.locator("#duplicateHold")).to_be_hidden()
        expect(page.locator("#dashArea")).to_be_visible()


def button(page, group, name):
    return page.locator("#"+group).get_by_role("button", name=name, exact=True)


def table_values(page, selector, label):
    rows = page.locator(selector+" tr").evaluate_all("""rows=>rows.map(row=>Array.from(row.cells,
        c=>c.textContent.trim()))""")
    return next(row[1:] for row in rows if row[0] == label)


class HtmlXlsReport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cleanup = ExitStack()
        cls.addClassCleanup(cleanup.close)
        public = Path(cleanup.enter_context(TemporaryDirectory()))
        for file in ["analysis_ESWT.html", "analysis_DOSU.html", "jinsul-logo.png"]:
            shutil.copyfile(ROOT / file, public / file)
        shutil.copytree(ROOT / "assets/sheetjs-0.20.3", public / "assets/sheetjs-0.20.3")
        server = cleanup.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietFiles, directory=public)))
        Thread(target=server.serve_forever, daemon=True).start()
        cleanup.callback(server.shutdown)
        cls.origin = f"http://127.0.0.1:{server.server_port}"
        playwright = cleanup.enter_context(sync_playwright())
        cls.browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium"))
        cleanup.callback(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page(locale="ko-KR", timezone_id="Asia/Seoul")
        self.addCleanup(self.page.context.close)
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(self.origin+"/")
                        else route.abort())

    def upload_rows(self, rows, kind="html", extra_tables=()):
        page = self.page
        header = ["환자 차트", "이름", "치료사", "방문일", "신/재", "성별/연령", "치료부위", "금액"]
        if kind == "html":
            def table(data):
                return "<table>" + "".join(
                    "<tr>" + "".join(f"<td>{escape(str(c))}</td>" for c in r) + "</tr>"
                    for r in [header, *data]) + "</table>"
            content = (table(rows) + "".join(map(table, extra_tables))).encode()
        else:
            content = bytes(page.evaluate("""([rows,bookType])=>{
                const book=XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'synthetic');
                return Array.from(new Uint8Array(XLSX.write(book,{type:'array',bookType})));
            }""", [[header, *rows], kind]))
            if kind == "biff8":
                self.assertEqual(content[:4], bytes.fromhex("d0cf11e0"))
        ext = "xls" if kind in ["html", "biff8"] else kind
        name = f"test-{kind}.{ext}"
        page.locator("#fileInput").set_input_files({"name": name, "mimeType": "application/octet-stream", "buffer": content})
        expect(page.locator("#statusText")).to_contain_text(name)

    def test_unknown_age_on_return_visit(self):
        page = self.page
        for mode in MODES:
            page.goto(self.origin+f"/analysis_{mode}.html")
            self.upload_rows([
                ["X", "동명", "가", "20261001", "신환", "여/34", "목", 30000],
                ["Y", "동명", "가", "20261001", "신환", "", "목", 20000],
                ["X", "동명", "가", "20261002", "재진", "", "목", 20000],
            ])
            button(page, "priceBtns", "30,000원").click()
            self.assertEqual(table_values(page, "#table1_summary", "목")[:3], ["1명", "2행", "2일"])
            self.assertEqual(table_values(page, "#table1", "목")[-3:], ["1", "2", "2.00"])
            self.assertIn("미상", page.locator("#table1 th").all_text_contents())

    def test_excluded_demographics_never_fill_another_day(self):
        page = self.page
        for mode in MODES:
            page.goto(self.origin+f"/analysis_{mode}.html")
            self.upload_rows([
                ["X", "동명", "가", "20261001", "재진", "남/51", "목", 30000],
                ["X", "동명", "가", "20261002", "신환", "", "목", 20000],
            ])
            page.locator('[data-scope="only"]').click()
            button(page, "rowPrices", "20,000원").click()
            self.assertEqual(table_values(page, "#table3", "미상")[:3], ["1", "0", "0"])

    def test_blank_continuation_across_formats(self):
        page = self.page
        for mode in MODES:
            page.goto(self.origin+f"/analysis_{mode}.html")
            for kind in ["html", "csv", "biff8", "xlsx"]:
                with self.subTest(mode=mode, kind=kind):
                    self.upload_rows([
                        ["X", "동명", "가", "20261001", "신환", "", "목", 30000],
                        ["", "", "", "", "", "", "등", ""],
                    ], kind)
                    self.assertEqual(table_values(page, "#actualStaff", "가")[-1], "—")
                    expect(page.locator("#statusText")).to_contain_text("금액 미확인 1행")
                    expect(page.locator("#priceBtns")).not_to_contain_text("30,000원")
                    button(page, "serviceBtns", "30,000원").click()
                    self.assertIn("1명", table_values(page, "#table1c", "시작 미확인")[0])
                    self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["0명"])

    def test_partial_repeat_holds_report(self):
        page = self.page
        pair = [["X", "동명", "가", "20261001", "신환", "", "목", 20000],
                ["Y", "동명", "가", "20261001", "신환", "", "목", 20000]]
        extra = [["X", "동명", "가", "20261002", "재진", "", "목", 20000]]
        for mode in MODES:
            page.goto(self.origin+f"/analysis_{mode}.html")
            self.upload_rows(pair, extra_tables=[pair, extra])
            self.assertTrue(page.locator("#duplicateHold").is_visible())
            expect(page.locator("#mainContent")).to_be_hidden()
            expect(page.locator("#actualStaff tr")).to_have_count(0)
            self.upload_rows(pair, extra_tables=[extra])
            expect(page.locator("#duplicateHold")).to_be_hidden()
            self.assertEqual(table_values(page, "#actualStaff", "가")[2:4], ["2명", "3회"])
            part = [pair[0], ["", "", "", "", "", "", "무릎", ""]]
            self.upload_rows(part, extra_tables=[part, extra])
            expect(page.locator("#duplicateHold")).to_be_hidden()
            self.assertEqual(table_values(page, "#actualStaff", "가")[3], "5회")

    def test_amount_scope_in_both_analyzers(self):
        page = self.page
        data = [
            ["X", "가", "가", "20261001", "신환", "여/33", "목", 0],
            ["X", "가", "가", "20261004", "재진", "여/33", "어깨", 30000],
            ["Y", "나", "나", "20261001", "신환", "남/44", "목", 30000],
            ["Y", "나", "나", "20261002", "재진", "남/44", "목", 30000],
            ["Z", "다", "다", "20261020", "신환", "", "등", 20000],
            ["U", "라", "라", "20261025", "신환", "", "등", ""],
            ["V", "마", "마", "20261028", "재진", "", "등", -100],
        ]

        def scope(name):
            page.locator(f'[data-scope="{name}"]').click()
            expect(page.locator(f'[data-scope="{name}"]')).to_have_attribute("aria-pressed", "true")

        def rows(count):
            self.assertEqual(table_values(page, "#actualStaff", "총 합계")[3], f"{count}회")

        def price(amount):
            button(page, "rowPrices", won(amount)).click()

        for mode in MODES:
            for width in [390, 1366]:
                with self.subTest(mode=mode, width=width):
                    page.set_viewport_size({"width": width, "height": 850})
                    page.goto(self.origin+f"/analysis_{mode}.html")
                    self.upload_rows(data)
                    rows(7)
                    scope("only")
                    rows(0)
                    expect(page.locator("#rowImpact")).to_contain_text("금액을 선택")
                    price(30000)
                    rows(3)
                    expect(page.locator("#rowImpact")).to_contain_text("90,000원")
                    expect(page.locator("#v-count")).to_have_text("1")
                    expect(page.locator("#v-conv")).to_have_text("100%")
                    expect(page.locator("#v-r7-sub")).to_contain_text("관찰기간 부족 1명")
                    expect(page.locator("#followSummary13")).to_contain_text("10월 4일")
                    expect(page.locator("#analysisText")).to_contain_text("신환 1명")
                    expect(page.locator("#partSourceScope")).to_contain_text("원본 3행")
                    self.assertEqual(table_values(page, "#table1", "목")[-2], "2")
                    self.assertEqual(table_values(page, "#table7", "총 합계")[0], "1")
                    self.assertEqual(table_values(page, "#table8", "총 합계")[0], "1")
                    expect(page.locator("#table12 .miniCard")).to_have_count(1)
                    expect(page.locator("#followGroups tbody tr")).to_have_count(1)
                    scope("except")
                    rows(2)
                    expect(page.locator("#v-count")).to_have_text("2")
                    expect(page.locator("#v-conv")).to_have_text("0%")
                    price(0)
                    price(20000)
                    rows(0)
                    expect(page.locator("#rowImpact")).to_contain_text("조건에 맞는 치료 행이 없습니다")
                    expect(page.locator("#followGroups tbody tr")).to_have_count(0)
                    scope("service")
                    rows(0)
                    button(page, "serviceBtns", "0원").click()
                    rows(1)
                    expect(page.locator("#svcExclude")).to_be_disabled()
                    expect(page.locator("#svcExclude")).not_to_be_checked()
                    self.assertEqual(table_values(page, "#actualStaff", "총 합계")[-1], "0원")
                    self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["0명"])
                    scope("only")
                    rows(5)
                    self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["1명"])
                    price(30000)
                    rows(2)
                    self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["0명"])
                    self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
                    page.locator("#resetAmounts").click()
                    rows(7)
                    expect(page.locator("#v-count")).to_have_text("4")
                    expect(page.locator("#table1c tr")).to_have_count(0)
                    scope("only")
                    price(0)
                    rows(1)
                    self.upload_rows(data[:4], "xlsx")
                    rows(4)
                    expect(page.locator('[data-scope="all"]')).to_have_attribute("aria-pressed", "true")
        self.assertEqual(self.errors, [])

    def check_summary(self, mode):
        extra = len(PRICES[mode])-3
        new = 6 + extra
        page = self.page
        expect(page.locator("#v-count")).to_have_text(str(new))
        expect(page.locator("#table1a")).to_contain_text("합성가")
        expect(page.locator("#table1a")).to_contain_text("합성나")
        for part, patients, raw, days in [
            ("어깨", 4+extra, 7+extra, 6+extra), ("무릎", 2, 2, 2), ("허리", 1, 2, 2), ("부위 미기입", 1, 1, 1)
        ]:
            values = table_values(page, "#table1_summary", part)
            self.assertEqual(values[:3], [f"{patients}명", f"{raw}행", f"{days}일"], (mode, part, values))
        # A day with shoulder and knee treatments contributes to both part rows but one total day.
        total = table_values(page, "#table1_summary", "전체(중복 부위 제외)")
        self.assertEqual(total[:3], [f"{new}명", f"{12+extra}행", f"{10+extra}일"], (mode, total))
        expect(page.locator("#partSourceScope")).to_contain_text("2026-10-01 ~ 2026-10-08")
        expect(page.locator("#partCohortScope")).to_contain_text("2026-10-01 ~ 2026-10-05")

    def test_date_amounts_filters_and_body_parts(self):
        page = self.page
        for mode in MODES:
            with self.subTest(mode=mode):
                page.goto(self.origin+f"/analysis_{mode}.html")
                content = html_xls(export=mode)
                open_xls(page, "synthetic.xls", content)
                self.check_summary(mode)
                low, mid, high, *extra = PRICES[mode]
                new = 6 + len(extra)
                price = lambda group, amount: button(page, group, won(amount))
                for group in ["priceBtns", "excludeBtns", "serviceBtns"]:
                    for amount in (0, *PRICES[mode]):
                        expect(price(group, amount)).to_be_visible()
                expect(page.locator("#statusText")).to_contain_text("금액 미확인 1행")
                price("priceBtns", high).click()
                expect(page.locator("#v-count")).to_have_text("2")
                price("excludeBtns", high).click()
                expect(page.locator("#v-count")).to_have_text(str(new-2))
                price("excludeBtns", low).click()
                expect(page.locator("#v-count")).to_have_text(str(new-3))
                button(page, "excludeBtns", "제외 초기화").click()
                price("priceBtns", 0).click()
                expect(page.locator("#v-count")).to_have_text("1")  # E, never D's blank amount
                button(page, "priceBtns", "전체").click()
                price("serviceBtns", mid).click()
                self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["2명"])
                self.assertIn("100%", page.locator("#table1c").text_content())
                price("serviceBtns", low).click()  # F's follow-up changes from paid to service
                self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["1명"])
                self.assertIn("33%", page.locator("#table1c").text_content())
                button(page, "serviceBtns", "선택 해제").click()
                price("serviceBtns", 0).click()
                self.assertEqual(table_values(page, "#table1c", "전환 인원"), ["1명"])
                self.assertIn("100%", page.locator("#table1c").text_content())
                price("excludeBtns", low).click()
                price("priceBtns", high).click()
                other = "ESWT" if mode == "DOSU" else "DOSU"
                page.locator(f'label:has(input[value="{other}"])').click()
                self.check_summary(mode)
                page.locator(f'label:has(input[value="{mode}"])').click()
                expect(page.locator("#v-count")).to_have_text("2")
                for group, amount in [("priceBtns", high), ("excludeBtns", low), ("serviceBtns", 0)]:
                    expect(page.locator(f"#{group} button.active").filter(has_text=won(amount))).to_have_count(1)
                open_xls(page, "synthetic-copy.xls", content)
                self.check_summary(mode)
                expect(page.locator("#serviceBtns button.svc-btn.active")).to_have_count(0)
                expect(page.locator("#table1c tr")).to_have_count(0)
        self.assertEqual(self.errors, [])

    def test_all_positive_export_never_offers_zero(self):
        self.page.goto(self.origin+"/analysis_DOSU.html")
        for mode in ["DOSU", "ESWT"]:
            self.page.locator(f'label:has(input[value="{mode}"])').click()
            open_xls(self.page, "synthetic-positive.xls", html_xls(export=mode, positive_only=True))
            expected = [won(p) for p in PRICES[mode]]
            self.assertEqual(self.page.locator("#priceBtns button").all_text_contents(), ["전체", *expected])
            for group in ["excludeBtns", "serviceBtns"]:
                for price in expected:
                    expect(button(self.page, group, price)).to_be_visible()
                for label in ["0원", "0원(기타)"]:
                    expect(button(self.page, group, label)).to_have_count(0)
        self.assertEqual(self.errors, [])

    def test_repeated_export_holds_totals_until_replaced(self):
        self.page.goto(self.origin+"/analysis_ESWT.html")
        open_xls(self.page, "synthetic-repeated.xls", html_xls(copies=3), repeated=True)
        expect(self.page.locator("#statusText")).to_contain_text("3번 반복")
        expect(self.page.locator("#duplicateHold")).to_contain_text("3회 반복")
        expect(self.page.locator("#actualStaff tr")).to_have_count(0)
        open_xls(self.page, "synthetic-single.xls", html_xls(copies=1))
        expect(self.page.locator("#partSourceScope")).to_contain_text("원본 14행 · 환자 7명 · 환자별 치료일 합계 12일")
        total = table_values(self.page, "#table1_summary", "전체(중복 부위 제외)")
        self.assertEqual(total[:3], ["6명", "12행", "10일"])
        self.assertEqual(self.errors, [])

    def test_staff_file_scope_desktop_and_mobile(self):
        # Unwrapped ERP section cells, one shared header, packed dates and a transfer.
        def export(with_type):
            header = ["환자 차트", "이름", "신/재", "방문일"] + (["치료타입"] if with_type else [])
            parts = ["<table><thead><tr>"+"".join(f"<th>{h}</th>" for h in header)+"</tr></thead>"]
            for who, visits in [
                ("가", [("X", "재진", "05", "기타"), ("X", "신환", "02", ""),
                       ("X", "신환", "03", "도수+충격파"), ("Y", "재진", "02", "주사"),
                       ("X", "재진", "01", "도수"), ("Y", "재진", "32", "도수")]),
                ("나", [("X", "재진", "06", "충격파"), ("Z", "신환", "07", "복합")]),
            ]:
                parts.append(f"<tbody><td>합성{who} 치료사 환자 현황</td>")
                for chart, flag, day, kind in visits:
                    cells = [chart, "동명", flag, "202610"+day, kind][:len(header)]
                    parts.append("<tr>"+"".join(f"<td>{v}</td>" for v in cells)+"</tr>")
                parts.append("</tbody>")
            return ("".join(parts)+"</table>").encode()

        page = self.page
        for mode in MODES:
            for width in [1366, 390]:
                page.set_viewport_size({"width": width, "height": 840})
                page.goto(self.origin+f"/analysis_{mode}.html")
                for with_type in [True, False]:
                    with self.subTest(mode=mode, width=width, with_type=with_type):
                        open_xls(page, f"sample-{int(with_type)}.xls", export(with_type))
                        expect(page.locator("#statusText")).to_contain_text("1행 제외")
                        self.assertEqual(table_values(page, "#actualStaff", "합성가")[:4], ["1명", "3회", "2명", "5회"])
                        self.assertEqual(table_values(page, "#actualStaff", "합성나")[:4], ["1명", "1회", "2명", "2회"])
                        self.assertEqual(table_values(page, "#actualStaff", "총 합계")[:4], ["2명", "4회", "3명", "7회"])
                        expect(page.locator("#v-count")).to_have_text("2")
                        expect(page.locator("#partSourceScope")).to_contain_text("원본 7행")
                        self.assertTrue(page.locator("#actualStaff").evaluate("""table =>
                            table.rows[0].cells[2].getBoundingClientRect().right <= table.parentElement.getBoundingClientRect().right &&
                            document.documentElement.scrollWidth <= innerWidth"""))
        self.assertEqual(self.errors, [])

    def test_merged_headers_and_rowspans(self):
        html = """<html><meta charset="utf-8"><body><h2>합성다 치료사 환자 현황</h2><table>
          <thead><tr><th rowspan="2">차트번호</th><th rowspan="2">환자명</th><th rowspan="2">신/재</th>
          <th colspan="2">치료 기록</th><th rowspan="2">금액</th><th rowspan="2">회차</th><th rowspan="2">치료부위</th></tr>
          <tr><th>치료타입</th><th>방문일</th></tr></thead>
          <tbody><tr><td rowspan="2">가-0017</td><td rowspan="2">합성아</td><td rowspan="2">신환</td>
          <td>체외충격파</td><td>2026-10-01</td><td rowspan="2">98,000원</td><td>1</td><td>어깨</td></tr>
          <tr><td>체외충격파</td><td>2026-10-01</td><td>2</td><td>무릎</td></tr>
          <tr><td>가-0017</td><td>합성아</td><td>재진</td><td>체외충격파</td><td>2026-10-08</td>
          <td>96,000원</td><td>3</td><td>어깨</td></tr></tbody></table></body></html>"""
        self.page.goto(self.origin+"/analysis_ESWT.html")
        open_xls(self.page, "synthetic-rowspan.xls", html.encode())
        expect(self.page.locator("#v-count")).to_have_text("1")
        expect(self.page.locator("#v-conv")).to_have_text("100%")
        expect(self.page.locator("#v-ret")).to_have_text("0%")
        expect(self.page.locator("#table1a")).to_contain_text("합성다")
        expect(button(self.page, "priceBtns", "98,000원")).to_be_visible()
        self.assertEqual(table_values(self.page, "#actualStaff", "총 합계")[-1], "194,000원")
        self.page.locator('[data-scope="only"]').click()
        button(self.page, "rowPrices", "98,000원").click()
        self.assertEqual(table_values(self.page, "#actualStaff", "총 합계")[-1], "98,000원")
        self.page.locator("#resetAmounts").click()
        expect(button(self.page, "serviceBtns", "96,000원")).to_be_visible()
        self.assertEqual(table_values(self.page, "#table1_summary", "전체(중복 부위 제외)")[:3],
                         ["1명", "3행", "2일"])
        self.assertEqual(self.errors, [])

    def test_legacy_encoding_and_absent_cell(self):
        for encoding in ["cp949", "utf-16"]:
            with self.subTest(encoding=encoding):
                self.page.goto(self.origin+"/analysis_ESWT.html")
                open_xls(self.page, "synthetic-legacy.xls", html_xls(encoding))
                self.check_summary("ESWT")
        self.page.goto(self.origin+"/analysis_ESWT.html")
        open_xls(self.page, "synthetic-short-row.xls", html_xls(missing_amount_cell=True))
        expect(self.page.locator("#statusText")).to_contain_text("열 위치 미확인 1행 제외")
        # A missing TD must never classify the following visit number as a 1-won treatment.
        expect(button(self.page, "serviceBtns", "1원")).to_have_count(0)
        self.assertEqual(self.errors, [])


if __name__ == "__main__":
    unittest.main()
