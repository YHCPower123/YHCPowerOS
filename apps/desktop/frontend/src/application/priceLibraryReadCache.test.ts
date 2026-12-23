import {it,expect} from 'vitest';
import {reactive} from 'vue';
import * as projection from './priceLibraryProjection';
import {projectionCatalog,projectionWorkload} from './priceLibraryProjectionFixtures';
import type {VerifiedLocalCatalog} from './catalogTypes';
const q:projection.PriceLibraryQuery={countryCode:'CN',regionObjectId:'00000000-0000-4000-8000-000000000004',year:2026,month:null};
function create(c:VerifiedLocalCatalog):(q:projection.PriceLibraryQuery)=>projection.PriceLibraryResult{
 const factory=(projection as any).createPriceLibraryProjector;expect(typeof factory).toBe('function');return factory(c);
}
it('reuses equivalent queries without changing original business outputs and bounds the cache',()=>{
 const c=projectionWorkload(1),read=create(c);const first=read(q);expect(first).toEqual(projection.projectPriceLibrary(c,q));expect(read({...q})).toBe(first);
 for(let year=2100;year<2170;year++)read({...q,year});expect(read(q)).not.toBe(first);expect(read(q)).toEqual(first);
});
it('does not mix country, owner, feature, package revision or replaced snapshots',()=>{
 const c=projectionCatalog();const first=create(c)(q);expect(first.tariff.length).toBeGreaterThan(0);
 for(const countryCode of ['CN','VN'])for(const scopeType of ['GLOBAL','OEM'] as const){
  const scoped=structuredClone(c);scoped.contentScope={countryCode,scopeType,ownerOemId:scopeType==='OEM'?'oem-b':null,featureCodes:['PROXY_TARIFF']};
  const read=create(scoped);expect(read(q)).toEqual(projection.projectPriceLibrary(scoped,q));
 }
 const changed=structuredClone(c);changed.packageId='b'.repeat(64);changed.formalRevision=2;changed['proxy-tariffs'].records[0]!.data.rates[0].energyPrice='0.000000000000000123';
 expect(create(changed)(q)).toEqual(projection.projectPriceLibrary(changed,q));expect(create(changed)(q)).not.toEqual(first);
 const old=create(c);c['proxy-tariffs'].records[0]!.data.rates[0].energyPrice='9';expect(old(q)).toEqual(first);expect(create(c)(q)).not.toEqual(first);
});
it('preserves shared TOU, conflicting dimensions, stopped months and exact strings/null',()=>{
 for(const mutation of [()=>{},(c:VerifiedLocalCatalog)=>{c['geo-grid'].records[0]!.data.priceAreaObjectId='00000000-0000-4000-8000-000000000013';},(c:VerifiedLocalCatalog)=>{c['proxy-tariffs'].records.push(structuredClone(c['proxy-tariffs'].records[0]!));},(c:VerifiedLocalCatalog)=>{c['tou-plans'].records[0]!.release.stoppedFromMonth='2026-01';}]){
  const c=projectionCatalog();mutation(c);const read=create(c);for(const month of [null,'2026-01','2026-02'])expect(read({...q,month})).toEqual(projection.projectPriceLibrary(c,{...q,month}));
 }
});

it('owns Vue-backed inputs and preserves null, zero and exact text without freezing the caller',()=>{
 const catalog=reactive(projectionCatalog());
 const price=catalog['proxy-tariffs'].records[0]!.data.rates[0];
 price.energyPrice='0.000000000000000123';price.testNull=null;price.testZero=0;
 const read=create(catalog);const expected=projection.projectPriceLibrary(catalog,q);
 price.energyPrice='9';expect(Object.isFrozen(price)).toBe(false);
 expect(read(q)).toEqual(expected);expect(Object.isFrozen(read(q))).toBe(true);
});
