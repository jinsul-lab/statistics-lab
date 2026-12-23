'use strict';
// Run from the repository with node work/test_clinic_registry.cjs. No external requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'jinsulmap');
const html = fs.readFileSync(path.join(dir, 'jinsulmap.html'), 'utf8').replace(/\r/g, '');
const national = JSON.parse(fs.readFileSync(path.join(dir, 'data/clinics/registry.json'), 'utf8'));
const all = ['정형외과','신경외과','마취통증의학과','재활의학과'];
const center = {lng:126.977918351844, lat:37.566370776634};
const state = {requestToken:1};
const memory = new Map();
const context = vm.createContext({
  scanState:state, SCAN_SPECIALTY_ORDER:all, AbortController, setTimeout, clearTimeout,
  HIRA_SPECIALTY_CODES:Object.fromEntries(all.map((name,i)=>[name,['05','06','09','21'][i]])),
  localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)},
  scanApiErrorMessage:e=>e.message,fetch:async()=>({ok:true,json:async()=>national})
});
function between(a,b) {
  const start=html.indexOf(a), stop=html.indexOf(b,start);
  assert(start>=0&&stop>start,a);
  return html.slice(start,stop);
}
vm.runInContext([
  between('const SCAN_CLINIC_CRITERIA_VERSION=', '/* CLINIC_CRITERIA_V377_END */'),
  between('function scanHaversineMeters(', 'function scanNumber('),
  between('function scanClinicCohort(', 'function scanClinicCriteriaNote('),
  between('// CLINIC_REGISTRY_BEGIN','function scanFormatHiraDate(')
].join('\n'),context);
const lost=['연세공감마취통증의학과의원','을지로일등정형외과의원','현명신경외과의원','화이팅마취통증의학과의원',
  '화인마취통증의학과의원','명동더그랜드롯데호텔디에이의원','명동비엘에스의원','이준걸통증의원'];
const error=async()=>{throw Error('99');};
const run=(selected=all,current=()=>true,notify=()=>{})=>context.scanFetchHiraCompetition(selected,center,1000,1,current,notify);
const evidence=(n)=>({specialistsComplete:true,specialists:[{dgsbjtCd:'05',dtlSdrCnt:n}],checkedAt:new Date().toISOString()});
async function main(){
  const db=await context.scanReadRegistry();
  assert.equal(db.count,12267);
  assert.equal(db.clinicCount,37879);
  assert.equal(db.rows.filter(r=>r.slice(8).some(n=>n>0)).length,6057);
  assert.equal(new Set(db.rows.map(r=>r[0])).size,db.count);
  assert(db.updates.every(v=>context.scanValidClinicRow(v.row)));
  const quarter=context.scanSavedClinics({...db,updates:[]},all,center,1000);
  assert.equal(quarter.size,46);
  assert.equal([...quarter.values()].filter(p=>p.competitionAssessment.status==='competitor').length,28);
  state.registrySource=context.scanReadRegistry;
  context.scanFetchHiraSpecialty=error;
  const down=await run();
  assert.equal(down.errorLabels.length,4);
  assert(!down.unavailable);
  assert.equal(down.competitors.length,29);
  assert.equal(down.declared.length,18);
  assert.equal(down.places.length,47);
  assert.equal(new Set(down.places.map(p=>p.name)).size,47);
  for(const name of lost)assert(down.competitors.some(p=>p.name===name),name);
  assert(down.places.every((p,i,a)=>p.distance<=1001&&(!i||a[i-1].distance<=p.distance)));
  for(const [i,name] of all.entries()){
    const one=await run([name]);
    assert.equal(one.competitors.length,[11,2,13,6][i]);
    assert(one.competitors.every(p=>p.competitionAssessment.specialistCounts[name]>0));
  }
  const sample=down.competitors.find(p=>p.name==='현명신경외과의원');
  context.scanFetchHiraSpecialty=async n=>n===all[1]?[{...sample,specialties:[n]}]:error();
  const partial=await run();
  assert.equal(partial.places.filter(p=>p.ykiho===sample.ykiho).length,1);
  assert.equal(partial.errorLabels.length,3);
  const changed={...sample,doctorCount:97,competitionAssessment:undefined};
  context.scanSpecialistEvidence=error;
  context.scanFetchHiraSpecialty=async n=>n===all[1]?[{...changed,specialties:[n]}]:error();
  const stages=[];
  const kept=await run(all,()=>true,info=>{
    const matched=info.places.find(p=>p.ykiho===sample.ykiho);
    stages.push(matched?.competitionAssessment?.status);
  });
  assert(stages.length>=3&&stages.every(s=>s==='competitor'));
  assert(kept.competitors.some(p=>p.ykiho===sample.ykiho&&p.refreshFailed));
  context.scanFetchHiraSpecialty=async n=>n===all[1]?[{...changed,ykiho:'replacement',specialties:[n]}]:error();
  const replacement=await run();
  assert(!replacement.competitors.some(p=>p.name===sample.name));
  assert(replacement.declared.some(p=>p.ykiho==='replacement'&&p.competitionAssessment.specialistCount===null));
  const fresh={name:'가상신규의원',address:'가상 도로 1',clinicCode:'31',ykiho:'synthetic',lat:center.lat,lng:center.lng,distance:0,doctorCount:1};
  const fake=(id='synthetic')=>({...fresh,ykiho:id,specialties:[all[0]]});
  context.scanFetchHiraSpecialty=async n=>n===all[0]?[fake(),{...fake('hospital'),clinicCode:'11'}]:error();
  context.scanSpecialistEvidence=async()=>evidence(1);
  const added=await run();
  assert(added.competitors.some(p=>p.ykiho===fresh.ykiho));
  assert(!added.competitors.some(p=>p.ykiho==='hospital'));
  context.scanFetchHiraSpecialty=error;
  assert((await run()).competitors.some(p=>p.ykiho===fresh.ykiho));
  assert.equal((await run([all[1]])).competitors.some(p=>p.ykiho===fresh.ykiho),false);
  const [key,raw]=[...memory][0];
  assert(!raw.includes('세종대로 110'));
  memory.set(key,JSON.stringify(JSON.parse(raw).map(v=>({...v,at:0}))));
  assert.equal((await run()).competitors.length,29);
  memory.set(key,'broken');
  assert.equal((await run()).competitors.length,29);
  memory.clear();
  context.scanSpecialistEvidence=async()=>evidence(0);
  context.scanFetchHiraSpecialty=async n=>n===all[0]?[fake()]:[];
  const onlyDeclared=await run();
  assert.equal(onlyDeclared.competitors.length,0);
  assert.equal(onlyDeclared.declared.length,1);
  assert.equal(onlyDeclared.errorLabels.length,0);
  context.scanFetchHiraSpecialty=async()=>[];
  assert.equal((await run()).places.length,0);
  let publications=0;
  assert.equal(await run(all,()=>false,()=>publications++),null);
  assert.equal(publications,0);
  // Verify the bounding box honors the actual coordinates.
  const row=db.rows[0], own={lat:row[5],lng:row[4]};
  memory.clear();
  const tiny={...db,updates:[],rows:[row]};
  assert.equal(context.scanSavedClinics(tiny,all,own,1).size,1);
  assert.equal(context.scanSavedClinics(tiny,all,{...own,lat:own.lat+0.02},1000).size,0);
  console.log('PASS registry: 12,267 clinics / 6,057 specialists-present clinics. Sejong-daero 110: 29 + 18, all 8 recovered; 4 filters, partial outage, cancellation, TTL, zero, radius, dedupe.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
