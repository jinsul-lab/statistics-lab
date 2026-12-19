(function(){
  'use strict';
  const $ = id => document.getElementById(id), mode = document.body.dataset.mode;
  const format = mode==='ys' && $('dailyMode')
    ? (new URLSearchParams(location.search).get('type')==='daily' ? 'daily' : 'legacy') : '';
  const daily = format==='daily';
  if (format) {
    $(format+'Mode').setAttribute('aria-current','page');
    document.title = (daily?'의사랑 <신규>':'의사랑 <기존>')+' · JINSUL';
    // Do not restore selected workbooks or a previous report on back/forward.
    window.addEventListener('pageshow',e=>{ if(e.persisted) reset(); });
    if (daily) {
      $('formatHelp').textContent='외래 일일마감 후 진료일별 외래 완료환자 상세 파일을 넣으세요. 월전체 파일은 필요 없습니다.';
      $('mainTitle').textContent='외래 일일마감 · 외래 완료환자 상세';
      $('mainHint').textContent='진료실 → 환자조회 → 외래 완료환자 → 엑셀출력. 분석할 날짜의 파일을 모두 선택하세요. 일일 합계표는 사용할 수 없습니다.';
      $('visitSlot').hidden=true;
      $('visitsFile').disabled=true;
      $('stepTitle').textContent='01　일일마감 파일 준비';
      $('stepHelp').textContent='차트번호·초재진 구분·진료실이 보이는 상세 목록을 내려받으세요. 진료일 열이 없으면 파일명의 진료일자_2026-11-01 같은 날짜를 유지하세요. 진료실이 없으면 미지정으로 따로 표시합니다.';
    }
  }
  const fields = [...document.querySelectorAll('[data-file]')];
  const num = n => typeof n === 'number' ? n.toLocaleString('ko-KR') : n ?? '—';
  const percent = n => n == null ? '—' : Math.round(n)+'%';
  const fixed = n => n == null ? '—' : n.toFixed(2);
  const node = (tag,text,cls) => {
    const el=document.createElement(tag);
    if (text!=null) el.textContent=text;
    if (cls) el.className=cls;
    return el;
  };
  const btn = (title,action,cls) => {
    const b=node('button',title,cls);
    b.type='button'; b.onclick=action;
    return b;
  };
  const controls = (...children) => {
    const row=node('div',null,'tools');
    row.append(...children);
    return row;
  };
  const selector = (label,choices,value,onchange) => {
    const s=node('select');
    s.setAttribute('aria-label',label);
    for (const [key,title] of choices) s.add(new Option(title,key));
    s.value=value;
    s.onchange=()=>onchange(s.value);
    return s;
  };
  let parsed, result, storageKey, demo=false, revision=0, timer, hadMain=false;
  const overrides=new Map();
  let opts={};
  const initOptions=()=>{ opts={expanded:false,summaryMemo:false,ageMemo:false,compact:false,newOnly:false}; };
  initOptions();
  const status=(message='',bad=false)=>{
    $('status').textContent=message;
    $('status').className=bad?'error':'';
  };
  const toast=message=>{
    const el=$('toast');
    ($('dialog').open ? $('dialog') : document.body).append(el);
    el.textContent=message;
    clearTimeout(timer);
    timer=setTimeout(()=>{ el.textContent=''; },3000);
  };

  function download(file,sheets) {
    try {
      const wb=XLSX.utils.book_new();
      for(const {name,rows} of sheets) {
        const ws=XLSX.utils.aoa_to_sheet(rows);
        ws['!cols']=rows[0].map((h,i)=>({wch:Math.min(42,Math.max(13,String(h).length*2+3,
          ...rows.slice(1,45).map(r=>String(r[i]??'').length*1.5)))}));
        XLSX.utils.book_append_sheet(wb,ws,name.slice(0,31));
      }
      XLSX.writeFile(wb,file,{compression:true});
    } catch { toast('엑셀을 만들지 못했습니다. 조회 기간과 파일을 확인하세요.'); }
  }
  async function copy(data) {
    const safe=x=>{
      const s=String(x??'').replace(/[\r\n\t]/g,' ');
      return /^\s*[=+@-]/.test(s) ? "'"+s : s;
    };
    const text=data.map(r=>r.map(safe).join('\t')).join('\n');
    try { await navigator.clipboard.writeText(text); toast('표를 복사했습니다.'); }
    catch {
      const t=node('textarea');
      t.rows=8; t.style.width='100%'; t.value=text; t.readOnly=true;
      modal('전체 선택된 표를 복사하세요',el=>el.append(t));
      t.select();
    }
  }
  function modal(title,build) {
    $('dialogTitle').textContent=title;
    $('content').replaceChildren();
    build($('content'));
    if (!$('dialog').open) $('dialog').showModal();
    $('dialog').scrollTop=0;
  }
  $('close').onclick=()=>$('dialog').close();
  $('dialog').onclose=()=>$('content').replaceChildren();
  function table(title,data,edit=false) {
    const wrap=node('div',null,'table-scroll');
    wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',title);
    const t=node('table'),head=t.createTHead().insertRow(),body=t.createTBody();
    for(const c of data[0]){
      const th=node('th',c);th.scope='col';head.append(th);
    }
    for (let i=1;i<data.length;i++) {
      const cells=data[i],tr=body.insertRow();
      if (cells[0]==='전체' && (data[0][1]!=='연령대'||cells[1]==='전체')) tr.className='total';
      cells.forEach((v,j)=>{
        const cell=node(j?'td':'th',num(v));
        if (!j) cell.scope='row';
        if (edit && j===cells.length-1){
          const row=result.duplicates[i-1];
          const choices=[['new','신환'],['first','초진'],['90','90일초진'],['return','재진']];
          cell.replaceChildren(selector('중복 등록 '+i+' 최종 산정',choices,row.kind,value=>{
            if (row.auto===value) overrides.delete(row.index); else overrides.set(row.index,value);
            const y=window.scrollY;
            apply();
            window.scrollTo(0,y);
          }));
        }
        tr.append(cell);
      });
    }
    wrap.append(t);
    if(data.length===1) wrap.append(node('p','해당 자료가 없습니다.'));
    return wrap;
  }
  const actions=(title,data,expand=true)=>[
    btn('표 복사',()=>copy(data)),
    btn('엑셀 다운로드',()=>download(title+'.xlsx',[{name:title,rows:data}])),
    ...(expand?[btn('크게 보기',()=>modal(title,el=>el.append(controls(...actions(title,data,false)),table(title,data))))]:[])
  ];
  function section(title,desc='') {
    const el=node('article'), heading=node('div'), info=node('div'),tools=controls();
    info.append(node('h2',title));
    if(desc) info.append(node('p',desc));
    heading.append(info,tools);
    el.append(heading);
    $('sections').append(el);
    return {el,tools};
  }
  function reportTable(title,desc,build,extra=()=>[],collapse='',edit=false) {
    const {el,tools}=section(title,desc), body=node('div');
    const draw=()=>{
      const visible=!collapse || opts[collapse];
      tools.replaceChildren();
      if(collapse) {
        const b=btn(visible?'접기':'펼쳐보기',()=>{opts[collapse]=!visible;draw();});
        b.setAttribute('aria-expanded',String(!!visible));
        tools.append(b);
      }
      if(!visible){body.replaceChildren();return;}
      const data=build();
      tools.append(...extra(draw),...actions(title,data));
      body.replaceChildren(table(title,data,edit));
    };
    el.append(body);draw();
  }
  function toggle(key,title,alternative,draw) {
    const b=btn(opts[key]?alternative:title,()=>{opts[key]=!opts[key];draw();});
    b.setAttribute('aria-pressed',String(!!opts[key]));return b;
  }
  const data=k=>ClinicTables[k](result,opts);
  const gapReports=new Map();
  function collectIntervals(r) {
    gapReports.clear();
    if(!r.hasShots)return;
    gapReports.set('',ClinicCarm.gaps(r.shotRows,r.hasCarm));
    const byRoom=new Map(r.rooms.map(room=>[room,[]]));
    for(const row of r.shotRows) {
      if(!row.room)continue;
      if(!byRoom.has(row.room))byRoom.set(row.room,[]);
      byRoom.get(row.room).push(row);
    }
    for(const [room,records] of byRoom)gapReports.set(room,ClinicCarm.gaps(records,r.hasCarm));
  }
  const intervalSheet=(room='')=>ClinicCarm.intervalSheet(gapReports,room,$('period').textContent);
  function compareRooms(block) {
    if(gapReports.size<=2)return;
    const rows=[['진료실','씨암 평균','기타 평균','총 평균']];
    for(const [room,{groups}] of gapReports) {
      if(room)rows.push([room,...groups.map(g=>g.count?g.mean+'일':'—')]);
    }
    const wrap=table('진료실별 평균 주사간격',rows);
    wrap.classList.add('gap-rooms');
    [...wrap.querySelectorAll('tbody tr')].forEach((tr,i)=>{
      const room=rows[i+1][0];
      const detail=btn(room+' →',()=>carmDetails(false,room));
      detail.setAttribute('aria-label',room+' 주사간격 분포 보기');
      tr.cells[0].replaceChildren(detail);
      gapReports.get(room).groups.forEach((g,j)=>{
        if(g.count)tr.cells[j+1].append(node('small',num(g.count)+'건'));
      });
    });
    block.append(wrap);
  }
  const context=()=>({...result,download,storageKey,openAge});
  function openAge(unit='range',date) {
    modal('신환 연령별 내원',el=>ClinicAge.mount(el,{...context(),unit,date}));
  }
  $('newAge').onclick=()=>openAge();
  $('weekly').onclick=()=>modal('주간통계 데이터',el=>ClinicWeekly.mount(el,context()));
  $('print').onclick=()=>window.print();

  function oneShot() {
    modal('주사 1회자',el=>{
      function show(){
        const rows=data('oneShot');
        const title=opts.newOnly?'주사 1회자_초진 포함':'주사 1회자_전체';
        el.replaceChildren(controls(selector('주사 1회자 범위',[['all','전체'],['new','신환·90일 초진 포함']],opts.newOnly?'new':'all',v=>{
          opts.newOnly=v==='new';show();
        }),...actions(title,rows,false)),node('p','조회 기간에 주사 1회인 환자 '+(rows.length-1)+'명 · 연락처가 포함된 파일은 안전하게 관리하세요.'),table(title,rows));
      }
      show();
    });
  }
  function carmDetails(showFrequency,initialRoom='') {
    const title=showFrequency?'초진환자 주사 횟수 분포':'주사간격 분포';
    modal(title,el=>{
      const draw=(room='',limit=5)=>{
        const g=gapReports.get(room);
        const rows=showFrequency?ClinicCarm.report(result.rows,result.rooms,limit,result.hasCarm,result.shotRows).frequency:g.intervals;
        const filter=showFrequency
          ?selector('마지막 구간',[3,4,5,6,7,8,9,10].map(n=>[String(n),n+'회 이상']),String(limit),v=>draw('',+v))
          :selector('진료실',Array.from(gapReports.keys(),r=>[r,r||'전체 진료실']),room,v=>draw(v));
        const matrix=showFrequency?rows:intervalSheet(room);
        el.replaceChildren(controls(filter,...actions(title,matrix,false)),node('p',showFrequency?
          '첫 초진일부터 재진 때의 주사까지 포함합니다. 비율은 종류별 주사 경험 환자 기준입니다.':
          $('period').textContent+' · 환자별로 연속된 두 주사일 사이를 1건으로 셉니다. 비율은 종류별 간격 건수 기준입니다.'));
        if(!showFrequency){
          const graph=node('div','', 'viz-gap');
          ClinicCharts.histogram(graph,g); el.append(graph);
        }
        el.append(table(title,rows));
        if($('dialog').open)filter.focus({preventScroll:true});
      };
      draw(initialRoom);
    });
  }
  $('export').onclick=()=>{
    const list=[
      ['요약_진료실',ClinicTables.summary(result,{...opts,expanded:true,summaryMemo:true})],
      ['연령대별_진료실',ClinicTables.age(result,{...opts,compact:false,ageMemo:true})],
      ['일자별',data('daily')],['최초주사전환',data('conversion')]
    ];
    if(result.hasShots) {
      const c=ClinicCarm.report(result.rows,result.rooms,5,result.hasCarm,result.shotRows);
      if(result.hasCarm)list.push(['씨암_기타주사',c.summary]);
      list.push(['초진주사분포',c.frequency],['주사간격',intervalSheet()]);
    }
    download((mode==='bit'?'비트':'의사랑')+'_외래통계.xlsx',list.map(([name,rows])=>({name,rows})));
  };
  function roomGraph() {
    const rooms=result.summary.slice(0,-1),top=Math.max(1,...rooms.map(r=>r.initial));
    const {el,tools}=section('진료실별 초진 환자','진료실별 고유 차트 수입니다. 한 환자가 여러 진료실에 있으면 전체와 합계가 다를 수 있습니다.');
    const bars=node('div',null,'bars');
    rooms.forEach(r=>{
      const row=node('div'),track=node('i'),bar=node('b');
      bar.style.width=(r.initial*100/top)+'%';track.append(bar);
      row.append(node('span',r.room),track,node('strong',num(r.initial)+'명'));bars.append(row);
    });
    tools.append(btn('수치 복사',()=>copy([['진료실','초진 환자수'],...rooms.map(r=>[r.room,r.initial])])));
    el.append(bars);
  }
  function showMetrics(s,visits,shots) {
    $('metrics').replaceChildren();
    const cells=[
      ['총환자수',visits?s.people:null,'차트번호 기준'],
      ['총내원수',visits?s.visits:null,'환자당 평균 '+(visits?fixed(s.patientAvg):'—')],
      ['초진 환자',s.initial,result.rows.some(r=>r.kind==='first')?'신환·90일 구분 미제공 포함':'90일 초진 '+s.ninety+'건 포함'],
      ['초진 주사처방률',shots?percent(s.initialRate):null,'초진 당일 기준'],
      ['초진 재내원율',visits?percent(s.revisitRate):null,'2회 이상 내원'],
      ['초진 평균 내원',visits?fixed(s.avgVisits):null,'초진 환자당 횟수'],
      ['재진 환자',visits?s.returnPeople:null,'재진 고유 차트'],
      ['재진 내원',visits?s.returns:null,'재진 내원 건수'],
      ['재진 주사처방률',visits&&shots?percent(s.returnRate):null,'재진 차트 기준'],
      ['재진 평균 내원',visits?fixed(s.returnAvg):null,'재진 환자의 전체 내원']
    ];
    for(const [label,value,note] of cells) {
      const el=node('div');
      el.append(node('span',label),node('strong',num(value)),node('small',note));
      $('metrics').append(el);
    }
  }
  function render() {
    const r=result,{hasVisits:v,hasShots:s}=r,dated=r.daily.length;
    $('report').hidden=false;$('guide').hidden=true;
    $('period').textContent=(demo?'예시 자료　':'')+(dated?(r.start||r.daily[0].date)+' ~ '+(r.end||r.daily.at(-1).date):'날짜 미확인');
    const roomCount = format ? r.rooms.filter(room=>room!=='미지정').length : r.rooms.length;
    $('count').textContent='진료실 '+roomCount+'곳 · 내원경로 '+(parsed.contacts.size?num(parsed.contacts.size)+'건':'미업로드')+' · 통합 엑셀에는 집계만 포함됩니다.';
    const notes=$('notes');
    notes.replaceChildren();
    const messages=[...r.warnings];
    if(!s) messages.push('주사 자료가 없어 주사 지표는 —로 표시합니다.');
    if(!v) messages.push('내원 내역을 추가하면 재진·전체 내원과 재내원율이 표시됩니다.');
    if(parsed.carm.length && !r.hasCarm) messages.push('씨암 자료의 처방코드·날짜·진료실과 주사 표시를 확인하세요. '+r.carmMessage);
    if(messages.length) notes.append(node('div',messages.join('　'),'warning'));
    const dates=btn('파일 날짜 인식',()=>modal('파일 날짜 인식',el=>el.append(table('날짜 인식',[
      ['시트','날짜 열','대상 행','인식','미인식','시작일','종료일'],
      ...parsed.dates.map(d=>[d.sheet,d.header||'—',d.count,d.valid,d.count-d.valid,d.min||'—',d.max||'—'])
    ]))));
    const chart=btn('결과 그래프',()=>modal('연령대별 통계 그래프',el=>ClinicAge.chart(el,context())));
    const overview=btn('한눈에 보기',()=>modal('연령대별 통계 한눈에 보기',el=>ClinicAge.overview(el,context())));
    const intervals=btn('주사간격 분포',()=>carmDetails(false));
    intervals.disabled=!s;
    if(!s) intervals.title='주사 자료를 추가하세요.';
    const tools=controls(intervals,dates,chart,overview);
    if(s) tools.append(btn('주사 1회자 보기 · '+num(r.oneShot.length)+'명',oneShot),
      btn('전체 1회자 다운로드',()=>download('주사 1회자.xlsx',[{name:'주사 1회자',rows:ClinicTables.oneShot(r)}])));
    notes.append(tools);
    $('weekly').disabled=$('newAge').disabled=!dated;
    showMetrics(r.summary.at(-1),v,s);
    $('sections').replaceChildren();
    collectIntervals(r);
    const block=ClinicCharts.mount($('sections'),r,gapReports.get(''),()=>carmDetails(false));
    if(block)compareRooms(block);
    roomGraph();
    reportTable('요약 통계','초진과 재진 환자 수는 각각 고유 차트 기준입니다. 내원율의 분모는 초진 환자 수입니다.'+(format==='legacy'?' 초진 환자의 이후 내원과 주사는 초진 진료실 기준입니다.':''),
      ()=>data('summary'),draw=>[
        toggle('expanded','1~8회 상세보기','1~5회로 보기',draw),
        toggle('summaryMemo','기타 메모 보기','기타 메모 숨기기',draw)
      ]);
    if (dated && s) reportTable('초진 후 최초 주사 전환','초진 당일 주사가 없었던 환자를 기준으로, 내원일과 일치하는 첫 주사 회차를 표시합니다.',
      ()=>data('conversion'));
    if(r.hasCarm) {
      reportTable('진료실별 씨암 · 기타주사',r.carmMessage+' · 기타는 전체 주사에서 씨암을 뺀 건수입니다. 처방률은 각 구분의 내원 건수 기준입니다.',
        ()=>ClinicCarm.report(r.rows,r.rooms,5,r.hasCarm,r.shotRows).summary,()=>[
          btn('초진환자 횟수 분포',()=>carmDetails(true)),btn('주사간격 분포',()=>carmDetails(false))]);
    } else if (s) {
      const sec=section('주사 횟수와 간격','씨암 파일을 추가하면 씨암과 기타 주사로 나누어 볼 수 있습니다.');
      sec.tools.append(btn('초진환자 횟수 분포',()=>carmDetails(true)),btn('주사간격 분포',()=>carmDetails(false)));
    }
    reportTable('일자별 상세 통계','날짜를 확인할 수 있는 내원만 포함합니다.',()=>data('daily'),()=>[],'dailyOpen');
    const repeated=r.duplicates.filter(x=>x.duplicate);
    reportTable('중복 초진·신환 목록','중복 '+repeated.length+'건 · 자동 90일 초진 '+repeated.filter(x=>x.auto==='90').length+
      '건 · 직전 진료일은 조회 전 기록도 참조합니다. 보정은 현재 분석에만 적용됩니다.',()=>data('duplicates'),
      ()=>[btn('자동 판정으로 복원',()=>{overrides.clear();apply();})],'duplicatesOpen',true);
    reportTable('연령대별 통계','연령이 확인되지 않는 환자는 연령 미상으로 표시합니다. 주사 회차 비율은 초진 당일 주사 환자 기준입니다.',
      ()=>data('age'),draw=>[
        btn('그래프로 보기',chart.onclick),btn('한눈에 보기',overview.onclick),
        toggle('compact','회차 간략히','회차 펼치기',draw),
        toggle('ageMemo','기타 메모 보기','기타 메모 숨기기',draw)
      ]);
  }

  function months(r){
    const el=$('months'),{min,max,total,valid}=r.range;
    el.replaceChildren();
    el.append(node('span',min?'자료 기간 '+min+' ~ '+max+' · 날짜 인식 '+num(valid)+' / '+num(total)+'건':'날짜를 읽을 수 없습니다. 파일 날짜 인식을 확인하세요.'));
    const keys=new Set((format==='legacy'?parsed.rows:parsed.rows.concat(parsed.visits)).filter(x=>x.date).map(x=>x.date.slice(0,7)));
    for(const key of [...keys].sort()){
      const [year,month]=key.split('-').map(Number);
      const from=key+'-01',to=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
      const b=btn(year+'년 '+month+'월',()=>{$('start').value=from;$('end').value=to;apply();});
      b.setAttribute('aria-pressed',String(r.start===from&&r.end===to));
      el.append(b);
    }
  }
  function hide(){
    gapReports.clear();
    $('report').hidden=true;$('guide').hidden=false;
    for(const id of ['sections','metrics','notes','content']) $(id).replaceChildren();
    result=null;
  }
  function apply() {
    if(!parsed) return status('먼저 '+(mode==='bit'?'외래환자':daily?'외래 일일마감':'진료실별 초진')+' 파일을 선택하세요.',true);
    const start=$('start').value,end=$('end').value,keyword=$('keyword').value.trim();
    if (start && end && start>end) return status('시작일이 종료일보다 늦습니다. 날짜를 확인하세요.'+(result?' 이전 결과를 유지합니다.':''),true);
    const extraCodes=$('codes').value.split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean);
    result=ClinicEngine.compute(mode,parsed,{start,end,keyword,overrides,extraCodes});
    months(result);
    if (!result.rows.length) {
      const {min,max}=result.range;
      hide();
      $('uploads').open=true;$('guide').hidden=true;
      if(format==='legacy' && min) return status('선택한 기간에 초진이 없습니다. 초진일이 포함된 기간을 선택하세요.',true);
      return status(min?'선택한 기간에 내원이 없습니다. 자료 기간은 '+min+' ~ '+max+'입니다. 위에서 월 또는 전체 기간을 선택하세요.':
        '진료 날짜가 확인되지 않았습니다. 내원일 열 또는 파일명을 확인하세요. '+parsed.warnings.join(' · '),true);
    }
    if(keyword) opts.summaryMemo=opts.ageMemo=true;
    status((demo?'합성 예시 · ':'')+(start||end?'기간 적용 완료 · ':'전체 기간 · ')+num(result.rows.length)+'건을 집계했습니다.');
    render();
    $('run').textContent='기간 적용';
  }
  function reset(){
    revision++;demo=false;hadMain=false;parsed=null;storageKey='';overrides.clear();initOptions();
    $('form').reset();
    $('months').replaceChildren();
    $('custom').hidden=true;$('uploads').open=true;$('run').disabled=false;$('run').textContent='통계 계산';
    hide();status();
  }
  // Scope aggregate entries to the selected source files. Only an opaque digest is used as a key.
  async function identity(files) {
    if (!globalThis.crypto?.subtle) return '';
    const meta=JSON.stringify(files.map(f=>[f.name,f.size,f.lastModified]));
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(meta));
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  }
  async function process(event) {
    const ticket=++revision;
    // Never match a new facility's chart numbers against the prior contact list.
    const replaced=event.target===$('mainFile') && hadMain;
    if(replaced) for(const f of fields) if(f!==$('mainFile')) f.value='';
    const selections=Object.fromEntries(fields.map(el=>[el.dataset.file,el.disabled?[]:[...el.files]]));
    hadMain=!!selections.main.length;
    if(demo||replaced){ $('keyword').value='';$('start').value='';$('end').value='';$('codes').value=''; }
    if(event.target===$('carmFile')) $('codes').value='';
    demo=false;hide();parsed=null;overrides.clear();initOptions();$('months').replaceChildren();
    $('custom').hidden=!selections.carm.length;
    if(!selections.main.length) {
      $('run').disabled=false;
      return status('기본 자료를 선택하면 함께 계산합니다.');
    }
    $('run').disabled=true;
    status('선택한 파일을 브라우저에서 읽고 있습니다…');
    try {
      const files={};
      for (const [name,list] of Object.entries(selections)){
        files[name]=[];
        for (const file of list) {
          files[name].push(await ClinicImport.read(file));
          if(ticket!==revision)return;
        }
      }
      const key=await identity(selections.main);
      if(ticket!==revision)return;
      storageKey=key&&format ? format+'/'+key : key;
      parsed=ClinicImport.parse(mode,files,format);
      if(mode==='ys' && !parsed.rows.some(r=>r.date)){
        parsed=null;
        return status('외래·초진 자료에서 날짜를 확인할 수 없습니다. 초진일 또는 진료일자가 포함된 일별 파일명을 확인하세요.',true);
      }
      apply();
      if(replaced && result) status('기본 자료가 변경되어 조회 조건과 이전 보조 파일을 비웠습니다. 필요한 보조 파일을 다시 선택하세요.');
    } catch (err) {
      if(ticket!==revision)return;
      hide();parsed=null;
      status(/^(?:파일|엑셀|초진 파일|외래환자 파일)/.test(err.message)?err.message:'파일을 해석하지 못했습니다. 파일 형식과 필수 열을 확인하세요.',true);
    } finally {if(ticket===revision)$('run').disabled=false;}
  }

  function example() {
    reset();demo=true;storageKey=format ? format+'/demo-v1' : 'demo-v1';
    const book=(name,rows)=>({name:name+'.xlsx',sheets:[{name:'예시',rows}]});
    // Deterministic fictitious histories spanning two months for testing date filters.
    const rows=[['초/재','차트번호','진료실','마취','연령','접수메모','수진자명','내원일']];
    const rx=[['차트번호','처방일자','진료실','처방코드']];
    let seed=319, seq=0;
    const rand=n=>{seed=seed*16807%2147483647;return seed%n;};
    for(let start=0;start<50;start++){
      const volume=5+rand(14);
      for(let j=0;j<volume;j++){
        const id='T'+(++seq),room=(rand(5)%3+1)+'진료실',age=8+rand(76),count=1+rand(5);
        for(let day=start,i=0;i<count&&day<50;i++,day+=2+rand(14)){
          const date=new Date(Date.UTC(2026,9,12+day)).toISOString().slice(0,10);
          const kind=i?(i===2&&seq%19===0?'신환':'재진'):(seq%6?'신환':'90일초진');
          const shot=rand(10)<(i?4:6);
          rows.push([kind,id,room,shot?'●':'',age,shot?'주사경과':'','예시 '+seq,date]);
          if(shot&&rand(2))rx.push([id,date,room,'C-ARM']);
        }
      }
    }
    const files={carm:[book('씨암',rx)]};
    if(mode==='bit') files.main=[book('외래환자',rows)];
    else {
      const all=rows.slice(1);
      if (daily) files.main=[book('외래 완료환자',rows)];
      else files.main=['1진료실','2진료실','3진료실'].map(room=>book(room,[rows[0],...all.filter(r=>r[2]===room&&r[0]!=='재진')]));
      if (!daily) files.visits=[book('내원',[rows[0],...all])];
      files.injections=[book('주사',[rows[0],...all.filter(r=>r[3])])];
    }
    parsed=ClinicImport.parse(mode,files,format);
    $('custom').hidden=false;
    $('uploads').open=true;
    apply();
  }
  for (const f of fields) f.onchange=process;
  $('form').onsubmit=e=>{e.preventDefault();apply();};
  $('clearDates').onclick=()=>{ $('start').value='';$('end').value='';if(parsed)apply(); };
  $('reset').onclick=reset;
  $('demo').onclick=example;
  for(const id of ['start','end','keyword','codes']) $(id).oninput=()=>{
    if(parsed) status('조회 조건이 바뀌었습니다. 기간 적용을 누르면 아래 결과가 갱신됩니다.');
  };
})();
