import {Exact} from './economicDecimal';
import type {EnergyBillInput,CouplingCommon} from './couplingTypes';
import type {BillValueOrigin} from './couplingTypes';
import {billTouDailyHours,type ProjectBillTou} from './couplingBillPeriods';
export const billBands=['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'] as const;
export function billNumber(value:string|null|undefined):string {
 if(value==null||value==='')return '';
 try{const [whole,fraction='']=Exact.of(value).text(2).split('.');return whole!.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+fraction.padEnd(2,'0');}catch{return value;}
}
export function billInput(value:string,maxDecimals=2):string|null{
 const text=value.trim();if(!text)return null;
 if(!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(text)||(text.split('.')[1]?.length??0)>maxDecimals)throw Error('BILL_NUMBER_INVALID');
 return text.replaceAll(',','').replace(/^0+(?=\d)/,'');
}
type BillMonth=EnergyBillInput['months'][number];
export function billCellOrigin(row:BillMonth,key:'totalKwh'|'bandKwh'|'bandPrices'|'agencyPurchasePriceCnyPerKwh',band=0):BillValueOrigin|null{
 if(key==='agencyPurchasePriceCnyPerKwh')return row.origins?.agencyPurchasePrice??(row.agencyPurchasePriceCnyPerKwh!=null?'USER':null);
 const value=key==='totalKwh'?row.totalKwh:row[key][band],origin=key==='totalKwh'?row.origins?.totalKwh:row.origins?.[key][band];return origin??(value!=null?'USER':null);
}
/** Why a price differs from the one printed: the bill charges its government fund on a line of its own. */
export function billFundNote(months:readonly {month:string;includedFundCnyPerKwh?:string|null}[]):string{
 const funds=new Map<string,string[]>();
 for(const row of months)if(row.includedFundCnyPerKwh){const fund=Exact.of(row.includedFundCnyPerKwh).text(4);funds.set(fund,[...funds.get(fund)??[],Number(row.month.slice(5))+'月']);}
 return funds.size?'电价是每度电的到户价，已加上账单单列的基金附加：'+[...funds].map(([fund,names])=>names.join('、')+' '+fund+' 元').join('，')+'。':'';
}
function totalOfBands(values:readonly string[]):string|null{
 try{return values.reduce((n,v)=>n.add(Exact.of(v).text(2)),Exact.of('0')).text();}catch{return null;}
}
export function billMonthTotal(row:BillMonth,plan?:ProjectBillTou|null):string|null{
 if(row.reportedTotalKwh!=null)return row.reportedTotalKwh;
 const hours=billTouDailyHours(plan,row.month);
 if(row.bandKwh.length!==5||billBands.some((_,i)=>!row.bandKwh[i]&&hours[i]!=='0'))return null;
 return totalOfBands(row.bandKwh.filter((v):v is string=>v!=null&&v!==''));
}
/** Only a complete adopted TOU day proves that a blank band is inapplicable. */
export function billEnteredMonth(row:BillMonth,plan?:ProjectBillTou|null){
 const hours=billTouDailyHours(plan,row.month);
 const bands:Partial<Record<typeof billBands[number],string>>={};
 for(const [index,band] of billBands.entries()){
  const amount=row.bandKwh[index];
  if(amount!=null&&amount!==''&&billCellOrigin(row,'bandKwh',index)==='USER')bands[band]=amount;
 }
 const values=Object.values(bands);
 const missing=billBands.flatMap((band,i)=>hours[i]!=='0'&&!Object.hasOwn(bands,band)?[i]:[]);
 const total=row.reportedTotalKwh??(values.length&&!missing.length?totalOfBands(values):null);
 return {bands,total,missing,hasEnteredBands:values.length>0,touKnown:hours.every(h=>h!==null)};
}
export function billEnteredEnergy(bill:EnergyBillInput){
 const monthlyTargets:Record<string,string>={},bandTargets:Record<string,Record<string,string>>={};
 for(const row of bill.months){
  const {bands,total,hasEnteredBands}=billEnteredMonth(row,bill.touPlan);
  if(total!==null)monthlyTargets[row.month]=total;
  if(hasEnteredBands)bandTargets[row.month]=bands;
 }
 return {monthlyTargets,bandTargets};
}
/** Only user-confirmed amounts constrain the existing monthly simulation. */
export function billSimulationInput(bill:EnergyBillInput){
 const {monthlyTargets,bandTargets}=billEnteredEnergy(bill);
 let reportedMonth:string|null=null,manualMonth:string|null=null;
 for(const row of bill.months){
  const total=monthlyTargets[row.month];
  if(total===undefined||Exact.of(total).compare('0')<=0)continue;
  if(row.reportedTotalKwh!=null&&bill.touPlan?.source&&!Object.keys(bill.touPlan.overrides[row.month]??{}).length){
   // A ticket cannot constrain a simulated band that has no hours in the
   // published calendar. Only relax a reconciled month, never the source bill.
   const hours=billTouDailyHours(bill.touPlan,row.month),targets=bandTargets[row.month];
   if(targets&&billBands.some((band,i)=>hours[i]==='0'&&Exact.of(targets[band]??'0').compare('0')>0)
      &&Exact.of(totalOfBands(Object.values(targets))??'-1').compare(total)===0){
    delete bandTargets[row.month];
   }
  }
  if(row.reportedTotalKwh!==undefined){
   if(reportedMonth===null||row.month>reportedMonth)reportedMonth=row.month;
  }else if(manualMonth===null||row.month>manualMonth){manualMonth=row.month;}
 }
 // A complete manually entered year already uses the annual path.
 const billingMonth=reportedMonth??(Object.keys(monthlyTargets).length<12?manualMonth:null);
 if(!billingMonth)return null;
 return {inputMode:'MONTHLY_ENERGY' as const,energy:monthlyTargets[billingMonth]!,billingMonth,monthlyTargets,bandTargets};
}
export function billAnnualTotal(bill:EnergyBillInput):string|null{
 if(bill.months.length!==12||new Set(bill.months.map(r=>r.month)).size!==12)return null;
 const values=bill.months.map(row=>billEnteredMonth(row,bill.touPlan).total);if(values.some(v=>v===null))return null;
 return values.reduce((n,v)=>n.add(Exact.of(v!).text(2)),Exact.of('0')).text();
}
export function billAnnualUsage(bill:EnergyBillInput, generatedLoad:readonly (string|null)[] = [], adopted?:EnergyBillInput){
 if(adopted?.months.length===12&&adopted.months.every(row=>row.totalKwh!==null)){
  const kwh=adopted.months.reduce((sum,row)=>sum.add(row.totalKwh!),Exact.of('0')).text();
  return {kwh,origin:adopted.months.some(row=>billCellOrigin(row,'totalKwh')==='SIMULATED')?'SIMULATED' as const:'USER' as const};
 }
 if(!bill.userEnergyEntered)return null;
 const confirmed=billAnnualTotal(bill);
 if(confirmed!==null)return {kwh:confirmed,origin:'USER' as const};
 if(!Object.keys(billEnteredEnergy(bill).monthlyTargets).length||generatedLoad.length!==8760||generatedLoad.some(value=>value===null))return null;
 return {kwh:generatedLoad.reduce((sum,value)=>sum.add(value!),Exact.of('0')).text(),origin:'SIMULATED' as const};
}
export function billEnergyLocked(bill:EnergyBillInput,history:EnergyBillInput['months']=[]):boolean{
 return bill.userEnergyEntered===true||[...bill.months,...history].some(r=>r.bandKwh.some((_,i)=>billCellOrigin(r,'bandKwh',i)==='USER'));
}
const monthlyPeakCache=new WeakMap<object,WeakMap<object,Record<string,string>>>();
export function simulatedMonthlyPeaks(timestamps:readonly string[],values:readonly(string|null)[]):Record<string,string>{
 const reusable=Object.isFrozen(timestamps)&&Object.isFrozen(values),previous=reusable?monthlyPeakCache.get(timestamps)?.get(values):undefined;if(previous)return previous;
 const groups=new Map<string,(string|null)[]>();timestamps.forEach((t,i)=>{const m=t.slice(0,7);if(!groups.has(m))groups.set(m,[]);groups.get(m)!.push(values[i]??null);});
 const result:Record<string,string>={};for(const [month,rows] of groups){if(!rows.length||rows.some(v=>v===null))continue;try{result[month]=rows.reduce((max,v)=>max.max(v!),Exact.of('0')).text();}catch{}}
 if(reusable){Object.freeze(result);let entries=monthlyPeakCache.get(timestamps);if(!entries){entries=new WeakMap();monthlyPeakCache.set(timestamps,entries);}entries.set(values,result);}
 return result;
}
export function monthBilling(row:EnergyBillInput['months'][number],common:Pick<CouplingCommon,'basicChargeMethod'|'gridImportLimitKw'>,peaks:Record<string,string>){
 const method=row.billing?.basicChargeMethod??common.basicChargeMethod??'CAPACITY';
 if(method==='CAPACITY')return {method,value:common.gridImportLimitKw??null,origin:null};
 const entered=row.billing?.maximumDemandKw;
 return {method,value:entered??peaks[row.month]??null,origin:entered!=null?'USER':peaks[row.month]!=null?'SIMULATED':null};
}

