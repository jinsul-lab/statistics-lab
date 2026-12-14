/* C-arm prescriptions can qualify an existing injection, never create one. */
(() => {
  'use strict';
  const text = value => String(value ?? '').trim();
  const codeOf = value => text(value).normalize('NFKC').toLowerCase();
  const percent = (count, total) => total ? (count * 100 / total).toFixed(1) + '%' : '—';
  const average = (sum, n) => n ? (sum / n).toFixed(2) : '—';
  const validDate = date => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;

  function visitKey(row) {
    const id = text(row.id), room = text(row.room);
    if (!id || !room || room === '미지정' || !validDate(row.date)) return '';
    return JSON.stringify([id, row.date, room]);
  }

  function match(rows, carm = [], start, end, extraCodes = []) {
    const extra = new Set(Array.from(extraCodes, codeOf).filter(Boolean));
    const unique = new Set(), eligible = new Set();
    let raw = 0, missing = 0;
    for (const item of carm) {
      const code = codeOf(item.code);
      if (code.includes('arthro') || (!/^(?:c[\s-]*arm|씨암)/.test(code) && !extra.has(code))) continue;
      raw++;
      const key = visitKey(item);
      if (!key) { missing++; continue; }
      if (unique.has(key)) continue;
      unique.add(key);
      if ((!start || item.date >= start) && (!end || item.date <= end)) eligible.add(key);
    }
    const matched = new Set(), seen = new Set();
    const marked = rows.map(row => {
      const key = eligible.size ? visitKey(row) : '';
      const candidate = eligible.has(key);
      if (candidate) seen.add(key);
      const carm = candidate && row.shot === true && !matched.has(key);
      if (carm) matched.add(key);
      return { ...row, carm };
    });
    const message = '씨암 원본 ' + raw + '행 · 고유 ' + unique.size + '건 · 기간 내 ' + eligible.size +
      '건 중 외래 매칭 ' + matched.size + '건 · 마취료 표시 없음 ' + (seen.size - matched.size) +
      '건 · 미매칭 ' + (eligible.size - seen.size) + '건 · 필수값 누락 ' + missing + '건';
    return { rows: marked, hasCarm: unique.size > 0, message };
  }

  const columns = ['진료실', '초진환자', '초진 씨암건수', '씨암처방률', '기타건수', '기타처방률',
    '재진내원', '재진 씨암건수', '씨암처방률', '기타건수', '기타처방률',
    '고유환자', '전체 씨암건수', '씨암처방률', '기타건수', '기타처방률',
    '평균 주사간격 씨암(일)', '기타(일)', '전체(일)', '평균 주사횟수 씨암(회)', '기타(회)', '전체(회)', '씨암 비중'];

  function breakdown(visits, hasCarm, displayCount = visits.length) {
    if (!hasCarm) return [displayCount, '—', '—', '—', '—'];
    let carm = 0, other = 0;
    for (const r of visits) {
      if (r.shot && r.carm !== null) r.carm ? carm++ : other++;
    }
    return [displayCount, carm, percent(carm, visits.length), other, percent(other, visits.length)];
  }

  function injectionHistory(shots) {
    if (!shots) return null; // Unknown type, as distinct from a known zero count.
    const dates = new Map();
    for (const row of shots) {
      const id = text(row.id);
      if (!id || !validDate(row.date)) continue;
      if (!dates.has(id)) dates.set(id, new Set());
      dates.get(id).add(Date.parse(row.date) / 86400000);
    }
    const gaps = [];
    let patients = 0;
    for (const distinct of dates.values()) {
      if (distinct.size < 2) continue;
      patients++;
      const days = Array.from(distinct).sort((a, b) => a - b);
      for (let i = 1; i < days.length; i++) gaps.push(days[i] - days[i - 1]);
    }
    return { gaps, patients, meanDays: average(gaps.reduce((a, b) => a + b, 0), gaps.length) };
  }

  // A chart can receive both treatments on a single day. Rebuild the total from
  // the union of dates, keeping unmatched injections only in that total.
  function histories(events, hasCarm) {
    const split = hasCarm
      ? [true, false].map(type => injectionHistory(events.filter(r => r.carm === type)))
      : [null, null];
    return [...split, injectionHistory(events)];
  }

  function median(days) {
    if (!days.length) return null;
    const sorted = days.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function intervalTable(history) {
    const result = [['주사간격', '씨암 건수', '씨암 비율', '기타주사 건수', '기타주사 비율', '전체주사 건수', '전체주사 비율']];
    const counts = history.map(h => {
      if (!h) return null;
      const bins = Array(14).fill(0);
      for (const gap of h.gaps) bins[Math.min(14, gap) - 1]++;
      return bins;
    });
    for (let i = 0; i < 14; i++) {
      result.push([i === 13 ? '14일 이상' : (i + 1) + '일',
        ...counts.flatMap((bins, j) => bins ? [bins[i], percent(bins[i], history[j].gaps.length)] : ['—', '—'])]);
    }
    return result;
  }

  function frequencyTable(first, byType, max) {
    // Include follow-up injections in the observation window from each patient's
    // first initial visit. Earlier injections do not belong to this cohort.
    const since = new Map();
    for (const row of first) {
      if (row.date && (!since.has(row.id) || row.date < since.get(row.id))) since.set(row.id, row.date);
    }
    const labels = Array.from({ length: max }, (_, i) => i + 1 + (i + 1 === max ? '회 이상' : '회'));
    const result = [['구분', '주사환자수', ...labels.flatMap(l => [l + ' 환자수', l + ' 비율'])]];
    ['씨암', '기타주사', '총주사'].forEach((label, i) => {
      if (!byType[i]) {
        result.push([label, ...Array(result[0].length - 1).fill('—')]);
        return;
      }
      const counts = new Map();
      for (const row of byType[i]) {
        if (since.has(row.id) && row.date >= since.get(row.id)) {
          counts.set(row.id, (counts.get(row.id) || 0) + 1);
        }
      }
      const bins = Array(max).fill(0);
      for (const n of counts.values()) bins[Math.min(n, max) - 1]++;
      result.push([label, counts.size, ...bins.flatMap(n => [n, percent(n, counts.size)])]);
    });
    return result;
  }

  function report(rows, rooms, max = 5, hasCarm = true, shotRows) {
    const grouped = new Map(rooms.map(room => [room, []]));
    for (const row of rows) grouped.get(row.room)?.push(row);
    const events = new Map(rooms.map(room => [room, []]));
    if (shotRows) for (const row of shotRows) events.get(row.room)?.push(row);
    const summary = [columns.slice()];
    function append(label, visits, datedShots) {
      const first = visits.filter(r => r.kind !== 'return' && r.kind !== 'other');
      const repeat = visits.filter(r => r.kind === 'return');
      const patients = new Set(visits.map(r => r.id)).size;
      const shots = visits.filter(r => r.shot);
      const byType = hasCarm ? [shots.filter(r => r.carm), shots.filter(r => !r.carm && r.carm !== null), shots] : [null, null, shots];
      // Standalone shot dates affect intervals, never encounter counts or frequencies.
      const history = datedShots ? histories(datedShots, hasCarm) : byType.map(injectionHistory);
      summary.push([label, ...breakdown(first, hasCarm), ...breakdown(repeat, hasCarm), ...breakdown(visits, hasCarm, patients),
        ...history.map(h => h?.meanDays ?? '—'),
        ...byType.map(group => group ? average(group.length, new Set(group.map(r => r.id)).size) : '—'),
        hasCarm ? percent(byType[0].length, shots.length) : '—']);
      return { first, byType, history };
    }
    for (const [room, visits] of grouped) append(room, visits, shotRows && events.get(room));
    const { first, byType, history } = append('전체', rows, shotRows);
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(max)) || 5));
    return { summary, frequency: frequencyTable(first, byType, limit), intervals: intervalTable(history) };
  }

  // The total includes dated injection records even without a matching first visit.
  // Unmatched records are not evidence of a particular injection type.
  function gaps(shotRows, hasCarm, room = '') {
    const events = room ? shotRows.filter(r => r.room === room) : shotRows;
    const history = histories(events, hasCarm);
    const groups = [['carm', '씨암'], ['other', '기타'], ['total', '총']].map(([key, label], i) => {
      const h = history[i];
      return {
        key, label, available: !!h, mean: h?.meanDays ?? '—', count: h?.gaps.length ?? null,
        patients: h?.patients ?? null, median: h ? median(h.gaps) : null
      };
    });
    return { mean: groups[2].mean, count: groups[2].count, intervals: intervalTable(history), groups };
  }

  function intervalSheet(reports,room='',period='') {
    const current=reports.get(room);
    const rows=[...current.intervals,[],['진료실',room||'전체'],['조회 기간',period],
      ['전체 간격 건수',current.count],['평균 주사간격(일)',current.count?Number(current.mean):'—'],[],
      ['진료실','구분','평균 간격(일)','중앙값(일)','간격 건수','환자 수(명)']];
    for(const [scope,report] of reports) {
      if(room && room!==scope)continue;
      for(const g of report.groups)rows.push([scope||'전체',g.label+' 간격',
        g.count?Number(g.mean):'—',g.median??'—',g.count??'—',g.patients??'—']);
    }
    return rows;
  }

  globalThis.ClinicCarm = { match, report, gaps, intervalSheet };
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ClinicCarm;
})();
