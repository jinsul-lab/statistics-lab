// node --test tests/outpatient-import.cjs
// All workbook data is synthetic and generated in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = globalThis.XLSX = require('../assets/sheetjs-0.20.3/xlsx.full.min.js');
const { read, parse, iso, room } = require('../assets/outpatient/import.js');

function excel(name, sheets) {
  const wb = XLSX.utils.book_new();
  for (const [title, data] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), title);
  }
  const bytes = XLSX.write(wb, { type: 'buffer', bookType: name.split('.').pop() });
  return read(new File([bytes], name));
}
function csv(value) { return read(new File([value], 'TEST.csv')); }

test('calendar validation, Excel time fractions, compact dates and room labels', () => {
  assert.equal(iso(20261109), '2026-11-09');
  assert.equal(iso('2.0261109E7'), '2026-11-09');
  assert.equal(iso(46112.9), '2026-03-31');
  assert.equal(iso('2026년 11월 9일'), '2026-11-09');
  assert.equal(iso('2026. 11. 9 23:59:00'), '2026-11-09');
  assert.equal(iso('2026-02-29'), '');
  assert.equal(iso('20260231'), '');
  assert.equal(iso('2024-02-29'), '2024-02-29');
  assert.equal(iso(''), '');
  assert.equal(room('2026.11_12진료실_초진.xls'), '12진료실');
  assert.equal(room('진료과 : 02'), '2진료실');
  assert.equal(room('정형외과'), '정형외과');
  assert.throws(() => parse('ys', { main: [] }), /초진 파일/);
});

test('BIT XLSX retains duplicates, repeated headings, date diagnostics and missing age', async () => {
  const header = ['초/재', '차트번호', '진료실', '마취', '연령', '접수메모', '수진자명', '내원일'];
  const row = ['신환', '0001', '1진료실', '●', 'M/18세', 'PT', 'TEST-1', 20261109];
  const main = await excel('TEST.xlsx', {
    A: [['보고서'], header, row, row, header,
      ['재진', '0001', '1진료실', '', 'M/18세', '주사경과', 'TEST-1', '2026-11-10'],
      ['합계', '합계', '', '', '', '', '', 3]],
    B: [header, ['90일 초진', 'A02', '2', '', '', '', '', '2026-02-29'],
      ['초진', 'A03', '2', '', '', '', '', '2026.11.30']]
  });
  const { rows, dates, warnings } = parse('bit', { main: [main] });
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map(r => r.kind), ['new', 'new', 'return', '90', 'first']);
  assert.deepEqual(rows[0], { id: '0001', name: 'TEST-1', phone: '', room: '1진료실', age: 18,
    date: '2026-11-09', memo: 'PT', kind: 'new', shot: true, sexAge: 'M/18' });
  assert.deepEqual(rows[0], rows[1]);
  assert.equal(rows[3].age, null);
  assert.equal(rows[3].date, '');
  assert.deepEqual(dates, [
    { sheet: 'A', header: '내원일', count: 3, valid: 3, min: '2026-11-09', max: '2026-11-10' },
    { sheet: 'B', header: '내원일', count: 2, valid: 1, min: '2026-11-30', max: '2026-11-30' }
  ]);
  assert.match(warnings.join(' '), /날짜/);
  assert.match(warnings.join(' '), /연령/);
  assert.doesNotMatch(warnings.join(' '), /TEST|A02|0001/);
});

