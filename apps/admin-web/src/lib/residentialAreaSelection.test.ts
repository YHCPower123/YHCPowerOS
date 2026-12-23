import { expect,it } from 'vitest';
import { residentialAreaIds } from './residentialAreaSelection';
import type { PublishedGeoOptions } from '../api/catalog';

const geo:PublishedGeoOptions={countryCode:'VN',status:'RESOLVED',countries:[],
 regions:[['p',null,'PROVINCE'],['c','p','CITY'],['d','c','COUNTY'],['other',null,'PROVINCE']].map(([id,parent,level])=>({regionObjectId:id!,regionReleaseId:id+'-r',regionCode:id!,displayName:id!,parentRegionObjectId:parent??null,level:level as 'PROVINCE'})),
 priceAreas:['a','b','foreign'].map(id=>({priceAreaObjectId:id,priceAreaReleaseId:id+'-r',priceAreaCode:id,displayName:id})),
 residentialAreaBindings:[{regionObjectId:'c',priceAreaObjectId:'a',coverageType:'COMBINATION'},{regionObjectId:'d',priceAreaObjectId:'b',coverageType:'COMBINATION'},{regionObjectId:'other',priceAreaObjectId:'foreign',coverageType:'PROVINCE_DEFAULT'}]};
it('lists existing descendant areas without requiring a province default or picking between them',()=>{
 expect(residentialAreaIds(geo,{provinceObjectId:'p',cityObjectId:null,countyObjectId:null})).toEqual(['a','b']);
 expect(residentialAreaIds(geo,{provinceObjectId:'p',cityObjectId:'c',countyObjectId:'d'})).toEqual(['b']);
});
it('rejects incompatible paths and does not derive missing bindings from tariff values or another province',()=>{
 expect(residentialAreaIds(geo,{provinceObjectId:'other',cityObjectId:'c',countyObjectId:null})).toEqual([]);
 expect(residentialAreaIds({...geo,residentialAreaBindings:[]},{provinceObjectId:'p',cityObjectId:null,countyObjectId:null})).toEqual([]);
 const {residentialAreaBindings:_,...withoutBindings}=geo;
 expect(residentialAreaIds(withoutBindings,{provinceObjectId:'p',cityObjectId:null,countyObjectId:null})).toEqual([]);
});
