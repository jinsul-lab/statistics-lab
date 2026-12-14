/* Shared outpatient reports. No file contents or identifiers are stored. */
(() => {
  'use strict';
  const labels = ['18세 미만', '18~29세', '30대', '40대', '50대', '60대', '70세 이상', '연령 미상'];
  const escape = x => String(x ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nfmt = n => n.toLocaleString('ko-KR');
  const shift = (d, days) => new Date(Date.parse(d) + days * 86400000).toISOString().slice(0, 10);
  const inside = (d, from, to) => d && (!from || d >= from) && (!to || d <= to);
  function windowFor(unit, date) {
    if (unit === 'week') {
      const start = shift(date, -new Date(date).getUTCDay());
      return [start, shift(start, 6)];
    }
    const [y, m] = date.split('-').map(Number);
    return [date.slice(0, 7) + '-01', new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
  }
  function band(age) {
    if (!Number.isFinite(age) || age < 0 || age > 120) return '연령 미상';
    return labels[age < 18 ? 0 : age < 30 ? 1 : Math.min(6, Math.floor(age / 10) - 1)];
  }
  function summarize(rows, { start, end, scope = 'new', room = '', recent = false, expanded = false }) {
    const cutoff = recent && end ? shift(end, -7) : end;
    const cap = expanded ? 8 : 5;
    const people = new Map();
    const match = k => scope === '90' ? k === '90'
      : k === 'new' || k === 'first' || (scope === 'all' && k === '90');
    // Establish the first qualifying visit before filtering the room. Ties use file order.
    for (const r of rows) {
      if (!r.id || !match(r.kind) || !inside(r.date, start, cutoff)) continue;
      const first = people.get(r.id);
      if (!first || r.date < first.date) {
        people.set(r.id, { date: r.date, room: r.room, band: band(r.age), days: new Set() });
      }
    }
    for (const r of rows) {
      const first = people.get(r.id);
      if (first && inside(r.date, first.date, end)) first.days.add(r.date);
    }
    const result = [...labels, '전체'].map(label => ({
      label, people: 0, visits: 0, counts: Array(cap).fill(0)
    }));
    for (const first of people.values()) {
      if (room && first.room !== room) continue;
      for (const group of [result[labels.indexOf(first.band)], result.at(-1)]) {
        group.people++;
        group.visits += first.days.size;
        group.counts[Math.min(cap, first.days.size) - 1]++;
      }
    }
    return result.filter(g => g.label !== '연령 미상' || g.people);
  }

  const average = row => row.people ? (row.visits / row.people).toFixed(2) : '—';
  const pct = (n, total) => total ? (100 * n / total).toFixed(1) + '%' : '—';
  const cols = cap => [...Array.from({length: cap}, (_, i) => (i + 1) + (i + 1 === cap ? '회 이상' : '회')), '1·2회 합산'];
  const counts = row => [...row.counts, row.counts[0] + row.counts[1]];
  function distribution(result) {
    const headers = ['연령대', '환자수 (명)', '총 내원 (회)', ...cols(result[0].counts.length), '1인당 평균 (회)'];
    return '<div class="table-scroll"><table class="age-distribution"><thead><tr>' +
      headers.map(h => '<th scope="col">' + h + '</th>').join('') + '</tr></thead><tbody>' +
      result.map(r => '<tr><th scope="row">' + r.label + '</th><td>' + nfmt(r.people) +
        '</td><td>' + nfmt(r.visits) + '</td>' + counts(r).map(n =>
          '<td>' + pct(n, r.people) + '<small>' + nfmt(n) + '명</small></td>').join('') +
        '<td>' + average(r) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function exportRows(result) {
    const header = ['연령대', '환자수 (명)', '총 내원 (회)'];
    for (const h of cols(result[0].counts.length)) header.push(h + ' (명)', h + ' (%)');
    return [[...header, '1인당 평균 (회)'], ...result.map(r => [
      r.label, r.people, r.visits,
      ...counts(r).flatMap(n => [n, r.people ? +(100 * n / r.people).toFixed(1) : null]),
      r.people ? +average(r) : null
    ])];
  }
  const options = list => list.map(([v, label]) =>
    '<option value="' + escape(v) + '">' + escape(label) + '</option>').join('');
  const roomOptions = rooms => options([['', '전체 진료실'], ...rooms.map(r => [r, r])]);
  function mount(el, o) {
    const dates = [...new Set(o.rows.map(r => r.date).filter(Boolean))].sort();
    if (!dates.length) {
      el.textContent = '내원 날짜가 확인되는 자료를 불러오세요.';
      return;
    }
    const start = o.start || dates[0], end = o.end || dates.at(-1);
    const last = o.date || dates.at(-1);
    const unknown = o.rows.some(r => r.kind === 'first');
    const note = [
      unknown ? '구분이 없는 초진은 신환에 포함했습니다. 해당 기록의 신환과 90초진은 구분할 수 없습니다.' : '',
      o.hasVisits === false ? '내원 파일이 없어 확인된 초진일만 집계합니다. 재내원 실적은 내원 파일을 추가해 확인하세요.' : '',
      o.rows.some(r => !r.date) ? '날짜를 확인할 수 없는 내원은 제외했습니다.' : ''
    ].filter(Boolean).join(' ');
    el.innerHTML = [
      '<div class="age-controls"><div class="tools age-tools"><label>조회 단위<select data-age="unit"><option value="range">기간별</option>',
      '<option value="week">주간 (일~토)</option><option value="month">월간</option></select></label>',
      '<div data-age="span"></div>',
      '<label>초진 포함 기준<select data-age="scope"><option value="new">신환(초진)만</option>',
      '<option value="all">신환 + 90초진</option><option value="90">90초진만</option></select></label>',
      '<label>초진 진료실<select data-age="room">' + roomOptions(o.rooms) + '</select></label>',
      '<button type="button" class="primary" data-age="export">엑셀 다운로드</button></div>',
      '<div class="tools age-options"><label><input type="checkbox" data-age="expanded"> 1~8회 상세보기</label>',
      '<label><input type="checkbox" data-age="recent"> 종료일 7일 전 초진까지만</label></div></div>',
      note ? '<p class="age-note">' + note + '</p>' : '',
      '<div data-age="table" aria-live="polite"></div>',
      '<details class="age-method"><summary>집계 기준</summary>',
      '<p>선택 기간의 첫 초진일을 포함해 종료일까지 같은 차트의 내원 날짜를 셉니다. 같은 날 여러 진료실을 방문해도 한 번만 셉니다.</p>',
      '<p>연령과 진료실은 해당 초진을 기준으로 합니다. 같은 날 여러 초진이 있으면 첫 기록에 배정하며, 이후에는 다른 진료실 내원도 포함합니다.</p>',
      '<p>각 비율은 해당 연령대 초진 환자 중 해당 횟수만큼 방문한 사람의 비중입니다. 1·2회 합산은 한 번 또는 두 번 내원한 환자수입니다.</p></details>'
    ].join('');
    const get = key => el.querySelector('[data-age="' + key + '"]');
    get('unit').value = o.unit || 'range';
    function choosePeriod() {
      const unit = get('unit').value;
      if (unit === 'range') {
        const dateField = (label, key, value) => '<label>' + label + '<input type="date" data-age="' + key +
          '" min="' + escape(start) + '" max="' + escape(end) + '" value="' + escape(value) + '"></label>';
        get('span').innerHTML = dateField('시작일', 'start', start) + dateField('종료일', 'end', end);
      } else {
        const windows = new Map(dates.map(d => windowFor(unit, d)));
        get('span').innerHTML = '<label>조회 기간<select data-age="period">' +
          options([...windows].reverse().map(([a,b]) => [a, unit === 'month' ? a.slice(0,7) : a + ' ~ ' + b])) +
          '</select></label>';
        const [d] = windowFor(unit, last);
        if (windows.has(d)) get('period').value = d;
      }
    }
    function refresh() {
      const unit = get('unit').value;
      let [a, b] = unit === 'range' ? [get('start').value, get('end').value] : windowFor(unit, get('period').value);
      if (!a || !b || a > b || (unit === 'range' && (a < start || b > end))) {
        get('table').textContent = '조회 가능 기간 ' + start + ' ~ ' + end + ' 안에서 시작일과 종료일을 확인하세요.';
        get('export').disabled = true;
        return;
      }
      // A partial week/month can never include a visit outside the applied filter.
      if (o.start && a < o.start) a = o.start;
      if (o.end && b > o.end) b = o.end;
      const recent = get('recent').checked;
      const result = summarize(o.rows, { start: a, end: b, recent, room: get('room').value,
        scope: get('scope').value, expanded: get('expanded').checked });
      const total = result.at(-1);
      const caption = '초진일 ' + a + ' ~ ' + (recent ? shift(b, -7) : b) + ' · 내원 집계 종료 ' + b;
      const title = recent && shift(b,-7) < a ? '7일 관찰 기간을 확보한 초진이 없습니다.' : caption;
      get('table').innerHTML = '<p class="age-summary">초진 환자 ' + nfmt(total.people) + '명 · 총 내원 ' +
        nfmt(total.visits) + '회 · 1인당 평균 ' + average(total) + (total.people ? '회' : '') + '</p>' +
        '<p class="muted">' + escape(title) + '</p>' + distribution(result);
      get('export').disabled = !total.people;
      get('export').onclick = () => o.download('신환_연령별_내원_' + a + '_' + b + '.xlsx', [
        {name:'신환 연령별 내원', rows:exportRows(result)},
        {name:'집계 기준', rows:[[caption], ['기준', get('scope').selectedOptions[0].textContent],
          ['초진 진료실', get('room').value || '전체 진료실'], ['안내', note]]}
      ]);
    }
    choosePeriod();
    el.querySelector('.age-controls').onchange = e => {
      if (e.target === get('unit')) choosePeriod();
      refresh();
    };
    refresh();
  }

  const shotLabels = cols(8).slice(0, 8);
  const valid = v => Number.isFinite(v);
  const num = v => valid(v) ? nfmt(v) : '—';
  const rate = v => valid(v) ? v.toFixed(1) + '%' : '—';
  const avg = v => valid(v) ? v.toFixed(2) + '회' : '—';
  const shotRate = r => r.initial && valid(r.initialShots) ? 100 * r.initialShots / r.initial : null;
  function metrics(r, hasShots, hasVisits) {
    return [num(r.people), num(r.initial), ...(hasShots ? [num(r.initialShots), rate(shotRate(r)),
      hasVisits ? rate(r.shotRevisitRate) : '—', avg(r.avgShots), hasVisits ? avg(r.avgShotVisits) : '—'] : [])];
  }
  const headers = ['총환자', '초진', '초진 주사', '초진 주사처방률', '주사 후 재진율', '평균 주사', '주사군 평균 내원'];

  function compactTable(title, rows, key, shots, visits) {
    const labels = shots ? headers : headers.slice(0, 2);
    return '<div class="table-scroll"><table><thead><tr><th scope="col">' + title +
      '</th>' + labels.map(h => '<th scope="col">' + h + '</th>').join('') +
      '</tr></thead><tbody>' + rows.map(r => '<tr><th scope="row">' + escape(r[key]) + '</th>' +
        metrics(r, shots, visits).map(m => '<td>' + m + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }
  function barRows(items, dual = false) {
    const max = Math.max(1, ...items.map(i => i.count || 0));
    const bar = (v) => '<i style="width:' + (valid(v) ? (100 * v / max).toFixed(3) : 0) + '%"></i>';
    return '<div class="age-bars">' + items.map(i => '<div><span>' + escape(i.label) + '</span>' +
      '<div aria-hidden="true">' + bar(i.count) + (dual ? bar(i.sub) : '') + '</div><b>' +
      num(i.count) + (dual ? ' / ' + num(i.sub) : '') + '명</b><span>' + i.share + '</span></div>').join('') + '</div>';
  }
  function scatter(rows) {
    const points = rows.filter(r => r.initial && valid(shotRate(r)));
    if (!points.length) return '<p class="muted">초진 기록이 없습니다.</p>';
    const max = Math.max(1, ...points.map(r => r.initial));
    const x = n => Math.round(44 + 394 * n / max);
    const y = n => Math.round(170 - n * 1.5);
    const colors = ['#14594c', '#117aa5', '#ad6311', '#774caa', '#c84954', '#008577', '#667f16', '#546276'];
    const title = r => r.band + ' · ' + num(r.initial) + '명 · ' + rate(shotRate(r));
    return '<svg class="age-plot" role="img" aria-label="가로축 초진 환자수, 세로축 초진 주사처방률" viewBox="0 0 470 210">' +
      [0, 25, 50, 75, 100].map(v => '<path d="M44 ' + y(v) + 'H438" stroke="currentColor" opacity=".16"/>' +
        '<text x="36" y="' + (y(v)+4) + '" text-anchor="end">' + v + '%</text>').join('') +
      '<text x="44" y="195">0명</text><text x="240" y="195" text-anchor="middle">초진 환자수</text>' +
      '<text x="438" y="195" text-anchor="end">' + nfmt(max) + '명</text>' +
      points.map((r, i) => '<circle cx="' + x(r.initial) + '" cy="' + y(shotRate(r)) +
        '" r="6" stroke="white" fill="' + colors[i % colors.length] + '"><title>' + escape(title(r)) + '</title></circle>').join('') +
      '</svg><div class="age-legend">' + points.map((r, i) =>
        '<span><i style="background:' + colors[i % colors.length] + '"></i>' + escape(title(r)) + '</span>').join('') + '</div>';
  }
  function heatMap(rows) {
    return '<div class="table-scroll"><table class="age-heat"><thead><tr><th>연령대</th>' +
      shotLabels.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr><th scope="row">' + escape(r.band) + '</th>' +
        shotLabels.map((_, i) => {
          const n = r.shotDistribution?.[i];
          if (!r.initialShots || !valid(n)) return '<td>—</td>';
          const share = n / r.initialShots;
          return '<td style="background-color:rgba(11,155,114,' + (share * .32).toFixed(3) +
            ')">' + pct(n, r.initialShots) + '<small>' + num(n) + '명</small></td>';
        }).join('') + '</tr>').join('') + '</tbody></table></div>';
  }
  function peak(rows, get, format) {
    const pairs = rows.filter(r => r.initial && valid(get(r)));
    if (!pairs.length) return '—';
    const max = Math.max(...pairs.map(get));
    return pairs.filter(r => get(r) === max).map(r => escape(r.band)).join(' · ') + ' (' + format(max) + ')';
  }

  function visual(el, o, showGraph) {
    const shots = o.hasShots !== false, visits = o.hasVisits !== false;
    el.innerHTML = '<div class="tools age-tools"><label>진료실<select>' + roomOptions(o.rooms) + '</select></label>' +
      '<span class="muted">주사 횟수와 평균은 초진 당일 주사 환자 기준입니다.</span></div>' +
      ((!shots || !visits) ? '<p class="age-note">' +
        (!shots ? '주사 파일이 없어 주사 지표를 표시하지 않습니다. ' : '') +
        (!visits ? '내원 파일이 없어 초진일 기준 인원만 확인할 수 있습니다.' : '') + '</p>' : '') +
      '<div class="age-report"></div>';
    const room = el.querySelector('select'), target = el.querySelector('.age-report');
    function draw() {
      const stats = o.ageStats.filter(r => r.room === (room.value || '전체'));
      const all = stats.find(r => r.band === '전체');
      const bands = stats.filter(r => r.band !== '전체');
      if (!all || !bands.length) {
        target.textContent = '분석할 연령대별 자료가 없습니다.';
        return;
      }
      const cards = metrics(all, shots, visits).map((value, i) =>
        '<div><span>' + headers[i] + '</span><b>' + value + '</b></div>').join('');
      const panel = (title, html, wide = false) => '<section class="age-panel' + (wide ? ' age-wide' : '') +
        '"><h3>' + title + '</h3>' + html + '</section>';
      const distribution = barRows(bands.map(r => ({
        label:r.band, count:r.people, share:pct(r.people, all.people)
      })));
      const relation = barRows(bands.map(r => ({
        label:r.band, count:r.initial, sub:r.initialShots, share:rate(shotRate(r))
      })), true);
      const summary = '<p>초진 환자가 가장 많은 연령대<br><strong>' +
        peak(bands, r => r.initial, n => nfmt(n) + '명') + '</strong></p>' +
        (shots ? '<p>초진 주사처방률이 가장 높은 연령대<br><strong>' +
          peak(bands, shotRate, rate) + '</strong></p>' : '');
      target.innerHTML = [
        '<div class="age-numbers age-wide">' + cards + '</div>',
        panel('연령대별 환자 분포', distribution),
        shots && panel('초진 환자 / 초진 주사 · 처방률', relation),
        shots && showGraph && panel('초진 규모와 주사처방률', scatter(bands)),
        shots && panel('주사 횟수 분포', barRows(shotLabels.map((label, i) => {
          const count = all.shotDistribution?.[i];
          return {label, count, share:valid(count) ? pct(count, all.initialShots) : '—'};
        }))),
        (!showGraph || !shots) && panel('요약', summary),
        shots && panel('연령대별 주사 횟수 비율', heatMap([...bands, all]), true),
        !showGraph && panel('연령대별 핵심 지표', compactTable('연령대', [...bands, all], 'band', shots, visits), true),
        panel('진료실별 핵심 지표', compactTable('진료실', o.ageStats.filter(r => r.band === '전체'), 'room', shots, visits), true),
        showGraph && shots && panel('요약', summary, true)
      ].filter(Boolean).join('');
    }
    room.onchange = draw;
    draw();
  }

  globalThis.ClinicAge = {
    mount, chart:(el, o) => visual(el, o, true), overview:(el, o) => visual(el, o, false),
    summarize, windowFor, exportRows
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ClinicAge;
})();
