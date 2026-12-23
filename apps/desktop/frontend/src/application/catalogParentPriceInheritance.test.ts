import {expect,it} from 'vitest';
import {hierarchyCatalog} from './priceLibraryProjectionFixtures';
import {resolveGeo,resolveProxyTariff} from './catalogResolver';
import {indexPriceLibrary} from './priceLibraryIndex';
const q={countryCode:'CN',regionObjectId:'county',month:'2026-01'};
function setup(){
 const c=hierarchyCatalog();const base=c['geo-grid'].records.find(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING')!;
 const area=c['geo-grid'].records.find(r=>r.release.categoryCode==='PRICE_AREA')!;
 c['geo-grid'].records.push({...structuredClone(area),release:{...area.release,objectId:'empty-area',releaseId:'empty-area-release'}});
 c['geo-grid'].records.push({...structuredClone(base),release:{...base.release,objectId:'county-binding',releaseId:'county-binding-release'},data:{...base.data,regionObjectId:'county',priceAreaObjectId:'empty-area',coverageType:'COMBINATION'}});
 const city={...structuredClone(base),release:{...base.release,objectId:'city-binding',releaseId:'city-binding-release'},data:{...base.data,regionObjectId:'city',coverageType:'COMBINATION'}};
 c['geo-grid'].records.push(city);return {c,base,city};
}
it('inherits an unpriced county from its city and assembles exact existing price data',()=>{
 const {c,city}=setup();const got=resolveGeo(q,c);
 expect(got).toMatchObject({status:'RESOLVED',value:{releaseId:city.release.releaseId,selectionContext:{selectedRegionObjectId:'county'}}});
 if(got.status!=='RESOLVED')throw Error('missing');
 expect(got.value.data).toEqual(city.data);
 expect(resolveProxyTariff({...q,priceAreaObjectId:got.value.data.priceAreaObjectId},c).status).toBe('RESOLVED');
 expect(resolveGeo(q,indexPriceLibrary(c)('county'))).toEqual(got);
});
it('keeps a zero-priced county mapping before its parent',()=>{
 const {c}=setup();const price=structuredClone(c['proxy-tariffs'].records[0]!);price.release.objectId='zero';price.release.releaseId='zero-release';price.data.priceAreaObjectId='empty-area';price.data.rates=[{tierCode:'FLAT',energyPrice:0}];c['proxy-tariffs'].records.push(price);
 expect(resolveGeo(q,c)).toMatchObject({status:'RESOLVED',value:{releaseId:'county-binding-release'}});
});
it('never borrows a different month or an unrelated city',()=>{
 const {c}=setup();expect(resolveGeo({...q,month:'2026-02'},c).status).toBe('MISSING');
 const b=c['geo-grid'].records.find(r=>r.release.releaseId==='city-binding-release')!;b.data.regionObjectId='unrelated-city';
 const p=c['geo-grid'].records.find(r=>r.data.coverageType==='PROVINCE_DEFAULT')!;p.release.businessEndMonth='2026-01';
 expect(resolveGeo(q,c).status).toBe('MISSING');
});