test('YS XLS/XLSX by room, age at first visit, event date selection and no birth numbers in output', async () => {
  const columns = ['챠트번호', '초진일', '진료일', '주민등록번호', '성명'];
  const first = await excel('2026.11 1진료실.xlsx', {
    초진: [['초진환자 집계'], columns, [{ t: 'n', v: 7, z: '0000' }, '2026-11-01', '2026-12-31', '081102-3******', 'TEST-1'],
      ['0008', '2026-11-02', '', '20081102', 'TEST-2']]
  });
  const second = await excel('2026-11-01_2진료실.xls', {
    초진: [columns, ['0009', '2026/11/3', '', '', 'TEST-3']]
  });
  const shots = await excel('injections.xls', {
    주사: [['차트번호', '처방일자', '진료일', '휴대전화', '접수메모'], ['0007', 20261101, 20261102, 'FAKE', 'TEST'],
      ['0007', 20261101, 20261102, 'FAKE', 'TEST']]
  });
  const visits = await csv('차트번호;내원일;성명;진료과목' + '\n0007;2026.11.01;TEST-1;1진료실\n0007;2026.11.03;TEST-1;1진료실');
  const result = parse('ys', { main: [first, second], injections: [shots], visits: [visits] });
  assert.deepEqual(result.rows.map(r => [r.id, r.room, r.age, r.date, r.kind]), [
    ['0007', '1진료실', 17, '2026-11-01', 'first'],
    ['0008', '1진료실', 18, '2026-11-02', 'first'],
    ['0009', '2진료실', null, '2026-11-03', 'first']
  ]);
  assert.doesNotMatch(JSON.stringify(result), /081102|20081102|주민등록/);
  assert.equal(result.shots.length, 2);
  assert.deepEqual(result.shots[0], { id: '0007', name: '', phone: 'FAKE', date: '2026-11-01',
    age: null, room: '', memo: 'TEST' });
  assert.deepEqual(result.visits.map(r => [r.id, r.date, r.room]), [
    ['0007', '2026-11-01', '1진료실'], ['0007', '2026-11-03', '1진료실']
  ]);
});

test('CP949 CSV, UTF-8 BOM, mixed C-arm sections and route B/C/L or named columns', async () => {
  // CP949 CSV with headers 초/재,차트번호,진료과,마취,내원일,메모
  const cp = Buffer.from('w8ovwOcswvfGrrn4yKMswfi34bD6LLi2w+sss7u/+MDPLLjeuPANCr3FyK8sMDAwNywzvccsodwsMjAyNi8xMS85LMXXvbrGrg==', 'base64');
  const main = await csv(cp);
  const codes = await excel('carm.xls', { 처방: [
    ['1진료실'], ['처방코드', '차트번호', '처방일자', '진료실'],
    ['LA358', '0007', '20261109', ''],
    ['진료과', '2진료실'], ['LA359', '0007', '20261109', ''],
    ['OTHER', '0007', '20261109', '3진료실'], ['C-ARM', '', '20261109', '4진료실']
  ] });
  const route1 = await excel('route.xlsx', { 경로: [
    ['', '0007', 'TEST-1', ...Array(8).fill(''), 'FAKE-1']
  ] });
  const route2 = await csv('\uFEFF휴대전화,성명,차트번호\nFAKE-2,"TEST,2",0008');
  const result = parse('bit', { main: [main], carm: [codes], route: [route1, route2] });
  assert.deepEqual(result.rows[0], { id: '0007', kind: 'new', name: '', phone: '', date: '2026-11-09',
    room: '3진료실', shot: true, age: null, memo: '테스트', sexAge: '' });
  assert.deepEqual(result.carm, ['LA358', 'LA359', 'OTHER', 'C-ARM'].map((code, i) =>
    ({ id: i === 3 ? '' : '0007', date: '2026-11-09', room: (i + 1) + '진료실', code })));
  assert.deepEqual(result.contacts.get('0007'), { name: 'TEST-1', phone: 'FAKE-1' });
  assert.deepEqual(result.contacts.get('0008'), { name: 'TEST,2', phone: 'FAKE-2' });
});

