'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const file = require.resolve('../assets/outpatient/weekly.js');
require(file);
const { report, matrix, periodsFor, parseNumber } = globalThis.ClinicWeekly;

const rows = [
  ['101', 1, '2026-11-01', 'new', 18, true, true],
  ['101', 1, '2026-11-02', 'return', 18, true, false],
  ['102', 1, '2026-11-03', '90', 17, false, false],
  ['103', 2, '2026-11-04', 'return', 41, true, false],
  ['101', 1, '2026-11-09', 'return', 18, false, false],
  ['104', 2, '2026-11-12', 'new', 60, false, false]
].map(([id, room, date, kind, age, shot, carm]) =>
  ({ id, room: room + '진료실', date, kind, age, shot, carm }));
const options = { rows, rooms: ['1진료실', '2진료실'], mode: 'bit' };
const fixture = report(options, '2026-11-12', '2026-11');
function values(result, label, occurrence = 0) {
  return result.lines.filter(line => line.label === label)[occurrence].values;
}

assert.deepEqual(fixture.periods.map(p => p.key),
  ['month:2026-11', 'total', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08']);
assert.deepEqual(values(fixture, '진료일수'), [6, 6, 0, 0, 4, 2]);
assert.deepEqual(values(fixture, '신환수'), [2, 2, 0, 0, 1, 1]);
assert.deepEqual(values(fixture, '90초진수'), [1, 1, 0, 0, 1, 0]);
assert.deepEqual(values(fixture, '재진수'), [3, 3, 0, 0, 2, 1]);
assert.deepEqual(values(fixture, '초진 1~19세'), [2, 2, 0, 0, 2, 0]);
assert.deepEqual(values(fixture, '재진 40~49세'), [1, 1, 0, 0, 1, 0]);
assert.deepEqual(values(fixture, '재진 환자수', 0), [2, 2, 0, 0, 1, 1]);
assert.deepEqual(values(fixture, '재진 환자수', 1), [1, 1, 0, 0, 1, 0]);
assert.deepEqual(values(fixture, '초진환자 주사수'), [1, 1, 0, 0, 1, 0]);
assert.equal(values(fixture, 'C-ARM 건수 (arthro 제외)')[1], null);
assert.equal(values(fixture, 'sono & blind block 건수')[1], null);
assert.equal(matrix(fixture, true)[0].length, 6);
assert.equal(matrix(fixture)[0].length, 7);

const carm = report({ ...options, hasCarm: true }, '2026-11-12', '2026-10');
assert.deepEqual(values(carm, 'C-ARM 건수 (arthro 제외)'), [0, 1, 0, 0, 1, 0]);
assert.deepEqual(values(carm, 'sono & blind block 건수'), [0, 2, 0, 0, 2, 0]);
assert.equal(values(carm, 'sono & blind block 건수', 2)[1], 1);

const ys = report({ ...options, mode: 'ys', rows: [
  { ...rows[0], kind: 'first', age: null },
  { ...rows[0], kind: 'first', age: 70 },
  { ...rows[0], kind: 'first', age: 20, date: '' }
] }, '2026-11-01', '2026-11');
assert.equal(values(ys, '신환수')[1], null);
assert.equal(values(ys, '초진 (구분 미제공)')[1], 2);
assert.equal(values(ys, '초진 0세·연령 미상')[1], 1);
assert.equal(values(ys, '초진 70+세')[1], 1);
assert.equal(values(ys, '진료일수')[1], 1);
assert.equal(values(ys, '재진수')[1], null);
assert.equal(values(ys, '초진환자 주사수')[1], null);

const periods = periodsFor('2027-01-02', '2024-02');
assert.equal(periods[0].to, '2024-02-29');
assert.equal(periods[1].from, '2026-12-06');
assert.equal(periods[1].to, '2027-01-02');
const boundary = report({ ...options, rows: ['2026-12-05', '2026-12-06', '2027-01-02', '2027-01-03']
  .map(date => ({ ...rows[0], date })) }, '2027-01-02', '2027-01');
assert.deepEqual(values(boundary, '신환수'), [2, 2, 1, 0, 0, 1]);

const entries = new Map();
const context = { localStorage: {
  getItem: key => entries.get(key),
  setItem: (key, value) => entries.set(key, value),
  removeItem: key => entries.delete(key)
} };
vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
const { manualStore } = context.ClinicWeekly;
const store = manualStore('bit/test', assert.fail);
store.write('cost', 'month:2026-11', 3250);
store.write('cost', '2026-11-01', 1500);
store.write('cost', '2026-11-08', 500);
store.write('followRate', '2026-11-01', 0);
store.write('followRate', '2026-11-08', 87.5);
store.write('room1.dosu', '2026-11-01', 5);
const restored = report(options, '2026-11-12', '2026-11', manualStore('bit/test', assert.fail).read);
assert.deepEqual(values(restored, '총 진료비'), [3250, 2000, null, null, 1500, 500]);
assert.deepEqual(values(restored, '총 주사 경과 내원율'), [null, 43.75, null, null, 0, 87.5]);
assert.equal(values(restored, '도수 매출')[1], null);
assert.equal(values(restored, '도수 총 건수', 1)[1], 5);
const filtered = report({ ...options, rows: rows.filter(r => r.room === '2진료실'),
  rooms: ['2진료실'], allRooms: options.rooms }, '2026-11-12', '2026-11', store.read);
assert.equal(values(filtered, '도수 총 건수')[1], 5);
assert.equal(manualStore('ys/test', assert.fail).read('cost', '2026-11-01'), null);
store.write('cost', '2026-11-01', null);
assert.equal(manualStore('bit/test', assert.fail).read('cost', '2026-11-01'), null);
context.localStorage = null;
let blocked = false;
const fallback = manualStore('bit/blocked', () => { blocked = true; });
fallback.write('cost', '2026-11-01', 50);
assert.equal(blocked, true);
assert.equal(fallback.read('cost', '2026-11-01'), 50);
assert.equal(parseNumber('1,234,567'), 1234567);
assert.equal(parseNumber('0'), 0);
assert.equal(parseNumber(' '), null);
assert.ok(Number.isNaN(parseNumber('1,23')));
assert.ok(Number.isNaN(parseNumber('=SUM(A1)')));
console.log('Weekly report: sample, period boundaries, missing inputs, manual totals and storage passed.');

{
  const {compute}=require('../assets/outpatient/engine.js');
  const a={id:'A',room:'1진료실',date:'2026-11-02',kind:'new'};
  const b={...a,id:'B',kind:'return'};
  const legacy=compute('ys',{format:'legacy',rows:[a],visits:[a,b],shots:[]});
  const daily=compute('ys',{format:'daily',outpatient:true,rows:[a,b],visits:[],shots:[]});
  for(const [source,n] of [[legacy,0],[daily,1]]){
    const week=report(source,'2026-11-07','2026-11');
    assert.equal(values(week,'재진수')[1],n);
    assert.equal(values(week,'신환수')[1],1);
  }
}
