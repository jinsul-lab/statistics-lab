'use strict';

// node --test tests/test-therapy-v13.cjs
// node tests/test-therapy-v13.cjs path/to/standalone.html
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const vm = require('node:vm');

const files = process.argv.length > 2 ? process.argv.slice(2) :
  ['DOSU', 'ESWT'].map(mode => join(__dirname, '..', 'analysis_' + mode + '.html'));

// Run the shipped inline script with an in-memory document. SheetJS and external
// assets are unnecessary because synthetic cells enter at the row parser.
function element() {
  const classes = new Set();
  return {
    style: {}, innerHTML: '', textContent: '', listeners: {},
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    replaceChildren() { this.innerHTML = ''; },
    appendChild() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [],
  };
}

function report(source, mode, rows) {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  const document = { getElementById: get, createElement: element, querySelectorAll: () => [], addEventListener() {} };
  const window = { location: { pathname: '/analysis_' + mode + '.html' }, addEventListener() {} };
  const runtime = vm.createContext({ document, window, rows }, { codeGeneration: { strings: false, wasm: false } });
  const run = code => vm.runInContext(code, runtime, { timeout: 2500, filename: 'therapy-' + mode + '.js' });
  run(source);
  assert.equal(run('getMode()'), mode);
  run('records = parseTreatmentRows(rows).records; refreshSelectedTreatment()');
  function table(id) {
    return Array.from(get(id).innerHTML.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs),
      row => Array.from(row[1].matchAll(/<td\b[^>]*>(.*?)<\/td>/gs), cell => cell[1])).filter(row => row.length);
  }
  return {
    get, table,
    scope: (name, amounts) => run('rowMode='+JSON.stringify(name)+'; rowAmounts=new Set('+JSON.stringify(amounts)+'); applyServiceRule()'),
    service: () => Object.fromEntries(table('table1c')),
    select: amounts => run('serviceAmtSet = new Set(' + JSON.stringify(amounts) + '); applyServiceRule()'),
    exclude(value) {
      const checkbox = get('svcExclude');
      checkbox.checked = value;
      checkbox.listeners.change({ currentTarget: checkbox });
    },
  };
}

