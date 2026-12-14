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

// Exercise proportions, a missing denominator, duplicate age memberships, room
// switching, and the delegated legend interaction with aggregate-only fixtures.
const synthetic = [
  {...stats,band:'0~10대',people:1,initial:1,initialShots:1,shotDistribution:[1,0,0,0,0,0,0,0]},
  {...stats,band:'20대',people:0,initial:0,initialShots:0,shotDistribution:[0,0,0,0,0,0,0,0]},
  {...stats,band:'30대',people:3,initial:2,initialShots:0,shotDistribution:[0,0,0,0,0,0,0,0]},
  stats,
  {...stats,room:'A',band:'20대',people:2},
  {...stats,room:'A',band:'전체',people:2}
];
const events = {};
report.addEventListener = (name, fn) => { events[name] = fn; };
for (const display of [chart,overview]) {
  room.value = '';
  display(container, {ageStats:synthetic,rooms:['A']});
  assert.match(report.innerHTML,/stroke-dasharray="25 75"/);
  assert.match(report.innerHTML,/stroke-dasharray="75 25"/);
  assert.match(report.innerHTML,/30대 · 초진 2명 중 당일 주사 0명 · 0\.0%/);
  assert.match(report.innerHTML,/처방률 산출 불가/);
  assert.match(report.innerHTML,/stroke-linecap="round" d="M[\d. ]+M[\d. ]+"/); // no line across missing data
  assert.doesNotMatch(report.innerHTML,/NaN|Infinity|undefined/);
  assert.match(report.innerHTML,/tabindex="0" aria-label="0~10대 · 4명 중 1명 · 25\.0%"/);
  assert.match(report.innerHTML,/0~10대 · 1회 주사 · 1명 중 1명 · 100\.0%/);
  assert.equal(report.innerHTML.includes('class="age-plot"'),display === chart);
  room.value = 'A';
  room.onchange();
  assert.match(report.innerHTML,/20대 · 2명 중 2명 · 100\.0%/);
  room.value = '';
  const blank = {...synthetic[1],band:'전체'};
  display(container,{ageStats:[blank,synthetic[1]],rooms:[]});
  assert.doesNotMatch(report.innerHTML,/NaN|Infinity|undefined|class="age-arc"/);
  assert.match(report.innerHTML,/집계된 환자가 없습니다/);
  display(container,{ageStats:[{...stats,people:3},...synthetic.slice(0,3)],rooms:[]});
  assert.match(report.innerHTML,/연령대별 인원 합계/);
}
const readout = {};
const item = {dataset:{ageValue:'20대 · 2명 중 2명 · 100.0%'},hasAttribute:()=>false,
  closest:()=>({querySelector:()=>readout})};
for (const type of ['pointerover','focusin','click']) {
  readout.textContent = '';
  events[type]({target:{closest:()=>item},type});
  assert.equal(readout.textContent,item.dataset.ageValue);
}
console.log('Outpatient age cohorts, date boundaries, exports, chart geometry and interaction OK');
