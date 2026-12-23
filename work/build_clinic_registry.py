"""Build the public JINSUL MAP clinic registry from the unmodified HIRA quarterly ZIP.
Usage: python work/build_clinic_registry.py ZIP --as-of 2026-09-30 (requires openpyxl).
No patient records or API credentials are inputs. Run the registry tests before release.
"""
import argparse
import calendar
from datetime import date, datetime
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

from openpyxl import load_workbook

SOURCE = "https://opendata.hira.or.kr/op/opc/selectOpenData.do?sno=11925"
CODES = {"05": "정형외과", "06": "신경외과", "09": "마취통증의학과", "21": "재활의학과"}
DEST = Path(__file__).resolve().parents[1] / "jinsulmap/data/clinics/registry.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sheet(archive, keyword, as_of):
    files = []
    for entry in archive.infolist():
        name = entry.filename
        if not entry.flag_bits & 2048:
            name = name.encode("cp437").decode("cp949")
        if keyword in name and name.endswith(".xlsx") and not name.startswith("~$"):
            require(re.search(rf"{as_of.year}\.0?{as_of.month}\D", name), "Quarter mismatch")
            files.append(entry)
    require(len(files) == 1, f"Expected exactly one {keyword} workbook")
    wb = load_workbook(BytesIO(archive.read(files[0])), read_only=True, data_only=True)
    try:
        rows = iter(wb.active.values)
        headers = next(rows)
        for row in rows:
            if any(row):
                yield dict(zip(headers, row))
    finally:
        wb.close()


def build(path, as_of):
    require(as_of.month % 3 == 0 and as_of.day == calendar.monthrange(as_of.year, as_of.month)[1],
            "Expected a quarter-end date")
    clinics, counts, regions = {}, {}, set()
    with ZipFile(path) as archive:
        for row in sheet(archive, "병원정보서비스", as_of):
            if str(row["종별코드"]) != "31":
                continue
            key = row["암호화요양기호"]
            require(key and key not in clinics and row["종별코드명"] == "의원", "Bad clinic ID or class")
            clinics[key] = row
        for row in sheet(archive, "진료과목정보", as_of):
            key = row["암호화요양기호"]
            code = str(row["진료과목코드"]).zfill(2)
            if code not in CODES or key not in clinics:
                continue
            require(row["요양기관명"] == clinics[key]["요양기관명"], "Mismatched clinic")
            require(row["진료과목코드명"] == CODES[code], "Unexpected specialty mapping")
            value = row["과목별 전문의수"]
            group = counts.setdefault(key, {})
            require(code not in group and type(value) is int and value >= 0, "Duplicate or unknown count")
            group[code] = value
    output = []
    for key, group in sorted(counts.items()):
        row = clinics[key]
        x, y = row["좌표(X)"], row["좌표(Y)"]
        require(x and y and 124 <= x <= 132 and 32 <= y <= 39.9, "Unmapped clinic")
        require(row["요양기관명"] and row["주소"], "Missing public clinic details")
        opened = row["개설일자"]
        regions.add(row["시도코드"])
        # null = department not declared, 0 = declared without a specialist.
        phone = str(row["전화번호"] or "").strip()
        if len(re.sub(r"\D", "", phone)) < 7:
            phone = ""
        output.append([key, row["요양기관명"], row["주소"], phone,
                       x, y, opened.strftime("%Y%m%d") if isinstance(opened, (datetime, date)) else "",
                       row["총의사수"], *[group.get(c) for c in CODES]])
    require(len(regions) >= 16 and len(output) >= 10000, "Incomplete nationwide data")
    updates = []
    corrections = DEST.with_name("updates.json")
    if corrections.exists():
        for item in json.loads(corrections.read_text(encoding="utf-8")):
            if date.fromisoformat(item["date"]) <= as_of:
                continue
            entry = item["row"]
            require(len(entry) == 12 and entry[0] and entry[1] and entry[2] and
                    124 <= entry[4] <= 132 and 32 <= entry[5] <= 39.9 and
                    all(n is None or (type(n) is int and n >= 0) for n in entry[8:]),
                    "Invalid supplemental entry")
            updates.append({"date": item["date"], "row": entry})
    return dict(schema=1, updates=sorted(updates, key=lambda v: v["date"]), source="건강보험심사평가원 · 전국 병의원 및 약국 현황", url=SOURCE,
                asOf=as_of.isoformat(), sha256=sha256(path.read_bytes()).hexdigest(),
                codes=list(CODES), clinicCount=len(clinics), count=len(output),
                competitors=sum(any(group.values()) for group in counts.values()), rows=output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("--as-of", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    data = build(args.zip, args.as_of)
    DEST.parent.mkdir(parents=True, exist_ok=True)
    with DEST.open("w", encoding="utf-8", newline="\n") as f:
        rows = data.pop("rows")
        f.write(json.dumps(data, ensure_ascii=False)[:-1] + ',"rows":[\n')
        f.write(",\n".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows))
        f.write("\n]}\n")
    print(data["asOf"], data["clinicCount"], data["count"], data["competitors"], DEST.stat().st_size)