for (const file of files) {
  const html = readFileSync(file, 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  const source = scripts.find(script => script.includes('function applyServiceRule('));
  assert.ok(source, 'Missing treatment analysis script');
  const defaultMode = basename(file).match(/^analysis_(DOSU|ESWT)\.html$/i)?.[1];
  for (const mode of defaultMode ? [defaultMode.toUpperCase()] : ['DOSU', 'ESWT']) {
    const row = (id, day, amount, staff = 'A') => ({
      '환자 차트': 'sample-' + id, '방문일': '2026-10-' + day, '치료사': staff,
      '치료타입': mode, '금액': amount, '신/재': day === 1 ? '신환' : '재진', '치료부위': '목,목',
    });
    const open = rows => report(source, mode, rows);
    test(mode + ' distinguishes performed rows from patients and dates, even without a type', () => {
      const page = open([{...row(1,1,0),치료타입:''}, {...row(1,1,10),치료타입:'도수 + 충격파'},
        {...row(1,3,10),치료타입:'기타'}, row(1,4,30,'B'), row(2,5,20,'B')]);
      assert.deepEqual(page.table('actualStaff')[0].slice(0,5), ['A','1명','3회','1명','3회']);
      assert.deepEqual(page.table('actualStaff')[1].slice(0,5), ['B','0명','0회','2명','2회']);
      assert.equal(page.table('actualStaff').at(-1)[6], '4일');
      page.select([0]);
      assert.deepEqual(page.table('actualStaff')[0].slice(0,5), ['A','1명','2회','1명','2회']);
      page.exclude(false);
      assert.equal(page.table('actualStaff').at(-1)[2], '3회');
    });
    test(mode + ' missing new flags do not imply zero', () => {
      const page=open([{'환자 차트':'sample-A','방문일':'2026-10-02','치료사':'A'}]);
      assert.deepEqual(page.table('actualStaff')[0].slice(0,5), ['A','—','—','1명','1회']);
    });
    test(mode + ' excludes selected amounts and holds unknown prices without losing the original visits', () => {
      const page = open([row(1,1,0), row(1,2,1000), row(1,3,30000,'B'), row(2,1,''), row(3,1,-100)]);
      page.select([0,1000]);
      assert.equal(page.table('actualStaff').at(-1)[4], '1회');
      assert.equal(page.table('actualStaff')[0][0], 'B');
      assert.equal(page.table('table1f')[0][0], 'A');
      assert.equal(page.service()['전환 인원'], '1명');
      page.exclude(false);
      assert.equal(page.table('actualStaff').at(-1)[4], '5회');
      assert.equal(page.service()['전환 인원'], '1명');
      page.exclude(true);
      assert.equal(page.table('actualStaff').at(-1)[4], '1회');
    });
    test(mode + ' service conversion separates mixed, unknown and refund visits', () => {
      const page = open([
        row(1,1,0), row(1,2,0), row(2,1,0), row(2,1,1000), row(2,2,50000),
        row(3,1,0), row(3,1,50000), row(4,1,''), row(5,1,0), row(5,2,''),
        row(6,1,0), row(6,2,50000), row(6,3,-50000),
      ]);
      page.select([0,1000]);
      assert.match(page.service()['시작 미확인'], /^1명/);
      assert.match(page.service()['전환 미확인'], /^2명/);
      for (const id of ['table1d','table1e','table1f']) {
        assert.deepEqual(page.table(id).at(-1).slice(1), ['4명','2명','2명','1명','50%']);
      }
    });
    test(mode + ' row filters match physically separated exports, including service and zero', () => {
      const input = [
        row(1,1,0), row(1,3,30000), row(2,1,20000), row(2,2,0),
        row(3,1,0,'B'), row(3,5,0,'B'), row(3,6,30000,'B'), row(4,1,''), row(5,1,-100)
      ];
      const page = open(input);
      page.select([0]);
      for (const [scope, chosen, keep] of [
        ['only', [0,30000], [0,1,3,4,5,6]],
        ['except', [30000], [0,2,3,4,5]],
        ['service', [], [0,3,4,5]],
      ]) {
        page.scope(scope, chosen);
        const reference = open(keep.map(i => input[i]));
        reference.select([0]);
        reference.exclude(false);
        for (const id of ['actualStaff','table1','table1_summary','table1a','table1c','table1d','table1e','table1f',
          'table2','table3','table5','table6','table6_1','table7','table8','table8r','table8r2','table9','table10',
          'table11','followGroups']) {
          const actual = page.table(id), expected = reference.table(id);
          const values = rows => rows.filter(r => r[0] !== '집계 범위');
          assert.deepEqual(values(actual), values(expected), scope+' '+id);
        }
        for (const id of ['v-count','v-conv','v-ret','v-avgV','v-r7-sub','v-r14-sub','followSummary13']) {
          assert.equal(page.get(id).textContent, reference.get(id).textContent, scope+' '+id);
        }
        assert.equal(page.get('svcExclude').checked, false);
      }
      page.scope('all', []);
      assert.equal(page.get('svcExclude').checked, true);
      page.select([]);
      assert.equal(page.table('actualStaff').at(-1)[4], '9회');
    });
    test(mode + ' confirmed zero differs from an unknown denominator', () => {
      const page = open([row(1,1,0),row(1,2,0)]);
      assert.equal(page.table('table7')[0][0], '0원');
      page.select([0]);
      assert.equal(page.table('table1f').at(-1).at(-1), '0%');
      const pending = open([row(1,1,0),row(1,2,'')]);
      pending.select([0]);
      assert.equal(pending.table('table1f').at(-1).at(-1), '—');
    });
    test(mode + ' table 7 reconciles zero, unknown, negative and positive entries', () => {
      const page = open([0,0,'',-100,30000].map((price,i) => row(i,1,price)));
      const amounts = Object.fromEntries(page.table('table7').map(r => r.slice(0,2)));
      assert.deepEqual(amounts, {'0원':'2','30,000원':'1','금액 미확인':'1','음수·환불 확인':'1','총 합계':'5'});
    });
    test(mode + ' repeated blocks halt the report, repeated single visits do not', () => {
      const a = row(1,1,0), b = row(2,1,30000);
      const page = open([a,b,a,b]);
      assert.equal(page.get('duplicateHold').hidden, false);
      assert.ok(page.get('mainContent').classList.contains('hidden'));
      assert.equal(page.table('actualStaff').length, 0);
      assert.equal(open([a,a,a,a]).get('duplicateHold').hidden, true);
    });
  }
}

