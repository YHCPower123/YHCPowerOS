import {Exact} from './economicDecimal';
import {economicGet,type EconomicProfile} from './modelEconomicDefaults';
export const storageCooperationModes=['RENEWABLE_PAIRING','FIXED_PRICE','EMC','SELF_INVESTMENT'] as const;
export const storageChargingStrategies=['RENEWABLE_FIRST','ARBITRAGE_FIRST','VPP_FIRST'] as const;
export type StorageCooperationMode=typeof storageCooperationModes[number];
export type StorageChargingStrategy=typeof storageChargingStrategies[number];
export interface StorageCooperation{mode:StorageCooperationMode;fixedPriceCnyPerKwh:string|null;emcOwnerRatio:string|null}
export interface StorageResponse{capacityKwh:string|null;dischargeEfficiency:string|null;annualCount:number|null}
export interface StorageAllocation{mode:StorageCooperationMode;netBenefitCny:string|null;investorEnergyCny:string|null;ownerNetBenefitCny:string|null;ownerRemainingBillCny:string|null;investorChargingCostCny:string|null}
const exact=(v:string|null)=>v===null?null:Exact.of(v);
export function storageCooperationFromProfile(profile:EconomicProfile):StorageCooperation|undefined{
 const mode=economicGet(profile,'income.storageCooperationMode');if(mode===undefined||mode===null)return;
 if(!storageCooperationModes.includes(mode as StorageCooperationMode))throw Error('STORAGE_COOPERATION_MODE_REQUIRED');
 return {mode:mode as StorageCooperationMode,fixedPriceCnyPerKwh:economicGet(profile,'income.fixedPriceCnyPerKwh') as string|null??null,emcOwnerRatio:economicGet(profile,'income.emcOwnerRatio') as string|null??null};
}
/** Finance only. The input net benefit has already deducted actual energy cost. */
export function settleStorageCooperation(c:StorageCooperation,net:Exact|null,discharge:Exact,chargeCost:Exact|null,originalBill:Exact|null=null,renewableCost:Exact|null=Exact.of('0')):StorageAllocation{
 let investor=net;
 if(c.mode==='FIXED_PRICE'){const gross=discharge.n===0n?Exact.of('0'):c.fixedPriceCnyPerKwh===null?null:discharge.mul(c.fixedPriceCnyPerKwh);investor=gross===null||renewableCost===null?null:gross.sub(renewableCost);}
 else if(c.mode==='EMC'){
  const ratio=exact(c.emcOwnerRatio);if(ratio&&(ratio.compare('0')<0||ratio.compare('1')>0))throw Error('STORAGE_COOPERATION_RATIO_INVALID');
  investor=net===null||ratio===null?null:net.mul(Exact.of('1').sub(ratio));
 }
 const owner=net===null||investor===null?null:net.sub(investor);
 return {mode:c.mode,netBenefitCny:net?.text()??null,investorEnergyCny:investor?.text()??null,ownerNetBenefitCny:owner?.text()??null,
  ownerRemainingBillCny:originalBill===null||owner===null?null:originalBill.sub(owner).text(),investorChargingCostCny:c.mode==='FIXED_PRICE'?renewableCost?.text()??null:chargeCost?.text()??null};
}
export function storageResponseCompensation(response:StorageResponse,price:string|null):Exact|null{
 const n=response.annualCount;if(n===null)return null;if(!Number.isSafeInteger(n)||n<0||n>9999)throw Error('STORAGE_RESPONSE_COUNT_INVALID');
 if(n===0)return Exact.of('0');
 const capacity=exact(response.capacityKwh),efficiency=exact(response.dischargeEfficiency),fee=exact(price);
 if(capacity&&capacity.compare('0')<0||efficiency&&(efficiency.compare('0')<=0||efficiency.compare('1')>0)||fee&&fee.compare('0')<0)throw Error('STORAGE_RESPONSE_INPUT_INVALID');
 return capacity===null||efficiency===null||fee===null?null:capacity.mul(efficiency).mul(String(n)).mul(fee);
}
export function resolvedStorageMode(value:unknown,renewable:boolean):StorageCooperationMode|null{
 if(value==='AUTO')return renewable?'RENEWABLE_PAIRING':'EMC';return storageCooperationModes.includes(value as StorageCooperationMode)?value as StorageCooperationMode:null;
}
export function resolvedStorageStrategy(value:unknown,renewable:boolean):StorageChargingStrategy|null{
 if(value==='AUTO')return renewable?'RENEWABLE_FIRST':'ARBITRAGE_FIRST';return storageChargingStrategies.includes(value as StorageChargingStrategy)?value as StorageChargingStrategy:null;
}
