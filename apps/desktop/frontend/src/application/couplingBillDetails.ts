import type {ScheduleStatistics} from './loadConfigurations';
import type {SpotMonth,SpotPricePort,SpotContext} from './spotPriceLibrary';
import {Exact} from './economicDecimal';
import type {EnergyBillInput} from './couplingTypes';
export const spotBillBandLabels=['最高价档','高价档','中间价档','低价档','最低价档'];
export type BillDetailKind='PRODUCTION'|'SPOT';
export interface SpotBillMatrix {nodeId:string;months:{month:string;releaseId:string|null;prices:(string|null)[]}[]}
export interface BillDetails {production?:ScheduleStatistics|null;spot?:SpotBillMatrix|null}
/** Summary reads only; pinned historical releases never silently become the current release. */
export async function readSpotBillMatrix(port:SpotPricePort,context:SpotContext,months:readonly string[],pins:Record<string,string|null>={},monthMapping:Record<string,string>={}):Promise<SpotBillMatrix>{
 if(!context.nodeId)throw Error('BILL_SPOT_NODE_REQUIRED');
 const rows=(await port.nodes(context)).filter((row):row is SpotMonth=>'billingPeriod' in row&&row.countryCode===context.countryCode&&row.nodeId===context.nodeId&&(context.regionObjectIds??[]).includes(row.regionObjectId));
 return {nodeId:context.nodeId,months:await Promise.all(months.map(async month=>{
  const sourceMonth=monthMapping[month]??month;
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(sourceMonth)||sourceMonth.slice(5)!==month.slice(5))throw Error('BILL_SPOT_SOURCE_INVALID');
  const pinned=Object.hasOwn(pins,sourceMonth),pin=pins[sourceMonth];
  if(pinned&&pin===null)return {month,releaseId:null,prices:Array(5).fill(null)};
  const matching=rows.filter(row=>row.billingPeriod===sourceMonth&&(!pinned||row.releaseId===pin));
  let row:SpotMonth|null=null;if(matching.length===1)row=matching[0]!;else if(matching.length>1)throw Error('BILL_SPOT_AMBIGUOUS');
  else if(pin)row=await port.month(context,sourceMonth,pin);
  if(!row)return {month,releaseId:null,prices:Array(5).fill(null)};
  if(row.countryCode!==context.countryCode||row.nodeId!==context.nodeId||row.billingPeriod!==sourceMonth||row.summary.yearMonth!==sourceMonth||!(context.regionObjectIds??[]).includes(row.regionObjectId)||pin&&row.releaseId!==pin)throw Error('BILL_SPOT_SOURCE_INVALID');
  const prices=[5,4,3,2,1].map(band=>{const entries=row!.summary.bands.filter(v=>v.band===band);if(entries.length!==1)return null;const item=entries[0]!;if(item.sourceHourCount===0&&item.durationMinutes===0)return '0';const value=item.averagePriceCnyPerKwh;if(value===null)return null;Exact.of(value);return value;});
  return {month,releaseId:row.releaseId??null,prices};
 }))};
}
export interface MonthlyReference {month:string;label:string;value:string}
/** Keep month boundaries; missing references deliberately break timeline segments. */
export function monthlyReferenceSegments(timestamps:readonly string[],indices:readonly number[],values:Record<string,string|null>,labels:Record<string,string>={}){
 const segments:{month:string;label:string;value:number;start:number;end:number}[]=[];
 indices.forEach((index,position)=>{const month=timestamps[index]?.slice(0,7),raw=month?values[month]:null;if(raw==null||raw===''||!Number.isFinite(Number(raw)))return;const last=segments[segments.length-1];if(last&&last.month===month&&last.end===position-1){last.end=position;return;}segments.push({month:month!,label:labels[month!]??'安全值',value:Number(raw),start:position,end:position});});return segments;
}

/** Presentation rounding only; the saved statistics retain their original precision. */
export function scheduleDayValue(value:string|number|null|undefined):string{
 if(value==null)return '未计算';return Exact.of(String(value)).text(1).replace(/\.0$/,'');
}
export function billReviewValue(row:{coefficient:string|null;matches:boolean|null}|null|undefined):string{
 if(!row||row.coefficient===null||row.matches===null)return '未计算';if(row.matches)return '吻合';
 const text=Exact.of(row.coefficient).text(2),[whole,fraction='']=text.split('.');return whole+'.'+fraction.padEnd(2,'0');
}

export function projectBillReviews(rows:EnergyBillInput['months'],timestamps:readonly string[],load:readonly (string|null)[]){
 const positiveTotals=new Map<string,Exact>();
 timestamps.forEach((time,i)=>{
  const raw=load[i];
  if(raw==null)return;
  const value=Exact.of(raw);
  if(value.n<=0n)return;
  const month=time.slice(0,7);
  positiveTotals.set(month,(positiveTotals.get(month)??Exact.of('0')).add(value));
 });
 const reviews:Record<string,{value:string;outside:boolean}>={};
 for(const {month,totalKwh} of rows){
  const loadTotal=positiveTotals.get(month);
  if(totalKwh===null||!loadTotal)continue;
  const ratio=Exact.of(totalKwh).div(loadTotal);
  const [whole,fraction='']=ratio.text(2).split('.');
  reviews[month]={value:whole+'.'+fraction.padEnd(2,'0'),outside:ratio.compare('0.95')<0||ratio.compare('1.05')>0};
 }
 return reviews;
}
