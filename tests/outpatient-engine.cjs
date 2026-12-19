// node --test tests/outpatient-engine.cjs
// Exercise the actual workbook reader, adapters and calculator, without disk fixtures.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = globalThis.XLSX = require('../assets/sheetjs-0.20.3/xlsx.full.min.js');
const { read, parse } = require('../assets/outpatient/import.js');
const { compute } = require('../assets/outpatient/engine.js');

const november = { start: '2026-11-01', end: '2026-11-30' };
const header = ['초/재', '차트번호', '진료실', '마취', '연령', '접수메모', '수진자명', '내원일'];
async function workbook(name, rows) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'test');
  const bytes = XLSX.write(book, { type: 'buffer', bookType: name.split('.').pop() });
  return read(new File([bytes], name));
}
async function bit(rows, extras = {}) {
  return parse('bit', { main: [await workbook('demoBIT.xlsx', [header, ...rows])], ...extras });
}
function check(result, expected, room = '전체') {
  const actual = result.summary.find(r => r.room === room);
  assert.ok(actual, 'missing ' + room);
  for (const [name, value] of Object.entries(expected)) {
    if (typeof value === 'number') {
      assert.equal(typeof actual[name], 'number', name);
      assert.ok(Math.abs(actual[name] - value) < 1e-8, room + ' ' + name + ': ' + actual[name] + ' vs ' + value);
    } else assert.deepEqual(actual[name], value, name);
  }
}

test('BIT includes both boundaries and only the selected period for counts, memo and one-shot exports', async () => {
  const route = await workbook('route.xls', [['차트번호', '성명', '휴대전화'], ['A01', 'TEST-A', 'TEST-PHONE']]);
  const parsed = await bit([
    ['신환', 'A01', '1진료실', '●', 'M/18세', 'PT', 'TEST-A', '2026-11-01'],
    ['재진', 'A01', '1진료실', '', 'M/18세', 'follow-up', 'TEST-A', '2026-11-02'],
    ['90일초진', 'B02', '1진료실', '', 'F/17세', '', 'TEST-B', '2026-11-03'],
    ['재진', 'C03', '2진료실', '●', 'M/41세', '', 'TEST-C', '2026-11-30'],
    ['재진', 'A01', '1진료실', '●', 'M/18세', 'PT', 'TEST-A', '2026-12-01']
  ], { route: [route] });
  const out = compute('bit', parsed, { ...november, keyword: 'pt' });
  check(out, { people: 3, visits: 4, initial: 2, initialShots: 1, returns: 2, returnPeople: 2,
    adult: 1, adultShots: 1, avgVisits: 1.5, revisitRate: 50, avgShots: 1, avgShotVisits: 2,
    shotRevisitRate: 100, memoCount: 1, visitDistribution: [1, 1, 0, 0, 0, 0, 0, 0],
    shotDistribution: [1, 0, 0, 0, 0, 0, 0, 0] });
  check(out, { people: 2, visits: 3, initial: 2, returns: 1 }, '1진료실');
  check(out, { people: 1, visits: 1, initial: 0, returns: 1 }, '2진료실');
  assert.deepEqual(out.oneShot.map(r => r.id).sort(), ['A01', 'C03']);
  assert.deepEqual(out.oneShot.filter(r => r.initial).map(r => r.id), ['A01']);
  const shot = out.oneShot.find(r => r.id === 'A01');
  assert.equal(shot.phone, 'TEST-PHONE');
  assert.equal(shot.sexAge, 'M/18');
  assert.equal(shot.memo, 'PT');
  assert.equal(shot.lastMemo, 'follow-up');
  assert.equal(shot.visits, 2);
  assert.deepEqual(compute('bit', parsed, {}).oneShot.map(r => r.id), ['C03']);
});

