/* Weekly comparison shared by the two outpatient calculators. */
(() => {
  'use strict';

  const dash = '—';
  const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
  const ageBands = ['1~19세', '20~29세', '30~39세', '40~49세', '50~59세', '60~69세', '70+세'];
  const iso = date => date.toISOString().slice(0, 10);
  const latest = rows => rows.reduce((last, r) => r.date > last ? r.date : last, '');

  function periodsFor(anchor, month) {
    // The input is a calendar date. UTC arithmetic avoids local midnight/DST shifts.
    const date = new Date(anchor + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - date.getUTCDay() - 21);
    const day = offset => iso(new Date(date.getTime() + offset * 86400000));
    const weeks = [0, 7, 14, 21].map(i => {
      const from = day(i), to = day(i + 6);
      return { key: from, label: from.slice(5) + ' ~ ' + to.slice(5), from, to };
    });
    const last = new Date(month + '-01T00:00:00Z');
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    return [
      { key: 'month:' + month, label: month, from: month + '-01', to: iso(last) },
      { key: 'total', label: '최근 4주', from: day(0), to: day(27) },
      ...weeks
    ];
  }

  function counter() {
    return { days: new Set(), new: 0, '90': 0, first: 0, return: 0, other: 0, initial: 0,
      initialShots: 0, returnShots: 0, carm: 0, otherShots: 0,
      initialAge: Array(8).fill(0), returnAge: Array(8).fill(0) };
  }

  function count(c, row) {
    const initial = row.kind !== 'return' && row.kind !== 'other';
    c.days.add(row.date);
    c[row.kind]++;
    if (initial) c.initial++;
    if (row.shot) {
      if(row.kind!=='other') c[initial ? 'initialShots' : 'returnShots']++;
      c[row.carm ? 'carm' : 'otherShots']++;
    }
    if(row.kind==='other') return;
    const age = row.age;
    const band = !(age >= 1) ? 7 : age < 20 ? 0 : Math.min(6, Math.floor(age / 10) - 1);
    c[initial ? 'initialAge' : 'returnAge'][band]++;
  }

  function recent(weeks, ratio) {
    const values = weeks.filter(Number.isFinite);
    if (!values.length) return null;
    const sum = values.reduce((a, b) => a + b, 0);
    return ratio ? Math.round(100 * sum / values.length) / 100 : sum;
  }

  function report(options, anchor, month, read = () => null) {
    const { rows, rooms, mode, hasVisits, hasShots, hasCarm } = options;
    const periods = periodsFor(anchor, month);
    const all = periods.map(counter);
    const byRoom = new Map(rooms.map(room => [room, periods.map(counter)]));
    const visits = mode === 'bit' || hasVisits;
    const shots = hasShots ?? (mode === 'bit');
    let unknownKind = false, knownKind = false, otherAges = false;
    for (const row of rows) {
      if (!row.date) continue;
      if (row.kind === 'first') unknownKind = true;
      if (row.kind === 'new' || row.kind === '90') knownKind = true;
      if (!(row.age >= 1)) otherAges = true;
      const room = byRoom.get(row.room);
      periods.forEach(({ from, to }, i) => {
        if (row.date < from || row.date > to) return;
        count(all[i], row);
        if (room) count(room[i], row);
      });
    }

    const lines = [];
    const group = section => lines.push({ section });
    const auto = (label, data, field, show = true) => {
      const get = typeof field === 'function' ? field : c => c[field];
      lines.push({ label, values: data.map(c => show ? get(c) : null) });
    };
    const manual = (label, key, ratio = false) => {
      const values = periods.map(p => p.key === 'total' ? null : read(key, p.key));
      values[1] = recent(values.slice(2), ratio);
      lines.push({ label, key, values, ratio });
    };
    const injection = data => {
      auto('C-ARM 건수 (arthro 제외)', data, 'carm', !!(shots && hasCarm));
      auto('sono & blind block 건수', data, 'otherShots', !!(shots && hasCarm));
      auto('초진환자 주사수', data, 'initialShots', !!shots);
    };

    auto('진료일수', all, c => c.days.size);
    group('1번 시트 · 매출 및 환자수');
    manual('총 진료비', 'cost');
    auto('신환수', all, 'new', !unknownKind || knownKind);
    auto('90초진수', all, '90', !unknownKind || knownKind);
    if (unknownKind) auto('초진 (구분 미제공)', all, 'first');
    auto('재진수', all, 'return', !!visits);
    if(all.some(c=>c.other)) auto('진찰료 미산정',all,'other');
    manual('물리치료 내원수', 'pt');
    const bands = otherAges ? [...ageBands, '0세·연령 미상'] : ageBands;
    for (const kind of ['초진', '재진']) {
      group('2번 시트 · ' + kind + ' 연령별 환자수');
      const initial = kind === '초진';
      bands.forEach((band, i) => auto(kind + ' ' + band, all,
        c => c[initial ? 'initialAge' : 'returnAge'][i], initial || !!visits));
    }
    ['도수', '충격파'].forEach((type, i) => {
      group((3 + i) + '번 시트 · ' + type + '치료');
      ['매출', '신환수', '신환 예약수', '재진수', '재진 예약수', '상담수', '상담 등록수', '예약 내원율']
        .forEach((field, j) => manual(type + ' ' + field, 'therapy' + i + '.' + j, j === 7));
    });
    group('5번 시트 · 주사치료');
    injection(all);
    manual('초진 주사 경과 예약수', 'firstFollow');
    manual('초진 주사 치료 예약수', 'firstTreatment');
    auto('재진환자 주사수', all, 'returnShots', !!(visits && shots));
    manual('재진 주사 경과 예약수', 'repeatFollow');
    manual('재진 주사 치료 예약수', 'repeatTreatment');
    manual('총 주사 경과 내원율', 'followRate', true);
    manual('총 주사 치료 내원율', 'treatmentRate', true);
    // A date filter may remove the first room. Use its original index for saved totals.
    const roomIndex = new Map((options.allRooms || rooms).map((room, i) => [room, i]));
    rooms.forEach((room, index) => {
      const i = roomIndex.get(room) ?? index;
      const data = byRoom.get(room);
      group('6번 시트 · 진료실별 · ' + room);
      auto('실 진료일수', data, c => c.days.size);
      auto(unknownKind ? '초진수 (구분 미제공 포함)' : '초진수 (신환+90초진)', data, 'initial');
      auto('재진 환자수', data, 'return', !!visits);
      injection(data);
      manual('도수 총 건수', 'room' + i + '.dosu');
      manual('충격파 총 건수', 'room' + i + '.eswt');
      manual('충격파 신환 건수', 'room' + i + '.newEswt');
    });
    return { periods, lines };
  }

  function matrix({ periods, lines }, hideMonth = false) {
    const start = hideMonth ? 1 : 0;
    return [
      ['항목', ...periods.slice(start).map(p => p.key === 'total' || p.key.startsWith('month:')
        ? p.label : p.from + ' ~ ' + p.to)],
      ...lines.map(line => line.section ? [line.section] :
        [line.label + (line.ratio ? ' (%)' : ''), ...line.values.slice(start)])
    ];
  }

  function parseNumber(input) {
    const s = String(input ?? '').trim();
    if (!s) return null;
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) return NaN;
    const n = Number(s.replaceAll(',', ''));
    return n <= Number.MAX_SAFE_INTEGER ? n : NaN;
  }

  // Persist only entered counts, amounts and rates. Never serialise source rows or room names.
  function manualStore(key, onBlocked) {
    const cache = new Map();
    let available = !!key;
    function access(fn) {
      if (!available) return;
      try { return fn(globalThis.localStorage); }
      catch { available = false; onBlocked(); }
    }
    const path = (metric, period) => ['clinic.week.v1', key, metric, period].join('/');
    return {
      read(metric, period) {
        const id = path(metric, period);
        if (!cache.has(id)) {
          const value = parseNumber(access(store => store.getItem(id)));
          cache.set(id, Number.isFinite(value) ? value : null);
        }
        return cache.get(id);
      },
      write(metric, period, value) {
        const id = path(metric, period);
        cache.set(id, value);
        access(store => value == null ? store.removeItem(id) : store.setItem(id, String(value)));
      }
    };
  }

  function mount(container, options) {
    const last = latest(options.rows);
    if (!last) {
      container.textContent = '조회 기간에 날짜를 확인할 수 있는 내원 기록이 없습니다.';
      return;
    }
    container.innerHTML = `
      <div class="tools">
        <label>기준 주 <input type="date" required min="1000-01-01" max="9999-12-31" data-anchor></label>
        <label>비교 월 <input type="month" required min="1000-01" max="9999-12" pattern="[0-9]{4}-(0[1-9]|1[0-2])" data-month></label>
        <button type="button" data-toggle aria-pressed="false">월별 열 숨기기</button>
        <button type="button" data-age>신환 연령별 내원</button>
        <button type="button" class="primary" data-excel>엑셀 다운로드</button>
      </div>
      <p class="muted" data-range></p>
      <p class="muted">날짜가 있는 내원 기록만 집계합니다. 조회 기간 밖은 포함하지 않으며, 자료가 없는 주사 구분은 —로 표시합니다. 입력 칸의 월·주 값은 별도입니다. 최근 4주는 빈칸을 제외한 합계이며 내원율은 입력한 주의 평균입니다.</p>
      <p class="muted" role="status" data-save></p>
      <div class="table-scroll" role="region" aria-label="주간 통계 비교" tabindex="0">
        <table aria-label="주간 통계 데이터"><thead></thead><tbody></tbody></table>
      </div>`;
    const get = selector => container.querySelector(selector);
    const date = get('[data-anchor]'), month = get('[data-month]');
    const toggle = get('[data-toggle]'), save = get('[data-save]');
    const body = get('tbody'), head = get('thead');
    const key = options.storageKey ? options.mode + '/' + options.storageKey : '';
    const blocked = () => { save.textContent = '직접 입력값을 저장할 수 없어 이 창이 열린 동안만 유지합니다.'; };
    save.textContent = '직접 입력한 숫자만 이 브라우저에 저장됩니다. 입력값을 지우면 저장한 값도 삭제됩니다.';
    if (!key) blocked();
    const store = manualStore(key, blocked);
    date.value = last;
    month.value = last.slice(0, 7);
    let hide = false, current;

    function cell(tr, text, scope) {
      const el = document.createElement(scope ? 'th' : 'td');
      el.textContent = text;
      if (scope) el.scope = scope;
      tr.append(el);
      return el;
    }
    const display = (value, ratio) => value == null ? dash : number.format(value) + (ratio ? '%' : '');
    function render() {
      if (!date.checkValidity() || !month.checkValidity()) return;
      current = report(options, date.value, month.value, store.read);
      const { periods, lines } = current;
      const range = periods[1];
      get('[data-range]').textContent = range.from + ' ~ ' + range.to + ' · 일요일부터 토요일까지 4주' +
        ' · 조회 기간 ' + (options.start || '처음') + ' ~ ' + (options.end || '끝');
      head.replaceChildren();
      body.replaceChildren();
      const header = head.insertRow();
      cell(header, '항목', 'col');
      const visible = periods.slice(hide ? 1 : 0);
      for (const period of visible) cell(header, period.label, 'col').title = period.from + ' ~ ' + period.to;
      let section = '';
      for (const line of lines) {
        const tr = body.insertRow();
        if (line.section) {
          section = line.section;
          tr.className = 'section-row';
          cell(tr, section, 'row').colSpan = visible.length + 1;
          continue;
        }
        cell(tr, line.label + (line.ratio ? ' (%)' : ''), 'row');
        let total;
        periods.forEach((period, i) => {
          if (i === 0 && hide) return;
          if (i === 1 || !line.key) {
            const td = cell(tr, display(line.values[i], line.ratio));
            if (i === 1) {
              total = td;
              td.className = 'week-total';
            }
            return;
          }
          const input = document.createElement('input');
          input.className = 'number-input';
          input.inputMode = 'decimal';
          input.placeholder = '입력';
          input.value = line.values[i] ?? '';
          input.setAttribute('aria-label', [section, line.label, period.label].join(' '));
          input.addEventListener('input', () => {
            const value = parseNumber(input.value);
            const invalid = Number.isNaN(value);
            input.setCustomValidity(invalid ? '0 이상의 숫자를 소수점 둘째 자리까지 입력하세요.' : '');
            input.setAttribute('aria-invalid', String(invalid));
            if (invalid) return;
            store.write(line.key, period.key, value);
            line.values[i] = value;
            line.values[1] = recent(line.values.slice(2), line.ratio);
            total.textContent = display(line.values[1], line.ratio);
          });
          input.addEventListener('change', () => input.reportValidity());
          cell(tr, '').append(input);
        });
      }
    }
    date.onchange = month.onchange = render;
    toggle.onclick = () => {
      if (!date.reportValidity() || !month.reportValidity()) return;
      hide = !hide;
      toggle.textContent = hide ? '월별 열 보기' : '월별 열 숨기기';
      toggle.setAttribute('aria-pressed', String(hide));
      month.disabled = hide;
      render();
    };
    get('[data-age]').onclick = () => {
      if (date.reportValidity()) options.openAge('week', date.value);
    };
    get('[data-excel]').onclick = () => {
      const invalid = get('input:invalid');
      if (invalid) return invalid.reportValidity();
      options.download('주간통계_' + date.value + '.xlsx', [{ name: '주간통계', rows: matrix(current, hide) }]);
    };
    render();
  }

  globalThis.ClinicWeekly = { mount, report, matrix, periodsFor, parseNumber, manualStore };
})();
