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
  function histogram(el,gaps) {
    const bins=gaps.intervals.slice(1).map(r=>r[5]);
    const peak=Math.max(...bins);
    if(!peak){
      el.innerHTML='<p class="viz-empty">이 기간에 서로 다른 날 두 번 이상 주사한 기록이 없습니다. 기간을 넓혀 보세요.</p>';
      return;
    }
    const mode=bins.indexOf(peak);
    el.innerHTML='<div class="viz-gap-label">평균 <strong>'+gaps.mean+'일</strong> · '+number(gaps.count)+
      '개 간격 <span>가장 많은 간격 <b>'+gaps.intervals[mode+1][0]+'</b></span></div><div class="viz-hist">'+bins.map((count,i)=>{
        const tag=gaps.intervals[i+1][0]+' · '+number(count)+'건 · '+ratio(count,gaps.count);
        return '<div tabindex="0" role="img" aria-label="'+tag+'" data-label="'+tag+'" class="'+(peak===count?'peak':'')+'">'+
          '<div style="height:'+count/peak*100+'%"><span>'+number(count)+'</span></div><small>'+(i===13?'14+':i+1)+'</small></div>';
      }).join('')+'</div><p class="viz-foot">일 단위 · 14일 이상은 한 구간에 포함합니다.</p>';
  }
  function mount(parent,report,gaps,open) {
    const grid=document.createElement('div');grid.className='viz-grid';
    grid.innerHTML='<section class="viz-trend"></section><section class="viz-donut"></section>';
    trend(grid.firstElementChild,report);
    ring(grid.lastElementChild,aggregate(report.rows).totals,report.hasVisits);
    parent.append(grid);
    if(report.hasShots){
      const block=document.createElement('section');block.className='viz-gap';
      block.innerHTML='<div class="viz-top"><h2>주사간격 분포</h2><button type="button">진료실별 상세 보기 →</button></div><div></div>';
      block.querySelector('button').onclick=open;
      histogram(block.lastElementChild,gaps);parent.append(block);
    }
  }
  const api={aggregate,histogram,mount};
  globalThis.ClinicCharts=api;
  if (typeof module==='object') module.exports=api;
})();
