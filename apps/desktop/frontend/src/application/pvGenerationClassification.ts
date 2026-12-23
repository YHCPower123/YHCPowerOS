/** Minute-share projection of explicit catalog/spot reads. No tariffs, price ranking,
 * source selection, holiday inference or generation arithmetic belongs here. */
import type {CatalogRecord,CatalogContentScope} from './catalogTypes';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {ScenePeriod} from './scenePreviewWorkflow';
import type {SpotMonth,SpotContext,SpotPricePort} from './spotPriceLibrary';
import type {SelectedPriceValue} from './workingDraft';
import {isUuid} from './simulationPresets';
export interface ProjectPriceClassificationSource{countryCode:string;sourceKind:'PROJECT_USER_SPOT';importId:string;sourceSha256:string}
export function isProjectPriceClassificationSource(value:unknown,country:string):value is ProjectPriceClassificationSource{
 const v=value as ProjectPriceClassificationSource;return !!v&&typeof v==='object'&&Object.keys(v).sort().join('|')==='countryCode|importId|sourceKind|sourceSha256'&&v.countryCode===country&&v.sourceKind==='PROJECT_USER_SPOT'&&isUuid(v.importId)&&typeof v.sourceSha256==='string'&&/^[a-f0-9]{64}$/.test(v.sourceSha256);
}
export type PvClassificationSource=({countryCode:string;releaseId:string}&({copyId?:never;copyRevision?:never}|{copyId:string;copyRevision:number}))|(ProjectPriceClassificationSource&{releaseId?:never;copyId?:never;copyRevision?:never});
export interface PvBandClassification{mode:'TOU'|'SPOT';minuteCounts:number[][];sourceReferences:PvClassificationSource[]}
export interface PvHistoricalSpotClassification{
 mode:'SPOT';countryCode:string;nodeId:string;regionObjectId:string;sourceStartMonth:string;sourceEndMonth:string;
 mappingRule:'REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1';sourceMonths:{sourceMonth:string;releaseId:string|null}[];minuteCounts:number[][];
 sourceInput?:ProjectPriceClassificationSource;
}
const tiers=['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'];
const empty=()=>[0,0,0,0,0];
/** Display the very same pinned band facts; no second source selection. */
export function pvHistoricalSpotDisplay(history:PvHistoricalSpotClassification|null):PvBandClassification|null{
 if(!history)return null;
 if(history.sourceInput)return {mode:'SPOT',minuteCounts:history.minuteCounts,sourceReferences:[history.sourceInput]};
 const releases=[...new Set(history.sourceMonths.flatMap(row=>row.releaseId?[row.releaseId]:[]))];
 return {mode:'SPOT',minuteCounts:history.minuteCounts,sourceReferences:releases.map(releaseId=>({countryCode:history.countryCode,releaseId}))};
}
function fail():never{throw Error('PV_FORMAL_CLASSIFICATION_INVALID');}
function countryValid(country:string){if(!/^[A-Z]{2}$/.test(country))fail();}
/** Calendar-only source alignment; the professional boundary independently checks the same axis. */
export function pvClassificationAxis(period:ScenePeriod):string[]{
 if(!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(period.start)||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(period.endExclusive)
  ||Number(period.endExclusive.slice(0,4))!==Number(period.start.slice(0,4))+1||period.endExclusive.slice(4)!==period.start.slice(4))fail();
 const first=Date.parse(period.start+'T00:00:00Z'),end=Date.parse(period.endExclusive+'T00:00:00Z'),rows:string[]=[];
 for(let value=first;value<end;value+=3600000){const stamp=new Date(value).toISOString().slice(0,19);if(stamp.slice(5,10)!=='02-29')rows.push(stamp);}
 if(rows.length!==8760)fail();return rows;
}
export async function readPvTouClassification(workflow:CatalogQueryWorkflow,scope:CatalogContentScope,asOfBusinessMonth:string,
 location:{provinceObjectId:string;cityObjectId:string|null;countyObjectId:string|null},timestamps:readonly string[]):Promise<PvBandClassification|null>{
 countryValid(scope.countryCode);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(asOfBusinessMonth)||!location.provinceObjectId)fail();
 const dimensions:Record<string,string>={provinceObjectId:location.provinceObjectId,catalogType:'tou-plans'};
 if(location.cityObjectId!==null)dimensions.cityObjectId=location.cityObjectId;
 if(location.countyObjectId!==null)dimensions.countyObjectId=location.countyObjectId;
 const geo=await workflow.geo(scope,{priceAreaObjectId:'',month:asOfBusinessMonth,dimensions});
 if(geo.response.countryCode!==undefined&&geo.response.countryCode!==scope.countryCode)fail();
 if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)return null;
 const tou=await workflow.query(scope,{catalogType:'tou-plans',priceAreaObjectId:geo.response.priceAreaObjectId,month:asOfBusinessMonth,dimensions:{}});
 if(tou.packageId!==geo.packageId||tou.formalRevision!==geo.formalRevision||tou.response.countryCode!==undefined&&tou.response.countryCode!==scope.countryCode)fail();
 return pvTouMinuteClassification(scope.countryCode,timestamps,tou.response.status==='RESOLVED'?tou.response.record:null);
}
function stampParts(stamp:string){
 if(!/^\d{4}-(0[1-9]|1[0-2])-\d{2}T(?:[01]\d|2[0-3]):00:00$/.test(stamp))fail();
 return {month:Number(stamp.slice(5,7)),hour:Number(stamp.slice(11,13))};
}
export function pvTouMinuteClassification(country:string,timestamps:readonly string[],record:(Pick<CatalogRecord,'data'>&{release:Pick<CatalogRecord['release'],'releaseId'|'categoryCode'>&{status?:string}})|null):PvBandClassification|null{
 countryValid(country);if(record===null)return null;
 if(record.release.categoryCode!=='TOU_PLAN'||record.release.status!==undefined&&!['PUBLISHED','INACTIVE'].includes(record.release.status)||!isUuid(record.release.releaseId)||!Array.isArray(record.data.periods))fail();
 const days=new Map<number,number[]>(),unresolved=new Set<number>();
 for(const part of record.data.periods){
  if(!Number.isInteger(part.month)||part.month<1||part.month>12||!Number.isInteger(part.startMinute)||!Number.isInteger(part.endMinute)
   ||part.startMinute<0||part.endMinute>1440||part.startMinute>=part.endMinute||!tiers.includes(part.tierCode))fail();
  // A dated condition needs the existing calendar resolver; never treat it as ALL_DAYS.
  if(part.dayTypeCode!=='ALL_DAYS'){unresolved.add(part.month);continue;}
  const minutes=days.get(part.month)??Array<number>(1440).fill(-1);days.set(part.month,minutes);
  for(let minute=part.startMinute;minute<part.endMinute;minute++)minutes[minute]=minutes[minute]===-1?tiers.indexOf(part.tierCode):-2;
 }
 return {mode:'TOU',minuteCounts:timestamps.map(stamp=>{
  const {month,hour}=stampParts(stamp),counts=empty(),minutes=days.get(month);
  if(!minutes||unresolved.has(month))return counts;
  for(let minute=hour*60;minute<(hour+1)*60;minute++){const band=minutes[minute]!;if(band>=0)counts[band]!++;}
  return counts;
 }),sourceReferences:[{countryCode:country,releaseId:record.release.releaseId}]};
}
/** Project's exact saved selection, including a personal edit, is never refreshed here. */
export function pvSavedTouClassification(country:string,timestamps:readonly string[],saved:SelectedPriceValue|null):PvBandClassification|null{
 if(!saved)return null;
 if(saved.source==='PLATFORM'&&saved.selectionContext?.countryCode!==country)return null;
 const result=pvTouMinuteClassification(country,timestamps,{release:{releaseId:saved.releaseId,categoryCode:saved.categoryCode},data:saved.data});
 if(result&&saved.source==='PERSONAL'){
  if(!isUuid(saved.copyId)||!Number.isSafeInteger(saved.copyRevision)||saved.copyRevision<1)fail();
  result.sourceReferences=[{countryCode:country,releaseId:saved.releaseId,copyId:saved.copyId,copyRevision:saved.copyRevision}];
 }
 return result;
}
export function pvSpotMinuteClassification(country:string,timestamps:readonly string[],months:readonly SpotMonth[]):PvBandClassification|null{
 countryValid(country);if(!months.length)return null;
 const seen=new Set<string>(),hours=new Map<string,number|null>(),releases=new Set<string>();
 for(const month of months){
  if(month.countryCode!==country||!isUuid(month.releaseId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.billingPeriod)||seen.has(month.billingPeriod))fail();
  seen.add(month.billingPeriod);releases.add(month.releaseId);
  for(const row of month.hourly??[]){
   stampParts(row.timestamp);
   if(row.timestamp.slice(0,7)!==month.billingPeriod||hours.has(row.timestamp)||row.durationMinutes!==60
    ||row.band!==null&&(!Number.isInteger(row.band)||row.band<1||row.band>5))fail();
   hours.set(row.timestamp,row.priceCnyPerKwh===null?null:row.band);
  }
 }
 return {mode:'SPOT',minuteCounts:timestamps.map(stamp=>{stampParts(stamp);const band=hours.get(stamp),counts=empty();if(band!=null)counts[5-band]=60;return counts;}),
  sourceReferences:[...releases].map(releaseId=>({countryCode:country,releaseId}))};
}
export async function readPvSpotClassification(port:SpotPricePort,context:SpotContext,timestamps:readonly string[]):Promise<PvBandClassification|null>{
 countryValid(context.countryCode);
 if(!context.nodeId||!context.regionObjectIds?.length)fail();
 const months=[...new Set(timestamps.map(stamp=>{stampParts(stamp);return stamp.slice(0,7);}))];
 const rows=await Promise.all(months.map(month=>port.month(context,month)));
 rows.forEach((row,i)=>{if(row&&(row.countryCode!==context.countryCode||row.nodeId!==context.nodeId||row.billingPeriod!==months[i]||!context.regionObjectIds!.includes(row.regionObjectId)))fail();});
 return pvSpotMinuteClassification(context.countryCode,timestamps,rows.filter((row):row is SpotMonth=>row!==null));
}
/** One pinned published window, never a fallback year or a new banding source.
 * The map below only reuses details already read in this operation. */
