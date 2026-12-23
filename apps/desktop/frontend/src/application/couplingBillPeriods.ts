import type {CouplingCommon} from './couplingTypes';
import type {CatalogContentScope} from './catalogTypes';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {PvBandClassification} from './pvGenerationClassification';
import {isUuid} from './simulationPresets';

export const billTouTiers=['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'] as const;
export type BillTouTier=typeof billTouTiers[number];
export const billTouLabels=['尖','峰','平','谷','深谷'];
export interface BillTouPeriod{month:number;dayTypeCode:string;startMinute:number;endMinute:number;tierCode:BillTouTier;order:number}
export type BillTouContext=Pick<CouplingCommon,'countryCode'|'businessMonth'|'provinceObjectId'|'cityObjectId'|'countyObjectId'>;
export interface ProjectBillTou{schemaVersion:1;context:BillTouContext;source:{releaseId:string;priceAreaObjectId:string;periods:BillTouPeriod[]}|null;overrides:Record<string,Record<string,BillTouTier>>}
const fail=():never=>{throw Error('COUPLING_BILL_TOU_INVALID');};
function object(v:unknown,keys:string[]){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join('|')!==[...keys].sort().join('|'))fail();return v as Record<string,any>;}
export function billTouContext(c:BillTouContext):BillTouContext{return {countryCode:c.countryCode,businessMonth:c.businessMonth,provinceObjectId:c.provinceObjectId,cityObjectId:c.cityObjectId,countyObjectId:c.countyObjectId};}
export function billTouMonths(c:BillTouContext){const n=Number(c.businessMonth.slice(0,4))*12+Number(c.businessMonth.slice(5))-1;return Array.from({length:12},(_,i)=>{const m=n-12+i;return `${Math.floor(m/12)}-${String(m%12+1).padStart(2,'0')}`;});}
export function parseBillTouPlan(value:unknown,context:BillTouContext):ProjectBillTou|null{
 if(value===undefined||value===null)return null;
 const p=object(value,['schemaVersion','context','source','overrides']),c=object(p.context,['countryCode','businessMonth','provinceObjectId','cityObjectId','countyObjectId']);
 if(p.schemaVersion!==1||! /^[A-Z]{2}$/.test(c.countryCode)||! /^\d{4}-(0[1-9]|1[0-2])$/.test(c.businessMonth)||Object.entries(billTouContext(context)).some(([k,v])=>c[k]!==v))fail();
 for(const k of ['provinceObjectId','cityObjectId','countyObjectId'])if(c[k]!==null&&!isUuid(c[k]))fail();
 if(p.source!==null){const s=object(p.source,['releaseId','priceAreaObjectId','periods']);if(!isUuid(s.releaseId)||!isUuid(s.priceAreaObjectId)||!Array.isArray(s.periods)||s.periods.length>12000)fail();
  for(const raw of s.periods){const v=object(raw,['month','dayTypeCode','startMinute','endMinute','tierCode','order']);if(!Number.isInteger(v.month)||v.month<1||v.month>12||typeof v.dayTypeCode!=='string'||!v.dayTypeCode||!Number.isInteger(v.startMinute)||!Number.isInteger(v.endMinute)||v.startMinute<0||v.endMinute>1440||v.startMinute>=v.endMinute||!billTouTiers.includes(v.tierCode)||!Number.isInteger(v.order))fail();}}
 if(!p.overrides||typeof p.overrides!=='object'||Array.isArray(p.overrides))fail();const months=billTouMonths(context);
 for(const [month,raw]of Object.entries(p.overrides)){if(!months.includes(month)||!raw||typeof raw!=='object'||Array.isArray(raw))fail();for(const [hour,tier]of Object.entries(raw as Record<string,unknown>)){if(! /^(?:[0-9]|1[0-9]|2[0-3])$/.test(hour)||!billTouTiers.includes(tier as BillTouTier))fail();}}
 return JSON.parse(JSON.stringify(p));
}
/** The original minute boundaries remain immutable; only explicit project cells replace hours. */
const minuteCache=new WeakMap<object,Map<string,{key:string;minutes:number[]}>>();
function minutesFor(p:ProjectBillTou,month:string):number[]{
 const parts=p.source?.periods.filter(v=>v.month===Number(month.slice(5)))??[],edits=p.overrides[month]??{},key=JSON.stringify([parts,edits]);
 let cache=minuteCache.get(p);if(!cache){cache=new Map();minuteCache.set(p,cache);}const old=cache.get(month);if(old?.key===key)return old.minutes;
 const minutes=Array<number>(1440).fill(-1);if(parts.some(v=>v.dayTypeCode!=='ALL_DAYS'))minutes.fill(-2);
 else for(const v of parts)for(let n=v.startMinute;n<v.endMinute;n++)minutes[n]=minutes[n]===-1?billTouTiers.indexOf(v.tierCode):-2;
 for(const [hour,tier]of Object.entries(edits))for(let n=Number(hour)*60;n<(Number(hour)+1)*60;n++)minutes[n]=billTouTiers.indexOf(tier);
 cache.set(month,{key,minutes});return minutes;
}
export function billTouCell(p:ProjectBillTou|null|undefined,month:string,hour:number):{label:string;value:BillTouTier|'';title:string;origin:'USER'|'PLATFORM'|null}{
 if(!p)return {label:'待补',value:'',title:'尚未采用该地区分时时段',origin:null};
 const values=minutesFor(p,month).slice(hour*60,(hour+1)*60),complete=values.every(n=>n>=0),unique=[...new Set(values)],overridden=Object.hasOwn(p.overrides[month]??{},String(hour));
 if(!complete)return {label:'待补',value:'',title:'原来的分时时段有空缺或重叠，请核对后填写本项目时段',origin:null};
 const time=(m:number)=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');const segments:string[]=[];
 for(let start=0;start<60;){let end=start+1;while(end<60&&values[end]===values[start])end++;segments.push(time(hour*60+start)+'–'+time(hour*60+end)+' '+billTouLabels[values[start]!]);start=end;}
 return {label:unique.map(n=>billTouLabels[n]).join('/'),value:unique.length===1?billTouTiers[unique[0]!]!:'',title:segments.join('；'),origin:overridden?'USER':'PLATFORM'};
}
export function billTouPeriods(p:ProjectBillTou,month:string):BillTouPeriod[]{
 const minutes=minutesFor(p,month),rows:BillTouPeriod[]=[];
 for(let start=0;start<1440;){let end=start+1;while(end<1440&&minutes[end]===minutes[start])end++;if(minutes[start]!>=0)rows.push({month:Number(month.slice(5)),dayTypeCode:'ALL_DAYS',startMinute:start,endMinute:end,tierCode:billTouTiers[minutes[start]!]!,order:rows.length+1});start=end;}return rows;
}
export function billTouClassification(raw:ProjectBillTou|null|undefined,context:BillTouContext,axis:readonly string[]):PvBandClassification|null{
 const p=parseBillTouPlan(raw,context);if(!p||!p.source&&!Object.keys(p.overrides).length)return null;
 const months=billTouMonths(context),counts=new Map(months.map(m=>[m,Array.from({length:24},(_,hour)=>{const out=[0,0,0,0,0];for(const n of minutesFor(p,m).slice(hour*60,(hour+1)*60))if(n>=0)out[n]!++;return out;})]));
 return {mode:'TOU',sourceReferences:p.source?[{countryCode:context.countryCode,releaseId:p.source.releaseId}]:[],minuteCounts:axis.map(t=>{const month=months.find(m=>m.slice(5)===t.slice(5,7));return [...(month?counts.get(month)?.[Number(t.slice(11,13))]??[0,0,0,0,0]:[0,0,0,0,0])];})};
}
export async function readBillTouPlan(workflow:CatalogQueryWorkflow,scope:CatalogContentScope,context:BillTouContext):Promise<ProjectBillTou>{
 const empty:ProjectBillTou={schemaVersion:1,context:billTouContext(context),source:null,overrides:{}};
 if(scope.countryCode!==context.countryCode||!context.provinceObjectId)throw Error('COUPLING_BILL_TOU_INVALID');
 const dimensions:Record<string,string>={catalogType:'tou-plans',provinceObjectId:context.provinceObjectId};if(context.cityObjectId)dimensions.cityObjectId=context.cityObjectId;if(context.countyObjectId)dimensions.countyObjectId=context.countyObjectId;
 const geo=await workflow.geo(scope,{priceAreaObjectId:'',month:context.businessMonth,dimensions});if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)return empty;
 const response=await workflow.query(scope,{catalogType:'tou-plans',priceAreaObjectId:geo.response.priceAreaObjectId,month:context.businessMonth,dimensions:{}});
 if(response.packageId!==geo.packageId||response.formalRevision!==geo.formalRevision)throw Error('COUPLING_SOURCE_CHANGED');
 if(response.response.status!=='RESOLVED'||!response.response.record)return empty;const record=response.response.record;
 // The authenticated classified response owns the explicit target-to-source
 // mapping. Keep the original source area; never relabel its release as local.
 const sourceArea=response.response.sourcePriceAreaObjectId??geo.response.priceAreaObjectId;
 if(!isUuid(sourceArea)||record.release.categoryCode!=='TOU_PLAN'||record.release.status!=='PUBLISHED'||record.release.scopeType!==scope.scopeType||(record.release.ownerOemId??null)!==scope.ownerOemId||record.data.priceAreaObjectId!==sourceArea)throw Error('COUPLING_BILL_TOU_INVALID');
 return parseBillTouPlan({...empty,source:{releaseId:record.release.releaseId,priceAreaObjectId:sourceArea,periods:record.data.periods.map((v:any)=>({month:v.month,dayTypeCode:v.dayTypeCode,startMinute:v.startMinute,endMinute:v.endMinute,tierCode:v.tierCode,order:v.order}))}},context)!;
}

