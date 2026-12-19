'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../assets/outpatient/import.js');
const { compute } = require('../assets/outpatient/engine.js');
const { gaps, report } = require('../assets/outpatient/carm.js');

// In-memory synthetic sheets. No actual workbooks or patient data.
const file = rows => ({ name: 'TEST.xlsx', sheets: [{ name: 'TEST', rows }] });
const main = rows => file([['차트번호', '내원일', '진료실', '초/재', '마취', '접수메모'], ...rows]);
const days = rows => file([['차트번호', '내원일'], ...rows]);
const coded = rows => file([['차트번호', '처방일자', '진료실', '처방코드'], ...rows]);
const groups = out => gaps(out.shotRows, out.hasCarm).groups.map(g => [g.mean, g.count]);

test('YS dedicated C-arm dates without a confirmed room contribute only to the total interval', () => {
  const scheduled = days([['A', 20261101], ['A', 20261106], ['B', 20261101], ['B', 20261108]]);
  const parsed = parse('ys', {
    main: [main([['A', 20261101, '', '신환'], ['A', 20261106, '', '재진'],
      ['B', 20261101, 1, '신환'], ['B', 20261108, 1, '재진']])],
    injections: [scheduled], carm: [scheduled]
  });
  const out = compute('ys', parsed);
  assert.deepEqual(groups(out), [['7.00', 1], ['—', 0], ['6.00', 2]]);
  assert.deepEqual(out.shotRows.filter(r => r.id === 'A').map(r => r.carm), [null, null]);
  assert.deepEqual(out.rows.filter(r => r.id === 'A').map(r => r.carm), [false, false]);
  assert.equal(out.summary.at(-1).visits, 4);
  assert.equal(out.rows.filter(r => r.shot).length, 4);
  assert.match(out.warnings.join(' '), /진료실을 확인할 수 없는 주사 2건/);
  const filtered = compute('ys', parsed, { start: '2026-11-07' });
  assert.doesNotMatch(filtered.warnings.join(' '), /진료실을 확인할 수 없는 주사/);
});

test('YS uncertain type is scoped to an exact chart and day in a dedicated sheet', () => {
  const list = [['A', 20261101], ['A', 20261103], ['A', 20261108], ['B', 20261101], ['B', 20261108]];
  const parsed = parse('ys', {
    main: [main(list.map(([id, date]) => [id, date, '', '재진']))],
    injections: [days(list)],
    carm: [days([['A', 20261101]]), coded([['B', 20261101, '', 'OTHER']])]
  });
  const out = compute('ys', parsed);
  assert.deepEqual(out.shotRows.filter(r => r.id === 'A').map(r => r.carm), [null, false, false]);
  assert.deepEqual(out.shotRows.filter(r => r.id === 'B').map(r => r.carm), [false, false]);
});

const bitRows = [['A', 20261101, 1, '신환', '●', 'TEST'], ['A', 20261106, 1, '재진', '●', 'TEST']];
const bitCodes = coded(bitRows.map(([id, day, room]) => [id, day, room, 'C-ARM']));

test('BIT duplicate source rows do not turn C-arm dates into other injection dates', () => {
  const parsed = parse('bit', { main: [main(bitRows), main(bitRows)], carm: [bitCodes] });
  const out = compute('bit', parsed);
  assert.deepEqual(groups(out), [['5.00', 1], ['—', 0], ['5.00', 1]]);
  assert.equal(out.shotRows.filter(r => r.carm === null).length, 2);
  assert.equal(out.rows.filter(r => r.carm === false).length, 2);
  assert.equal(out.rows.filter(r => r.carm === true).length, 2);
  assert.equal(out.summary.at(-1).visits, 4);
  assert.equal(out.summary.at(-1).avgShots, 4);
  assert.match(out.warnings.join(' '), /외래 중복 행 2건/);
  const previous = report(out.rows, out.rooms).summary.at(-1);
  const adjusted = report(out.rows, out.rooms, 5, true, out.shotRows).summary.at(-1);
  assert.deepEqual(adjusted.slice(16, 19), ['5.00', '—', '5.00']);
  assert.deepEqual(adjusted.slice(0, 16), previous.slice(0, 16));
  assert.deepEqual(adjusted.slice(19), previous.slice(19));
});

test('BIT same-day records with another memo, room or original visit type remain distinct', () => {
  for (const other of [
    bitRows.map(r => [r[0], r[1] * 10000 + 1425, ...r.slice(2)]),
    bitRows.map(r => [...r, 'SECOND']),
    bitRows.map(r => [...r.slice(0, 5), 'SECOND']),
    bitRows.map(r => [r[0], r[1], 2, ...r.slice(3)]),
    bitRows.map(r => [...r.slice(0, 3), '미산정', ...r.slice(4)])
  ]) {
    const out = compute('bit', parse('bit', { main: [main([...bitRows, ...other])], carm: [bitCodes] }));
    assert.deepEqual(groups(out), [['5.00', 1], ['5.00', 1], ['5.00', 1]]);
    assert.doesNotMatch(out.warnings.join(' '), /외래 중복 행/);
  }
});

test('Legacy joins by initial cohort only and reconciles a shot without a matching visit',()=>{
  const source={main:[main([['A','2026-11-02','1','신환'],['A','2026-11-02','1','신환']])],
    visits:[days([['A','2026-11-01'],['A','2026-11-02'],['A','2026-11-03'],['A','2026-11-03'],['B','2026-11-03']])],
    injections:[days([['A','2026-11-02'],['A','2026-11-04'],['A','2026-11-04'],['B','2026-11-03']])]};
  const r=compute('ys',parse('ys',source,'legacy'));
  assert.deepEqual(r.rooms,['1진료실']);
  assert.equal(r.rows.length,2);
  assert.equal(r.oneShot.length,0);
  assert.equal(r.shotRows.length,2);
  assert.equal(r.shotRows.at(-1).carm,null);
  assert.match(r.warnings.join(' '),/일치하지 않는 주사일 1건/);
  for(const s of r.summary){
    assert.equal(s.avgShots,2);
    assert.equal(s.returnPeople,1);
    assert.equal(s.visits,2);
    assert.equal(s.initialShots,1);
  }
});
