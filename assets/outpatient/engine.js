// Browser-only workbook analysis. No I/O, storage or rendering in this module.
(function () {
  'use strict';
  const carm = typeof module === 'object' ? require('./carm.js') : globalThis.ClinicCarm;
  const bands = ['0~10대', '20대', '30대', '40대', '50대', '60대', '70세 이상', '연령 미상'];
  const band = age => age == null ? bands[7] : bands[Math.min(6, Math.max(0, Math.floor(age/10)-1))];
  const initial = r => ['first','new','90'].includes(r.kind);
  const compare = (a,b) => (a.date || 'z').localeCompare(b.date || 'z');
  const inRange = (r,start,end) => !start && !end || !!r.date && (!start || r.date >= start) && (!end || r.date <= end);
  const key = (id,date) => JSON.stringify([id,date]);
  const sortedRooms = rows => [...new Set(rows.map(r => r.room))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
  const group = (rows, get) => {
    const map = new Map();
    for (const row of rows) {
      const k = get(row);
      if (!map.has(k)) map.set(k,[]);
      map.get(k).push(row);
    }
    return map;
  };
  const pct = (n,d) => d ? n * 100 / d : null;
  const avg = a => a.length ? a.reduce((s,n)=>s+n,0)/a.length : null;
  const distribution = a => {
    const out = Array(8).fill(0);
    for (const n of a) if (n > 0) out[Math.min(n,8)-1]++;
    return out;
  };

  // 의사랑의 초진·주사·내원 파일은 차트와 날짜로 연결한다.
  // 주사 자료만 있는 날짜를 임의로 내원에 추가하지 않는다.
  function combine(parsed, warnings) {
    const main = parsed.rows.filter(r=>r.date).sort(compare);
    if(!main.length) throw new Error('초진 파일의 차트번호와 초진일을 확인하세요.');
    const visits = new Map(), shots = new Map(), primaries = new Map(), byId = group(main, r=>r.id);
    for (const r of parsed.visits) if (r.date && !visits.has(key(r.id,r.date))) visits.set(key(r.id,r.date),r);
    for (const r of parsed.shots) if (r.date && !shots.has(key(r.id,r.date))) shots.set(key(r.id,r.date),r);
    const legacy = parsed.format === 'legacy';
    if (legacy) {
      // 월전체와 월주사는 보조 자료다. 초진보다 앞선 기록이나 명단 밖 기록으로
      // 환자, 회차, 1회자, 간격을 만들지 않는다.
      const outside = new Set();
      let days = 0;
      for (const [k,r] of visits) {
        const first = byId.get(r.id)?.[0];
        if (!first || r.date < first.date) {
          visits.delete(k);
          if (!first) outside.add(r.id);
          days++;
        }
      }
      for (const [k,r] of shots) {
        const first = byId.get(r.id)?.[0];
        if (!first || r.date < first.date) shots.delete(k);
      }
      if (days) warnings.push('월전체에서 초진 명단 밖 '+outside.size+'명 등 총 '+days+'건을 제외했습니다. 초진일 이전 내원도 제외합니다.');
    }
    let conflicts=0;
    for (const r of main) {
      const k = key(r.id,r.date);
      if (!primaries.has(k)) primaries.set(k,r);
      else if (primaries.get(k).room!==r.room) conflicts++;
    }
    const out = [];
    let inferred = 0;
    for (const k of new Set([...primaries.keys(),...visits.keys()])) {
      const first = primaries.get(k), visit = visits.get(k), base = first || visit;
      const candidates = byId.get(base.id) || [];
      const prior = first || candidates.findLast(r=>r.date <= base.date);
      if (first && initial(first) && !visit && visits.size) inferred++;
      out.push({
        ...base, room: legacy ? prior.room : base.room || visit?.room || prior?.room || '미지정',
        kind: first?.kind || 'return', shot: shots.has(k),
        age: base.age ?? visit?.age ?? prior?.age ?? null,
        memo: base.memo || visit?.memo || '', name: base.name || visit?.name || prior?.name || '',
        phone: base.phone || visit?.phone || prior?.phone || ''
      });
    }
    for (const [k,r] of shots) if (!primaries.has(k) && !visits.has(k)) {
      // A prior visit is not evidence of which room gave an unmatched injection.
      // Keep the cohort separate from the actual encounter room for C-arm matching.
      const cohort = legacy ? byId.get(r.id).findLast(p=>p.date<=r.date)?.room : '';
      shots.set(k,{...r, room:r.room || '미지정', cohort});
    }
    if (main.length>primaries.size) warnings.push('같은 차트·'+(parsed.format==='daily'?'진료일':'초진일')+' 중복 '+(main.length-primaries.size)+'건은 첫 기록으로 통합했습니다.');
    if (conflicts) warnings.push('이 중 같은 날 여러 진료실에 등록된 초진 '+conflicts+'건은 먼저 확인된 진료실에 배정했습니다.');
    if (inferred) warnings.push('내원 파일에 없는 초진일 '+inferred+'건은 초진 자료로 포함했습니다.');
    if (parsed.format==='daily' && out.some(r=>r.room==='미지정')) warnings.push('진료실이 없는 내원은 미지정으로 표시하며 진료실 평균에서 제외합니다.');
    if (out.some(r=>r.kind==='first')) warnings.push('신환·90일 구분이 없는 초진은 일반 초진으로 집계합니다.');
    return {out,shots};
  }

  function classify(rows,overrides,start,end) {
    const seen = new Set(), last = new Map(), candidates = [], repeated = new Set();
    for (const r of rows) {
      if (initial(r) && r.date) {
        const prev = last.get(r.id) || '';
        const gap = prev ? (Date.parse(r.date)-Date.parse(prev))/86400000 : null;
        const duplicate = seen.has(r.id);
        if (duplicate) repeated.add(r.id);
        const auto = duplicate ? (gap>=90 ? '90' : 'return') : r.kind;
        const manual = overrides.get(r.index);
        r.kind = ['new','first','90','return'].includes(manual) ? manual : auto;
        candidates.push({index:r.index,id:r.id,name:r.name,date:r.date,prev,gap,auto,kind:r.kind,duplicate});
        seen.add(r.id);
      }
      if (r.date) last.set(r.id,r.date);
    }
    return candidates.filter(r=>repeated.has(r.id) && inRange(r,start,end));
  }

  function stats(rows,room,label,ctx) {
    const people = group(rows,r=>r.id);
    const started = new Set(), injections = new Set(), adults = new Set(), adultShots = new Set();
    const returned = new Set(), returnShot = new Set();
    let returns = 0, memoCount = 0, ninety = 0;
    for (const r of rows) {
      if (initial(r)) {
        started.add(r.id);
        if (r.kind==='90') ninety++;
        if (r.shot) injections.add(r.id);
        if (r.age>=18) {
          adults.add(r.id);
          if (r.shot) adultShots.add(r.id);
        }
      } else if (r.kind==='return') {
        returns++;
        returned.add(r.id);
        if (r.shot) returnShot.add(r.id);
      }
      if (ctx.keyword && r.memo?.toLowerCase().includes(ctx.keyword)) memoCount++;
    }
    const visits = [], shots = [], shotVisits = [];
    for (const id of started) {
      const history = people.get(id);
      visits.push(history.length);
      if (injections.has(id)) {
        shots.push(history.filter(r=>r.shot).length + (ctx.extraShots.get(id)||[]).filter(r=>room==='전체'||room===(r.cohort||r.room)).length);
        shotVisits.push(history.length);
      }
    }
    const again = counts => pct(counts.filter(n=>n>=2).length,counts.length);
    return {
      room,band:label,people:people.size,visits:rows.length,patientAvg:people.size?rows.length/people.size:null,
      initial:started.size,initialShots:injections.size,initialRate:pct(injections.size,started.size),ninety,
      returns,returnPeople:returned.size,returnRate:pct(returnShot.size,returned.size),
      returnAvg:returned.size ? [...returned].reduce((s,id)=>s+people.get(id).length,0)/returned.size : null,
      adult:adults.size,adultShots:adultShots.size,adultRate:pct(adultShots.size,adults.size),
      avgVisits:avg(visits),revisitRate:again(visits),avgShots:avg(shots),avgShotVisits:avg(shotVisits),
      shotRevisitRate:again(shotVisits),shotDistribution:distribution(shots),visitDistribution:distribution(visits),
      memoCount:ctx.keyword ? memoCount : null
    };
  }

  function followUp(histories,rooms,contacts,extraShots) {
    const conversion = ['전체',...rooms].map(room=>({room,initial:0,same:0,later:Array(7).fill(0),none:0}));
    const byRoom = new Map(conversion.map(c=>[c.room,c]));
    const oneShot = [];
    for (const [id,history] of histories) {
      const pos = history.findIndex(initial), first = history[pos];
      if (first?.date) {
        const next = history.slice(pos).filter(r=>r.date).findIndex(r=>r.shot);
        for (const item of [conversion[0],byRoom.get(first.room)]) {
          item.initial++;
          if (next<0) item.none++;
          else if (!next) item.same++;
          else item.later[Math.min(next,7)-1]++;
        }
      }
      const shots = [...history.filter(r=>r.shot),...(extraShots.get(id)||[])];
      if (shots.length===1) {
        const r = shots[0], last = history.at(-1), contact = contacts?.get(id);
        oneShot.push({id,initial:!!first,name:r.name || history[0].name || contact?.name || '',
          phone:contact?.phone || r.phone || history[0].phone || '',start:history[0].date,date:r.date,end:last.date,
          visits:new Set(history.map(v=>v.date).filter(Boolean)).size || history.length,room:r.room,
          sexAge:r.sexAge || r.age || history[0].age || '',memo:r.memo,lastMemo:last.memo});
      }
    }
    return {conversion,oneShot};
  }

  // Only the interval data has a third state. A null type contributes to total
  // dates but not to either treatment group. Keep encounter and billing rows intact.
  function intervalShots(mode, repeats, rows, rx, warnings) {
    const events = rows.filter(r => r.shot && r.date);
    if (!rx.length) return events;
    const unresolved = new Set();
    const confirmed = new Set();
    const visit = r => JSON.stringify([r.id, r.date, r.room]);
    if (mode === 'ys') {
      for (const r of rx) {
        if (r.dedicated && (!r.room || r.room === '미지정')) unresolved.add(key(r.id, r.date));
      }
      if (!unresolved.size) return events;
    } else {
      if (!repeats?.size) return events;
      for (const r of events) if (r.carm) confirmed.add(visit(r));
      if (!confirmed.size) return events;
    }
    let excluded = 0;
    for (let i = 0; i < events.length; i++) {
      const r = events[i];
      if (r.carm !== false) continue;
      if (mode === 'ys') {
        if (!unresolved.has(key(r.id, r.date))) continue;
      } else {
        if (!repeats.has(r.index) || !confirmed.has(visit(r))) continue;
      }
      events[i] = { ...r, carm: null };
      excluded++;
    }
    if (excluded) warnings.push(mode === 'ys'
      ? '씨암 진료실을 확인할 수 없는 주사 ' + excluded + '건은 전체 간격에만 포함했습니다.'
      : '씨암과 동일한 외래 중복 행 ' + excluded + '건은 기타 주사간격에서 제외했습니다.');
    return events;
  }

  function compute(mode,parsed,options={}) {
    const {start='',end='',keyword='',overrides=new Map(),extraCodes=[]} = options;
    if (start && end && start>end) throw new Error('시작일이 종료일보다 늦습니다.');
    const warnings = [...(parsed.warnings||[])];
    const ys = mode==='ys';
    const {out,shots} = ys ? combine(parsed,warnings) : {out:parsed.rows};
    const all = out.map((r,index)=>({...r,index,room:r.room || '미지정'})).sort(compare);
    const duplicates = classify(all,overrides,start,end);
    let filtered = all.filter(r=>inRange(r,start,end));
    const legacy = ys && parsed.format==='legacy';
    const selected = legacy ? group(filtered.filter(initial),r=>r.id) : null;
    const inCohort = r => !legacy || (selected.has(r.id) && r.date>=selected.get(r.id)[0].date);
    if (legacy) filtered = filtered.filter(inCohort);
    // Some YS procedure exports have no room column. Only use a unique, same-day
    // chart/room match from the visit records, never the last known department.
    const carmFiles=parsed.carm||[];
    const roomByKey=new Map();
    if(ys && carmFiles.length) for(const r of parsed.rows.concat(parsed.visits)){
      if(!r.room || !r.date)continue;
      const k=key(r.id,r.date);
      if(!roomByKey.has(k))roomByKey.set(k,r.room);
      else if(roomByKey.get(k)!==r.room)roomByKey.set(k,'');
    }
    const rx=ys?carmFiles.map(r=>r.dedicated && !r.room?
      {...r,room:roomByKey.get(key(r.id,r.date))||''}:r):carmFiles;
    const {rows,message,hasCarm} = carm.match(filtered,rx,start,end,extraCodes);
    const rooms = sortedRooms(rows);
    const hasVisits = !ys || !!parsed.outpatient || parsed.visits.some(r=>r.date);
    const hasShots = ys ? parsed.shots.some(r=>r.date) : !warnings.some(t=>t.includes('마취·주사 열 없음')) || rows.some(r=>r.shot);
    const joined = new Set(rows.map(r=>key(r.id,r.date)));
    const missing = shots ? [...shots].filter(([k,r])=>!joined.has(k)&&inRange(r,start,end)&&inCohort(r)).map(([,r])=>r) : [];
    if(missing.length) warnings.push('내원과 일치하지 않는 주사일 '+missing.length+'건은 횟수·간격에만 포함합니다.'+(legacy?' 초진 진료실별 주사 횟수에는 포함하되 내원 횟수는 늘리지 않습니다.':''));
    const unbilled=rows.filter(r=>r.kind==='other').length;
    if(unbilled) warnings.push('진찰료 미산정 '+unbilled+'건은 총내원에 포함하고 초진·재진에서 제외했습니다.');
    if(ys && carmFiles.some(r=>r.dedicated))warnings.push('코드가 없는 씨암 전용 자료는 같은 차트와 날짜에 진료실이 하나로 확인된 경우만 연결했습니다.');
    const ctx = {keyword:keyword.trim().toLowerCase(),extraShots:group(missing,r=>r.id)};
    const perRoom = group(rows,r=>r.room), summary = [], ageStats = [];
    for (const room of [...rooms,'전체']) {
      const data = room==='전체' ? rows : perRoom.get(room);
      const total = stats(data,room,'전체',ctx);
      summary.push(total);
      const ages = group(data,r=>band(r.age));
      for (const name of bands) if (name!=='연령 미상' || ages.has(name)) ageStats.push(stats(ages.get(name)||[],room,name,ctx));
      ageStats.push(total);
    }
    const daily = [...group(rows.filter(r=>r.date),r=>r.date)].map(([date,items])=>({...stats(items,'전체','전체',{...ctx,extraShots:new Map()}),date}));
    const shotRows=intervalShots(mode,parsed.repeatedBitShots,rows,rx,warnings).concat(missing.map(r=>({
      id:r.id,date:r.date,room:r.room,shot:true,carm:null
    })));
    const dated=all.filter(r=>r.date);
    const range={min:dated[0]?.date,max:dated.at(-1)?.date,total:all.length,valid:dated.length};
    return {mode,format:parsed.format,start,end,rows,rooms,allRooms:sortedRooms(all),summary,ageStats,daily,duplicates,warnings,shotRows,range,
      hasCarm:hasCarm && hasShots,carmMessage:message,hasVisits,hasShots,
      ...followUp(group(rows,r=>r.id),rooms,parsed.contacts,ctx.extraShots)};
  }
  const api = {compute};
  globalThis.ClinicEngine = api;
  if (typeof module==='object') module.exports = api;
})();
