import {Exact} from './economicDecimal';
import {pvModuleQuantity,adjustPvCapacity} from './formalPvWorkflow';
import {windDeviceQuantity,adjustWindCapacity} from './formalWindWorkflow';
import {storageDeviceQuantity,adjustStorageCapacity} from './formalStorageWorkflow';
import type {CoupledRequest,CoupledResult,CoupledFinancialFacts,CoupledKeyMetrics,KeyMetricDatum,ModelCode} from './couplingTypes';
export function savedRenewableGenerationHours(models:readonly ModelCode[],inputs:Partial<Record<ModelCode,Record<string,unknown>>>,summary:CoupledKeyMetrics|null):Partial<Record<'PV'|'WIND',KeyMetricDatum>>{
 const generators=models.filter(m=>m==='PV'||m==='WIND'||m==='DIESEL'),model=generators[0];
 if(!summary||generators.length!==1||(model!=='PV'&&model!=='WIND'))return {};
 const energy=summary.values.firstGenerationKwh,capacity=inputs[model]?.capacityKw;
 if(energy.status!=='COMPLETE'||energy.value===null||typeof capacity!=='string'||Exact.of(capacity).compare('0')<=0)return {};
 return {[model]:{status:'COMPLETE',value:Exact.of(energy.value).div(capacity).text(4)}};
}
export interface CouplingSizingFacts {ratedWindKw?:string|null;ratedModuleWp?:string|null;inverterRatedPowerKw?:string|null;storageModel?:string|null;ratedStorageKwh?:string|null;ratedStorageChargeKw?:string|null;ratedStorageDischargeKw?:string|null}
export function roundedInverterQuantity(capacity:unknown,rated:unknown):number|null{
 if(typeof capacity!=='string'||typeof rated!=='string')return null;
 try{const c=Exact.of(capacity),p=Exact.of(rated);if(c.compare('0')<=0||p.compare('0')<=0)return null;
 const n=c.div(p),rounded=(n.n*2n+n.d)/(2n*n.d),count=Number(rounded<1n?1n:rounded);return Number.isSafeInteger(count)?count:null;}catch{return null;}
}
/** Inverters missing for the capacity by the same matching rule as the automatic count; shortfall is null while no count is entered. */
export function inverterShortfall(quantity:unknown,capacity:unknown,rated:unknown):{required:number;shortfall:number|null}|null{
 const required=roundedInverterQuantity(capacity,rated);if(required===null)return null;
 if(quantity===null||quantity===undefined||quantity==='')return {required,shortfall:null};
 const count=Number(quantity);return Number.isSafeInteger(count)&&count<required?{required,shortfall:required-count}:null;
}
export function modelQuantity(model:ModelCode,physical:Record<string,unknown>,facts:CouplingSizingFacts){
 try{if(model==='WIND'&&facts.ratedWindKw&&typeof physical.capacityKw==='string')return windDeviceQuantity(physical.capacityKw,facts.ratedWindKw);if(model==='PV'&&facts.ratedModuleWp&&typeof physical.capacityKw==='string')return pvModuleQuantity(physical.capacityKw,facts.ratedModuleWp);
 if(model==='STORAGE'&&facts.ratedStorageKwh&&typeof physical.capacityKwh==='string')return storageDeviceQuantity(physical.capacityKwh,facts.ratedStorageKwh);}catch{}return null;
}
export function storageQuantityLabel(capacity:unknown,facts:CouplingSizingFacts):string|null{
 if(typeof capacity!=='string'||!facts.ratedStorageKwh)return null;
 try{
  const quantity=storageDeviceQuantity(capacity,facts.ratedStorageKwh,1);
  if(quantity.display==='0')return '不足 0.1 台';
  const display=quantity.display.includes('.')?quantity.display:quantity.display+'.0';
  return (quantity.integer?'':'约 ')+display+' 台';
 }catch{return null;}
}
const storageCountDigits:Record<string,string>={'一':'1','二':'2','两':'2','三':'3','四':'4','五':'5','六':'6','七':'7','八':'8','九':'9'};
export function wholeStorageCapacity(text:string,facts:CouplingSizingFacts):string|null{
 const raw=text.normalize('NFKC').trim().replace(/\s*台$/u,'');
 const tens=/^([二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(raw);
 const count=tens?(storageCountDigits[tens[1]!]??'1')+(storageCountDigits[tens[2]!]??'0'):storageCountDigits[raw]??raw;
 if(!/^\d{1,16}$/u.test(count)||!Number.isSafeInteger(Number(count))||Number(count)<=0||!facts.ratedStorageKwh)return null;
 try{
  const capacity=Exact.of(count).mul(facts.ratedStorageKwh).text();
  return storageDeviceQuantity(capacity,facts.ratedStorageKwh).integer?capacity:null;
 }catch{return null;}
}
export function stepModelQuantity(model:ModelCode,physical:Record<string,unknown>,facts:CouplingSizingFacts,direction:'UP'|'DOWN'){
 if(model==='WIND'&&facts.ratedWindKw&&typeof physical.capacityKw==='string')return {key:'capacityKw',value:adjustWindCapacity(physical.capacityKw,facts.ratedWindKw,direction)};
 if(model==='PV'&&facts.ratedModuleWp&&typeof physical.capacityKw==='string')return {key:'capacityKw',value:adjustPvCapacity(physical.capacityKw,facts.ratedModuleWp,direction)};
 if(model==='STORAGE'&&facts.ratedStorageKwh&&typeof physical.capacityKwh==='string')return {key:'capacityKwh',value:adjustStorageCapacity(physical.capacityKwh,facts.ratedStorageKwh,direction)};
 return null;
}
export function quantityCapacity(model:ModelCode,text:string,facts:CouplingSizingFacts):{key:string;value:string}|null{
 if(!/^\d+(?:\.\d{1,4})?$/.test(text)||Exact.of(text).compare('0')<=0)return null;
 const unit=model==='PV'?facts.ratedModuleWp:model==='STORAGE'?facts.ratedStorageKwh:model==='WIND'?facts.ratedWindKw:null;if(!unit)return null;
 const value=Exact.of(text).mul(unit).div(model==='PV'?'1000':'1').text(4);return {key:model==='STORAGE'?'capacityKwh':'capacityKw',value};
}
/** Presentation projection from the same result's own capacity and first-year generation. */
export function renewableGenerationHours(result:CoupledResult):Partial<Record<'PV'|'WIND',KeyMetricDatum>>{
 const out:Partial<Record<'PV'|'WIND',KeyMetricDatum>>={};
 for(const model of result.models){if(model.modelCode!=='PV'&&model.modelCode!=='WIND')continue;const code=model.modelCode;
  out[code]=monthlyGenerationHours(result.projection.years,code,model.physical?.capacityKw);}
 return out;
}
function monthlyGenerationHours(years:CoupledResult['projection']['years'],code:'PV'|'WIND',rawCapacity:unknown):KeyMetricDatum{
 try{if(typeof rawCapacity!=='string')throw Error();const capacity=Exact.of(rawCapacity);let energy=Exact.of('0');const first=years.find(y=>y.year===1);if(!first||capacity.compare('0')<=0)throw Error();
  for(const month of first.months)energy=energy.add(Exact.ratio(month.generationKwh[code]));return {status:'COMPLETE',value:energy.div(capacity).text(4)};
 }catch{return {status:'NOT_CALCULATED',value:null};}
}
export function renewableFactGenerationHours(facts:CoupledFinancialFacts,request:CoupledRequest):Partial<Record<'PV'|'WIND',KeyMetricDatum>>{
 if(facts.runId!==request.requestId)throw Error('KEY_METRICS_IDENTITY_INVALID');const out:Partial<Record<'PV'|'WIND',KeyMetricDatum>>={};
 for(const model of facts.models){if(model.modelCode!=='PV'&&model.modelCode!=='WIND')continue;const code=model.modelCode,input=request.models.find(m=>m.modelCode===code)?.input as any;out[code]=monthlyGenerationHours(facts.projection.years,code,code==='PV'?input?.installedCapacityKw:input?.capacityKw);}
 return out;
}
