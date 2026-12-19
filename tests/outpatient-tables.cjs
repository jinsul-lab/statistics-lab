// node --test tests/outpatient-tables.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {compute} = require('../assets/outpatient/engine.js');
const tables = require('../assets/outpatient/tables.js');

const row = (id, day, kind, room, shot = false, age = 18) => ({
  id, date: '2026-11-' + String(day).padStart(2, '0'), kind, room, shot, age
});
const bit = (rows, options) => compute('bit',{rows},options);
const demo = [
  {...row('101',1,'new','A',true), memo:'PT'},
  row('101',2,'return','A',true),
  row('102',3,'90','A',false,17),
  row('103',4,'return','B',true,41),
  row('101',9,'new','A'),
  row('104',12,'new','B',false,60)
];
const byHeader = ([headers, ...rows]) =>
  rows.map(r => Object.fromEntries(headers.map((h,i) => [h,r[i]])));

test('Portal demo produces distinct patients, visits, rates, equal-weight means and duplicate corrections', () => {
  const result = bit(demo, {keyword:'pt'});
  const [a,b,all,mean] = byHeader(tables.summary(result,{summaryMemo:true}));
  assert.equal(all.총환자수,4);
  assert.equal(all.총내원수,6);
  assert.equal(all.초진환자수,3);
  assert.equal(all['90일초진(포함)'],1);
  assert.equal(all['초진 주사처방률'],'33%');
  assert.equal(all['초진 평균 내원횟수'],1.67);
  assert.equal(all['1회 내원율'],'67%');
  assert.equal(all['2회 내원율'],'0%');
  assert.equal(all['3회 내원율'],'33%');
  assert.equal(a['특정 키워드 포함 메모 수'],1);
  assert.equal(b['특정 키워드 포함 메모 수'],0);
  assert.equal(mean.총환자수,'—');
  assert.equal(mean['초진 주사처방률'],'25%');
  assert.equal(mean['초진 주사치료 평균 주사횟수'],1);
  assert.equal(mean['초진 주사치료 평균 내원횟수'],1.5);
  assert.equal(mean['초진 주사환자 재진율(2회 이상)'],'100%');
  assert.deepEqual(tables.duplicates(result)[2].slice(2),['2026-11-09','2026-11-02',7,'재진','재진']);
  const manual = bit(demo,{overrides:new Map([[4,'90']])});
  assert.deepEqual(tables.duplicates(manual)[2].slice(-2),['재진','90일초진']);
  assert.equal(tables.oneShot(result).length,2);
  assert.equal(tables.oneShot(result,{newOnly:true}).length,1);
  assert.equal(byHeader(tables.daily(result))[1].재진주사처방률,'100%');
  assert.equal(byHeader(tables.daily(result))[2].초진주사처방률,'0%');
});

test('Visit and injection distributions distinguish the fifth, eighth and later visits', () => {
  const result = bit(Array.from({length:9}, (_,i) => row('A',i+1,i?'return':'new','A',true)));
  assert.equal(byHeader(tables.summary(result))[0]['5회 이상 내원율'],'100%');
  assert.equal(byHeader(tables.summary(result,{expanded:true}))[0]['8회 이상 내원율'],'100%');
  assert.equal(byHeader(tables.age(result))[0]['8회 이상 주사 비율'],'100%');
  assert.equal(tables.age(result,{compact:true})[0].length,18);
  assert.equal(tables.age(result,{ageMemo:true})[0].length,27);
});

test('Later conversion denominators use first-day non-injection patients across rooms', () => {
  const result = bit([
    row('001',1,'new','A',true), row('002',1,'90','A'),
    row('003',1,'new','A'), row('002',2,'return','B',true)
  ]);
  const [all,a] = byHeader(tables.conversion(result));
  assert.deepEqual(all['2회차 최초주사'],'1 (50.0%)');
  assert.equal(a['기간 내 미주사'],1);
  assert.equal(a['(초진) Total 주사'],2);
  assert.equal(a['Total 주사율'],'66.7%');
  assert.deepEqual(tables.oneShot(result,{newOnly:true}).slice(1).map(r=>r[0]),['001','002']);
});

test('Missing YS visit and injection histories are excluded from dependent metrics', () => {
  const parsed = {rows:[row('A',1,'first','A')], visits:[], shots:[]};
  const result = compute('ys',parsed);
  const first = byHeader(tables.summary(result))[0];
  assert.equal(first.초진환자수,1);
  for (const key of ['90일초진(포함)','초진 주사처방률','재진환자수','총내원수','1회 내원율']) {
    assert.equal(first[key],'—',key);
  }
  assert.equal(byHeader(tables.age(result))[0].초진주사,'—');
  assert.equal(byHeader(tables.daily(result))[0].재진,'—');
  assert.equal(byHeader(tables.conversion(result))[0]['초진 당일 주사'],'—');
  const shotsOnly = compute('ys',{...parsed,shots:[row('A',1,'first','A')]});
  assert.equal(byHeader(tables.summary(shotsOnly))[0]['초진 주사처방률'],'100%');
  assert.equal(byHeader(tables.oneShot(shotsOnly))[0]['내원 횟수'],'—');
  assert.equal(byHeader(tables.conversion(shotsOnly))[0]['기간 내 미주사'],'—');
});

test('All report matrices have consistent widths and safe primitive values for HTML and spreadsheets', () => {
  for (const result of [bit([]), bit(demo)]) {
    for (const build of Object.values(tables)) {
      const [header,...rows] = build(result);
      assert.equal(new Set(header).size,header.length);
      for (const row of rows) {
        assert.equal(row.length,header.length);
        assert.ok(row.every(v => Number.isFinite(v) || typeof v === 'string'));
      }
    }
  }
});

test('Daily unassigned visits stay in totals, not the equal-weight room denominator',()=>{
  const rows=[row('A',1,'new','1진료실'),row('B',1,'new','2진료실'),row('C',1,'return','')];
  const result=compute('ys',{format:'daily',outpatient:true,rows,visits:[],shots:rows.slice(0,2)});
  const data=byHeader(tables.summary(result));
  assert.equal(data.at(-2).총환자수,3);
  assert.equal(data.at(-1)['초진 주사치료 평균 주사횟수'],1);
  assert.equal(data.at(-1)['초진 주사치료 평균 내원횟수'],1);
});
