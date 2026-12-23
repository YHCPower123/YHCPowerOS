import type {CouplingCommon} from './couplingTypes';
import type {CatalogContentScope} from './catalogTypes';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import {couplingPriceReference} from './couplingPeriods';

/** Both bill conversion and valuation consume the same classified publication window.
 * This chooses a reference; exact monthly readers still enforce releases and scopes. */
export async function readCouplingTariffReference(c:Pick<CouplingCommon,'countryCode'|'businessMonth'|'provinceObjectId'|'cityObjectId'|'countyObjectId'>,catalog:CatalogQueryWorkflow,scope:CatalogContentScope,dimensions:Record<string,string|boolean>){
 let latest:string|null=null;
 if(c.provinceObjectId&&typeof catalog.latestTariffs==='function'){
  const geo=await catalog.geo(scope,{priceAreaObjectId:'',month:c.businessMonth,dimensions:{catalogType:'tou-plans',provinceObjectId:c.provinceObjectId,...(c.cityObjectId?{cityObjectId:c.cityObjectId}:{}),...(c.countyObjectId?{countyObjectId:c.countyObjectId}:{})}});
  if(geo.response.status==='RESOLVED'&&geo.response.priceAreaObjectId){
   const view=await catalog.latestTariffs(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:geo.response.priceAreaObjectId,latestValidMonth:true,dimensions});
   if(view.packageId!==geo.packageId||view.formalRevision!==geo.formalRevision)throw Error('COUPLING_SOURCE_CHANGED');
   const resolved=view.response.items.filter(v=>v.status==='RESOLVED'&&v.record?.release.status==='PUBLISHED');
   if(resolved.length>1)throw Error('COUPLING_PRICE_SOURCE_REQUIRED');
   if(resolved.length===1)latest=view.response.simulationMonth;
  }
 }
 return couplingPriceReference(c.businessMonth,latest);
}
