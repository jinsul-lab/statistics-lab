'use strict';
const assert = require('node:assert/strict');
const { gaps, report, intervalSheet } = require('../assets/outpatient/carm.js');

const room1 = '1진료실', room2 = '2진료실';
const shot = (id, date, carm, room = room1) => ({ id, date, carm, room });
const events = [
  shot('A', '2027-01-11', false), shot('A', '2026-12-30', true),
  shot('A', '2027-01-11', true, room2), shot('A', '2027-01-08', null),
  shot('A', '2027-01-01', false), shot('A', '2027-01-11', false),
  shot('B', '2027-01-02', true), shot('B', '2027-01-18', true),
  shot('B', '2027-01-22', false), shot('B', '2027-01-23', false),
  shot('C', '2027-01-03', null, room2), shot('C', '2027-01-17', null, room2),
  shot('D', '2027-01-01', true), shot('D', '2027-01-01', true),
  shot('D', '2027-02-30', true), shot('D', '', true),
  shot('', '2027-01-01', false), shot('', '2027-01-02', false)
];

// Raw gaps are 12,16 for C-arm, 10,1 for other, and 2,7,3,16,4,1,14 for all.
// The total merges dates across rooms and shot types, including unmatched dates.
const result = gaps(events, true);
assert.deepEqual(result.groups, [
  { key: 'carm', label: '씨암', available: true, mean: '14.00', count: 2, patients: 2, median: 14 },
  { key: 'other', label: '기타', available: true, mean: '5.50', count: 2, patients: 2, median: 5.5 },
  { key: 'total', label: '총', available: true, mean: '6.71', count: 7, patients: 3, median: 4 }
]);
assert.equal(result.mean, '6.71');
assert.equal(result.count, 7);
assert.deepEqual(result.intervals[14], ['14일 이상', 1, '50.0%', 0, '0.0%', 2, '28.6%']);
assert.deepEqual(result.intervals[1], ['1일', 0, '0.0%', 1, '50.0%', 1, '14.3%']);
for (const [i, group] of result.groups.entries()) {
  assert.equal(result.intervals.slice(1).reduce((sum, row) => sum + row[1 + 2 * i], 0), group.count);
}

const first = gaps(events, true, room1);
assert.equal(first.groups[0].mean, '16.00');
assert.equal(first.groups[2].patients, 2);
assert.equal(first.groups[2].median, 3.5);
assert.equal(first.mean, '5.50');
const second = gaps(events, true, room2);
assert.equal(second.mean, '14.00');
assert.equal(second.count, 1);
const scopes = new Map([['', result], [room1, first], [room2, second]]);
const sheet = intervalSheet(scopes);
assert.deepEqual(sheet.slice(0,15), result.intervals);
assert.deepEqual(sheet.slice(-9,-6), [
  ['전체','씨암 간격',14,14,2,2],['전체','기타 간격',5.5,5.5,2,2],['전체','총 간격',6.71,4,7,3]
]);
assert.deepEqual(intervalSheet(scopes,room2).slice(-3), [
  [room2,'씨암 간격','—','—',0,0],[room2,'기타 간격','—','—',0,0],[room2,'총 간격',14,14,1,1]
]);
assert.equal(intervalSheet(scopes,room2).some(row=>row.includes(room1)),false);
assert.deepEqual(intervalSheet(new Map([['',gaps(events,false)]])).at(-2),['전체','기타 간격','—','—','—','—']);
assert.deepEqual(second.groups[0], {
  key: 'carm', label: '씨암', available: true, mean: '—', count: 0, patients: 0, median: null
});
assert.deepEqual(second.intervals[14], ['14일 이상', 0, '—', 0, '—', 1, '100.0%']);
const noFile = gaps(events, false);
assert.deepEqual(noFile.groups[2], result.groups[2]);
for (const group of noFile.groups.slice(0, 2)) {
  assert.deepEqual([group.available, group.mean, group.count, group.patients, group.median],
    [false, '—', null, null, null]);
}
assert.deepEqual(noFile.intervals[14], ['14일 이상', '—', '—', '—', '—', 2, '28.6%']);
assert.equal(gaps([], true).groups.every(g => g.available && g.count === 0 && g.mean === '—' && g.median === null), true);
assert.equal(gaps(events.filter(r => r.date >= '2027-01-01' && r.date <= '2027-01-23'), true).groups[0].mean, '16.00');

const visits = [{ ...events[1], shot: true, kind: 'new' }, { ...events[2], shot: true, kind: 'return' }];
for (const hasCarm of [true, false]) {
  const original = report(visits, [room1, room2], 5, hasCarm);
  const extended = report(visits, [room1, room2], 5, hasCarm, events);
  for (const [i, room] of [room1, room2, ''].entries()) {
    const line = extended.summary[i + 1], before = original.summary[i + 1];
    assert.deepEqual(line.slice(16, 19), gaps(events, hasCarm, room).groups.map(g => g.mean));
    assert.deepEqual(line.slice(0, 16), before.slice(0, 16));
    assert.deepEqual(line.slice(19), before.slice(19));
  }
  assert.deepEqual(extended.intervals, gaps(events, hasCarm).intervals);
  assert.deepEqual(extended.frequency, original.frequency);
}
assert.deepEqual(report(visits, [room1, room2], 5, true, []).summary.at(-1).slice(16, 19), ['—', '—', '—']);
console.log('Injection intervals: merged dates, raw medians, distinct charts, room filters and report agreement passed.');

{
  const {compute}=require('../assets/outpatient/engine.js');
  const visit=(id,date)=>({id,room:room1,date,kind:'first'});
  const records=['A','B'].flatMap(id=>['2026-10-01','2026-10-03'].map(d=>visit(id,d)));
  const scoped=compute('ys',{format:'legacy',rows:[records[0]],visits:records,shots:records});
  assert.deepEqual(scoped.shotRows.map(r=>r.id),['A','A']);
  const combined=gaps(scoped.shotRows,false);
  assert.equal(combined.groups[0].count,null);
  assert.equal(combined.count,1);
  assert.equal(combined.mean,'2.00');
}
