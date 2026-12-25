import {validateBusinessRecord} from "./catalogBusiness";
import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import schema from '../../../../../contracts/retail-tou-tariff/v2/schema.json';
import type {CatalogRecord,CatalogResolution,RetailSelectionCatalog,ResolvedCatalogValue} from './catalogTypes';
import type {NativeQueryEntry} from './catalogQueryWorkflow';
export type PriceFact={status:'KNOWN'|'UNKNOWN'|'NOT_APPLICABLE';value:string|null};
export type PriceAreaReference={fromMonth:string;toMonthExclusive:string|null;priceAreaReleaseId:string};
export type ResidentialReference={record:CatalogRecord;formalRevision:number;voltageKv:string;timeOfUse?:boolean;priceAreaReference?:PriceAreaReference};
export type ResidentialOverrides={selectionReleaseId:string;fields:Array<{path:string;value:PriceFact;reason:string}>};
export type ResidentialQuery={countryCode:string;priceAreaObjectId:string;month:string;regionObjectId?:string;schemeCode?:string;voltageKv:string;timeOfUse?:boolean};
function equal(a:unknown,b:unknown):boolean {
 if(a===b)return true;
 if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
 const x=a as Record<string,unknown>,y=b as Record<string,unknown>;
 return Object.keys(x).length===Object.keys(y).length&&Object.keys(x).every(k=>Object.hasOwn(y,k)&&equal(x[k],y[k]));
}
const ajv=new Ajv({strict:false,allErrors:false});addFormats(ajv);const structure=ajv.compile(schema);
export function compareDecimal(a:string,b:string):number {
 const parts=(v:string)=>{const [i='',f='']=v.split('.');return [i.replace(/^0+/,'')||'0',f] as const;};
 const [ai,af]=parts(a),[bi,bf]=parts(b);if(ai.length!==bi.length)return ai.length-bi.length;if(ai!==bi)return ai<bi?-1:1;
 const n=Math.max(af.length,bf.length),x=af.padEnd(n,'0'),y=bf.padEnd(n,'0');return x===y?0:x<y?-1:1;
}
export function residentialVoltage(value:unknown):value is string{return typeof value==='string'&&/^[0-9]+(?:\.[0-9]+)?$/.test(value)&&compareDecimal(value,'1')<0;}
function monthDay(value:unknown){if(typeof value!=='string'||!/^\d{2}-\d{2}$/.test(value))return false;const [m,d]=value.split('-').map(Number);return m!>=1&&m!<=12&&d!>=1&&d!<=[31,29,31,30,31,30,31,31,30,31,30,31][m!-1]!;}
export function validateResidentialRecord(record:unknown):record is CatalogRecord {
 if((record as CatalogRecord)?.projection !== undefined ? !validateBusinessRecord(record) : !structure(record))return false;
 const {release:r,data:d}=record as unknown as CatalogRecord;
 if(r.categoryCode!=='RETAIL_TOU_TARIFF'||r.schemaVersion!=='2.0.0'||r.status!=='PUBLISHED'||r.scopeType!=='GLOBAL'||r.ownerOemId!=null||'sourceNotes' in d
  ||d.effectiveFromMonth<'2023-01'||(d.effectiveToMonthExclusive!==null&&d.effectiveToMonthExclusive<=d.effectiveFromMonth)
  ||r.businessMonth!==d.effectiveFromMonth||r.businessEndMonth!==d.effectiveToMonthExclusive||r.stoppedFromMonth!=null
  ||r.validFrom!==`${d.effectiveFromMonth}-01T00:00:00Z`||r.validTo!==(d.effectiveToMonthExclusive===null?null:`${d.effectiveToMonthExclusive}-01T00:00:00Z`)
  ||(d.countryCode==='CN'&&d.currency!=='CNY')||(d.countryCode==='VN'&&d.currency!=='VND')||d.energyUnit!==`${d.currency}/kWh`)return false;
 if(d.priceAreaReferences!==undefined){
  const refs=d.priceAreaReferences as PriceAreaReference[],last=refs.at(-1)!;
  if(refs[0]!.priceAreaReleaseId!==d.priceAreaReleaseId||refs[0]!.fromMonth>d.effectiveFromMonth
   ||refs.some((ref,i)=>(ref.toMonthExclusive!==null&&ref.toMonthExclusive<=ref.fromMonth)
    ||(i>0&&refs[i-1]!.toMonthExclusive!==ref.fromMonth))
   ||(last.toMonthExclusive!==null&&(d.effectiveToMonthExclusive===null||last.toMonthExclusive<d.effectiveToMonthExclusive)))return false;
 }
 if(d.cycle.kind==='METERING_YEAR'&&d.cycle.anchorMonthDay!==null&&!monthDay(d.cycle.anchorMonthDay))return false;
 if(new Set(d.seasons.map((s:any)=>s.seasonId)).size!==d.seasons.length)return false;
 for(const season of d.seasons){
  const rule=season.applicability;
  if(rule.kind==='MONTHS'&&new Set(rule.months).size!==rule.months.length)return false;
  if(rule.kind==='DATE_RANGE'&&(!monthDay(rule.startMonthDay)||!monthDay(rule.endMonthDayExclusive)||rule.startMonthDay===rule.endMonthDayExclusive))return false;
  for(const period of Object.values(season.periods) as any[]){const intervals=[...period.intervals].sort((a,b)=>a.startMinute-b.startMinute);if(intervals.some((a,i)=>a.startMinute>=a.endMinute||(i>0&&intervals[i-1].endMinute>a.startMinute)))return false;}
  // L1 < U1 <= L2 < U2. Unknown endpoints preserve inequalities between known facts.
  let previous:string|undefined,strict=false;
  for(let i=0;i<season.tiers.length;i++){
   const tier=season.tiers[i];if(tier.upperInclusiveKwh===null&&i!==season.tiers.length-1)return false;
   for(const [position,boundary] of [tier.lowerExclusiveKwh,tier.upperInclusiveKwh].entries()){
    strict ||= position===1;
    if(boundary===null||boundary==='UNKNOWN')continue;
    if(previous!==undefined){const order=compareDecimal(boundary,previous);if(order<0||(strict&&order===0))return false;}
    previous=boundary;strict=false;
   }
  }
 }
 return true;
}
// Called only after full record validation. The scalar remains the first evidence anchor.
function priceAreaReference(record:CatalogRecord,month:string):PriceAreaReference {
 const d=record.data;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<d.effectiveFromMonth
  ||(d.effectiveToMonthExclusive!==null&&month>=d.effectiveToMonthExclusive))throw new Error('RESIDENTIAL_SELECTION_INVALID');
 const refs:PriceAreaReference[]=d.priceAreaReferences??[{fromMonth:d.effectiveFromMonth,toMonthExclusive:d.effectiveToMonthExclusive,priceAreaReleaseId:d.priceAreaReleaseId}];
 const selected=refs.filter(ref=>ref.fromMonth<=month&&(ref.toMonthExclusive===null||month<ref.toMonthExclusive));
 if(selected.length!==1)throw new Error('RESIDENTIAL_SELECTION_INVALID');
 return selected[0]!;
}
function groupMatches(record:CatalogRecord,q:Pick<ResidentialQuery,'countryCode'|'regionObjectId'>,c:RetailSelectionCatalog):boolean {
 const binding=c['geo-grid'].residentialGroupBindings?.find(b=>b.countryCode===q.countryCode&&b.objectId===record.release.objectId);
 if(!binding||!q.regionObjectId)return true;
 const regions=c['geo-grid'].records.filter(r=>r.release.categoryCode==='ADMIN_REGION');
 const ids=new Map(regions.map(r=>[r.release.releaseId,r.release.objectId]));
 const parents=new Map(regions.map(r=>[r.release.objectId,ids.get(r.data.parentRegionReleaseId)??null]));
 const contains=(ancestor:string,id:string)=>{const seen=new Set<string>();let current:string|null=id;while(current&&!seen.has(current)){if(current===ancestor)return true;seen.add(current);current=parents.get(current)??null;}return false;};
 if(binding.excludedRegionObjectIds.some(id=>contains(id,q.regionObjectId!)))return false;
 return binding.regionObjectIds.some(id=>contains(id,q.regionObjectId!)||contains(q.regionObjectId!,id));
}
function candidates(q:Pick<ResidentialQuery,'countryCode'|'priceAreaObjectId'|'month'|'regionObjectId'>,c:RetailSelectionCatalog){
 if(!/^[A-Z]{2}$/.test(q.countryCode)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month)||!q.priceAreaObjectId
  ||(c.contentScope&&(c.contentScope.countryCode!==q.countryCode||c.contentScope.scopeType!=='GLOBAL'||!c.contentScope.featureCodes.includes('RETAIL_TOU_TARIFF'))))return [];
 return (c['retail-tou-tariffs']?.records??[]).filter(r=>r.release.schemaVersion==='2.0.0'&&r.data.countryCode===q.countryCode&&r.data.priceAreaObjectId===q.priceAreaObjectId&&r.data.effectiveFromMonth<=q.month&&(r.data.effectiveToMonthExclusive===null||q.month<r.data.effectiveToMonthExclusive)&&validateResidentialRecord(r)&&groupMatches(r,q,c));
}
/** Browsing preserves every exact group; adopting a project value remains explicit. */
export function residentialBrowseRecords(q:Pick<ResidentialQuery,'countryCode'|'priceAreaObjectId'|'month'|'regionObjectId'>,c:RetailSelectionCatalog):CatalogRecord[]{return candidates(q,c);}
/** Current GEO identities are independent of the residential policy month. */
export function residentialBrowseRegionRecords(
 q:Pick<ResidentialQuery,'countryCode'|'month'|'regionObjectId'> & {priceAreaObjectId?:string},
 c:RetailSelectionCatalog
):CatalogRecord[]{
 if(!q.regionObjectId)return [];
 const geo=c['geo-grid'].records;
 const excluded=new Set(c['geo-grid'].selectionExclusions?.map(r=>r.releaseId)??[]);
 const groups=new Map<string,CatalogRecord[]>();
 for(const row of geo){
  if(excluded.has(row.release.releaseId)||row.release.scopeType!=='GLOBAL'
   ||row.release.ownerOemId!=null||!['PUBLISHED','INACTIVE'].includes(row.release.status))continue;
  const key=row.release.categoryCode+':'+row.release.objectId;
  const rows=groups.get(key)??[];
  rows.push(row);groups.set(key,rows);
 }
 const current=[...groups.values()].flatMap(rows=>{
  const latest=rows.reduce((a,b)=>a.release.validFrom>b.release.validFrom?a:b);
  const exact=rows.filter(r=>r.release.validFrom===latest.release.validFrom);
  return exact.length===1&&latest.release.status==='PUBLISHED'
   &&latest.data.active!==false?[latest]:[];
 });
 const regions=current.filter(r=>r.release.categoryCode==='ADMIN_REGION');
 const ids=new Map(geo.filter(r=>r.release.categoryCode==='ADMIN_REGION')
  .map(r=>[r.release.releaseId,r.release.objectId]));
 const byId=new Map(regions.map(r=>[r.release.objectId,r]));
 const path:string[]=[];let id:string|undefined=q.regionObjectId;
 while(id&&!path.includes(id)){
  const row=byId.get(id);if(!row)return [];
  path.push(id);
  if(row.data.level==='COUNTRY'){
   if(row.data.regionCode!==q.countryCode)return [];
   break;
  }
  id=ids.get(row.data.parentRegionReleaseId);
 }
 if(!path.some(key=>byId.get(key)?.data.level==='COUNTRY'))return [];
 const allowed=new Set(current.filter(r=>r.release.categoryCode==='PRICE_AREA')
  .map(r=>r.release.objectId));
 const cache=new Map<string,CatalogRecord[]>();
 const forArea=(priceAreaObjectId:string):CatalogRecord[]=>{
  if(q.priceAreaObjectId!==undefined && q.priceAreaObjectId!==priceAreaObjectId)return [];
  if(!cache.has(priceAreaObjectId))cache.set(priceAreaObjectId,
   allowed.has(priceAreaObjectId)?candidates({...q,priceAreaObjectId},c):[]);
  return cache.get(priceAreaObjectId)!;
 };
 const bindings=current.filter(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING'
  &&forArea(r.data.priceAreaObjectId).length);
 let direct:CatalogRecord[]=[];
 for(const region of path){
  direct=bindings.filter(r=>r.data.regionObjectId===region
   &&r.data.coverageType==='COMBINATION');
  if(direct.length)break;
 }
 if(!direct.length){
  const province=path.find(key=>byId.get(key)?.data.level==='PROVINCE');
  direct=bindings.filter(r=>r.data.regionObjectId===province
   &&r.data.coverageType==='PROVINCE_DEFAULT');
 }
 const descends=(start:string):boolean=>{
  const seen=new Set<string>();let cursor:string|undefined=start;
  while(cursor&&!seen.has(cursor)){
   if(cursor===q.regionObjectId)return true;
   seen.add(cursor);const row=byId.get(cursor);if(!row)return false;
   cursor=ids.get(row.data.parentRegionReleaseId);
  }
  return false;
 };
 const children=bindings.filter(r=>r.data.coverageType==='COMBINATION'
  &&r.data.regionObjectId!==q.regionObjectId&&descends(r.data.regionObjectId));
 return [...new Map([...direct,...children]
  .flatMap(r=>forArea(r.data.priceAreaObjectId))
  .map(r=>[r.release.releaseId,r])).values()];
}
/** 11、12、1、2、3 reads 11–3 月. */
export function residentialMonths(months:readonly number[]):string{
 if(months.length===12)return '全年';
 const runs:number[][]=[];
 for(const month of [...months].sort((a,b)=>a-b)){const last=runs.at(-1);if(last?.at(-1)===month-1)last.push(month);else runs.push([month]);}
 if(runs.length>1&&runs[0]![0]===1&&runs.at(-1)!.at(-1)===12)runs[0]=[...runs.pop()!,...runs[0]!];
 return runs.map(run=>run.length>1?`${run[0]}–${run.at(-1)}`:run[0]).join('、')+' 月';
}
/** One place, one price: the one that applies there, and the other prices inside a chosen province or city. */
export function residentialForRegion(q:Pick<ResidentialQuery,'countryCode'|'month'|'regionObjectId'> & {priceAreaObjectId?:string},c:RetailSelectionCatalog):{current:CatalogRecord|null;others:CatalogRecord[]}{
 if(!q.regionObjectId)return {current:null,others:[]};
 const regions=c['geo-grid'].records.filter(r=>r.release.categoryCode==='ADMIN_REGION'),ids=new Map(regions.map(r=>[r.release.releaseId,r.release.objectId]));
 const byId=new Map(regions.map(r=>[r.release.objectId,r])),within=new Set<string>();
 const place=c.regionSeats?.[q.regionObjectId]??q.regionObjectId;
 for(let id:string|undefined=place;id&&!within.has(id);id=ids.get(byId.get(id)?.data.parentRegionReleaseId))within.add(id);
 const binding=(r:CatalogRecord)=>c['geo-grid'].residentialGroupBindings?.find(b=>b.objectId===r.release.objectId);
 const all=residentialBrowseRegionRecords(q,c),near=place===q.regionObjectId?all:residentialBrowseRegionRecords({...q,regionObjectId:place},c);
 const rows=near.length?near:all;
 const current=rows.find(r=>binding(r)?.regionObjectIds.some(id=>within.has(id)))??rows.find(r=>!binding(r))??rows[0]??null;
 if(!current||!['PROVINCE','CITY'].includes(byId.get(q.regionObjectId)?.data.level))return {current,others:[]};
 const face=(r:CatalogRecord)=>JSON.stringify([r.data.displayName,r.data.seasons]),seen=new Set([face(current)]);
 return {current,others:all.filter(r=>!seen.has(face(r))&&seen.add(face(r)))};
}
export function residentialSchemes(q:Pick<ResidentialQuery,'countryCode'|'priceAreaObjectId'|'month'|'regionObjectId'>,c:RetailSelectionCatalog){return [...new Map(candidates(q,c).map(r=>[r.data.schemeCode,{schemeCode:String(r.data.schemeCode),displayName:String(r.data.displayName)}])).values()];}
function residentialModeSeasons(record:CatalogRecord,timeOfUse:boolean):any[] {
 return record.data.seasons.filter((season:any)=>season.tiers.some((tier:any)=>timeOfUse
  ?Object.values(tier.prices).some((fact:any)=>fact.status!=='NOT_APPLICABLE')
  :tier.allDayPrice.status!=='NOT_APPLICABLE'));
}
export function residentialMonthApplies(season:any,month:number):boolean {
 const a=season.applicability;
 return a.kind==='ALL_YEAR'||(a.kind==='MONTHS'&&a.months.includes(month));
}
/** Default catalog baseline is non-TOU; enrollment must be explicit. */
function automaticResidentialRecords(q:ResidentialQuery,c:RetailSelectionCatalog):{rows:CatalogRecord[];reason?:string} {
 const raw=candidates({countryCode:q.countryCode,priceAreaObjectId:q.priceAreaObjectId,month:q.month},c);
 if(!raw.length)return {rows:[]};
 const geo=c['geo-grid'].records.filter(r=>r.release.categoryCode==='ADMIN_REGION');
 const ids=new Map(geo.map(r=>[r.release.releaseId,r.release.objectId]));
 const parents=new Map(geo.map(r=>[r.release.objectId,ids.get(r.data.parentRegionReleaseId)]));
 const contains=(parent:string,child:string)=>{const seen=new Set<string>();let id:string|undefined=child;while(id&&!seen.has(id)){if(id===parent)return true;seen.add(id);id=parents.get(id);}return false;};
 const bindings=c['geo-grid'].residentialGroupBindings??[];
 const bindingOf=(r:CatalogRecord)=>bindings.find(b=>b.countryCode===q.countryCode&&b.objectId===r.release.objectId);
 // A whole province or city uses the price of the county that its government sits in.
 const region=q.regionObjectId&&(c.regionSeats?.[q.regionObjectId]??q.regionObjectId);
 const explicit=region?raw.filter(r=>{const b=bindingOf(r);return b&&b.regionObjectIds.some(id=>contains(id,region))&&!b.excludedRegionObjectIds.some(id=>contains(id,region));}):[];
 // A city with its own price uses that one; every other place uses the price of the whole area.
 const shared=raw.filter(r=>!bindingOf(r));
 const scoped=explicit.length?explicit:shared.length?shared:raw;
 const tou=q.timeOfUse===true;
 const mode=scoped.filter(r=>residentialModeSeasons(r,tou).length);
 if(!mode.length)return {rows:[],reason:tou?'RESIDENTIAL_TOU_NOT_AVAILABLE':'RESIDENTIAL_BASELINE_NOT_AVAILABLE'};
 const month=Number(q.month.slice(5));let unknown=false,dateRequired=false;
 const rows=mode.filter(r=>{
  let applicable=false;
  for(const s of residentialModeSeasons(r,tou)){const a=s.applicability;
   if(a.kind==='UNKNOWN')unknown=true;
   if(a.kind==='DATE_RANGE')dateRequired=true;
   applicable ||= residentialMonthApplies(s,month);
  }
  return applicable;
 });
 if(unknown||dateRequired)return {rows:[],reason:dateRequired?'RESIDENTIAL_DATE_REQUIRED':'RESIDENTIAL_SEASON_REQUIRED'};
 if(!rows.length)return {rows:[],reason:'RESIDENTIAL_SEASON_NOT_COVERED'};
 if(rows.length>1){
  const regional=rows.some(r=>bindings.some(b=>b.countryCode===q.countryCode&&b.objectId===r.release.objectId));
  return {rows:[],reason:regional?'RESIDENTIAL_REGION_REQUIRED':'RESIDENTIAL_APPLICABILITY_UNRESOLVED'};
 }
 return {rows};
}
export function resolveResidentialTariff(q:ResidentialQuery,c:RetailSelectionCatalog):CatalogResolution {
 if(!residentialVoltage(q.voltageKv)||q.schemeCode===''||(q.timeOfUse!==undefined&&typeof q.timeOfUse!=='boolean')||!/^\d{4}-(0[1-9]|1[0-2])$/.test(q.month))return {status:'UNRESOLVED',reason:'RESIDENTIAL_QUERY_INVALID'};
 const automatic=q.schemeCode===undefined?automaticResidentialRecords(q,c):null;
 if(automatic?.reason)return {status:'UNRESOLVED',reason:automatic.reason};
 const rows=automatic?.rows??candidates(q,c).filter(r=>r.data.schemeCode===q.schemeCode);
 if(!rows.length)return {status:'MISSING',reason:'RESIDENTIAL_NO_CURRENT_VALUE'};
 if(rows.length!==1)return {status:'AMBIGUOUS',reason:'RESIDENTIAL_MULTIPLE_VALUES'};
 // Public contract is JSON-only; this also unwraps reactive Vue proxies without numeric coercion.
 return selectedResidential(rows[0]!,q,c);
}
function selectedResidential(source:CatalogRecord,q:ResidentialQuery,c:Pick<RetailSelectionCatalog,'packageId'|'formalRevision'|'projection'>):CatalogResolution{
 const record=JSON.parse(JSON.stringify(source)) as CatalogRecord;const r=record.release;
 return {status:'RESOLVED',value:{...(c.projection==='business-1'?{business:{projection:'business-1' as const,formalRevision:c.formalRevision,record}}:{}),packageId:c.packageId,objectId:r.objectId,releaseId:r.releaseId,schemaVersion:r.schemaVersion,categoryCode:r.categoryCode,scopeType:r.scopeType,validFrom:r.validFrom,validTo:r.validTo,sourceRefs:structuredClone(r.sourceRefs),data:structuredClone(record.data),selectionContext:{countryCode:q.countryCode,month:q.month,targetPriceAreaObjectId:q.priceAreaObjectId,sourcePriceAreaObjectId:q.priceAreaObjectId},residential:{record,formalRevision:c.formalRevision,voltageKv:q.voltageKv,...(q.schemeCode===undefined?{timeOfUse:q.timeOfUse??false}:{}),priceAreaReference:structuredClone(priceAreaReference(record,q.month))}}};
}
export function resolveScopedResidentialTariff(q:ResidentialQuery,entry:NativeQueryEntry):CatalogResolution{
 const response=entry.response;
 if(!residentialVoltage(q.voltageKv)||!/^[a-f0-9]{64}$/.test(entry.packageId)||!Number.isSafeInteger(entry.formalRevision)||entry.formalRevision<1
  ||entry.sourceScope.countryCode!==q.countryCode||entry.sourceScope.scopeType!=='GLOBAL'||entry.sourceScope.ownerOemId!==null
  ||!entry.sourceScope.featureCodes.includes('RETAIL_TOU_TARIFF')||response.projection!=='business-1'||response.countryCode!==q.countryCode
  ||response.priceAreaObjectId!==q.priceAreaObjectId||response.billingPeriod!==q.month)return {status:'UNRESOLVED',reason:'RESIDENTIAL_QUERY_INVALID'};
 if(response.status!=='RESOLVED')return {status:response.status==='AMBIGUOUS_MATCH'?'AMBIGUOUS':response.status==='MISSING'?'MISSING':'UNRESOLVED',reason:'RESIDENTIAL_NO_CURRENT_VALUE'};
 const record=response.record;
 if(!validateBusinessRecord(record)||!validateResidentialRecord(record)||record.data.countryCode!==q.countryCode||record.data.priceAreaObjectId!==q.priceAreaObjectId
  ||record.data.effectiveFromMonth>q.month||record.data.effectiveToMonthExclusive!==null&&record.data.effectiveToMonthExclusive<=q.month)return {status:'UNRESOLVED',reason:'RESIDENTIAL_QUERY_INVALID'};
 try{const result=selectedResidential(record,q,{...entry,projection:'business-1'});if(result.status==='RESOLVED')validateResidentialSelection(result.value);return result;}
 catch{return {status:'UNRESOLVED',reason:'RESIDENTIAL_QUERY_INVALID'};}
}
export function validateResidentialSelection(value:ResolvedCatalogValue):void {
 const meta=value.residential,context=value.selectionContext;
 if(!meta||Object.keys(meta).filter(k=>k!=='priceAreaReference'&&k!=='timeOfUse').sort().join('|')!=='formalRevision|record|voltageKv'||!Number.isInteger(meta.formalRevision)||meta.formalRevision<1||!residentialVoltage(meta.voltageKv)||!validateResidentialRecord(meta.record)
  ||(meta.timeOfUse!==undefined&&typeof meta.timeOfUse!=='boolean')||!equal(value.data,meta.record.data)||!context||context.countryCode!==value.data.countryCode
  ||context.sourcePriceAreaObjectId!==value.data.priceAreaObjectId||context.targetPriceAreaObjectId!==value.data.priceAreaObjectId
  ||context.month<value.data.effectiveFromMonth||(value.data.effectiveToMonthExclusive!==null&&context.month>=value.data.effectiveToMonthExclusive)
  ||(['objectId','releaseId','schemaVersion','categoryCode','scopeType','validFrom','validTo'] as const).some(k=>value[k]!==meta.record.release[k])
  ||!equal(value.sourceRefs,meta.record.release.sourceRefs))throw new Error('RESIDENTIAL_SELECTION_INVALID');
 if(meta.timeOfUse!==undefined){
  const seasons=residentialModeSeasons(meta.record,meta.timeOfUse);
  if(seasons.some(s=>['UNKNOWN','DATE_RANGE'].includes(s.applicability.kind))
   ||!seasons.some(s=>residentialMonthApplies(s,Number(context.month.slice(5)))))throw new Error('RESIDENTIAL_SELECTION_INVALID');
 }
 const selected=priceAreaReference(meta.record,context.month);
 if((meta.record.data.priceAreaReferences!==undefined||Object.hasOwn(meta,'priceAreaReference'))
  &&!equal(meta.priceAreaReference,selected))throw new Error('RESIDENTIAL_SELECTION_INVALID');
}
export function validateResidentialOverrides(value:ResidentialOverrides|undefined,selection:ResolvedCatalogValue|null|undefined):void {
 if(value===undefined)return;
 if(!value||Object.keys(value).sort().join('|')!=='fields|selectionReleaseId'||!selection?.residential||value.selectionReleaseId!==selection.releaseId||!Array.isArray(value.fields)||new Set(value.fields.map(f=>f.path)).size!==value.fields.length)throw new Error('RESIDENTIAL_OVERRIDES_INVALID');
 for(const field of value.fields){
  const match=/^seasons\/(0|[1-9][0-9]*)\/tiers\/(0|[1-9][0-9]*)\/(allDayPrice|prices\/(PEAK|FLAT|VALLEY))$/.exec(field.path);
  if(!field||Object.keys(field).sort().join('|')!=='path|reason|value'||!match||!selection.data.seasons[Number(match[1])]?.tiers[Number(match[2])]||typeof field.reason!=='string'
   ||!field.value||Object.keys(field.value).sort().join('|')!=='status|value'||!['KNOWN','UNKNOWN','NOT_APPLICABLE'].includes(field.value.status)
   ||(field.value.status==='KNOWN'?(typeof field.value.value!=='string'||!/^[0-9]+(?:\.[0-9]+)?$/.test(field.value.value)):field.value.value!==null))throw new Error('RESIDENTIAL_OVERRIDES_INVALID');
 }
}
