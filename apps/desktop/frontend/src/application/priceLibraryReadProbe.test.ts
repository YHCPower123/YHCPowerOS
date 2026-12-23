// @vitest-environment node
import {it,expect} from 'vitest';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {projectionWorkload,projectionBusinessWorkload} from './priceLibraryProjectionFixtures';
import {projectPriceLibrary,createPriceLibraryProjector,type PriceLibraryQuery} from './priceLibraryProjection';
it.skipIf(process.env.YHC_DESKTOP_READ_PROBE!=='1')('measures identical 1x/10x synthetic workloads without claiming Native or UI timings',()=>{
 const evidence=[];
 for(const projection of ['legacy','business-1'])for(const scale of [1,10]){
  const catalog=projection==='legacy'?projectionWorkload(scale):projectionBusinessWorkload(scale);
  const query:PriceLibraryQuery={countryCode:'CN',regionObjectId:'00000000-0000-4000-8000-000000000004',year:2026,month:null};
  const queries=Array.from({length:40},(_,i)=>({...query,month:i%2?'2026-01':null,...(i%4<2?{}:{userCategory:'工商业用电'})}));
  const before=process.memoryUsage().heapUsed;let start=performance.now();const first=projectPriceLibrary(catalog,query);const baselineCold=performance.now()-start;
  const baselineTimes:number[]=[],expected=[];
  for(const q of queries){start=performance.now();expected.push(projectPriceLibrary(catalog,q));baselineTimes.push(performance.now()-start);}
  const baselineHeap=process.memoryUsage().heapUsed;
  start=performance.now();const read=createPriceLibraryProjector(catalog);const cold=read(query);const candidateCold=performance.now()-start;expect(cold).toEqual(first);
  const candidateTimes:number[]=[],actual=[];
  for(const q of queries){start=performance.now();actual.push(read(q));candidateTimes.push(performance.now()-start);}
  const candidateHeap=process.memoryUsage().heapUsed;
  expect(actual).toEqual(expected);
  const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const stats=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return {p50Ms:sorted[Math.floor(sorted.length*.5)],p95Ms:sorted[Math.floor(sorted.length*.95)],maxMs:sorted.at(-1)};};
  evidence.push({projection,scale,rows:Object.fromEntries(['geo-grid','tou-plans','proxy-tariffs'].map(type=>[type,(catalog as any)[type].records.length])),sourceJsonBytes:Buffer.byteLength(JSON.stringify(catalog)),samples:queries.length,
   baseline:{coldMs:baselineCold,warm:stats(baselineTimes),observedHeapDeltaBytes:baselineHeap-before,sha256:digest(expected)},
   candidate:{coldIncludingSnapshotAndIndexMs:candidateCold,warm:stats(candidateTimes),observedHeapDeltaBytes:candidateHeap-baselineHeap,sha256:digest(actual)}});
 }
 writeFileSync('/tmp/yhc-desktop-read-probe.json',JSON.stringify({kind:'SYNTHETIC_TS_ONLY',memory:'Process heap deltas without forced GC; allocation/GC noise, not retained or peak native memory',evidence},null,2));
});
