echo "# bit-chart" >> README.md
git init
git add README.md
git commit -m "first commit"
git branch -M main
git remote add origin https://github.com/jinsul-lab/bit-chart.git
git push -u origin main

## 진설 ERP 비급여 분석기

진설 ERP에서 기간을 선택해 내려받은 치료 내역 파일을 [충격파 분석](https://jinsul-lab.github.io/statistics-lab/analysis_ESWT.html) 또는 [도수 분석](https://jinsul-lab.github.io/statistics-lab/analysis_DOSU.html)에서 엽니다. 파일은 브라우저 안에서 처리합니다.

두 진입점은 같은 분석 화면을 사용합니다. 수정할 때는 `analysis_ESWT.html`을 편집하고 `analysis_DOSU.html`에 동일한 내용을 복사한 뒤 두 경로를 검증합니다. 파일명과 경로를 유지한 채 `main`에 반영하면 기존 GitHub Pages가 두 주소를 자동 갱신합니다. 배포 결과는 GitHub Actions의 **pages build and deployment**에서 확인합니다. **Verify published therapy analyzers**는 공개 주소에서 두 HTML과 엑셀 파서를 읽어 배포한 커밋의 파일과 일치하는지 검사합니다.

엑셀 파서는 앱과 함께 제공하는 [SheetJS CE 0.20.3](https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js)입니다. 배포본과 라이선스는 `assets/sheetjs-0.20.3/`에 있습니다. 회귀 검증에는 가상의 치료 기록만 사용합니다.

진설의 HTML 형식 XLS에서도 구역별 금액 열을 읽습니다. 파일을 열면 선택 치료의 양수 금액 행·종류 수, 실제 0원, 미확인 건수를 확인할 수 있습니다. 표 1-0의 전체 치료일은 부위 미기입을 포함해 환자별·날짜별로 셉니다. 같은 날의 별도 시행이나 반복 내보내기를 확인하려면 원본 행 수와 회차 표시도 함께 보세요.
