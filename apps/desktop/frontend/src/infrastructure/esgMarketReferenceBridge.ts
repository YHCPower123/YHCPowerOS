import {mechanismRegion} from '../application/mechanismPriceWorkflow';
import type {ProductInvoke} from './productBridge';
import {parseEsgMarketReferences,type EsgMarketPort} from '../application/esgMarketReferenceWorkflow';
export function createEsgMarketReferencePort(invoke:ProductInvoke,countryCode:string):EsgMarketPort{
 if(!['CN','VN'].includes(countryCode))throw Error('ESG_MARKET_SCOPE_INVALID');
 const epoch=invoke<{epoch:number}>('product_account_status').then(v=>v.epoch);
 return {async read(regionObjectId){
  if(regionObjectId&&!mechanismRegion.test(regionObjectId))throw Error('ESG_MARKET_SCOPE_INVALID');
  return parseEsgMarketReferences(await invoke('read_esg_market_references',{accountEpoch:await epoch,countryCode,regionObjectId:regionObjectId??null}),countryCode,regionObjectId);
 }};
}