test('demoBIT duplicate correction, manual overrides, distinct patients and optional C-arm codes', async () => {
  const carm = await workbook('demoCarm.xlsx', [
    ['1진료실'], ['처방코드', '차트번호', '처방일자', '진료실'],
    ['LA358', '101', '2026-11-01', '1진료실'], ['LA359', '102', '2026-11-03', '1진료실']
  ]);
  const parsed = await bit([
    ['신환', '101', '1진료실', '●', 'M/18세', 'PT만', 'TESTA', '2026-11-01'],
    ['재진', '101', '1진료실', '●', 'M/18세', '충격파', 'TESTA', '2026-11-02'],
    ['90일초진', '102', '1진료실', '', 'F/17세', '드레싱', 'TESTB', '2026-11-03'],
    ['재진', '103', '2진료실', '●', 'M/41세', '독감', 'TESTC', '2026-11-04'],
    ['신환', '101', '1진료실', '', 'M/18세', '주사경과', 'TESTA', '2026-11-09'],
    ['신환', '104', '2진료실', '', 'M/60세', '', 'TESTD', '2026-11-12']
  ], { carm: [carm] });
  const out = compute('bit', parsed, november);
  check(out, { people: 4, visits: 6, initial: 3, initialShots: 1, returns: 3, returnPeople: 2,
    adult: 2, adultShots: 1, avgVisits: 5 / 3, revisitRate: 100 / 3, avgShots: 2,
    avgShotVisits: 3, shotRevisitRate: 100, shotDistribution: [0, 1, 0, 0, 0, 0, 0, 0],
    visitDistribution: [2, 0, 1, 0, 0, 0, 0, 0] });
  assert.deepEqual(out.duplicates.map(d => [d.id, d.date, d.auto]), [
    ['101', '2026-11-01', 'new'], ['101', '2026-11-09', 'return']
  ]);
  assert.equal(out.rows.some(r => r.carm), false);
  const corrected = compute('bit', parsed, { ...november, extraCodes: ['LA358', 'LA359'],
    overrides: new Map([[out.duplicates[1].index, '90']]) });
  assert.equal(corrected.duplicates[1].kind, '90');
  assert.equal(corrected.duplicates[1].auto, 'return');
  assert.equal(corrected.rows.find(r => r.date === '2026-11-09').kind, '90');
  assert.deepEqual(corrected.rows.filter(r => r.carm).map(r => r.id), ['101']);
  assert.equal(parsed.rows[4].kind, 'new');
  assert.equal(compute('bit', parsed, november).duplicates[1].kind, 'return');
});

test('89/90-day rule consults earlier visits before filtering and respects chronological order', async () => {
  const parsed = await bit([
    ['신환', 'A', '1진료실', '', 'M/20세', '', '', '2026-11-01'],
    ['신환', 'B', '1진료실', '', 'M/20세', '', '', '2026-11-01'],
    ['신환', 'A', '1진료실', '', 'M/20세', '', '', '2026-08-04'],
    ['신환', 'B', '1진료실', '', 'M/20세', '', '', '2026-08-03']
  ]);
  const out = compute('bit', parsed, november);
  const row = id => out.duplicates.find(d => d.date === '2026-11-01' && d.id === id);
  assert.equal(row('A').gap, 89);
  assert.equal(row('B').gap, 90);
  assert.equal(row('A').auto, 'return');
  assert.equal(row('B').auto, '90');
  assert.equal(out.rows.length, 2);
  check(out, { people: 2, visits: 2, initial: 1, returns: 1 });
  const manual = compute('bit', parsed, { ...november,
    overrides: new Map([[row('A').index, 'new'], [row('B').index, 'return']]) });
  assert.equal(manual.rows.find(r => r.id === 'A').kind, 'new');
  assert.equal(manual.rows.find(r => r.id === 'B').kind, 'return');
});

test('YS multi-room XLS and XLSX use distinct injection and visit dates, and require same-day first injection', async () => {
  const initial = ['차트번호', '생년월일', '초진일'];
  const event = ['챠트번호', '진료일'];
  const a = ['A01', '2026-11-01'], a3 = ['A01', '2026-11-03'], outside = ['A01', '2026-12-01'];
  const parsed = parse('ys', {
    main: [await workbook('202611_1진료실.xlsx', [['TEST'], initial,
      ['A01', '19900101', '2026-11-01'], ['A01', '19900101', '2026-11-01'],
      ['C03', '19900101', '2026-12-01']]),
      await workbook('2진료실.xls', [initial, ['B02', '20150101', '2026-11-02']])],
    injections: [await workbook('injections.xls', [event, a, a, a3, ['B02', '2026-11-03'], outside])],
    visits: [await workbook('visits.xlsx', [event, a, a, a3, ['B02', '2026-11-02'], outside])]
  });
  const out = compute('ys', parsed, november);
  check(out, { initial: 2, initialShots: 1, adult: 1, adultShots: 1, avgVisits: 1.5, revisitRate: 50,
    avgShots: 2, avgShotVisits: 2, shotRevisitRate: 100,
    visitDistribution: [1, 1, 0, 0, 0, 0, 0, 0], shotDistribution: [0, 1, 0, 0, 0, 0, 0, 0] });
  check(out, { initial: 1, initialShots: 1 }, '1진료실');
  check(out, { initial: 1, initialShots: 0 }, '2진료실');
  assert.equal(out.rows.length, 3, '주사 파일만 있는 날짜는 내원 수에 더하지 않음');
  assert.deepEqual(out.oneShot.map(r => r.id), ['B02']);
  assert.equal(out.oneShot[0].date, '2026-11-03');
});

