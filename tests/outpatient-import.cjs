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