export class MonthlyPowerInputError extends Error {}
/** Read the saved billing month once, then map by calendar month, never list position. */
export function monthlyImportLimits(common:Pick<CouplingCommon,'basicChargeMethod'|'gridImportLimitKw'>,bill:EnergyBillInput,peaks:Record<string,string>|(()=>Record<string,string>),targetAxis?:readonly string[]):Record<string,string>|null{
 if(common.basicChargeMethod==='DEMAND'&&new Set(bill.months.map(r=>r.month.slice(5,7))).size!==12)throw new MonthlyPowerInputError('请补齐12个月的计费资料。');
 if(!bill.months.some(r=>(r.billing?.basicChargeMethod??common.basicChargeMethod??'CAPACITY')==='DEMAND'))return null;
 const byMonth=new Map<string,string>();let computedPeaks:Record<string,string>|undefined;
 for(const row of bill.months){
  const needsPeak=(row.billing?.basicChargeMethod??common.basicChargeMethod??'CAPACITY')==='DEMAND'&&row.billing?.maximumDemandKw==null;
  const {value}=monthBilling(row,common,needsPeak?(computedPeaks??=typeof peaks==='function'?peaks():peaks):{});const missing=()=>new MonthlyPowerInputError(`${row.month}：请填写最大需量，或采用该月完整负荷。`);
  if(value==null||value==='')throw missing();
  if(!/^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/.test(value)||Exact.of(value).compare('0')<0)throw new MonthlyPowerInputError(`${row.month}：请核对功率，需使用非负数。`);
  const key=row.month.slice(5,7);if(byMonth.has(key))throw missing();byMonth.set(key,value);
 }
 if(byMonth.size!==12)throw new MonthlyPowerInputError('请补齐12个月的计费资料。');
 const months=targetAxis?[...new Set(targetAxis.map(t=>t.slice(0,7)))]:bill.months.map(r=>r.month);
 return Object.fromEntries(months.map(month=>{const value=byMonth.get(month.slice(5,7));if(value===undefined)throw new MonthlyPowerInputError(`${month}：缺少对应月份计费资料。`);return [month,value];}));
}
export function importLimitsForAxis(input:{gridImportLimitKw:string;monthlyGridImportLimitKw?:Record<string,string>|undefined;timestamps:readonly string[]}):string[]{
 const map=input.monthlyGridImportLimitKw;
 return input.timestamps.map(t=>{const value=map?map[t.slice(0,7)]:input.gridImportLimitKw;if(value==null||! /^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/.test(value))throw new MonthlyPowerInputError(`${t.slice(0,7)}：缺少有效的购电上限。`);return value;});
}
