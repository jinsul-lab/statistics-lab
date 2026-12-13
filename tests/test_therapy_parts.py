"""Run with python tests/test_therapy_parts.py. All records below are synthetic."""
import csv
from functools import partial
from http.server import ThreadingHTTPServer
import io
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from playwright.sync_api import expect, sync_playwright
from test_therapy_upload import HEADERS, QuietFiles, ROOT, treatment


def upload(page, name, rows):
    stream = io.StringIO()
    csv.writer(stream).writerows([HEADERS, *rows])
    page.locator("#fileInput").set_input_files({
        "name": name, "mimeType": "text/csv", "buffer": stream.getvalue().encode("utf-8-sig"),
    })
    expect(page.locator("#statusText")).to_contain_text(name)


def row(i, day, visit, kind="도수치료", new=False, part="-", price=50000):
    result = treatment(i + 1, f"합성{i}", f"C{i:04}", kind, day, visit)
    result[5], result[6], result[9] = "신환" if new else "재진", part, price
    return result


class TherapyParts(unittest.TestCase):
    def test_counts_and_repeated_rows(self):
        with TemporaryDirectory() as public:
            shutil.copyfile(ROOT / "analysis_ESWT.html", Path(public) / "analysis_ESWT.html")
            shutil.copyfile(ROOT / "jinsul-logo.png", Path(public) / "jinsul-logo.png")
            shutil.copytree(ROOT / "assets/sheetjs-0.20.3", Path(public) / "assets/sheetjs-0.20.3")
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietFiles, directory=public)) as server, sync_playwright() as pw:
                Thread(target=server.serve_forever, daemon=True).start()
                try:
                    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium"))
                    with browser.new_context(timezone_id="Asia/Seoul", locale="ko-KR") as context:
                        base = f"http://127.0.0.1:{server.server_port}"
                        page = context.new_page()
                        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
                        page.goto(base + "/analysis_ESWT.html")
                        self.compare_counts(page)
                        self.check_repetition(page)
                    browser.close()
                finally:
                    server.shutdown()

    def compare_counts(self, page):
        page.locator('label:has(input[value="DOSU"])').click()
        # Three original rows on the first day: two reported rounds, one matching pair of parts.
        manual = [
            row(0, 1, 1, new=True, part="어깨,무릎"), row(0, 1, 2, part="어깨"),
            row(0, 1, 1, part=""), row(0, 3, 3), row(1, 2, 1, new=True, part="구분 불가", price=65000),
            row(1, 4, 2, part="—"), row(1, 8, "", part=""), row(2, 2, 4, part="목"), row(2, 4, 5, part="허리"),
        ]
        upload(page, "synthetic-manual.csv", manual)
        expect(page.locator("#partSourceScope")).to_contain_text("기록일 2026-10-01 ~ 2026-10-08 · 원본 9행 · 환자 3명 · 환자별 치료일 합계 7일")
        expect(page.locator("#partCohortScope")).to_contain_text("원본 7행 · 고유 환자 2명 · 환자별 치료일 합계 5일")
        expect(page.locator("#partCoverage")).to_contain_text("부위 기입 3행 / 전체 7행 · 미기입 4행 · 기타·미분류 포함 1행 · 복수 부위 분류 1행")
        expect(page.locator("#partCoverage")).to_contain_text("확인된 조합은 5개이며, 치료사 또는 회차 미확인 기록은 1행")
        self.assertEqual(page.locator("#table1_summary tr.total-row td").all_text_contents()[1:], ["2명", "7행", "5일", "2.5일"])
        expect(page.locator("#v-avgV")).to_have_text("2.5")
        expect(page.locator("#partRepeatNotice")).to_have_text("")
        page.locator("#priceBtns").get_by_role("button", name="65,000원", exact=True).click()
        expect(page.locator("#partCohortScope")).to_contain_text("원본 3행 · 고유 환자 1명 · 환자별 치료일 합계 3일")
        expect(page.locator("#v-avgV")).to_have_text("3.0")

    def check_repetition(self, page):
        shock = [row(0, 1, 1, "체외충격파", new=True), row(0, 1, 2, "체외충격파"), row(1, 5, 1, "체외충격파", new=True)]
        page.locator('label:has(input[value="ESWT"])').click()
        upload(page, "synthetic-shock.csv", shock * 3)
        expect(page.locator("#duplicateHold")).to_contain_text("3회 반복")
        expect(page.locator("#dashArea")).to_be_hidden()
        expect(page.locator("#mainContent")).to_be_hidden()
        expect(page.locator("#actualStaff tr")).to_have_count(0)
        upload(page, "synthetic-shock-clean.csv", shock)
        expect(page.locator("#duplicateHold")).to_be_hidden()
        expect(page.locator("#partSourceScope")).to_contain_text("원본 3행 · 환자 2명 · 환자별 치료일 합계 2일")
        expect(page.locator("#partCoverage")).to_contain_text("확인된 조합은 3개")
        expect(page.locator("#v-avgV")).to_have_text("1.0")
        unclassified = row(0, 1, "", "체외충격파")
        unclassified[5] = ""
        upload(page, "synthetic-unclassified.csv", [unclassified])
        expect(page.locator("#partSourceScope")).to_contain_text("원본 1행 · 환자 1명")
        expect(page.locator("#partCohortScope")).to_contain_text("신·재 구분을 확인할 수 없어")
        expect(page.locator("#table1_summary tr")).to_have_count(0)


if __name__ == "__main__":
    unittest.main()
