import {expect,it} from 'vitest';
import {projectionBusinessCatalog} from './priceLibraryProjectionFixtures';
import {resolveGeo,resolveProxyTariff,resolveTou} from './catalogResolver';
import {indexPriceLibrary} from './priceLibraryIndex';
import {snapshot,sha256Data} from './projectWorkflow';
import {decodeDraftContent} from './workingDraft';
import {hierarchyCatalog} from './priceLibraryProjectionFixtures';
const q={countryCode:'CN',regionObjectId:'county',month:'2026-01'};
it('inherits a province default for a county, preserving exact binding and price snapshots',async()=>{
 const c=hierarchyCatalog(); const binding=c['geo-grid'].records.find(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING')!;
 const resolved=resolveGeo(q,c);expect(resolved.status).toBe('RESOLVED');if(resolved.status!=='RESOLVED')throw Error('missing');
 expect(resolved.value.selectionContext?.selectedRegionObjectId).toBe('county');expect(resolved.value.data).toEqual(binding.data);expect(resolved.value.business!.record).toEqual(binding);
 expect(resolveGeo(q,indexPriceLibrary(c)('county'))).toEqual(resolved);
 const area=resolved.value.data.priceAreaObjectId;
 const tou=resolveTou({...q,priceAreaObjectId:area},c); const tariff=resolveProxyTariff({...q,priceAreaObjectId:area},c);
 expect(tou.status).toBe('RESOLVED');expect(tariff.status).toBe('RESOLVED');
 const select=async(r:typeof resolved)=>r.status==='RESOLVED'?snapshot(r.value,await sha256Data(r.value.data)):null;
 const draft={schemaVersion:4,countryCode:'CN',projectName:'county',objectiveText:'',geoSelection:await select(resolved),touSelection:await select(tou as typeof resolved),tariffSelection:await select(tariff as typeof resolved),retailSelection:null};
 expect(decodeDraftContent(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
});
it('uses the nearest city combination, never an excluded former binding',()=>{
 const c=hierarchyCatalog();const base=c['geo-grid'].records.find(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING')!;
 const city={...structuredClone(base),release:{...base.release,objectId:'city-binding',releaseId:'city-binding-release'},data:{...base.data,regionObjectId:'city',coverageType:'COMBINATION'}};
 c['geo-grid'].records.push(city);expect(resolveGeo(q,c)).toMatchObject({status:'RESOLVED',value:{releaseId:'city-binding-release'}});
 c['geo-grid'].selectionExclusions=[{releaseId:city.release.releaseId,reason:'REPLACED_GEO_BINDING'}];
 expect(resolveGeo(q,c)).toMatchObject({status:'RESOLVED',value:{releaseId:base.release.releaseId}});
});
it.each(['STOPPED','MISSING'])('does not inherit through a %s province',status=>{
 const c=hierarchyCatalog();const p=c['geo-grid'].records.find(r=>r.data.level==='PROVINCE')!;
 if(status==='STOPPED')p.release.stoppedFromMonth='2026-01';else p.release.businessEndMonth='2026-01';
 expect(resolveGeo(q,c).status).toBe(status);
});
it('resolves historical parent release references through current object revisions',()=>{
 const c=hierarchyCatalog();const p=c['geo-grid'].records.find(r=>r.data.level==='PROVINCE')!;
 const next=structuredClone(p);p.release.businessEndMonth='2026-01';next.release.releaseId='province-current';next.release.businessMonth='2026-01';c['geo-grid'].records.push(next);
 expect(resolveGeo(q,c).status).toBe('RESOLVED');
 expect(resolveGeo(q,indexPriceLibrary(c)('county'))).toEqual(resolveGeo(q,c));
});
it.each(['DELETED','STOPPED'] as const)('inherits a child %s binding gap from the priced parent',reason=>{
 const c=hierarchyCatalog();c['geo-grid'].absences=[{categoryCode:'REGION_PRICE_AREA_BINDING',businessKey:{regionObjectId:'city',coverageType:'COMBINATION'},validFrom:'2026-01-01T00:00:00Z',validTo:null,reason}];
 expect(resolveGeo(q,c)).toMatchObject({status:'RESOLVED',value:{data:{coverageType:'PROVINCE_DEFAULT'}}});
});
it('keeps coarse selections ambiguous when a timeless descendant has a different area',()=>{
 const c=hierarchyCatalog();const rows=c['geo-grid'].records;const p=rows.find(r=>r.data.level==='PROVINCE')!;
 const b=structuredClone(rows.find(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING')!);
 b.release.objectId='special';b.release.releaseId='special-release';b.data.regionObjectId='county';b.data.coverageType='COMBINATION';b.data.priceAreaObjectId='other-area';rows.push(b);
 for(const r of rows)if(r.release.categoryCode==='ADMIN_REGION')delete r.release.businessMonth;
 const area=structuredClone(rows.find(r=>r.release.categoryCode==='PRICE_AREA')!);area.release.objectId='other-area';area.release.releaseId='other-area-release';rows.push(area);
 const price=structuredClone(c['proxy-tariffs'].records[0]!);price.release.objectId='other-price';price.release.releaseId='other-price-release';price.data.priceAreaObjectId='other-area';c['proxy-tariffs'].records.push(price);
 expect(resolveGeo({...q,regionObjectId:p.release.objectId},c).status).toBe('AMBIGUOUS');
 // The region rule names the county of the government seat: its area stands for the whole province.
 const seated={...c,regionSeats:{[p.release.objectId]:'county'}},province={...q,regionObjectId:p.release.objectId};
 expect(resolveGeo(province,seated)).toMatchObject({status:'RESOLVED',value:{data:{priceAreaObjectId:'other-area'}}});
 expect(resolveGeo({...province,priceAreaObjectId:'other-area'},seated).status).toBe('RESOLVED');
 expect(resolveGeo({...province,exactRegion:true},seated).status).toBe('AMBIGUOUS');
 expect(resolveGeo(province,indexPriceLibrary(seated as never)(p.release.objectId)).status).toBe('RESOLVED');
});
it.each(['PROVINCE_DEFAULT','COMBINATION'])('erases the old %s record but permits an explicit new release after the boundary',coverage=>{
 const c=hierarchyCatalog();const b=c['geo-grid'].records.find(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING')!;
 if(coverage==='COMBINATION')b.data.regionObjectId='county';b.data.coverageType=coverage;
 c['geo-grid'].absences=[{categoryCode:'REGION_PRICE_AREA_BINDING',businessKey:{regionObjectId:b.data.regionObjectId,coverageType:coverage},validFrom:'2026-01-01T00:00:00Z',validTo:null,deletedReleaseId:b.release.releaseId}];
 expect(resolveGeo(q,c).status).toBe('MISSING');
 const replacement=structuredClone(b);replacement.release.releaseId='republished';replacement.release.businessMonth='2026-01';c['geo-grid'].records.push(replacement);
 expect(resolveGeo(q,c)).toMatchObject({status:'RESOLVED',value:{releaseId:'republished'}});
});
