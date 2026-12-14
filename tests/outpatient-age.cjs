'use strict';
const assert = require('node:assert/strict');
const {summarize, windowFor, exportRows, chart, overview} = require('../assets/outpatient/age.js');

assert.deepEqual(windowFor('week', '2026-11-01'), ['2026-11-01', '2026-11-07']);
assert.deepEqual(windowFor('week', '2026-11-14'), ['2026-11-08', '2026-11-14']);
assert.deepEqual(windowFor('month', '2024-02-02'), ['2024-02-01','2024-02-29']);
assert.deepEqual(windowFor('week', '2027-01-01'), ['2026-12-27','2027-01-02']);

const period = {start:'2026-11-01', end:'2026-11-12'};
const row = (id, date, room = 'A', kind = 'return', age = null) => ({id, date, room, kind, age});
const file = [
  row('101','2026-11-01','A','new',18), row('101','2026-11-02'),
  row('102','2026-11-03','A','90',17), row('103','2026-11-04','B','return',41),
  row('101','2026-11-09'), row('104','2026-11-12','B','new',60)
];
const total = (data, opt) => summarize(data, {...period, ...opt}).at(-1);
assert.deepEqual(total(file), {label:'전체', people:2, visits:4, counts:[1,0,1,0,0]});
assert.equal(total(file, {scope:'all'}).visits, 5);
assert.equal(total(file, {scope:'90'}).visits, 1);
assert.equal(total(file, {start:'2026-11-08', end:'2026-11-14'}).visits, 1);
assert.equal(total(file, {recent:true}).visits, 3);
assert.equal(total(file, {room:'B'}).visits, 1);

const follow = [
  row('A','2026-11-02','B','new',18), // duplicate initial on the same day
  row('A','2026-11-02','A','new',19),
  row('A','2026-11-01'), // before initial visit
  row('A','2026-11-03','A'), row('A','2026-11-03','B'),
  row('A','2026-11-13'), // after cutoff
  row('B','2026-11-05','A','first'), // unknown age, exactly 7 days
  row('C','2026-11-06','A','new',70),
  row('D','','A','new',17)
];
const data = summarize(follow, {...period, recent:true});
assert.equal(data.at(-1).people, 2);
assert.equal(data.at(-1).visits, 3);
assert.equal(data.find(g => g.label === '18~29세').counts[1], 1);
assert.equal(data.find(g => g.label === '연령 미상').people, 1);
assert.equal(total(follow, {room:'B'}).visits, 2);
assert.equal(total(follow, {room:'A'}).visits, 2);
assert.equal(summarize(follow, period).find(g => g.label === '70세 이상').people, 1);
const eight = [row('A','2026-11-01','A','new',29)];
for (let i=2; i<10; i++) eight.push(row('A','2026-11-0'+i));
assert.deepEqual(total(eight).counts, [0,0,0,0,1]);
assert.deepEqual(total(eight, {expanded:true}).counts, [0,0,0,0,0,0,0,1]);
const sheet = exportRows(data);
assert.equal(sheet.at(-1)[sheet[0].indexOf('1·2회 합산 (%)')], 100);
assert.equal(sheet.at(-1).at(-1), 1.5);
assert.ok(sheet.every(r => r.length === sheet[0].length && r.every(x => typeof x !== 'number' || Number.isFinite(x))));

const room = {value:''}, report = {};
const container = { querySelector:s => s === 'select' ? room : report };
const stats = {room:'전체',band:'전체',people:4,visits:6,initial:3,initialShots:1,
  avgShots:2,avgShotVisits:3,shotRevisitRate:100,shotDistribution:[0,1,0,0,0,0,0,0]};
const opts = {ageStats:[stats,{...stats,band:'20대'},{...stats,room:'<tag>'}], rooms:['<tag>']};
for (const display of [chart, overview]) {
  display(container,opts);
  assert.match(report.innerHTML, /33\.3%/);
  assert.doesNotMatch(report.innerHTML + container.innerHTML, /<tag>|NaN|Infinity|undefined/);
  display(container, {...opts, hasShots:false});
  assert.doesNotMatch(report.innerHTML, /주사 횟수 분포/);
}
console.log('Outpatient age cohorts, weekly/monthly boundaries, export and visual summaries OK');