test('two-line headings and continuation sheets respect workbook boundaries', async () => {
  const record = ['0001', '2026-11-01', '신환', '●', '1진료실', 'F/21세'];
  const main = await excel('TEST.xlsx', {
    Part1: [['차트', '진료', '초재', '마취', '진료실', '성별'],
      ['번호', '일자', '구분', '', '', '연령'], record],
    Part2: [record],
    Summary: [['총계', 2]]
  });
  const other = await excel('OTHER.xlsx', { A: [record] });
  const result = parse('bit', { main: [main, other] });
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows[0], result.rows[1]);
  assert.equal(result.rows[0].age, 21);
  assert.equal(result.dates[1].header, '진료일자');
  assert.deepEqual(result.dates.map(x => x.valid), [1, 1, 0, 0]);
  assert.match(result.warnings.join(' '), /차트번호/);
});

test('date literals and Excel times preserve the local calendar day, and bad dates stay unknown', () => {
  for (const input of [
    '20261101(일)', '20261101(일요일) 08:09:30', '2026.11.01 일요일', '202611010930', '20261101093059',
    '2026년 11월 1일 (일) 오후 1:02', '2026-11-01T23:59:00.000+09:00',
    '2026.11. 1. 11:12 PM', '26.11.1', '26-11-01', '11/1/26', '11/1/2026',
    '="2026-11-01"', "'20261101", '="202611010915"', '2.0261101E+7'
  ]) assert.equal(iso(input), '2026-11-01', input);
  for (const input of [
    '20261131', '2026-02-29', '11/31/26', '01/02/03', '202611012400', '202611011299',
    '20261101121599', '2026-11-01 ~ 2026-11-30', '2026-11-01(취소)', '09:15:00', '00000',
    '="20261101"&"00"', '202611010', '20261101000', '2026110100000', '20261101garbage'
  ]) assert.equal(iso(input), '', input);
});

test('XLS, XLSX and spreadsheet-exported short date CSV give identical November counts', async () => {
  const header = ['초/재', '차트번호', '진료실', '마취', '내원일자(요일)'];
  const data = [header, ...['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01'].map((d, i) =>
    ['신환', 'A' + i, '1진료실', '●', { t: 'n', v: Date.parse(d) / 86400000 + 25569.9, z: 'm/d/yy' }])];
  for (const ext of ['xlsx', 'xls', 'csv']) {
    const main = await excel('TEST.' + ext, { test: data });
    const out = parse('bit', { main: [main] });
    assert.equal(out.dates[0].valid, 4, ext);
    const visible = out.rows.filter(r => r.date >= '2026-11-01' && r.date <= '2026-11-30');
    assert.deepEqual(visible.map(r => r.id), ['A1', 'A2'], ext);
  }
});

test('recognized visit date headers are distinct from unrelated birth, previous or next dates', async () => {
  const names = ['내원일자(요일)', '진료일자(YYYY-MM-DD)', '진료일/시간', '수진일', '연월일', '접수일시', '접수일(시각)'];
  const main = await excel('TEST.xlsx', Object.fromEntries(names.map((name, i) => ['S' + i, [
    ['차트번호', '초/재진구분', '진료실', '마취', '생년월일', '최초내원일', '다음진료일', '내원일소견', name],
    ['TEST', '신환', '1실', '●', '20000101', '20260101', '20261215', '20261201', '20261101(일)']
  ]])));
  const out = parse('bit', { main: [main] });
  assert.deepEqual(out.dates.map(d => d.header), names);
  assert.ok(out.rows.every(r => r.date === '2026-11-01'));
});

test('blank encounter cells allow a secondary visit date, invalid dates do not', async () => {
  const main = await excel('TEST.xls', { test: [
    ['차트번호', '초/재', '진료실', '마취', '내원일', '진료일', '수납일', '최초진료일'],
    ['A', '신환', 1, '●', '', '20261101', '20261010', '20260930'],
    ['B', '신환', 1, '●', '20261131', '20261102', '20261010', '20260930'],
    ['C', '신환', 1, '●', '', '', '20261010', '20260930'],
    ['D', '신환', 1, '●', '20261104', '20261105', '20261010', '20260930']
  ] });
  const out = parse('bit', { main: [main] });
  assert.deepEqual(out.rows.map(r => r.date), ['2026-11-01', '', '', '2026-11-04']);
  assert.deepEqual(out.dates[0], { sheet: 'test', header: '내원일 → 진료일', valid: 2, count: 4,
    min: '2026-11-01', max: '2026-11-04' });
  assert.match(out.warnings.join(' '), /날짜 미인식 2건/);
  assert.match(out.warnings.join(' '), /보완 1건/);
});

