/** Ephemeral analysis inputs and summaries. No project/store/Run publication port. */
import {Exact} from './economicDecimal';
import {chargingDemandEdit} from './formalChargingWorkflow';
import type {CouplingWorkspaceInput} from './couplingCatalog';
import type {CouplingEconomicAdoption,CouplingFinancialOptions} from './couplingEconomics';
import type {CoupledRequest,CoupledFinancialFacts,ModelCode,FinancialRequest} from './couplingTypes';
import {annualSettlementFields,type AnnualSettlementKey} from './couplingAnnualSettlement';
import type {OptimizationPort} from './couplingOptimizationPort';
export type AnalysisScope=ModelCode|'COUPLED';
export const offsets=[-3,-2,-1,0,1,2,3]as const;
export interface AnalysisPreparation{request:CoupledRequest;adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>;options:CouplingFinancialOptions}
export function cloneAnalysis<T>(value:T):T{
 if(value instanceof Exact)return Exact.ratio({numerator:String(value.n),denominator:String(value.d)})as T;
 if(Array.isArray(value))return value.map(cloneAnalysis)as T;
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,cloneAnalysis(v)]))as T;
 return value;
}
export function sensitivityAxis(base:string,step:string,signed=false):string[]{
 if(!/^\d+(?:\.\d+)?$/.test(step))throw Error('STEP_INVALID');const s=Exact.of(step);if(s.compare('0')<=0||s.compare('33.3333')>0)throw Error('STEP_INVALID');
 const b=Exact.of(base),m=signed&&b.compare('0')<0?b.mul('-1'):b;
 return offsets.map(k=>b.add(m.mul(String(k)).mul(s).div('100')).text(12));
}
export function hasReverseLoad(input:CouplingWorkspaceInput){return !!input.load?.series.load_kw?.some(v=>v!==null&&Exact.of(v).compare('0')<0);}
export function scenarioInput(source:CouplingWorkspaceInput,model:AnalysisScope,capacityIndex:number,loadIndex:number,capacityStep:string,loadStep:string):CouplingWorkspaceInput{
 if(!offsets.includes(capacityIndex as any)||!offsets.includes(loadIndex as any))throw Error('STEP_INVALID');
 if(loadIndex&&hasReverseLoad(source))throw Error('NET_LOAD_DEMAND_UNAVAILABLE');
 const input=cloneAnalysis(source);
 const scale=(v:unknown,k:number,step:string)=>sensitivityAxis(String(v),step)[k+3]!;
 for(const code of model==='COUPLED'?source.models:[model]){const values=input.modelInputs[code];if(!values)throw Error('MODEL_INPUT_REQUIRED');
 if(capacityIndex){
  if(code==='CHARGING'||code==='DIESEL'){
   const count=Math.max(1,Math.round(Number(scale(values.count,capacityIndex,capacityStep))));
   if(code==='CHARGING')input.modelInputs[code]=chargingDemandEdit(values,'count',count);else values.count=count;
  }
  else{const key=code==='STORAGE'?'capacityKwh':'capacityKw';values[key]=Exact.of(scale(values[key],capacityIndex,capacityStep)).text(4);}
 }
 }
 if(loadIndex){
  const factor=sensitivityAxis('1',loadStep)[loadIndex+3]!;
  if(!input.load?.series.load_kw)throw Error('LOAD_INPUT_REQUIRED');
  input.load.series.load_kw=input.load.series.load_kw.map(v=>v===null?null:Exact.of(v).mul(factor).text(12));
  if(input.common.annualEnergyKwh!==null)input.common.annualEnergyKwh=Exact.of(input.common.annualEnergyKwh).mul(factor).text(12);
  input.common.monthlyEnergyKwh=input.common.monthlyEnergyKwh?.map(v=>v===null?null:Exact.of(v).mul(factor).text(12))??[];
  for(const row of input.bill.months){if(row.totalKwh!==null)row.totalKwh=Exact.of(row.totalKwh).mul(factor).text(12);row.bandKwh=row.bandKwh.map(v=>v===null?null:Exact.of(v).mul(factor).text(12));}
 }
 return input;
}
export function capacityValue(input:CouplingWorkspaceInput,model:ModelCode):string{
 const v=input.modelInputs[model];if(!v)return '0';return model==='CHARGING'||model==='DIESEL'?Exact.of(String(v.ratedPowerKw)).mul(String(v.count)).text(4):String(v[model==='STORAGE'?'capacityKwh':'capacityKw']);
}
export function financialScenario(source:Partial<Record<ModelCode,CouplingEconomicAdoption>>,model:AnalysisScope,investmentIndex:number,priceIndex:number,investmentStep:string,priceStep:string,key?:AnnualSettlementKey):typeof source{
 const out=cloneAnalysis(source);for(const code of model==='COUPLED'?Object.keys(out)as ModelCode[]:[model]){const adoption=out[code];if(!adoption)throw Error('MODEL_INPUT_REQUIRED');
 const profile=adoption.profile as Record<string,any>,expense=profile.expense??{},income=profile.income??{};
 if(investmentIndex){const factor=sensitivityAxis('1',investmentStep)[investmentIndex+3]!;
  for(const name of ['engineeringCnyPerUnit','designCnyPerUnit','serviceCnyPerUnit','constructionCnyPerUnit'])if(expense[name]!=null)expense[name]=Exact.of(String(expense[name])).mul(factor).text(12);
  if(adoption.materialQuote){const q=adoption.materialQuote;if(q.amountCny!==null)q.amountCny=Exact.of(q.amountCny).mul(factor).text(12);if(q.exactAmount)q.exactAmount=q.exactAmount.mul(factor);}
 }
 if(code==='CHARGING'&&adoption.chargingBillPrices!==undefined&&key==='electricityChargeCnyPerKwh')throw Error('BILL_PRICE_NOT_EDITABLE');
 const keys=model==='COUPLED'?annualSettlementFields(code,adoption.profile,adoption.chargingBillPrices!==undefined).map(f=>f.key):key?[key]:[];
 for(const key of keys)if(priceIndex){
  const vary=(v:unknown)=>{if(v==null)throw Error('COOPERATION_VALUE_REQUIRED');const n=sensitivityAxis(String(v),priceStep,true)[priceIndex+3]!;if(key==='emcOwnerRatio'&&(Exact.of(n).compare('0')<0||Exact.of(n).compare('1')>0))throw Error('COOPERATION_RANGE_INVALID');return n;};
  income[key]=vary(income[key]);for(const point of income.annualAdjustments??[])if(Object.hasOwn(point.values,key)&&point.values[key]!==null)point.values[key]=vary(point.values[key]);
 }
 }return out;
}
export function physicalMetrics(facts:CoupledFinancialFacts):{consumption:string|null;cycles:string|null}{
 const year=facts.projection.years[0],renewables=facts.models.filter(m=>m.modelCode==='PV'||m.modelCode==='WIND').map(m=>m.modelCode as 'PV'|'WIND');let generation=Exact.of('0'),used=Exact.of('0');
 for(const month of year?.months??[]){for(const code of renewables)generation=generation.add(Exact.ratio(month.generationKwh[code]));for(const f of month.flows)if(renewables.includes(f.source as any)&&['BASE_LOAD','CHARGING','STORAGE'].includes(f.sink))used=used.add(Exact.ratio(f.energyKwhExact));}
 return {consumption:renewables.length&&generation.compare('0')>0?used.div(generation).text(8):null,cycles:year?.storage?Exact.ratio(year.storage.cyclesExact).div('365').text(8):null};
}
export class OptimizationAnalysis{
 private session:string|null=null;private epoch=0;private generation=0;
 constructor(private port:OptimizationPort){}
 async open(country:string){await this.dispose();const e=this.epoch,id=await this.port.open(country);if(e!==this.epoch){await this.port.dispose(id);throw Error('OPTIMIZATION_CANCELLED');}this.session=id;}
 async physical(request:CoupledRequest){const e=this.epoch,s=this.session;if(!s)throw Error('OPTIMIZATION_CLOSED');const result=await this.port.physical(s,++this.generation,request);if(e!==this.epoch)throw Error('OPTIMIZATION_CANCELLED');return result;}
 async finance(request:FinancialRequest,binding?:unknown){const e=this.epoch,s=this.session;if(!s)throw Error('OPTIMIZATION_CLOSED');const result=await this.port.finance(s,++this.generation,request,binding);if(e!==this.epoch)throw Error('OPTIMIZATION_CANCELLED');return result;}
 async dispose(){this.epoch++;const s=this.session;this.session=null;this.generation=0;if(s)await this.port.dispose(s);}
}
