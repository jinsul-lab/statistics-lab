// Charts take aggregates only. No chart numbers, file names or contacts are rendered here.
(() => {
  'use strict';
  const number = n => n.toLocaleString('ko-KR');
  const shift = (date,days) => new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
  const short = d => d.slice(5).replace('-','/');
  const ratio = (n,total) => total ? (n*100/total).toFixed(1)+'%' : '—';
  function aggregate(rows, weekly=false) {
    const points=new Map();
    const totals={first:0,repeat:0,other:0};
    for(const row of rows) {
      const field=row.kind==='return'?'repeat':row.kind==='other'?'other':'first';
      totals[field]++;
      if(!row.date) continue;
      const date=weekly?shift(row.date,-new Date(row.date).getUTCDay()):row.date;
      if(!points.has(date)) points.set(date,{date,first:0,repeat:0,other:0,total:0,shots:0});
      const p=points.get(date);
      p[field]++;
      p.total++;
      if(row.shot)p.shots++;
    }
    return {points:[...points.values()].sort((a,b)=>a.date.localeCompare(b.date)),totals};
  }
  function ring(el,totals,hasVisits) {
    const fields=[['first','초진','#38e5ba'],['repeat','재진','#94aaff'],['other','미산정','#ffbf7a']];
    const sum=totals.first+totals.repeat+totals.other;
    if(!sum)return;
    let start=0;
    const segments=fields.map(([key,,color])=>{
      const n=100*totals[key]/sum;
      const arc=n?'<circle cx="90" cy="90" r="72" pathLength="100" stroke="'+color+
        '" stroke-dasharray="'+(n-Math.min(n*.08,n===100?0:.95))+' 100" stroke-dashoffset="'+(-start)+'"/>':'';
      start+=n;
      return arc;
    });
    el.innerHTML='<h2>'+(hasVisits?'내원 구성':'초진 자료 구성')+'</h2><div class="viz-ring-body">'+
      '<div class="viz-ring"><svg viewBox="0 0 180 180" aria-hidden="true" fill="none" stroke-width="20">'+
      segments.join('')+'</svg><div><b>'+number(sum)+'</b><span>기록 건수</span></div></div>'+
      '<div class="viz-breakdown">'+fields.map(([k,name,color])=>'<div><i style="background:'+color+'"></i>'+
      name+'<b>'+number(totals[k])+'</b><span>'+ratio(totals[k],sum)+'</span></div>').join('')+'</div></div>'+
      '<p>'+(hasVisits?'방문 건수 기준 · 중복 초진 보정 반영':'내원 파일을 추가하면 재진까지 비교할 수 있어요.')+'</p>';
  }
  function trend(el,report) {
    let weekly=false;
    const series=[['first','초진','#6454df'],['repeat','재진','#018f80'],['shots','주사','#e26b3d']]
      .filter(([k])=>k==='first'||(k==='repeat'?report.hasVisits:report.hasShots));
    const visible=new Set(series.map(([k])=>k));
    el.innerHTML='<div class="viz-top"><h2>내원 추이</h2><div class="viz-switch"><button type="button">일별</button>'+
      '<button type="button">주별</button></div></div><div class="viz-legend"></div>'+
      '<div class="viz-line"></div><div class="viz-read"></div><p class="viz-foot"></p>';
    const find=s=>el.querySelector(s);
    const plot=find('.viz-line'), legend=find('.viz-legend');
    const switches=[...el.querySelectorAll('.viz-switch button')];
    switches.forEach((btn,i)=>btn.onclick=()=>{weekly=!!i;draw();});
    for(const [k,label,color] of series) {
      const b=document.createElement('button');
      b.type='button'; b.innerHTML='<i style="background:'+color+'"></i>'+label;
      b.onclick=()=>{
        if(!visible.has(k))visible.add(k);
        else if(visible.size>1)visible.delete(k);
        draw();
      };
      legend.append(b);
    }
    function draw() {
      const {points}=aggregate(report.rows,weekly);
      const sets=series.filter(([k])=>visible.has(k));
      switches.forEach((b,i)=>b.setAttribute('aria-pressed',String(weekly===!!i)));
      [...legend.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(visible.has(series[i][0]))));
      if(!points.length){plot.textContent='날짜 정보가 있어야 추이를 확인할 수 있습니다.';return;}
      const max=points.reduce((n,p)=>Math.max(n,...sets.map(([k])=>p[k])),1);
      const step=Math.max(1,Math.ceil(max/4/(max>=50?5:1))*(max>=50?5:1));
      const n=points.length;
      const x=i=> n===1?50:1.8+i/(n-1)*96.4;
      const y=v=>98-94*v/(4*step);
      const paths=sets.map(([k,,color])=>{
        const line=points.map((p,i)=>(i?' L':'M')+(10*x(i)).toFixed(2)+' '+(3*y(p[k])).toFixed(2)).join('');
        return '<defs><linearGradient id="viz-'+k+'" x1="0" y1="0" x2="0" y2="1">'+
          '<stop stop-color="'+color+'" stop-opacity=".26"/><stop offset="1" stop-color="'+color+'" stop-opacity=".015"/></linearGradient></defs>'+
          '<path fill="url(#viz-'+k+')" d="'+line+' L'+10*x(n-1)+' 294 L'+10*x(0)+' 294 Z"/>'+
          '<path class="viz-path" stroke="'+color+'" vector-effect="non-scaling-stroke" d="'+line+'"/>';
      });
      const labels=new Set(Array.from({length:5},(_,i)=>Math.round(i*(n-1)/4)));
      const axes=Array.from({length:5},(_,i)=>'<div class="viz-rule" style="top:'+y(i*step)+'%"><span>'+number(i*step)+'</span></div>').join('');
      plot.innerHTML=axes+'<svg aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none">'+paths.join('')+'</svg>'+
        [...labels].map(i=>'<small style="left:'+x(i)+'%">'+short(points[i].date)+'</small>').join('')+
        '<div class="viz-marker"></div><input type="range" min="0" max="'+(n-1)+'" step="1" value="'+(n-1)+'" aria-label="내원 추이 날짜별 수치">';
      const input=plot.querySelector('input'),read=find('.viz-read');
      function show(i){
        const p=points[i];if(!p)return;
        const label=weekly?short(p.date)+' – '+short(shift(p.date,6)):p.date;
        find('.viz-marker').innerHTML='<span style="left:'+x(i)+'%"></span>'+sets.map(([k,,c])=>
          '<b style="left:'+x(i)+'%;top:'+y(p[k])+'%;background:'+c+'"></b>').join('');
        read.innerHTML='<strong>'+label+'</strong>'+sets.map(([k,name,c])=>'<span><i style="background:'+c+'"></i>'+name+
          ' <b>'+number(p[k])+'</b>건</span>').join('');
        input.setAttribute('aria-valuetext',read.textContent);
      }
      input.oninput=()=>show(+input.value);
      input.onpointermove=e=>{
        if(e.pointerType!=='mouse')return;
        const box=input.getBoundingClientRect();
        const i=Math.min(n-1,Math.max(0,Math.round(((e.clientX-box.left)/box.width-.018)/.964*(n-1))));
        if(i!==+input.value){input.value=i;show(i);}
      };
      show(n-1);
      find('.viz-foot').textContent=(weekly?'일~토 중 선택한 기간만 합산':'자료가 있는 날짜만 표시')+
        ' · 초진과 재진은 내원 건수'+(report.hasShots?' · 주사는 내원과 일치한 건수':'');
    }
    draw();
  }
  // Use the same bin counts as the export. The 14+ bucket is for display only.
  function histogram(el,gaps) {
    const {groups,intervals}=gaps;
    const bins=intervals.slice(1);
    const active=groups.flatMap((g,i)=>g.count?[i]:[]);
    const combined=active.length>1;
    const labels=['씨암 간격','기타 간격','총 간격'];
    const counts=groups.map((_,j)=>bins.map(row=>row[1+2*j]));
    let selected=null, byRate=true, day=0;
    const cards=groups.map((g,i)=>{
      const value=g.count?'<strong>'+g.mean+'</strong>일':'<strong>—</strong>';
      const median=g.count?'<span>중앙값 '+number(g.median)+'일</span>':'';
      const top=g.count?Math.max(...counts[i]):0;
      const modes=g.count?bins.filter((b,k)=>counts[i][k]===top).map(b=>b[0]):[];
      const note=!g.available?'씨암 자료 필요':!g.count?'반복 주사 없음':
        number(g.patients)+'명 · 간격 '+number(g.count)+'건'+
        (modes.length===1?'<span>최다 구간 '+modes[0]+'</span>':'');
      const interactive=combined&&g.count;
      const tag=interactive?'button':'div';
      return '<'+tag+' class="gap-card gap-'+g.key+'"'+(interactive?
        ' type="button" aria-pressed="false" title="이 종류만 보기 · 한 번 더 누르면 전체 비교"':'')+'>'+
        '<span class="gap-name"><i></i>'+labels[i]+'</span>'+
        '<span class="gap-value">평균 '+value+median+'</span><small>'+note+'</small></'+tag+'>';
    });
    el.innerHTML='<div class="gap-cards">'+cards.join('')+'</div>'+
      '<div class="gap-plot"></div><p class="viz-foot">'+
      (groups[0].available?'씨암과 기타는 내원과 연결된 주사 중 유형이 확인된 날짜만 셉니다. ':'씨암 처방 파일을 추가하면 종류별 간격이 표시됩니다. ')+
      '총 간격은 종류가 바뀐 날도 이어서 계산합니다. 같은 환자의 같은 날짜는 한 번만 세고, 14일 이상도 평균에는 실제 일수를 씁니다.</p>';
    const plot=el.querySelector('.gap-plot');
    if(!active.length) {
      plot.innerHTML='<p class="viz-empty">서로 다른 두 날짜에 주사한 환자가 없습니다. 조회 기간을 넓혀 보세요.</p>';
      return;
    }
    plot.innerHTML='<div class="gap-controls"><div class="gap-hint">'+
      (combined?'<button type="button">전체 비교</button><span>위 카드를 누르면 한 종류만 볼 수 있어요.</span>':'<b>총 간격 분포</b>')+
      '</div><div class="viz-switch"><button type="button">비율</button><button type="button">건수</button></div></div>'+
      '<div class="viz-hist"></div><div class="gap-read"></div>';
    const hist=plot.querySelector('.viz-hist'), read=plot.querySelector('.gap-read');
    const switches=[...plot.querySelectorAll('.viz-switch button')];
    const compare=plot.querySelector('.gap-hint button');
    const buttons=el.querySelectorAll('.gap-card');
    const count=(i,j)=>counts[j][i];
    const totalBins=counts[2];
    day=totalBins.indexOf(Math.max(...totalBins));
    buttons.forEach((b,i)=>{
      if(b.tagName==='BUTTON')b.onclick=()=>{selected=selected===i?null:i;draw();};
    });
    if(compare)compare.onclick=()=>{selected=null;draw();};
    switches.forEach((b,i)=>b.onclick=()=>{byRate=i===0;draw();});
    function draw(){
      const shown=selected===null?active:[selected];
      const val=(i,j)=>byRate?count(i,j)*100/groups[j].count:count(i,j);
      const peak=Math.max(...bins.flatMap((_,i)=>shown.map(j=>val(i,j))));
      const step=byRate?Math.min(25,Math.ceil(peak/4)):Math.ceil(peak/4/(peak>=50?5:1))*(peak>=50?5:1);
      const ceiling=4*step;
      switches.forEach((b,i)=>b.setAttribute('aria-pressed',String(byRate===(i===0))));
      if(compare)compare.setAttribute('aria-pressed',String(selected===null));
      buttons.forEach((b,i)=>{
        if(b.tagName==='BUTTON')b.setAttribute('aria-pressed',String(i===selected));
      });
      const rules=Array.from({length:5},(_,i)=>'<div class="viz-rule" style="top:'+i*25+'%"><span>'+
        number((4-i)*step)+(byRate?'%':'')+'</span></div>').join('');
      hist.innerHTML=rules+bins.map((b,i)=>'<div class="gap-bin">'+shown.map(j=>{
        const h=100*val(i,j)/ceiling;
        return '<i class="gap-'+groups[j].key+'" style="height:'+h+'%"></i>';
      }).join('')+'<small>'+(i===13?'14+':i+1)+'<span>일</span></small></div>').join('')+
        '<input type="range" min="0" max="13" step="1" value="'+day+'" aria-label="주사간격 분포, 일 단위">';
      const control=hist.querySelector('input'),columns=hist.querySelectorAll('.gap-bin');
      function inspect(i) {
        columns[day].classList.remove('inspected');
        day=i;columns[i].classList.add('inspected');
        read.innerHTML='<strong>'+bins[i][0]+'</strong>'+shown.map(j=>'<span class="gap-'+groups[j].key+'"><i></i>'+
          labels[j]+' <b>'+number(count(i,j))+'건</b> '+ratio(count(i,j),groups[j].count)+'</span>').join('');
        control.setAttribute('aria-valuetext',Array.from(read.children,t=>t.textContent).join(', '));
      }
      control.oninput=()=>inspect(+control.value);
      control.onpointermove=e=>{
        if(e.pointerType!=='mouse')return;
        const rect=hist.getBoundingClientRect();
        const i=Math.max(0,Math.min(13,Math.floor(14*(e.clientX-rect.left)/rect.width)));
        if(day!==i){control.value=i;inspect(i);}
      };
      inspect(day);
    }
    draw();
  }
  function mount(parent,report,gaps,open) {
    const grid=document.createElement('div');grid.className='viz-grid';
    grid.innerHTML='<section class="viz-trend"></section><section class="viz-donut"></section>';
    trend(grid.firstElementChild,report);
    ring(grid.lastElementChild,aggregate(report.rows).totals,report.hasVisits);
    parent.append(grid);
    if(report.hasShots){
      const block=document.createElement('section');block.className='viz-gap';
      block.innerHTML='<div class="viz-top"><h2>평균 주사간격</h2><button type="button">주사간격 분포 상세 →</button></div><div></div>';
      block.querySelector('button').onclick=()=>open();
      histogram(block.lastElementChild,gaps);parent.append(block);
      return block;
    }
  }
  const api={aggregate,histogram,mount};
  globalThis.ClinicCharts=api;
  if (typeof module==='object') module.exports=api;
})();
