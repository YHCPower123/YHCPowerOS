import {mechanismRegion} from '../application/mechanismPriceWorkflow';
import type {ProductInvoke} from './productBridge';
import {parseCarbonReferences,type CarbonReferencePort} from '../application/provinceCarbonReferenceWorkflow';
export function createCarbonReferencePort(invoke:ProductInvoke,countryCode:string):CarbonReferencePort{
 if(!['CN','VN'].includes(countryCode))throw Error('PROVINCE_CARBON_SCOPE_INVALID');
 const epoch=invoke<{epoch:number}>('product_account_status').then(v=>v.epoch);
 return {async read(regionObjectId){if(!mechanismRegion.test(regionObjectId))throw Error('PROVINCE_CARBON_SCOPE_INVALID');
  return parseCarbonReferences(await invoke('read_province_carbon_references',{accountEpoch:await epoch,countryCode,regionObjectId}),countryCode,regionObjectId);
 }};
}
