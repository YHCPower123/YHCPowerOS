import type {ProductInvoke} from './productBridge';
import {mechanismRegion,parseMechanismPrices,type MechanismPricePort} from '../application/mechanismPriceWorkflow';
export function createMechanismPricePort(invoke:ProductInvoke,countryCode:string):MechanismPricePort{
 if(!['CN','VN'].includes(countryCode))throw Error('MECHANISM_PRICE_SCOPE_INVALID');
 const epoch=invoke<{epoch:number}>('product_account_status').then(v=>v.epoch);
 return {async read(regionObjectId){if(!mechanismRegion.test(regionObjectId))throw Error('MECHANISM_PRICE_SCOPE_INVALID');
  return parseMechanismPrices(await invoke('read_mechanism_prices',{accountEpoch:await epoch,countryCode,regionObjectId}),countryCode,regionObjectId);
 }};
}
