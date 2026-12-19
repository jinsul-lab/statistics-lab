'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parse} = require('../assets/outpatient/import.js');
const {compute} = require('../assets/outpatient/engine.js');
const charts = require('../assets/outpatient/charts.js');
const {gaps} = require('../assets/outpatient/carm.js');
require('../assets/outpatient/weekly.js');

const book=(name,rows)=>({name,sheets:[{name:'테스트',rows}]});
const month={start:'2026-11-01',end:'2026-11-30'};

test('BIT period, chart, unbilled visits and intervals work without a C-arm export',()=>{
  const parsed=parse('bit',{main:[book('out.xlsx',[
    ['챠트번호','초/재','진료과','내원일','주사','마취'],
    ['A','신환','1진료실',202610310930,'●','●'],
    ['A','재진','1진료실',202611010822,'●','●'],
    ['A','재진','1진료실',202611011140,'●','●'],
    ['A','재진','1진료실',202611041115,'●',''],
    ['A','재진','1진료실',202611081114,'●','●'],
    ['B','진찰료 산정안함','1진료실',202611302350,'',''],
    ['B','재진','1진료실',202612010001,'','']
  ])]});
  const r=compute('bit',parsed,month);
  assert.equal(r.hasCarm,false);
  assert.equal(r.rows.length,5);
  assert.equal(r.shotRows.length,3);
  assert.equal(r.summary.at(-1).initial,0);
  assert.equal(r.summary.at(-1).returns,4);
  const g=gaps(r.shotRows,false);
  assert.equal(g.count,1);
  assert.equal(g.mean,'7.00');
  assert.deepEqual(g.intervals[7].slice(1),['—','—','—','—',1,'100.0%']);
  assert.deepEqual(charts.aggregate(r.rows).totals,{first:0,repeat:4,other:1});
  const weekly=charts.aggregate(r.rows,true).points;
  assert.deepEqual(weekly.map(p=>p.total),[3,1,1]);
  assert.deepEqual(weekly.map(p=>p.shots),[2,1,0]);
  const out=globalThis.ClinicWeekly.report(r,'2026-11-30','2026-11');
  assert.equal(out.lines.find(x=>x.label==='진찰료 미산정').values[0],1);
  assert.equal(compute('bit',parsed,{start:'2027-01-01'}).rows.length,0);
  assert.equal(compute('bit',parsed,month).rows.length,5);
  assert.equal(compute('bit',parsed).rows.length,7);
});

test('YS dated daily workbooks are visit data and match an explicit C-arm export by chart and date',()=>{
  function daily(date,kind){
    return book('외래 완료환자 검색(진료일자_'+date+'_전체).xls',[
      ['차트번호','초/재진구분','진료시간','내원일소견','진료실'],
      ['A',kind,'09:10:30','','1진료실']
    ]);
  }
  const names=['차트번호','내원일'];
  const source=parse('ys',{
    main:[daily('2026-10-31','초진'),daily('2026-11-02','재진'),daily('2026-11-03','미산정')],
    injections:[book('injections.xls',[names,['A','2026-11-02'],['A','2026-11-02'],['A','2026-11-06']])],
    carm:[book('procedure.xls',[names,['A','2026-11-02']])]
  });
  const r=compute('ys',source,month);
  assert.equal(r.hasVisits,true);
  assert.equal(r.rows.length,2);
  assert.deepEqual(r.rows.map(x=>x.carm),[true,false]);
  assert.equal(r.hasCarm,true);
  assert.equal(r.summary.at(-1).initial,0);
  assert.equal(r.summary.at(-1).returns,1);
  assert.equal(r.shotRows.length,2);
  const g=gaps(r.shotRows,true);
  assert.equal(g.mean,'4.00');
  assert.equal(g.intervals[4][5],1);
  assert.equal(g.intervals[4][3],0);
  assert.equal(gaps(r.shotRows,true,'1진료실').count,0);
  assert.equal(compute('ys',source).rows.length,3);
});

test('Legacy period selects the initial cohort before counting return days and intervals',()=>{
  const source=parse('ys',{
    main:[book('1진료실.xls',[['차트','내원일'],['A','2026-10-01'],['B','2026-11-01']])],
    visits:[book('월전체.xls',[['차트','내원일'],['A','2026-11-03'],['B','2026-11-01']])],
    injections:[book('월주사.xls',[['차트','내원일'],['A','2026-11-03'],['B','2026-11-01']])]
  },'legacy');
  const r=compute('ys',source,month);
  assert.deepEqual(r.rows.map(r=>r.id),['B']);
  assert.deepEqual(r.shotRows.map(r=>r.id),['B']);
  assert.equal(r.conversion[0].same,1);
  assert.equal(r.oneShot.length,1);
});