test('BIT uses 마취 or 마취료 even when 주사 appears before it', async () => {
  for (const name of ['마취', '마취료']) {
    const body = ['TEST', '신환', '1실', '20261101', ...Array(9).fill('')];
    const main = await excel('TEST.xlsx', { test: [
      ['차트번호', '초/재', '진료실', '내원일', ...Array(9).fill(''), '주사', '', '', '', name],
      [...body, '●', '', '', '', ''], [...body, '', '', '', '', '●']
    ] });
    assert.deepEqual(parse('bit', { main: [main] }).rows.map(r => r.shot), [false, true]);
  }
});

test('YS daily filenames provide dates only when no encounter date column exists', async () => {
  const day = '외래 완료환자 검색(진료일자_2026-10-01_전체).xls';
  const report = [['차트번호', '초/재진구분', '진료시간', '내원일소견', '생년월일', '이전진료일', '다음진료일'],
    ['TEST', '신환', '08:30', '20261201', '20000101', '20260920', '20261008']];
  const main = await excel(day, { test: report });
  const out = parse('ys', { main: [main], visits: [main] });
  assert.equal(out.rows[0].date, '2026-10-01');
  assert.equal(out.visits[0].date, '2026-10-01');
  assert.equal(out.rows[0].kind, 'new');
  assert.deepEqual(out.dates[0], { sheet: 'test', header: '파일명 진료일자', count: 1, valid: 1,
    min: '2026-10-01', max: '2026-10-01' });
  assert.match(out.warnings.join(' '), /파일명 진료일자/);
  for (const name of ['2026-10-01_전체.xls', '진료일자_2026-02-29.xls',
    '진료일자_2026-10-01_2026-10-02.xls', '이전진료일자_2026-10-01.xls']) {
    assert.equal(parse('ys', { main: [{ ...main, name }] }).rows[0].date, '', name);
  }
  const invalid = await excel(day, { test: [['차트번호', '진료일'], ['TEST', '2026-10-32']] });
  assert.equal(parse('ys', { main: [invalid] }).rows[0].date, '');
});

test('BIT keeps unbilled encounters, 12-digit timestamps, and C-arm room sections without subtotals', async () => {
  const main = await excel('BIT.xlsx', { 외래: [
    ['차트번호', '초/재', '진료실', '내원일', '주사', '마취'],
    ['001', '진찰료 산정안함', '1진료실', 202611010005, '●', ''],
    ['002', '신환', '2진료실', '202611302359', '', '●']
  ] });
  const carm = await excel('BIT-carm.xls', { 코드: [
    ['처방코드', '차트번호', '처방일자'],
    ['◀ 과 목 ▶', '1진료실'],
    ['C-arm', '001', '20261101'],
    ['【 소 계 】', '100', '20261101'],
    ['◀ 과 목 ▶', '2진료실'],
    ['C-arm', '002', '20261130'],
    ['C-arm', '【 소 계 】', '20261130'],
    ['【 총 계 】', '200', '20261130']
  ] });
  const result = parse('bit', { main: [main], carm: [carm] });
  assert.deepEqual(result.rows.map(r => [r.id, r.kind, r.shot, r.date]), [
    ['001', 'other', false, '2026-11-01'], ['002', 'new', true, '2026-11-30']
  ]);
  assert.deepEqual(result.carm, [
    { id: '001', room: '1진료실', date: '2026-11-01', code: 'C-arm' },
    { id: '002', room: '2진료실', date: '2026-11-30', code: 'C-arm' }
  ]);
});

