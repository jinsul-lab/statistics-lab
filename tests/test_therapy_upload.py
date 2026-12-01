"""Run locally with Python, openpyxl, Playwright and Chromium: python tests/test_therapy_upload.py."""
import base64
from contextlib import ExitStack
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from openpyxl import Workbook
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
HEADERS = ["번호", "치료사", "이름", "환자 차트", "성별/연령", "신/재", "치료부위",
           "치료타입", "회차", "금액", "방문일", "예약", "진료실"]
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def workbook(rows):
    sheetbook = Workbook()
    for row in rows:
        sheetbook.active.append(row)
    result = BytesIO()
    sheetbook.save(result)
    return result.getvalue()


def treatment(i, patient, chart, kind, day, visit):
    return [i, "합성치료사 가" if kind == "체외충격파" else "합성치료사 나", patient, chart,
            "여/30", "신환" if visit == 1 else "재진", "어깨", kind, visit, 50000,
            f"2026-10-{day:02d}", "O", "1진료실"]


def choose(page, name, data):
    with page.expect_file_chooser() as picker:
        page.locator("#dropZone").click()
    picker.value.set_files({"name": name, "mimeType": MIME, "buffer": data})


def drop(page, name, data):
    page.locator("#dropZone").evaluate("""(zone, f) => {
        const bytes = Uint8Array.from(atob(f.data), c => c.charCodeAt(0));
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], f.name, {type: f.mime}));
        zone.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:transfer}));
    }""", {"name": name, "mime": MIME, "data": base64.b64encode(data).decode("ascii")})


class QuietFiles(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class TherapyUpload(unittest.TestCase):
    def test_modes_and_replacement_uploads(self):
        # Same name, two different charts. The first treatment row is a real new visit.
        rows = [
            treatment(1, "합성동명", "00101", "체외충격파", 1, 1),
            treatment(2, "합성동명", "00101", "체외충격파", 4, 2),
            treatment(3, "합성동명", "00101", "체외충격파", 8, 3),
            treatment(4, "합성동명", "00102", "체외충격파", 2, 1),
            treatment(5, "합성다", "00303", "도수치료", 3, 1),
            treatment(6, "합성다", "00303", "도수치료", 9, 2),
        ]
        mixed = workbook([HEADERS, *rows])
        with TemporaryDirectory() as public:
            for name in ("analysis_ESWT.html", "analysis_DOSU.html", "jinsul-logo.png"):
                shutil.copyfile(ROOT / name, Path(public) / name)
            shutil.copytree(ROOT / "assets" / "sheetjs-0.20.3", Path(public) / "assets" / "sheetjs-0.20.3")
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietFiles, directory=public)) as server, sync_playwright() as playwright, ExitStack() as cleanup:
                Thread(target=server.serve_forever, daemon=True).start()
                cleanup.callback(server.shutdown)
                browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium"))
                cleanup.callback(browser.close)
                context = browser.new_context(timezone_id="Asia/Seoul", locale="ko-KR")
                cleanup.callback(context.close)
                base = f"http://127.0.0.1:{server.server_port}"
                page = context.new_page()
                errors, external = [], []
                page.on("pageerror", lambda error: errors.append(str(error)))

                def local_only(route):
                    if route.request.url.startswith(base + "/"):
                        route.continue_()
                    else:
                        external.append(route.request.url)
                        route.abort()

                page.route("**/*", local_only)
                for initial in ("ESWT", "DOSU"):
                    with self.subTest(entry=initial):
                        page.goto(f"{base}/analysis_{initial}.html")
                        expect(page.locator(f'input[name="jinsulMode"][value="{initial}"]')).to_be_checked()
                        choose(page, "synthetic.xlsx", mixed)
                        for mode, patients, conversion, third_visit, therapist in [
                            ("ESWT", "2", "50%", "50%", "합성치료사 가"),
                            ("DOSU", "1", "100%", "0%", "합성치료사 나"),
                        ]:
                            page.locator(f'label:has(input[value="{mode}"])').click()
                            expect(page.locator("#v-count")).to_have_text(patients)
                            expect(page.locator("#v-conv")).to_have_text(conversion)
                            expect(page.locator("#v-ret")).to_have_text(third_visit)
                            expect(page.locator("#table1a")).to_contain_text(therapist)
                        drop(page, "invalid.xlsx", workbook([["없는 열"], [1]]))
                        expect(page.locator("#dashArea")).to_be_hidden()
                        expect(page.locator("#statusText")).to_contain_text("방문일 열")
                        drop(page, "replacement.xlsx", workbook([HEADERS, rows[4]]))
                        expect(page.locator("#dashArea")).to_be_visible()
                        expect(page.locator("#v-count")).to_have_text("1")
                        # Leave the opposite choice stored to exercise the next visit's filename default.
                        page.locator('label:has(input[value="ESWT"])').click()
                self.assertEqual(errors, [])
                self.assertEqual(external, [])


if __name__ == "__main__":
    unittest.main()
