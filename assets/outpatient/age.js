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
    return '<div class="age-scroll"><table><thead><tr><th scope="col">' + title +
      '</th>' + labels.map(h => '<th scope="col">' + h + '</th>').join('') +
      '</tr></thead><tbody>' + rows.map(r => '<tr><th scope="row">' + escape(r[key]) + '</th>' +
        metrics(r, shots, visits).map(m => '<td>' + m + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }
  const palette = ['#20c8ac','#4675ee','#8559ef','#fa806b','#f3b645','#1198c8','#c84b8c','#637788'];
  const tint = i => palette[i % palette.length];
  const info = (label, key) => ' tabindex="0" aria-label="' + escape(label) + '" data-age-value="' + escape(label) +
    '"' + (key == null ? '' : ' data-age-key="' + key + '"');
  const readout = text => '<p class="age-detail">' + escape(text) + '</p>';
  const label = (x,y,v,anchor='middle') =>
    '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + escape(v) + '</text>';
  const line = (x,y,end) => '<path class="age-gridline" d="M' + x + ' ' + y + 'H' + end + '"/>';
  const point = (x,y,color,radius=5) => '<circle cx="' + x + '" cy="' + y + '" r="' + radius +
    '" fill="' + color + '" stroke="white" stroke-width="2"/>';
  const shotInfo = r => r.band + ' · 초진 ' + num(r.initial) + '명 중 당일 주사 ' +
    num(r.initialShots) + '명 · ' + (r.initial ? rate(shotRate(r)) : '처방률 산출 불가');

  // When a chart appears in two age bands, size the arcs by the sum of band
  // counts. Do not present the duplicated denominator as distinct patients.
  function donut(bands, total) {
    const sum = bands.reduce((n, r) => n + r.people, 0);
    const description = r => r.band + ' · ' + num(sum) + '명 중 ' + num(r.people) + '명 · ' + pct(r.people,sum);
    const lead = bands.reduce((a,b) => b.people > a.people ? b : a);
    let offset = 0;
    const arcs = bands.map((r,i) => {
      if (!r.people) return '';
      const width = 100 * r.people / sum;
      const arc = '<circle class="age-arc" cx="100" cy="100" r="81" pathLength="100" fill="none" stroke="' +
        tint(i) + '" stroke-width="24" stroke-dasharray="' + width + ' ' + (100 - width) +
        '" stroke-dashoffset="' + (-offset) + '" data-age-key="' + i + '" data-age-value="' + escape(description(r)) + '"/>';
      offset += width;
      return arc;
    }).join('');
    return '<div class="age-mix"><div class="age-ring"><svg viewBox="0 0 200 200" aria-hidden="true">' +
      '<circle cx="100" cy="100" r="81" stroke="#eef2f5" stroke-width="24" fill="none"/>' +
      '<g transform="rotate(-90 100 100)">' + arcs + '</g></svg><div><span>' +
      (sum === total ? '총환자' : '연령대 합계') + '</span><b>' + num(sum) + '</b>명</div></div>' +
      '<div class="age-breakdown">' + bands.map((r,i) =>
        '<div' + info(description(r),i) + '><i style="background:' + tint(i) + '"></i><span>' +
        escape(r.band) + '</span><b>' + num(r.people) + '명</b><span>' + pct(r.people,sum) + '</span></div>'
      ).join('') + '</div></div>' + readout(sum ? description(lead) : '집계된 환자가 없습니다.') +
      (sum !== total ? '<p class="age-caption">여러 연령대에 포함된 환자가 있어 구성비는 연령대별 인원 합계를 기준으로 계산했습니다.</p>' : '');
  }

  function comparison(rows) {
    const max = Math.max(1, ...rows.map(r => r.initial));
    const step = Math.ceil(max / 4);
    const ceiling = step * 4;
    const width = 492 / rows.length;
    const bars = [], markers = [];
    let path = '', connected = false;
    rows.forEach((r,i) => {
      const x = 60 + width * (i + .5);
      const h1 = 180 * r.initial / ceiling, h2 = 180 * r.initialShots / ceiling;
      const ratio = shotRate(r);
      if (valid(ratio)) {
        const y = 208 - ratio * 1.8;
        path += (connected ? 'L' : 'M') + x + ' ' + y;
        markers.push(point(x,y,'#8559ef',6));
      }
      connected = valid(ratio);
      bars.push('<g class="age-pair" role="img"' + info(shotInfo(r)) + '>' +
        '<rect x="' + (x - width/2) + '" y="12" width="' + width + '" height="224" rx="8" class="age-hit"/>' +
        '<rect x="' + (x-17) + '" y="' + (208-h1) + '" height="' + h1 + '" width="15" rx="4" fill="#4675ee"/>' +
        '<rect x="' + (x+2) + '" y="' + (208-h2) + '" height="' + h2 + '" width="15" rx="4" fill="#20c8ac"/>' +
        label(x,231,r.band.replace('70세 이상','70+').replace('연령 미상','미상')) + '</g>');
    });
    const top = rows.reduce((a,b) => b.initial > a.initial ? b : a);
    return '<div class="age-key"><span>초진 환자</span><span>당일 주사</span><span>주사처방률</span></div>' +
      '<div class="age-viewport"><svg class="age-combo" role="group" aria-label="연령대별 초진과 주사 인원 및 처방률" viewBox="0 0 610 244">' +
      [0,1,2,3,4].map(i => line(60,208-i*45,552) + label(53,213-i*45,num(i*step),'end') +
        label(561,213-i*45,i*25+'%','start')).join('') + bars.join('') +
      '<g pointer-events="none"><path fill="none" stroke="#8559ef" stroke-width="3" stroke-linecap="round" d="' +
      path + '"/>' + markers.join('') + '</g></svg></div>' + readout(shotInfo(top));
  }

  function scatter(rows) {
    const points = rows.filter(r => valid(shotRate(r)));
    if (!points.length) return '<p class="age-caption">초진 기록이 없습니다.</p>';
    const max = Math.max(1, ...points.map(r => r.initial));
    const x = n => Math.round(56 + 400 * n / max);
    const y = n => Math.round(180 - n * 1.55);
    return '<svg class="age-plot" role="group" aria-label="가로축 초진 환자수, 세로축 초진 주사처방률" viewBox="0 0 490 220">' +
      [0,25,50,75,100].map(v => line(56,y(v),456) + label(46,y(v)+5,v+'%','end')).join('') +
      label(56,207,'0명','start') + label(256,207,'초진 환자수') + label(456,207,num(max)+'명','end') +
      points.map((r,i) => '<g class="age-dot" role="img"' + info(shotInfo(r), i) + '>' +
        point(x(r.initial),y(shotRate(r)),tint(rows.indexOf(r)),10) +
        label(x(r.initial),y(shotRate(r))+4,i+1) + '</g>').join('') +
      '</svg><div class="age-legend">' + points.map((r,i) =>
        '<div' + info(shotInfo(r),i) + '><i style="background:' + tint(rows.indexOf(r)) + '">' + (i+1) +
        '</i>' + escape(r.band) + ' · ' + num(r.initial) + '명 · ' + rate(shotRate(r)) + '</div>').join('') +
      '</div>' + readout(shotInfo(points[0]));
  }

  function frequency(all) {
    const count = i => all.shotDistribution?.[i];
    const detail = i => shotLabels[i] + ' 주사 · 초진 주사 환자 ' + num(all.initialShots) +
      '명 중 ' + num(count(i)) + '명';
    const rows = shotLabels.map((caption,i) => {
      const n = count(i);
      const ratio = all.initialShots && valid(n) ? 100 * n / all.initialShots : null;
      return '<div' + info(detail(i) + ' · ' + rate(ratio)) + '><span>' + caption +
        '</span><div class="age-track" aria-hidden="true"><i style="width:' + (ratio || 0) +
        '%"></i></div><b>' + num(n) + '명</b><span>' + rate(ratio) + '</span></div>';
    });
    return '<div class="age-freq">' + rows.join('') + '</div>' +
      readout(all.initialShots ? detail(0) : '초진 당일 주사 환자가 없습니다.');
  }

  function heatMap(rows) {
    const heat = ['#f5f7fb','#e2f6f4','#bcece6','#75dccc','#1f729d','#435bc8','#5535a7'];
    const caption = '각 연령대의 초진 주사 환자 중 해당 횟수만큼 주사한 환자 비율입니다.';
    return '<div class="age-scale" aria-hidden="true">0%' + heat.map(c => '<i style="background:' + c + '"></i>').join('') +
      '100%</div><div class="age-scroll"><table class="age-heat"><thead><tr><th scope="col">연령대</th>' +
      shotLabels.map(h => '<th scope="col">' + h + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr><th scope="row">' + escape(r.band) + '</th>' +
        shotLabels.map((h, i) => {
          const n = r.shotDistribution?.[i];
          if (!r.initialShots || !valid(n)) return '<td>—</td>';
          const level = Math.min(6, Math.ceil(6 * n / r.initialShots));
          const ratio = pct(n,r.initialShots);
          const tip = r.band + ' · ' + h + ' 주사 · ' + num(r.initialShots) + '명 중 ' + num(n) + '명 · ' + ratio;
          return '<td><div' + info(tip) + ' style="background:' + heat[level] + ';color:' +
            (level >= 4 ? '#fff' : '#123c48') + '">' + ratio + '<small>' + num(n) + '명</small></div></td>';
        }).join('') + '</tr>').join('') + '</tbody></table></div>' + readout(caption);
  }
  function peak(rows, get, format) {
    const pairs = rows.filter(r => r.initial && valid(get(r)));
    if (!pairs.length) return '—';
    const max = Math.max(...pairs.map(get));
    return pairs.filter(r => get(r) === max).map(r => escape(r.band)).join(' · ') + ' (' + format(max) + ')';
  }

  function visual(el, o, showGraph) {
    const shots = o.hasShots !== false, visits = o.hasVisits !== false;
    el.innerHTML = '<div class="age-viz-tools"><label>진료실<select>' + roomOptions(o.rooms) + '</select></label>' +
      '<span>주사 횟수와 평균은 초진 당일 주사 환자 기준입니다.</span></div>' +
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
        '<div><span>' + headers[i] + '</span><b>' + value +
        (i < 3 && value !== '—' ? '<small>명</small>' : '') + '</b></div>').join('');
      const panel = (title, html, wide = false) => '<section class="age-panel' + (wide ? ' age-wide' : '') +
        '"><h3>' + title + '</h3>' + html + '</section>';
      const summary = '<div class="age-points age-wide"><div><span>초진 환자 최다</span><b>' +
        peak(bands,r => r.initial,n => nfmt(n) + '명') + '</b></div>' +
        (shots ? '<div><span>초진 주사처방률 최고</span><b>' +
          peak(bands,shotRate,rate) + '</b></div>' : '') + '</div>';
      target.innerHTML = [
        '<div class="age-numbers age-wide">' + cards + '</div>',
        !showGraph && summary,
        panel('연령대별 환자 분포', donut(bands,all.people), !shots),
        shots && panel('초진 환자와 주사처방률', comparison(bands)),
        shots && showGraph && panel('초진 규모와 주사처방률', scatter(bands)),
        shots && panel('주사 횟수 분포', frequency(all), !showGraph),
        showGraph && summary,
        shots && panel('연령대별 주사 횟수 비율', heatMap([...bands, all]), true),
        !showGraph && panel('연령대별 핵심 지표', compactTable('연령대', [...bands, all], 'band', shots, visits), true),
        panel('진료실별 핵심 지표', compactTable('진료실', o.ageStats.filter(r => r.band === '전체'), 'room', shots, visits), true)
      ].filter(Boolean).join('');
    }
    // Keep tooltips inside the card. Keyboard, pointer and touch use the same values.
    function inspect(e) {
      const item = e.target.closest('[data-age-value]');
      if (!item) return;
      const panel = item.closest('.age-panel');
      const text = panel.querySelector('.age-detail');
      if (text.textContent !== item.dataset.ageValue) text.textContent = item.dataset.ageValue;
      if (item.hasAttribute('data-age-key')) {
        for (const other of panel.querySelectorAll('[data-age-key]')) {
          const same = item.dataset.ageKey === other.dataset.ageKey;
          other.classList.toggle('age-active', same);
          if (e.type !== 'focusin' && item !== other && same && other.matches('.age-dot') && other.nextElementSibling) {
            // Coincident points stay visible when their legend entry is selected.
            other.parentNode.append(other);
          }
        }
      }
    }
    for (const event of ['focusin','pointerover','click']) target.addEventListener?.(event,inspect);
    room.onchange = draw;
    draw();
  }

  globalThis.ClinicAge = {
    mount, chart:(el, o) => visual(el, o, true), overview:(el, o) => visual(el, o, false),
    summarize, windowFor, exportRows
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ClinicAge;
})();
