'use strict';
// No API credentials, live requests or patient inputs. Execute the shipped functions.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../jinsulmap/jinsulmap.html'), 'utf8').replace(/\r/g, '');
function slice(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert(a >= 0 && b > a, start);
  return html.slice(a, b);
}
function fn(name) {
  const start = html.match(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
  assert(start, name);
  return slice(start[0], '\n}') + '\n}';
}
function deferred() {
  let resolve;
  const promise = new Promise(r => {resolve = r;});
  return {promise, resolve};
}
const tick = () => new Promise(r => setImmediate(r));
const noop = () => {};
const nodes = {};
const $ = id => nodes[id] ||= {style:{}, value:'', querySelector:() => ({})};
const state = {requestToken:0, ready:true, hiraDetailCache:new Map()};
const names = ['정형외과','신경외과','마취통증의학과','재활의학과'];
const codes = Object.fromEntries(names.map((n,i) => [n,['05','06','09','21'][i]]));
const ctx = vm.createContext({
  URL, URLSearchParams, AbortController, performance, clearTimeout, Document:class {},
  setTimeout:(f,t) => setTimeout(f,t === 900 ? 0 : t),
  document:{getElementById:()=>null,querySelector:()=>null},
  scanApiErrorMessage:e=>e.message, scanState:state, HIRA_SPECIALTY_CODES:codes,
  HIRA_HOSPITAL_API_BASE:'https://example.test/B551182/getHospBasisList', HIRA_DETAIL_API_BASE:'https://example.test/hospDetail', $, scanClinic:{token:0},
  scanFormatDistance:String, scanRenderCompetitors:noop, scanRenderResult:noop, scanResetResultUI:noop,
  map:{}, geocoder:{}, places:{}, kakao:{maps:{LatLng:class {}}},
  scanSelectedSpecialties:()=>names, SCAN_SPECIALTY_ORDER:names, SCAN_FACILITY_CONFIG:{},
  scanAbortActive:noop, scanClearMapArtifacts:noop, scanSetStatus:noop, scanDrawCandidate:noop,
  scanResolveCandidate:async()=>({lat:37.56,lng:126.98}), scanSearchAllPages:async()=>({places:[]}),
  scanDedupPlaces:x=>x, scanPlacesWithinRadius:x=>x, scanApplyLayerVisibility:noop,
  scanPrepareProperty:noop, scanPrepareSgis:noop, scanPrepareSeoulPopulation:noop,
  scanPrepareCommerce:noop, scanPrepareRadiusCommerce:noop, scanPrepareVisitors:noop,
  scanCandidateRegion:()=>({name:'서울'}), toast:noop, scanPaintProgress:noop
});
vm.runInContext([
  slice('const scanNetwork=', 'async function scanFetchWithTimeout'),
  slice('const SCAN_CLINIC_CRITERIA_VERSION=', '/* CLINIC_CRITERIA_V377_END */'),
  slice('const scanVerifiedCache=', 'async function scanFetchHiraCompleteRows'),
  ...['scanFetchHiraCompleteRows','scanFetchHiraSpecialty','scanApiEnvelope','scanPick','scanNumber','scanHaversineMeters',
    'scanAssessClinics','scanFetchHiraCompetition','scanClinicCohort','scanCompetitionStatus',
    'scanSyncSources','scanPublishClinics','runMarketScan','scanFetchHiraDetails'].map(fn),
  'this.network=scanNetwork;this.cache=scanVerifiedCache;'
].join('\n'), ctx);
async function main() {
  // Exercise actual pagination, radius filtering and four specialties with a shared institution.
  ctx.HIRA_API_KEY='fixture';
  const center={lat:37.566,lng:126.978};
  const row={clCd:'31',ykiho:'shared',XPos:center.lng,YPos:center.lat,yadmNm:'synthetic'};
  let lists=0,details=0;
  const envelope=(item,totalCount=item.length)=>({response:{header:{resultCode:'00'},body:{totalCount,items:{item}}}});
  ctx.scanFetchApiDocument=async raw=>{
    const url=new URL(raw);
    if(url.pathname.endsWith('/getHospBasisList')){
      lists++;
      return envelope([row,{...row,ykiho:'far',YPos:37.7}]);
    }
    details++;
    return envelope([{dgsbjtCd:'05',dtlSdrCnt:'1'}]);
  };
  const run=()=>ctx.scanFetchHiraCompetition(names,center,1000,0,()=>true,noop);
  for(let i=0;i<2;i++){
    const h=await run();
    assert.equal(h.specialties.length,4);
    assert.equal(h.competitors.length,1);
    assert.equal(h.competitors[0].specialties.length,4);
    assert.equal(h.errorLabels.length,0);
  }
  assert.deepEqual([lists,details],[4,1]);
  assert.equal(ctx.network.cacheHits,5);
  assert(![...ctx.cache.keys()].some(k=>k.includes('fixture')));
  ctx.cache.clear();
  ctx.scanFetchApiDocument=async()=>envelope([row],2);
  const failed=await run();
  assert(failed.unavailable);
  assert.equal(failed.errorLabels.length,4);
  assert.equal(ctx.scanCompetitionStatus({hira:failed}),'조회 불가');
  assert.equal(ctx.cache.size,0);
  ctx.scanFetchApiDocument=async raw=>envelope([new URL(raw).searchParams.get('pageNo')==='1'?row:{...row,ykiho:'second'}],2);
  const paged=await ctx.scanFetchHiraSpecialty(names[0],center,1000);
  assert.equal(paged.length,2);
  ctx.cache.clear();
  const url = 'https://example.test/B551182/getHospBasisList';
  const busy = '<resultCode>99</resultCode><resultMsg>No resources currently available in pool</resultMsg>';
  const ok = '<resultCode>00</resultCode>';
  const responses = [busy, ok, '{"response":{"header":{"resultCode":"99"}}}', '<html>Error</html>'];
  ctx.fetch = async () => ({ok:true,text:async()=>responses.shift()});
  assert.equal(await ctx.scanNetworkRequest(url),ok);
  assert.match(ctx.network.metrics[0].status,/부족 99/);
  assert.equal(ctx.network.metrics[1].attempt,2);
  await assert.rejects(ctx.scanNetworkRequest(url),/99/);
  await assert.rejects(ctx.scanNetworkRequest(url),/형식 오류/);
  assert.equal(ctx.network.controllers.size,0);
  const detailUrl=url.replace('getHospBasisList','getSpcSbjtSdrInfo2.8');
  responses.push(busy,busy,busy,ok);
  await assert.rejects(ctx.scanNetworkRequest(detailUrl),/99/);
  const before=ctx.network.metrics.length;
  await assert.rejects(ctx.scanNetworkRequest(detailUrl),/99/);
  assert.equal(ctx.network.metrics.length,before+1);
  assert.equal(await ctx.scanNetworkRequest(url),ok);
  const cached = query => ctx.scanVerifiedRows(url,query,()=>true);
  let calls=0;
  ctx.scanFetchHiraCompleteRows = async()=>{if(++calls===1)throw Error('partial');return [];};
  await assert.rejects(cached({radius:1}),/partial/);
  await cached({radius:1});
  await cached({radius:1});
  assert.equal(calls,2);
  await cached({radius:2});
  assert.equal(calls,3);
  for(const value of ctx.cache.values())value.expires=0;
  await cached({radius:1});
  assert.equal(calls,4);
  const stale = cached({radius:3});
  ctx.scanCancelNetwork();
  await assert.rejects(stale,/취소/);
  assert.equal(ctx.cache.size,2);
  ctx.cache.clear();
  ctx.scanFetchHiraCompleteRows=async()=>[{dgsbjtCd:'05',dtlSdrCnt:'?'}];
  await ctx.scanSpecialistEvidence('bad',()=>true);
  assert.equal(ctx.cache.size,0);
  const logs=[], draws=[], opens=[];
  ctx.scanAddMarker = (p,type)=>draws.push([p.ykiho,type]);
  const clinic = (name,id)=>({name:id,ykiho:id,clinicCode:'31',specialties:[name],distance:Number(id)});
  ctx.scanFetchHiraSpecialty = async name=>{
    if(name===names[3])throw Error('provider');
    return [clinic(name,'1'),clinic(name,'2'),clinic(name,'3')];
  };
  const first=deferred(), last=deferred(), other=deferred();
  ctx.scanPrepareVisitors = ()=>other.promise;
  ctx.scanFetchHiraCompleteRows = async (base,{ykiho})=>{
    logs.push(base.split('/').pop());
    if(base.endsWith('getEqpInfo2.8'))return [{stdSickbdCnt:1}];
    if(ykiho==='1')return first.promise;
    if(ykiho==='2')return [];
    return last.promise;
  };
  ctx.scanOpenReport = (r,tab,refresh)=>{
    if(!refresh)$('scanReportModal').style.display='flex';
    opens.push(r.hira.pending);
  };
  $('scanAddress').value='세종대로 110';
  const scan=ctx.runMarketScan();
  await tick();
  assert.equal(opens[0],true);
  assert.equal(state.result.updating,true);
  assert.match(ctx.scanCompetitionStatus(state.result),/확인 중/);
  assert.deepEqual(logs,Array(3).fill('getSpcSbjtSdrInfo2.8'));
  first.resolve([{dgsbjtCd:'05',dtlSdrCnt:'1'}]);
  await tick();
  assert.equal(state.result.competitors.length,1);
  assert.equal(state.result.hira.pending,true);
  $('scanReportModal').style.display='none';
  const n=opens.length;
  last.resolve([{dgsbjtCd:'06',dtlSdrCnt:'1'}]);
  await tick();
  assert.equal(state.result.competitors.length,2);
  assert.equal(state.result.updating,true);
  other.resolve();
  await scan;
  assert.equal(opens.length,n);
  assert.equal(state.result.updating,false);
  assert.equal(state.result.incomplete,true);
  assert.match(state.result.progressText,/3\/4.*재활의학과/);
  assert.equal(state.result.hira.declared.length,1);
  assert.equal(new Set(draws.map(d=>d[0])).size,3);
  assert.equal(draws.length,3);
  assert.equal(state.result.competitors[0].specialties.length,3);
  assert.equal(state.result.hira.places.length,3);
  ctx.scanFetchApiDocument=async()=>[];
  ctx.scanHiraRows=x=>x;
  ctx.HIRA_API_KEY='stub';
  const detail=await ctx.scanFetchHiraDetails('1');
  assert.equal(detail.facilities[0].stdSickbdCnt,1);
  assert.equal(logs.length,4);
  const paused=deferred();
  ctx.scanFetchHiraSpecialty=()=>paused.promise;
  const old=ctx.runMarketScan();
  await tick();
  state.requestToken++;
  state.result=null;
  paused.resolve([]);
  await old;
  assert.equal(state.result,null);
  assert.equal(draws.length,3);
  console.log('PASS progressive report, 4 specialties, deduplication, partial coverage, deferred beds, network errors, cache, cancellation');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