/** Same five pastel tier colors as the existing price library. Split hours retain each share. */
const tierColors=['#fff4df','#fff9d8','#edf7eb','#eaf4fb','#f4f1ff'];
export function billTouBackground(p:ProjectBillTou|null|undefined,month:string,hour:number):string{
 if(!p)return '';const values=minutesFor(p,month).slice(hour*60,(hour+1)*60);if(values.some(n=>n<0))return '';
 const bands=[...new Set(values)];if(bands.length===1)return tierColors[bands[0]!]!;
 const stops:string[]=[];for(let start=0;start<60;){let end=start+1;while(end<60&&values[end]===values[start])end++;const color=tierColors[values[start]!]!;stops.push(color+' '+(start*100/60)+'%',color+' '+(end*100/60)+'%');start=end;}return 'linear-gradient(90deg,'+stops.join(',')+')';
}

export function billTouDailyHours(plan:ProjectBillTou|null|undefined,month:string):(string|null)[]{
 if(!plan)return Array(5).fill(null);const matched=billTouMonths(plan.context).find(m=>m.slice(5)===month.slice(5));if(!matched)return Array(5).fill(null);
 const minutes=minutesFor(plan,matched);if(minutes.length!==1440||minutes.some(n=>n<0))return Array(5).fill(null);
 const counts=[0,0,0,0,0];for(const band of minutes)counts[band]!++;
 return counts.map(n=>String(n/60));
}
