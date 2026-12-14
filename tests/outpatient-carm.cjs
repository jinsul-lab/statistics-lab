'use strict';
const assert = require('node:assert/strict');
const { match, report } = require('../assets/outpatient/carm.js');

function visit(id, date, room = '1진료실', kind = 'return', shot = true) {
  return { id, date, room, kind, shot };
}
const rx = (row, code) => ({ id: row.id, date: row.date, room: row.room, code });
const a = visit('01', '2026-11-01', '1진료실', 'new');
const b = visit('02', '2026-11-02', '1진료실', '90', false);
const c = visit('03', '2026-11-03', '2진료실', 'first');
const raw = [
  rx(a, 'C-ARM'), rx(a, '씨암1'), rx(b, 'c-arm'), rx(c, 'custom'),
  rx({ ...a, id: '1' }, 'C ARM'), rx({ ...a, room: '2진료실' }, '씨암'),
  rx({ ...a, date: '2026-10-31' }, 'carm'), rx({ ...a, date: '2026-11-04' }, 'carm'),
  rx({ ...a, date: '' }, '씨암'), rx({ ...a, id: '' }, 'C-arm'), rx({ ...c, room: '미지정' }, '씨암'),
  rx(c, 'C-arm Arthro'), rx(c, 'LA358'), rx(a, 'not C-ARM')
];
const source = [{ ...a, shot: false }, a, { ...a }, b, c];
const matched = match(source, raw, '2026-11-01', '2026-11-03', ['CUSTOM']);
assert.deepEqual(matched.rows.map(r => r.carm), [false, true, false, false, true]);
assert.ok(source.every(r => !('carm' in r)));
assert.equal(matched.hasCarm, true);
assert.equal(matched.message, '씨암 원본 11행 · 고유 7건 · 기간 내 5건 중 외래 매칭 2건 · 마취료 표시 없음 1건 · 미매칭 2건 · 필수값 누락 3건');
assert.equal(match(source, raw).rows[4].carm, false);
assert.equal(match(source, raw.slice(-3)).hasCarm, false);
assert.equal(match(source, raw.slice(8, 11)).hasCarm, false);
// The reference report recognizes 82 of these 91 synthetic prescriptions.
const forms = ['C-ARM','CARM','c-arm','씨암','C-arm','CARM1','C-ARM1','C ARM','C.Arm','Carm','CARM2','CARM01','C-ARM2'];
const variants = forms.flatMap((code,i)=>Array.from({length:i+1},(_,n)=>rx({...a,id:i+'-'+n},code)));
assert.match(match([],variants).message,/원본 82행 · 고유 82건/);
assert.equal(match([a],[rx(a,'C.Arm')]).hasCarm,false);
assert.equal(match([a],[rx(a,'C.Arm')],'','',['c.arm']).rows[0].carm,true);
assert.equal(match(source, [rx(c, 'C-arm arthro')], '', '', ['C-arm arthro']).hasCarm, false);
assert.equal(match(matched.rows, []).rows.some(r => r.carm), false);
assert.equal(match([c], [rx(c, 'LA358X')], '', '', ['LA358']).hasCarm, false);
assert.equal(match([c], [rx(c, 'LA358')], '', '', ['LA358']).rows[0].carm, true);

// Unsorted visits, room change, a same-day repeat, and a shot before the first visit.
const visits = [
  { ...visit('01', '2026-11-18', '2진료실'), carm: true },
  { ...a, carm: true }, b, c,
  visit('01', '2026-10-30'),
  { ...visit('01', '2026-11-04'), carm: true },
  visit('01', '2026-11-04'), visit('02', '2026-11-07'),
  visit('99', '2026-11-08')
];
const rooms = ['1진료실', '2진료실'];
const { summary, frequency, intervals } = report(visits, rooms, 3);
assert.ok(summary.every(line => line.length === 23));
assert.deepEqual(summary.map(line => line[0]), ['진료실', ...rooms, '전체']);
assert.deepEqual(summary.at(-1), ['전체', 3, 1, '33.3%', 1, '33.3%', 6, 2, '33.3%', 4, '66.7%',
  4, 3, '33.3%', 5, '55.6%', '8.50', '5.00', '6.33', '3.00', '1.25', '2.00', '37.5%']);
assert.deepEqual(frequency[1], ['씨암', 1, 0, '0.0%', 0, '0.0%', 1, '100.0%']);
assert.deepEqual(frequency[2], ['기타주사', 3, 3, '100.0%', 0, '0.0%', 0, '0.0%']);
assert.deepEqual(frequency[3], ['총주사', 3, 2, '66.7%', 0, '0.0%', 1, '33.3%']);
assert.equal(intervals.length, 15);
assert.deepEqual(intervals[3], ['3일', 1, '50.0%', 0, '0.0%', 1, '33.3%']);
assert.deepEqual(intervals[5], ['5일', 0, '0.0%', 1, '100.0%', 0, '0.0%']);
assert.deepEqual(intervals[14], ['14일 이상', 1, '50.0%', 0, '0.0%', 1, '33.3%']);
const filtered = report(visits.filter(r => r.room === rooms[1]), [rooms[1]]);
assert.equal(filtered.intervals[14][1], 0);
assert.equal(filtered.intervals[14][2], '—');
assert.equal(filtered.frequency[3].length, 12);
assert.equal(report([], []).summary.at(-1).includes('NaN'), false);

// A missing prescription file must not hide the injection history or relabel all shots as other.
const unknown = report(visits, rooms, 3, false);
assert.deepEqual(unknown.summary.at(-1), ['전체', 3, '—', '—', '—', '—', 6, '—', '—', '—', '—',
  4, '—', '—', '—', '—', '—', '—', '6.33', '—', '—', '2.00', '—']);
assert.deepEqual(unknown.frequency[3], frequency[3]);
assert.ok(unknown.frequency.slice(1, 3).every(line => line.slice(1).every(n => n === '—')));
assert.deepEqual(unknown.intervals[3], ['3일', '—', '—', '—', '—', 1, '33.3%']);
assert.deepEqual(unknown.intervals[1], ['1일', '—', '—', '—', '—', 0, '0.0%']);
const windowed = visits.filter(row => row.date >= '2026-11-01' && row.date <= '2026-11-18');
const inRange = report(windowed, rooms, 5, false);
assert.equal(inRange.summary.at(-1)[18], '8.50');
assert.deepEqual(inRange.intervals[14].slice(-2), [1, '50.0%']);
assert.deepEqual(inRange.intervals[3].slice(-2), [1, '50.0%']);
const oneRoom = report(windowed.filter(r => r.room === rooms[0]), [rooms[0]], 5, false);
assert.equal(oneRoom.summary.at(-1)[18], '3.00');
assert.equal(oneRoom.summary.at(-1)[18], inRange.summary[1][18]);
assert.deepEqual(oneRoom.intervals[14].slice(-2), [0, '0.0%']);
assert.deepEqual(oneRoom.intervals[3].slice(-2), [1, '100.0%']);
for (const sample of [[], [b], [a], [a, a], [a, { ...a, date: '' }], [a, c]]) {
  const insufficient = report(sample, rooms, 5, false);
  assert.equal(insufficient.summary.at(-1)[18], '—');
  assert.ok(insufficient.intervals.slice(1).every(row => row[5] === 0 && row[6] === '—'));
}
console.log('C-arm: code filtering, location/date matching, counts, cohorts and intervals passed.');
