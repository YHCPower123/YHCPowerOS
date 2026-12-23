import {Exact,economicSum} from './economicDecimal';
import type {CatalogRecord} from './catalogTypes';
import {validateResidentialRecord,type ResidentialOverrides} from './residentialTariff';

export interface PvResidentialReference {record:CatalogRecord|null;referenceMonth:string;source:unknown;overrides?:ResidentialOverrides}
export interface ResidentialTierDetail {tier:number;annualLowerKwh:string|null;annualUpperKwh:string|null;monthlyLowerKwh:string|null;monthlyUpperKwh:string|null;unitPriceCnyPerKwh:string|null;originalKwh:string|null;remainingKwh:string|null;originalBillCny:string|null;remainingBillCny:string|null}
export interface ResidentialMonthDetail {month:string;status:'COMPLETE'|'MISSING';reason:string|null;quotaRule:'ANNUAL_DIV_12_NO_CARRY'|'SOURCE_MONTHLY_NO_CARRY';originalLoadKwh:string|null;remainingLoadKwh:string|null;originalBillCny:string|null;remainingBillCny:string|null;benefitCny:string|null;tiers:ResidentialTierDetail[];source:unknown}
export interface ResidentialCalculation extends ResidentialMonthDetail {exactOriginalBill:Exact|null;exactRemainingBill:Exact|null;exactBenefit:Exact|null}
const quantity=(q:string|Exact|null)=>q===null?null:Exact.of(q);
/** A forecast assumption only. Published quotas and exact project selections are never mutated. */
export function residentialMonthlySaving(month:string,originalLoad:string|Exact|null,consumed:string|Exact|null,reference:PvResidentialReference):ResidentialCalculation {
 const load=quantity(originalLoad),self=quantity(consumed);
 if(load!==null&&load.compare('0')<0||self!==null&&(self.compare('0')<0||load!==null&&self.compare(load)>0))throw Error('RESIDENTIAL_CONSUMPTION_INVALID');
 const remainder=load!==null&&self!==null?load.sub(self):null;
 const empty:ResidentialCalculation={month,status:'MISSING',reason:'居民正常阶梯边界、单价或原负荷待补',quotaRule:'ANNUAL_DIV_12_NO_CARRY',originalLoadKwh:load?.text()??null,remainingLoadKwh:remainder?.text()??null,originalBillCny:null,remainingBillCny:null,benefitCny:null,tiers:[],source:reference.source,exactOriginalBill:null,exactRemainingBill:null,exactBenefit:null};
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('RESIDENTIAL_MONTH_INVALID');
 if(!reference.record)return empty;
 if(!validateResidentialRecord(reference.record)||reference.record.data.currency!=='CNY')throw Error('RESIDENTIAL_SOURCE_INVALID');
 const record=JSON.parse(JSON.stringify(reference.record)) as CatalogRecord;
 if(reference.overrides){
  if(reference.overrides.selectionReleaseId!==record.release.releaseId)throw Error('RESIDENTIAL_OVERRIDE_IDENTITY_INVALID');
  for(const f of reference.overrides.fields){
   const m=/^seasons\/(0|[1-9]\d*)\/tiers\/(0|[1-9]\d*)\/allDayPrice$/.exec(f.path);
   if(m&&record.data.seasons[Number(m[1])]?.tiers[Number(m[2])])record.data.seasons[Number(m[1])].tiers[Number(m[2])].allDayPrice=JSON.parse(JSON.stringify(f.value));
  }
  if(!validateResidentialRecord(record))throw Error('RESIDENTIAL_OVERRIDE_INVALID');
 }
 const d=record.data,monthly=d.cycle.kind==='BILLING_MONTH',divisor=monthly?'1':'12';
 empty.quotaRule=monthly?'SOURCE_MONTHLY_NO_CARRY':'ANNUAL_DIV_12_NO_CARRY';
 const seasons=d.seasons.filter((s:any)=>s.tiers.some((t:any)=>t.allDayPrice.status!=='NOT_APPLICABLE'));
 // A partial-month or unknown season is not silently converted into an all-year price.
 if(seasons.some((s:any)=>!['ALL_YEAR','MONTHS'].includes(s.applicability.kind)))return empty;
 const active=seasons.filter((s:any)=>s.applicability.kind==='ALL_YEAR'||s.applicability.months.includes(Number(month.slice(5))));
 if(active.length!==1)return empty;
 const tiers=active[0].tiers as {lowerExclusiveKwh:string;upperInclusiveKwh:string|null;allDayPrice:{status:string;value:string|null}}[];
 let previous=Exact.of('0');
 const parsed:{lower:Exact;upper:Exact|null;price:Exact|null}[]=[];
 for(const [i,t] of tiers.entries()){
  if(t.lowerExclusiveKwh==='UNKNOWN'||t.upperInclusiveKwh==='UNKNOWN')return empty;
  const lower=Exact.of(t.lowerExclusiveKwh).div(divisor),upper=t.upperInclusiveKwh===null?null:Exact.of(t.upperInclusiveKwh).div(divisor);
  if(lower.compare(previous)!==0||upper!==null&&upper.compare(lower)<=0||upper===null&&i!==tiers.length-1)return empty;
  const price=t.allDayPrice.status==='KNOWN'&&t.allDayPrice.value!==null?Exact.of(t.allDayPrice.value):null;
  parsed.push({lower,upper,price});if(upper!==null)previous=upper;
 }
 if(!parsed.length||parsed.at(-1)!.upper!==null)return empty;
 const allocate=(q:Exact|null,t:typeof parsed[number])=>q===null?null:(t.upper===null?q:q.min(t.upper)).sub(t.lower).max('0');
 const bill=(q:Exact|null,p:Exact|null)=>q?.compare('0')===0?Exact.of('0'):q!==null&&p!==null?q.mul(p):null;
 const originalAmounts:(Exact|null)[]=[],remainingAmounts:(Exact|null)[]=[];
 empty.tiers=parsed.map((t,i)=>{
  const a=allocate(load,t),b=allocate(remainder,t),x=bill(a,t.price),y=bill(b,t.price);
  originalAmounts.push(x);remainingAmounts.push(y);
  return {tier:i+1,annualLowerKwh:monthly?null:tiers[i]!.lowerExclusiveKwh,annualUpperKwh:monthly?null:tiers[i]!.upperInclusiveKwh,monthlyLowerKwh:t.lower.text(),monthlyUpperKwh:t.upper?.text()??null,unitPriceCnyPerKwh:t.price?.text()??null,originalKwh:a?.text()??null,remainingKwh:b?.text()??null,originalBillCny:x?.text()??null,remainingBillCny:y?.text()??null};
 });
 const sum=(values:(Exact|null)[])=>values.every(x=>x!==null)?economicSum(values as Exact[]):null;
 const original=sum(originalAmounts),remaining=sum(remainingAmounts),benefit=original!==null&&remaining!==null?original.sub(remaining):null;
 return {...empty,status:benefit===null?'MISSING':'COMPLETE',reason:benefit===null?empty.reason:null,originalBillCny:original?.text()??null,remainingBillCny:remaining?.text()??null,benefitCny:benefit?.text()??null,exactOriginalBill:original,exactRemainingBill:remaining,exactBenefit:benefit};
}
export function residentialDisplay(value:ResidentialCalculation):ResidentialMonthDetail {
 const {exactOriginalBill:_a,exactRemainingBill:_b,exactBenefit:_c,...display}=value;return display;
}
export function summarizeResidentialMonths(months:ResidentialCalculation[]):ResidentialMonthDetail {
 const sum=(values:(Exact|string|null)[])=>values.length&&values.every(x=>x!==null)?economicSum(values as (Exact|string)[]).text():null;
 const first=months[0],tiers=Array.from({length:Math.max(0,...months.map(m=>m.tiers.length))},(_,i)=>{
  const rows=months.map(m=>m.tiers[i]);
  const total=(key:keyof ResidentialTierDetail)=>sum(rows.map(r=>r?.[key] as string|null??null));
  const price=rows.every(r=>r&&r.unitPriceCnyPerKwh===rows[0]?.unitPriceCnyPerKwh)?rows[0]!.unitPriceCnyPerKwh:null;
  return {tier:i+1,annualLowerKwh:first?.tiers[i]?.annualLowerKwh??null,annualUpperKwh:first?.tiers[i]?.annualUpperKwh??null,monthlyLowerKwh:null,monthlyUpperKwh:null,unitPriceCnyPerKwh:price,originalKwh:total('originalKwh'),remainingKwh:total('remainingKwh'),originalBillCny:total('originalBillCny'),remainingBillCny:total('remainingBillCny')};
 });
 const benefit=sum(months.map(m=>m.exactBenefit));
 return {month:'TOTAL',status:benefit===null?'MISSING':'COMPLETE',reason:benefit===null?'部分月份居民阶梯资料或负荷待补':null,quotaRule:first?.quotaRule??'ANNUAL_DIV_12_NO_CARRY',originalLoadKwh:sum(months.map(m=>m.originalLoadKwh)),remainingLoadKwh:sum(months.map(m=>m.remainingLoadKwh)),originalBillCny:sum(months.map(m=>m.exactOriginalBill)),remainingBillCny:sum(months.map(m=>m.exactRemainingBill)),benefitCny:benefit,tiers,source:months.map(m=>({month:m.month,source:m.source}))};
}
