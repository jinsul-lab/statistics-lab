// Browser + Node. Inputs and parsed rows stay in the caller's memory.
(function () {
  'use strict';

  const text = v => String(v ?? '').replace(/[\uFEFF\u200B-\u200D]/g, '').trim();
  const label = v => text(v).toLowerCase().replace(/[\s_\-·.,:()[\]<>/\\*]/g, '');
  const pad = n => String(n).padStart(2, '0');

  function calendar(y, m, d) {
    const t = new Date(Date.UTC(y, m - 1, d));
    if (y < 1800 || y > 9999 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
    return y + '-' + pad(m) + '-' + pad(d);
  }

  function dated(y, m, d, suffix) {
    const date = calendar(+y, +m, +d);
    if (!date || !suffix || /^\.0+$/.test(suffix)) return date;
    // Keep the displayed calendar day, including late-night visits. Do not parse
    // arbitrary trailing text or turn an invalid timestamp into a valid date.
    const tail = suffix.trim().replace(/^(?:일(?!요일)|\.)\s*/, '')
      .replace(/^(?:\([월화수목금토일](?:요일)?\)|[월화수목금토일]요일)\s*/, '');
    if (!tail) return date;
    const clock = /^T?(?:(오전|오후|AM|PM)\s*)?(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM|Z|[+-](?:0\d|1[0-4]):?[0-5]\d)?$/i.exec(tail)
      || /^()(\d{2})(\d{2})(\d{2})?$/.exec(tail);
    if (!clock || +clock[3] > 59 || +(clock[4] || 0) > 59) return '';
    const twelveHour = !!clock[1] || /^(am|pm)$/i.test(clock[5]);
    return (twelveHour ? +clock[2] >= 1 && +clock[2] <= 12 : +clock[2] <= 23) ? date : '';
  }

  function iso(value) {
    if (Object.prototype.toString.call(value) === '[object Date]') {
      return calendar(value.getFullYear(), value.getMonth() + 1, value.getDate());
    }
    let s = text(value).normalize('NFKC');
    // Unwrap Excel text literals only. Never evaluate a cell expression.
    const literal = /^(?:=\s*)?"([^"]+)"$/.exec(s);
    s = literal ? literal[1].trim() : s.replace(/^'(?=\d)/, '');
    if (/^\d+(?:\.\d+)?e\+?\d+$/i.test(s)) s = String(Number(s));
    const date = /^(\d{4})(\d{2})(\d{2})(.*)$/.exec(s)
      || /^(\d{4})\s*[-./년 ]\s*(\d{1,2})\s*[-./월 ]\s*(\d{1,2})(?!\d)(.*)$/.exec(s);
    if (date) return dated(date[1], date[2], date[3], date[4]);
    // Excel short dates exported to text use M/D/YY. A year-first short date
    // uses dots or dashes. Do not guess the order of dates like 01/02/03.
    const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)(.*)$/.exec(s);
    const ymd = /^(\d{2})\s*[-.년]\s*(\d{1,2})\s*[-.월]\s*(\d{1,2})(?!\d)(.*)$/.exec(s);
    if (mdy || ymd) {
      const [, first, second, third, suffix] = mdy || ymd;
      const year = mdy ? third : first;
      if (year.length === 2 && first.length === 2 && third.length === 2 && +first <= 12 && +third <= 12) return '';
      const y = year.length === 4 ? +year : (+year <= 29 ? 2000 : 1900) + +year;
      return dated(y, mdy ? first : second, mdy ? second : third, suffix);
    }
    if (/^[1-9]\d{4}(?:\.\d+)?$/.test(s)) {
      // Excel serial times are fractions of a day. Never round an afternoon into tomorrow.
      const day = new Date((Math.floor(+s) - 25569) * 86400000);
      return day.toISOString().slice(0, 10);
    }
    return '';
  }

  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return new TextDecoder('euc-kr', { fatal: true }).decode(bytes); }
  }

  function csv(source, XLSX) {
    const sep = /^sep=(.)\r?\n/i.exec(source);
    if (sep) source = source.slice(sep[0].length);
    // Ignore delimiters in quoted cells and allow a report title before the headers.
    const sample = source.slice(0, 4096).replace(/"[^"]*"/g, '');
    const choices = [',', '\t', ';', '|'];
    const count = c => sample.split(c).length;
    const FS = sep ? sep[1] : choices.sort((a, b) => count(b) - count(a))[0];
    return XLSX.read(source, { type: 'string', raw: true, FS });
  }

  function matrix(sheet, date1904, XLSX) {
    if (!sheet['!ref']) return [];
    const range = XLSX.utils.decode_range(sheet['!ref']);
    range.s.c = 0; // B/C/L in route exports are absolute columns, even with A blank.
    for (const address of Object.keys(sheet)) {
      const cell = sheet[address];
      if (cell?.t !== 'n') continue;
      if (cell.z && XLSX.SSF.is_date(cell.z)) {
        const d = XLSX.SSF.parse_date_code(cell.v, { date1904 });
        if (d && d.y && d.m && d.d) sheet[address] = { t: 's', v: calendar(d.y, d.m, d.d) };
      } else if (/^0[\d -]+$/.test(cell.w || '')) {
        // A formatted numeric chart id (e.g. 00001) should match the same text in CSV.
        sheet[address] = { t: 's', v: cell.w };
      }
    }
    return XLSX.utils.sheet_to_json(sheet, { range, raw: true, header: 1, defval: '', blankrows: false });
  }

  async function read(file) {
    const XLSX = globalThis.XLSX;
    if (!XLSX) throw new Error('엑셀 도구를 불러오지 못했습니다.');
    const name = text(file.name);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length) throw new Error();
      let book;
      if (/\.(csv|tsv)$/i.test(name)) {
        book = csv(decode(bytes), XLSX);
      } else if (/^\s*<(?:!doctype\s+html|html|table)\b/i.test(new TextDecoder().decode(bytes.subarray(0, 150)))) {
        book = XLSX.read(decode(bytes), { type: 'string', raw: true });
      } else {
        book = XLSX.read(bytes, { type: 'array', cellNF: true, cellFormula: false, cellHTML: false });
      }
      const date1904 = !!book.Workbook?.WBProps?.date1904;
      return { name, sheets: book.SheetNames.map(name => ({
        name, rows: matrix(book.Sheets[name], date1904, XLSX)
      })) };
    } catch {
      throw new Error('파일을 읽을 수 없습니다. 엑셀·CSV 형식과 암호 설정을 확인하세요.');
    }
  }

  function room(value) {
    const raw = text(value).replace(/\.(xlsx?|csv|tsv)$/i, '');
    const s = raw.replace(/[\[\]()]/g, ' ').trim();
    const match = /(?:^|\D)(\d{1,3})\s*(?:번\s*)?(?:진료실|진료과|실)/.exec(s)
      || /(?:진료실|진료과|방)\s*[:：#_-]?\s*(\d{1,3})(?!\d)/.exec(s)
      || /^(\d{1,3})$/.exec(s);
    if (match) return Number(match[1]) + '진료실';
    return s.replace(/^(?:진료실|진료과|담당의)\s*[:：]\s*/, '').trim();
  }

  function inferredRoom(value) {
    const explicit = room(value);
    if (/^\d+진료실$/.test(explicit)) return explicit;
    // A date prefix is not a room number. Prefer "1진료실" in "2026.11 1진료실"
    // above, before stripping a prefix for files named like "202611_1.xlsx".
    const stem = text(value).replace(/\.(xlsx?|csv|tsv)$/i, '')
      .replace(/^(?:19|20)\d\d[-./년 ]?\d{1,2}(?:[-./월 ]?\d{1,2}일?)?[_ -]+/, '');
    return /^\d{1,3}$/.test(stem) ? room(stem) : '';
  }

  function section(row) {
    if (/^[◀◁]과목[▶▷]$/.test(label(row[0]))) return room(row[1]);
    if (!row.some(v => typeof v === 'string' && /진료과|진료실|담당의|\d실/.test(v))) return '';
    const fields = [];
    for (const v of row) {
      if (v !== '' && v != null && text(v)) fields.push(text(v));
      if (fields.length > 3) return '';
    }
    if (!fields.length) return '';
    const s = fields.join(' ').replace(/[\[\]()]/g, ' ').trim();
    if (/^(?:진료과(?:목)?|진료실|담당의)\s*[:：]?\s+\S/.test(s) || /^(?:진료과(?:목)?|진료실|담당의)\s*[:：]\S/.test(s)) {
      return room(s.replace(/^(?:진료과(?:목)?|진료실|담당의)\s*[:：]?\s*/, ''));
    }
    if (fields.length === 1 && /진료실|진료과|^\d+실$/.test(s)) return inferredRoom(s);
    return '';
  }

  function ageOf(age, birth, date) {
    const stated = /(?:^|[^\d])(\d{1,3})\s*(?:세|살|$|\/)/.exec(text(age));
    if (stated && +stated[1] <= 120) return +stated[1];
    if (!text(birth)) return null;
    const on = date || iso(new Date());
    let born = iso(birth);
    const masked = /^(\d{2})(\d{2})(\d{2})(?:\s*-?\s*([\d*xX]))?/.exec(text(birth));
    if (!born && masked) {
      const [, yy, mm, dd, sex] = masked;
      const modern = /[3478]/.test(sex) || (!/[1256]/.test(sex) && +yy <= Number(on.slice(2, 4)));
      born = calendar((modern ? 2000 : 1900) + +yy, +mm, +dd);
    }
    if (!born || born > on) return null;
    const years = +on.slice(0, 4) - +born.slice(0, 4) - Number(on.slice(5) < born.slice(5));
    return years <= 120 ? years : null;
  }

  // Rebuild only the sex/age label. Never send birth or resident number cells to the UI.
  function sexAgeOf(value, age) {
    const s = text(value);
    if (!s || age === null || /\d{4}/.test(s)) return '';
    const sex = s.match(/^(?:([MF남여])|.*\/\s*([MF남여])$)/i);
    const marker = (sex?.[1] || sex?.[2] || '').toUpperCase();
    return (marker ? marker + '/' : '') + age;
  }

  const headers = {
    id: /^(?:(?:차트|챠트|chart|차트등록|챠트등록|환자등록|수진자등록|등록|환자|수진자|환자차트|환자챠트|고객)(?:번호|no|id|넘버)(?:환자번호|차트번호|id|chartno)?|차트|챠트|id|아이디|chart|patientid)$/,
    kind: /^(?:초재(?:진)?|초진재진|초재구분|초재진구분|초진구분|신환재진|초재진여부|초진여부|환자구분|진료구분|내원구분|구분|초진|초재진료)$/,
    room: /^(?:진료실(?:명|번호)?|진료과(?:목)?(?:명)?|외래진료실|과목|진료실진료과|진료과진료실|담당의(?:사)?|진료의(?:사)?|의사명|room)$/,
    shot: /^(?:마취.*|주사(?:여부|처방|마취)?|주사치료|주사유무)$/,
    age: /^(?:나이|연령|만나이|만연령|성별?나이|성별?연령|성별세|sa|age|sexage|나이성별|연령성별)(?:세)?$/,
    birth: /^(?:주민(?:등록)?(?:번호|no)?|주민번호앞자리|생년월일|생년월|생일|생년|rrn|dob)$/,
    name: /^(?:환자|수진자|고객|내원자)?(?:성명|이름|명|명칭|name)$|^(?:환자|수진자)$/,
    phone: /^(?:환자|수진자)?(?:휴대폰|핸드폰|휴대전화|휴대전화번호|전화|연락처|연락전화|mobile|phone|hp)(?:번호|1)?$/,
    memo: /^(?:접수|진료|내원|환자|수납|예약|처방|방문)?(?:메모|비고|특이사항|memo)(?:내용)?$/,
    code: /^(?:(?:처방|수가|청구|행위|시술|보험|검사|약품|오더|사용자|진료|항목|의료)코드|코드|처방cd|code|ordercode)$/
  };
  const dateFields = {
    main: ['내원', '진료', '수진', '방문', '접수', '일자', '수납', '처방'],
    ys: ['초진', '진료', '내원', '수진', '방문', '접수', '일자', '수납', '처방'],
    daily: ['진료', '내원', '수진', '방문', '일자'],
    injections: ['처방', '주사', '시행', '진료', '내원', '수진', '방문', '수납', '접수', '일자'],
    visits: ['내원', '진료', '수진', '방문', '접수', '수납', '처방', '일자'],
    carm: ['처방', '시술', '시행', '진료', '내원', '수진', '방문', '접수', '수납', '일자'],
    route: []
  };

  function dateColumns(labels, type) {
    // Allow format hints, but never substring-match e.g. 생년월일, 이전진료일,
    // 최초내원일 or 다음내원일. Those are not the encounter being counted.
    const match = labels.map(s => {
      const key = s.replace(/(?:요일|시각|시간|시분초?|(?:yyyy|yy)mmdd|hhmm(?:ss)?)+$/, '');
      if (/^(?:일자|날짜|date|[연년]월일|일시)$/.test(key)) return '일자';
      if (key === '내원') return key;
      return /^(?:외래)?(내원|진료|수진|방문|접수|수납|초진|처방|주사|시행|시술)(?:일자?|일시|날짜|[연년]월일)$/.exec(key)?.[1];
    });
    return dateFields[type].flatMap(field =>
      match.flatMap((key, index) => key === field ? [{ index, field }] : []));
  }

  function dateIndex(row, cols) {
    // An invalid non-blank date is a data problem. Preserve it as unrecognized
    // rather than assigning another day's encounter (especially a billing date).
    if (cols.date < 0 || text(row[cols.date])) return cols.date;
    return cols.alternates.find(i => text(row[i])) ?? cols.date;
  }

  function dailyDate(name) {
    // A single-day 의사랑 report can omit the date from every row. Only the
    // explicit 진료일자_YYYY-MM-DD marker identifies that day, not a file timestamp.
    const stem = text(name).normalize('NFKC').replace(/\.(xlsx?|csv|tsv)$/i, '');
    const marker = /(?:^|[\s(_])진료일자_(\d{4}-\d{2}-\d{2})(?=$|[\s_)])/.exec(stem);
    if (!marker || (stem.match(/\d{4}[-./]?\d{2}[-./]?\d{2}/g) || []).length !== 1) return '';
    return iso(marker[1]);
  }

  function columns(row, type) {
    const labels = row.map(label);
    const prefer = (...patterns) => {
      for (const re of patterns) {
        const i = labels.findIndex(x => re.test(x));
        if (i !== -1) return i;
      }
      return -1;
    };
    const c = {};
    for (const [key, pattern] of Object.entries(headers)) c[key] = prefer(pattern);
    c.id = prefer(/^(?:차트|챠트|chart)(?:번호|no|id)?$/, headers.id);
    c.room = prefer(/^(?:외래)?진료실(?:번호|명)?$/, /^진료과(?:목)?(?:명)?$/, headers.room);
    if (type === 'daily' && c.room < 0) c.room = labels.indexOf('과');
    // BIT exports can contain both 주사 and 마취. Only 마취 marks this metric.
    c.shot = prefer(/^(?:마취|마취료)$/, /^마취/, headers.shot);
    c.phone = prefer(/^(?:환자|수진자)?(?:휴대폰|핸드폰|휴대전화|mobile|hp)(?:번호)?$/, headers.phone);
    c.kind = prefer(/^(?:초재|초진재진|신환재진)/, headers.kind);
    c.memo = prefer(/^접수메모/, headers.memo);
    c.code = prefer(/^처방코드$/, headers.code);
    const dates = dateColumns(labels, type);
    c.date = dates[0]?.index ?? -1;
    c.alternates = type === 'main' || type === 'ys' || type === 'daily'
      ? dates.slice(1).filter(d => d.field !== '수납' && d.field !== '처방').map(d => d.index)
      : [];
    return c;
  }

  function kindOf(value, mode) {
    const s = label(value);
    if (/^(?:진찰료)?(?:미산정|산정안함)$/.test(s)) return 'other';
    if (/90|재초진/.test(s)) return '90';
    if (/신환|신규|신초진|^new$/.test(s)) return 'new';
    if (/재진|재환|재방문|재내원|^재$/.test(s)) return 'return';
    if (/초진|^초$/.test(s) || mode === 'ys') return 'first';
    return '';
  }

  const titles = { main: '기본', injections: '주사', visits: '내원', carm: 'C-arm', route: '내원경로' };
  const isID = value => typeof value === 'string' && /차트|챠트|등록|환자|고객|수진자|아이디|chart|id/i.test(value) && headers.id.test(label(value));
  // Some exports split headings over two physical rows (차트 / 번호, 진료 / 일자).
  function splitHeading(row, next) {
    if (!next || !next.some(v => /^(?:번호|일자|일시|구분|연령|나이|성명|코드|no)$/.test(label(v)))) return null;
    const merged = Array.from({ length: Math.max(row.length, next.length) }, (_, i) =>
      text(row[i]) + text(next[i]));
    return merged.some(isID) ? merged : null;
  }
  const summary = /^(?:합계|소계|총계|총합|전체|계|누계|소합계|total|subtotal)(?:\s|$|[:：])/i;
  const carmSubtotal = value => typeof value === 'string'
    && /^\s*【\s*(?:소|총|합)\s*계\s*】\s*$/.test(value);

  function parse(mode, files, format = '') {
    const daily = mode === 'ys' && format === 'daily';
    const legacy = mode === 'ys' && format === 'legacy';
    if (daily && files?.visits?.length) throw new Error('파일 형식이 다릅니다. 신규에서는 외래 완료환자 상세만 사용하고 월전체는 빼주세요.');
    const assigned = new Map();
    if (!['bit', 'ys'].includes(mode)) throw new Error('계산기 종류를 확인하세요.');
    if (!files?.main?.length) throw new Error(mode === 'ys' ? '초진 파일을 선택하세요.' : '외래환자 파일을 선택하세요.');
    const rows = [], shots = [], visits = [], carm = [], contacts = new Map(), dates = [];
    const firstShots = new Map(), repeatedBitShots = new Set();
    let outpatient = daily;
    const warnings = new Map();
    const warn = key => warnings.set(key, (warnings.get(key) || 0) + 1);

    function scan(type, file, sheet, previous) {
      const main = type === 'main', route = type === 'route', title = titles[type];
      const fieldType = main && daily ? 'daily' : main && mode === 'ys' ? 'ys' : type;
      const fileDate = mode === 'ys' && (main || type === 'visits') ? dailyDate(file.name) : '';
      if (main && legacy && (fileDate || /외래\s*완료\s*환자/.test(file.name))) {
        throw new Error('파일 형식이 다릅니다. 외래 일일마감 자료는 의사랑 <신규>에서 선택하세요.');
      }
      if (main && daily && /진료일자_/.test(file.name) && !fileDate) {
        throw new Error('파일명의 진료일자를 확인하세요. 진료일자_YYYY-MM-DD 형식으로 하루만 표시해야 합니다.');
      }
      if (main && fileDate) outpatient = true;
      const fallback = inferredRoom(sheet.name) || inferredRoom(file.name);
      let currentRoom = fallback, cols = null, missingDate = false;
      const info = { sheet: sheet.name, header: '', count: 0, valid: 0, min: '', max: '' };
      const dateHeaders = new Set();
      if (main) dates.push(info);
      const hasHeader = sheet.rows.some(r => r.some(isID));
      let layout = null;
      for (let i = 0; i < sheet.rows.length; i++) {
        const r = sheet.rows[i];
        if (!r?.length) continue;
        if (type === 'carm' && r.some(carmSubtotal)) continue;
        if (r.some(isID) || (!cols && r.some(v => /^(?:환자|수진자|등록)$/.test(v)))) {
          const merged = splitHeading(r, sheet.rows[i + 1]);
          const header = merged || r;
          if (!header.some(isID)) continue;
          if (merged) i++;
          cols = columns(header, fieldType);
          if (main && daily && cols.kind < 0) throw new Error('파일에 초재진 구분이 없습니다. 외래 완료환자 상세 목록을 선택하세요.');
          layout = { cols, header };
          if (main && cols.date >= 0) dateHeaders.add(text(header[cols.date]));
          if (main && mode === 'bit' && cols.shot < 0) warn('비트 마취·주사 열 없음');
          if (main && mode === 'bit' && cols.kind < 0) warn('비트 초·재진 열 없음');
          continue;
        }
        const sectionRoom = section(r);
        if (sectionRoom) { currentRoom = sectionRoom; continue; }
        if (route && !hasHeader && !cols && r.length >= 12) cols = { id: 1, name: 2, phone: 11 };
        // Only continue a headerless sheet from the same file if its data confirms
        // the previous layout. Summary/cover sheets must not be counted as visits.
        if (!hasHeader && !cols && previous && !route) {
          const p = previous.cols;
          if (!text(r[p.id]) || (main && mode === 'bit' ? !kindOf(r[p.kind], mode) : !iso(r[dateIndex(r, p)]))) continue;
          cols = p;
          layout = previous;
          if (main && cols.date >= 0) dateHeaders.add(text(previous.header[cols.date]));
        }
        if (!cols) continue;
        const id = text(r[cols.id]).replace(/^'(?=\d)/, '');
        if (!id && main && daily && text(r[cols.kind]) && !summary.test(text(r[cols.kind]))) {
          throw new Error('파일에 차트번호가 비어 있는 진료 기록이 있습니다.');
        }
        if (!id && !(type === 'carm' && text(r[cols.code]))) continue;
        if (summary.test(id) || /^(?:번호|no|차트번호|챠트번호)$/i.test(id)) continue;
        const name = text(r[cols.name]), phone = text(r[cols.phone]);
        if (route) {
          const old = contacts.get(id);
          contacts.set(id, { name: old?.name || name, phone: old?.phone || phone });
          continue;
        }
        const selected = dateIndex(r, cols);
        const fromName = !!fileDate && (selected < 0 || (daily && main && !text(r[selected])));
        const date = fromName ? fileDate : iso(r[selected]);
        const unit = room(r[cols.room]) || currentRoom;
        if (main && (daily || legacy) && (unit === '전체' || (legacy && unit === '미지정'))) {
          throw new Error('파일에서 진료실을 확인하세요. 전체는 개별 진료실로 사용할 수 없습니다.');
        }
        if (type === 'carm') {
          // Only the explicitly selected 의사랑 C-arm slot may contain an
          // uncoded procedure list. Never infer a room from this file's name.
          if (mode === 'ys' && cols.code < 0) {
            if (id && date) carm.push({ id, date, room: '', code: 'C-ARM', dedicated: true });
          } else {
            const code = text(r[cols.code]);
            if (!code) { warn('C-arm 처방코드 없음'); continue; }
            carm.push({ id, date, room: unit, code });
          }
        } else {
          const age = ageOf(r[cols.age], r[cols.birth], date);
          const data = { id, name, phone, room: unit, age, date, memo: text(r[cols.memo]) };
          if (main) {
            const raw = label(r[cols.kind]);
            if (daily && !/^(?:신환|신규|신초진|신환초진|신규초진|new|초진|초|90(?:일)?초(?:진)?|재초진|재진|재환|재방문|재내원|재|물리치료재진|(?:진찰료)?(?:미산정|산정안함))$/.test(raw)) {
              throw new Error('파일에 비어 있거나 알 수 없는 초재진 구분이 있습니다. 외래 완료환자 상세를 확인하세요.');
            }
            const kind = kindOf(raw, daily ? 'daily' : mode);
            if (daily && (!date || (fileDate && fileDate !== date))) {
              throw new Error('파일의 진료일이 없거나 파일명과 다릅니다. 진료일과 파일명 날짜를 확인하세요.');
            }
            if (legacy && (!unit || !date || kind === 'return' || kind === 'other')) {
              throw new Error('초진 파일의 진료실과 초진일을 확인하세요. 재진이 포함된 외래 일일마감은 의사랑 <신규>에서 선택하세요.');
            }
            if (legacy || daily) {
              const key = JSON.stringify([id,date]);
              const prior = assigned.get(key);
              if (prior && (prior.room !== unit || prior.kind !== kind)) {
                throw new Error('파일에서 같은 차트·진료일의 진료실 또는 초재진 구분이 다릅니다. 중복 자료를 확인하세요.');
              }
              assigned.set(key,{room:unit,kind});
            }
            if (!kind) { warn('비트 초·재진 구분 불명으로 제외'); continue; }
            if (mode === 'ys' && (kind === 'return' || kind === 'other')) outpatient = true;
            const shot = text(r[cols.shot]).includes('●');
            // Compare source cells before dropping time-of-day and unused columns.
            // Keep only duplicate indices after import, never a second copy of the rows.
            if (mode === 'bit' && shot && date) {
              const visit = JSON.stringify([id, date, unit]);
              const first = firstShots.get(visit);
              if (!first) firstShots.set(visit, r);
              else if (first.length === r.length && first.every((cell, j) => cell === r[j] ||
                (cell instanceof Date && r[j] instanceof Date && +cell === +r[j]))) {
                repeatedBitShots.add(rows.length);
              }
            }
            rows.push({ ...data, kind, shot, sexAge: sexAgeOf(r[cols.age], age) });
            info.count++;
            if (fromName) dateHeaders.add('파일명 진료일자');
            if (selected !== cols.date) {
              dateHeaders.add(text(layout.header[selected]));
              if (date) warn('기본 날짜 빈칸을 다른 진료 날짜 열로 보완');
            }
            if (date) {
              info.valid++;
              if (!info.min || date < info.min) info.min = date;
              if (!info.max || date > info.max) info.max = date;
            }
            if (age === null) warn('연령 미상');
            if (!unit) warn('진료실 미상');
          } else {
            (type === 'injections' ? shots : visits).push(data);
          }
        }
        if (fromName) warn(title + ' 날짜 열 없음 · 파일명 진료일자 사용');
        else if (cols.date < 0) missingDate = true;
        else if (!date) warn(title + ' 날짜 미인식');
      }
      if (!cols && sheet.rows.length) warn(title + ' 차트번호 열 미인식');
      if (missingDate) warn(title + ' 날짜 열 없음');
      if (main) info.header = [...dateHeaders].join(' → ');
      return layout;
    }
    for (const type of Object.keys(titles)) {
      for (const file of files[type] || []) {
        let previous;
        const before = rows.length;
        for (const sheet of file.sheets) previous = scan(type, file, sheet, previous);
        if ((legacy || daily) && type === 'main' && before === rows.length) {
          throw new Error('파일에서 진료 기록을 찾을 수 없습니다. 차트번호가 포함된 상세 목록을 확인하세요.');
        }
      }
    }
    return { rows, shots, visits, carm, contacts, dates, outpatient, repeatedBitShots, format,
      warnings: [...warnings].map(([label, count]) => label + ' ' + count + '건') };
  }

  const api = { read, parse, iso, room };
  globalThis.ClinicImport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