test('YS distinguishes daily outpatient rows from first-visit lists and does not infer dates from notes', async () => {
  const daily = await excel('외래 완료환자 검색(진료일자_2026-10-01_전체).xls', { 외래: [
    ['차트번호', '초/재진구분', '진료시간', '내원일소견'],
    ['A', '신환', '08:30', '2026-12-01']
  ] });
  const result = parse('ys', { main: [daily] });
  assert.equal(result.outpatient, true);
  assert.equal(result.rows[0].date, '2026-10-01');
  for (const [raw, kind] of [['미산정', 'other'], ['재진', 'return'], ['초진', 'first']]) {
    const main = await excel('1진료실.xlsx', { test: [
      ['차트번호', '초/재진구분', '진료일자', '진료시간'], ['TEST', raw, '2026-11-01', '16:45']
    ] });
    const out = parse('ys', { main: [main] });
    assert.equal(out.rows[0].kind, kind);
    assert.equal(out.outpatient, kind !== 'first');
  }
});

test('uncoded YS C-arm data is accepted only in the dedicated input and only for valid chart/day pairs', async () => {
  const main = await excel('1진료실.xlsx', { A: [['차트번호', '초진일'], ['A', '20261101']] });
  const procedure = await excel('1진료실.xls', { A: [
    ['차트번호', '수진자명', '주민등록번호', '내원일', '투여량', '투여일수', '총투여량'],
    ['A', 'TEST', '081102-3******', '20261101', 1, 2, 2],
    ['', 'TEST', '', '20261101', 1, 2, 2],
    ['B', 'TEST', '', '20261131', 1, 2, 2]
  ] });
  const simple = await csv('차트번호,일자\nC,20261109');
  const coded = await csv('차트번호,일자,처방코드\nD,20261109,\nE,20261109,OTHER');
  const out = parse('ys', { main: [main], carm: [procedure, simple, coded] });
  assert.deepEqual(out.carm, [
    { id: 'A', date: '2026-11-01', room: '', code: 'C-ARM', dedicated: true },
    { id: 'C', date: '2026-11-09', room: '', code: 'C-ARM', dedicated: true },
    { id: 'E', date: '2026-11-09', room: '', code: 'OTHER' }
  ]);
  assert.deepEqual(parse('ys', { main: [main], injections: [procedure], visits: [simple] }).carm, []);
  assert.deepEqual(parse('bit', { main: [main], carm: [procedure] }).carm, []);
  assert.doesNotMatch(JSON.stringify(out.carm), /081102/);
});

test('Daily exports require visit type and a verifiable date, even on initial-only days', () => {
  const name='외래 완료환자 검색(진료일자_2026-11-01_전체).xls';
  const daily=(rows,n=name)=>parse('ys',{main:[{name:n,sheets:[{name:'외래',rows}]}]},'daily');
  const h=['차트번호','초/재진구분','과','진료일자'];
  const p=daily([h,['A','초진','1','']]);
  assert.equal(p.outpatient,true);
  assert.equal(p.rows[0].date,'2026-11-01');
  assert.equal(p.rows[0].room,'1진료실');
  assert.throws(()=>daily([h,['A','재진','1','2026-11-02']]),/다릅니다/);
  assert.throws(()=>daily([h,['A','재진','1','']],'상세.xls'),/진료일/);
  for(const bad of ['','모름','초진아님']) assert.throws(()=>daily([h,['A',bad,'1']]),/초재진/);
  assert.throws(()=>daily([['차트번호','진료실'],['A','1']]),/초재진/);
  assert.throws(()=>daily([h,['A','재진','1'],['A','초진','2']]),/중복/);
  assert.throws(()=>daily([h,['','재진','1']]),/차트번호/);
  const file={name,sheets:[{name:'외래',rows:[h,['A','재진','1']]}]};
  assert.throws(()=>parse('ys',{main:[file]},'legacy'),/신규/);
  assert.throws(()=>parse('ys',{main:[file],visits:[file]},'daily'),/월전체/);
});
