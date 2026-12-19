// Shared display and workbook matrices. Values remain plain text or numbers.
(() => {
  'use strict';
  const missing = '—';
  const display = v => v == null || v === '' ? missing : v;
  const pct = (n, d) => d ? 100 * n / d : null;
  const percent = n => Math.round(n) + '%';
  const decimal = n => +n.toFixed(2);
  const memo = ['특정 키워드 포함 메모 수', 'memoCount'];

  // Each column declares its source, how to format a number, and whether the file
  // needed to measure it was supplied. A missing source must not become 0%.
  function matrix(rows, columns, equalWeight = false, excludeUnknown = false) {
    const data = rows.map(row => columns.map(([, key, , enabled]) =>
      enabled === false ? null : typeof key === 'function' ? key(row) : row[key]));
    const eligible = r => r.room !== '전체' && !(excludeUnknown && r.room === '미지정');
    if (equalWeight && rows.some(eligible)) {
      const rooms = data.filter((_, i) => eligible(rows[i]));
      data.push(columns.map(([, key, format, enabled], i) => {
        if (i === 0) return '진료실 평균(균등)';
        if (!format || enabled === false) return null;
        const values = rooms.map(room => room[i]).filter(Number.isFinite);
        if (!values.length) return null;
        // The portal gives each room equal weight for these two averages,
        // including rooms with no injection on the initial visit.
        const count = key === 'avgShots' || key === 'avgShotVisits' ? rooms.length : values.length;
        return values.reduce((sum, value) => sum + value, 0) / count;
      }));
    }
    return [columns.map(c => c[0]), ...data.map(row => row.map((v, i) => {
      const format = columns[i][2];
      return format ? (Number.isFinite(v) ? format(v) : missing) : display(v);
    }))];
  }

  function summary(result, { expanded = false, summaryMemo = false } = {}) {
    const {hasVisits: v, hasShots: s} = result;
    const cols = [
      ['구분','room'], ['초진환자수','initial'],
      ['90일초진(포함)','ninety',null,!result.rows.some(r => r.kind === 'first')],
      ['초진 주사환자수','initialShots',null,s], ['초진 주사처방률','initialRate',percent,s],
      ['재진환자수','returnPeople',null,v], ['재진(건)','returns',null,v],
      ['총환자수','people',null,v], ['총내원수','visits',null,v],
      ['초진 주사치료 평균 주사횟수','avgShots',decimal,s],
      ['초진 주사치료 평균 내원횟수','avgShotVisits',decimal,s && v],
      ['초진 주사환자 재진율(2회 이상)','shotRevisitRate',percent,s && v],
      ['(18세▲)초진환자수','adult'], ['(18세▲)초진 주사수','adultShots',null,s],
      ['(18세▲)초진 주사처방률','adultRate',percent,s],
      ['초진 평균 내원횟수','avgVisits',decimal,v], ['초진 재내원율','revisitRate',percent,v]
    ];
    const cap = expanded ? 8 : 5;
    for (let n = 1; n <= cap; n++) {
      cols.push([n + (n === cap ? '회 이상' : '회') + ' 내원율', r => {
        const bins = r.visitDistribution;
        const count = n === cap ? bins.slice(n - 1).reduce((a,b) => a+b, 0) : bins[n - 1];
        return pct(count, r.initial);
      }, percent, v]);
    }
    if (summaryMemo) cols.push(memo);
    return matrix(result.summary, cols, true, result.mode === 'ys');
  }

  function age(result, {compact = false, ageMemo = false} = {}) {
    const {hasVisits: v, hasShots: s} = result;
    const cols = [
      ['진료실','room'], ['연령대','band'], ['총환자수','people',null,v], ['총내원수','visits',null,v],
      ['환자당 평균 내원횟수','patientAvg',decimal,v], ['초진','initial'], ['초진주사','initialShots',null,s],
      ['초진 주사처방률','initialRate',percent,s], ['재진 환자수','returnPeople',null,v], ['재진','returns',null,v],
      ['초진 주사 평균 횟수','avgShots',decimal,s], ['초진 주사 평균 내원 횟수','avgShotVisits',decimal,s && v],
      ['초진 주사 재진율','shotRevisitRate',percent,s && v], ['(18세▲)초진','adult'],
      ['(18세▲)초진주사','adultShots',null,s], ['(18세▲)초진주사처방률','adultRate',percent,s],
      ['초진 평균 내원횟수','avgVisits',decimal,v], ['초진 재내원율(2회 이상)','revisitRate',percent,v]
    ];
    if (!compact) for (let n = 1; n <= 8; n++) {
      cols.push([n + (n === 8 ? '회 이상' : '회') + ' 주사 비율',
        r => pct(r.shotDistribution[n - 1], r.initialShots), percent, s]);
    }
    if (ageMemo) cols.push(memo);
    return matrix(result.ageStats, cols);
  }

  function daily(result) {
    const {hasVisits: v, hasShots: s} = result;
    return matrix(result.daily, [
      ['일자','date'], ['초진환자수','initial'], ['초진주사수','initialShots',null,s],
      ['초진주사처방률','initialRate',percent,s], ['재진','returns',null,v],
      ['재진주사처방률','returnRate',percent,s && v], ['총내원수','visits',null,v],
      ['(18세▲)초진환자수','adult'], ['(18세▲)초진 주사수','adultShots',null,s],
      ['(18세▲)초진 주사처방률','adultRate',percent,s]
    ]);
  }

  function conversion(result) {
    const shot = result.hasShots, follow = shot && result.hasVisits;
    const rate = (n, d) => d ? pct(n, d).toFixed(1) + '%' : missing;
    const headers = ['구분', '전체 초진', '초진 당일 주사', '초진 당일 비주사',
      ...Array.from({length:7}, (_,i) => i === 6 ? '8회차 이상' : (i+2) + '회차 최초주사'),
      '기간 내 미주사','(초진) Total 주사','Total 주사율'];
    return [headers, ...result.conversion.map(r => {
      const nonShot = r.initial - r.same;
      const total = r.initial - r.none;
      return [r.room, r.initial, shot ? r.same : missing, shot ? nonShot : missing,
        ...r.later.map(n => follow ? n + ' (' + rate(n,nonShot) + ')' : missing),
        follow ? r.none : missing, follow ? total : missing, follow ? rate(total,r.initial) : missing];
    })];
  }

  function oneShot(result, {newOnly = false} = {}) {
    const v = result.hasVisits;
    const rows = result.hasShots ? result.oneShot.filter(r => !newOnly || r.initial) : [];
    return matrix(rows, [
      ['차트번호','id'], ['환자명','name'], ['휴대폰','phone'], ['최초 내원','start',null,v],
      ['주사 내원','date'], ['최종 내원','end',null,v], ['내원 횟수','visits',null,v],
      ['진료실','room'], ['성별/나이','sexAge'], ['주사일 메모','memo'], ['최종 내원 메모','lastMemo',null,v]
    ]);
  }

  function duplicates(result) {
    const names = {new:'신환','90':'90일초진',return:'재진',first:'초진'};
    return matrix(result.duplicates, [
      ['차트번호','id'], ['환자명','name'], ['등록일','date'], ['직전 진료일','prev'], ['간격','gap'],
      ['자동 판정',r => names[r.auto]], ['최종 산정',r => names[r.kind]]
    ]);
  }

  globalThis.ClinicTables = {summary,age,daily,conversion,oneShot,duplicates};
  if (typeof module === 'object') module.exports = globalThis.ClinicTables;
})();