test('eighth and later visits and injections share the last bucket', async () => {
  const parsed = await bit(Array.from({ length: 9 }, (_, i) =>
    [i ? '재진' : '신환', '001', '1진료실', '●', '', '', '', '2026-11-0' + (i + 1)]));
  const out = compute('bit', parsed, november);
  const aboveSeven = [0, 0, 0, 0, 0, 0, 0, 1];
  check(out, { visits: 9, people: 1, initial: 1, initialShots: 1,
    avgShots: 9, avgVisits: 9, shotDistribution: aboveSeven, visitDistribution: aboveSeven });
  const unknownAge = out.ageStats.find(r => r.room === '전체' && r.band === '연령 미상');
  assert.equal(unknownAge.people, 1);
  assert.equal(unknownAge.adult, 0);
});

test('first injection conversion follows visit order and attributes later injections to the initial room', async () => {
  const parsed = await bit([
    ['신환', 'A', '1진료실', '●', 'M/20세', '', '', '2026-11-01'],
    ['신환', 'B', '1진료실', '', 'M/20세', '', '', '2026-11-01'],
    ['재진', 'B', '2진료실', '●', 'M/20세', '', '', '2026-11-24'],
    ['재진', 'B', '2진료실', '', 'M/20세', '', '', '2026-11-02'],
    ['90일초진', 'C', '2진료실', '', 'F/17세', '', '', '2026-11-01'],
    ['재진', 'D', '2진료실', '●', 'M/20세', '', '', '2026-11-01']
  ]);
  const out = compute('bit', parsed, november);
  const total = out.conversion.find(r => r.room === '전체');
  assert.equal(total.initial, 3);
  assert.equal(total.same, 1);
  assert.equal(total.none, 1);
  assert.deepEqual(total.later, [0, 1, 0, 0, 0, 0, 0]);
  assert.equal(out.conversion.find(r => r.room === '1진료실').later[1], 1);
  assert.equal(out.conversion.find(r => r.room === '2진료실').none, 1);
  assert.deepEqual(out.daily.map(r => r.date), ['2026-11-01', '2026-11-02', '2026-11-24']);
});

test('an invalid range stops analysis and unparseable dates cannot leak into a bounded report', async () => {
  const parsed = await bit([
    ['신환', 'A', '1진료실', '', 'M/20세', '', '', '2026-11-31'],
    ['신환', 'B', '1진료실', '', 'F/21세', '', '', '2026-11-30']
  ]);
  assert.throws(() => compute('bit', parsed, { start: november.end, end: november.start }), /시작일/);
  const out = compute('bit', parsed, { start: november.end, end: november.end });
  assert.deepEqual(out.rows.map(r => r.id), ['B']);
  assert.match(out.warnings.join(' '), /날짜/);
  check(out, { initial: 1, visits: 1 });
});

test('YS requires usable primary records and flags a same-day room conflict', async () => {
  const visits = [await workbook('v.xlsx', [['차트번호','내원일'],['A','2026-11-01']])];
  const main = [await workbook('1진료실.xlsx', [['차트번호','초진일'],['A','미상']])];
  assert.throws(() => compute('ys', parse('ys', {main,visits})), /초진일/);
  const both = await Promise.all(['1진료실','2진료실'].map(room =>
    workbook(room+'.xlsx', [['차트번호','초진일'],['A','2026-11-01']])));
  const result = compute('ys',parse('ys',{main:both,visits}));
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].room,'1진료실');
  assert.match(result.warnings.join(' '),/여러 진료실/);
});

test('Daily XLS keeps returns with no initial record, merging duplicate visits and shots',async()=>{
  const day='2026-11-05';
  const daily=await workbook('외래 완료환자 진료일자_'+day+'.xls',[
    ['차트','초재','진료실'],['A','초진','1'],['A','초진','1'],['B','재진','2']
  ]);
  const shots=await workbook('주사.xlsx',[['차트','처방일'],['A',day],['A',day]]);
  const r=compute('ys',parse('ys',{main:[daily],injections:[shots]},'daily'));
  assert.equal(r.hasVisits,true);
  assert.equal(r.shotRows.length,1);
  check(r,{initial:1,initialShots:1,returnPeople:1,visits:2,people:2});
});