export async function readPvHistoricalSpotClassification(port:Pick<SpotPricePort,'nodes'|'month'>,context:SpotContext,businessMonth:string,timestamps:readonly string[]):Promise<PvHistoricalSpotClassification|null>{
 countryValid(context.countryCode);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth)||!context.regionObjectIds?.length)fail();
 if(context.source!=='platform'||!context.nodeId)return null;
 if(!isUuid(context.nodeId)||context.regionObjectIds.some(id=>!isUuid(id)))fail();
 const first=timestamps[0];if(!first||timestamps.length!==8760)fail();
 const start=first.slice(0,10),year=Number(start.slice(0,4));
 const expected=pvClassificationAxis({start,endExclusive:String(year+1).padStart(4,'0')+start.slice(4)});
 if(expected.some((stamp,i)=>stamp!==timestamps[i]))fail();
 const rows=await port.nodes(context),months=new Map<string,SpotMonth>();
 const slots=(ym:string)=>{const [y,m]=ym.split('-').map(Number);return new Date(Date.UTC(y!,m!,0)).getUTCDate()*24;};
 const offset=(ym:string,n:number)=>{const value=Number(ym.slice(0,4))*12+Number(ym.slice(5))-1+n;if(value<12)fail();return String(Math.floor(value/12)).padStart(4,'0')+'-'+String(value%12+1).padStart(2,'0');};
 for(const r of rows){
  if(!('billingPeriod' in r)||r.countryCode!==context.countryCode||r.nodeId!==context.nodeId||!context.regionObjectIds.includes(r.regionObjectId))continue;
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(r.billingPeriod)||!isUuid(r.releaseId)||!r.summary||r.summary.yearMonth!==r.billingPeriod)continue;
  if(months.has(r.billingPeriod))fail();months.set(r.billingPeriod,r);
 }
 const details=new Map<string,Map<string,number|null>>();
 async function read(meta:SpotMonth){
  if(details.has(meta.billingPeriod))return details.get(meta.billingPeriod)!;
  const row=await port.month(context,meta.billingPeriod,meta.releaseId),hours=new Map<string,number|null>();
  if(row!==null){
   if(row.countryCode!==context.countryCode||row.nodeId!==context.nodeId||row.regionObjectId!==meta.regionObjectId||row.billingPeriod!==meta.billingPeriod||row.releaseId!==meta.releaseId||!Array.isArray(row.hourly))fail();
   const count=slots(meta.billingPeriod);
   for(const h of row.hourly){
    stampParts(h.timestamp);const day=Number(h.timestamp.slice(8,10)),hour=Number(h.timestamp.slice(11,13));
    if(!h.timestamp.startsWith(meta.billingPeriod+'-')||day<1||(day-1)*24+hour>=count||h.durationMinutes!==60||hours.has(h.timestamp))fail();
    if(h.band!==null&&(!Number.isInteger(h.band)||h.band<1||h.band>5))fail();
    if(h.priceCnyPerKwh!==null&&(typeof h.priceCnyPerKwh!=='string'||! /^-?\d+(?:\.\d+)?$/.test(h.priceCnyPerKwh)||!Number.isFinite(Number(h.priceCnyPerKwh))))fail();
    hours.set(h.timestamp,h.priceCnyPerKwh===null?null:h.band);
   }
  }
  details.set(meta.billingPeriod,hours);return hours;
 }
 let cutoff:SpotMonth|null=null;
 for(const [ym,meta] of [...months].sort(([a],[b])=>b.localeCompare(a))){
  if(ym>=businessMonth||meta.summary.sourceHourCount!==slots(ym)||meta.summary.missingHourCount!==0)continue;
  const hours=await read(meta);
  if(hours.size===slots(ym)&&[...hours.values()].every(v=>v!==null)){cutoff=meta;break;}
 }
 if(!cutoff)return null;
 const sourceStartMonth=offset(cutoff.billingPeriod,-11),sourceMonths=Array.from({length:12},(_,i)=>{const sourceMonth=offset(sourceStartMonth,i),meta=months.get(sourceMonth);return {sourceMonth,releaseId:meta?.releaseId??null};});
 const pending=sourceMonths.flatMap(source=>{const meta=months.get(source.sourceMonth);if(!meta)return [];if(meta.regionObjectId!==cutoff.regionObjectId)fail();return details.has(source.sourceMonth)?[]:[meta];});
 // The cutoff search stays ordered. Only the already pinned, independent months overlap.
 for(let i=0;i<pending.length;i+=4)await Promise.all(pending.slice(i,i+4).map(read));
 const sourceByMonth=new Map(sourceMonths.map(source=>[source.sourceMonth.slice(5),source.sourceMonth]));
 return {mode:'SPOT',countryCode:context.countryCode,nodeId:context.nodeId,regionObjectId:cutoff.regionObjectId,sourceStartMonth,sourceEndMonth:cutoff.billingPeriod,
  mappingRule:'REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1',sourceMonths,minuteCounts:timestamps.map(stamp=>{
   const ym=sourceByMonth.get(stamp.slice(5,7))!,band=details.get(ym)?.get(ym+stamp.slice(7)),counts=empty();if(band!=null)counts[5-band]=60;return counts;
  })};
}
