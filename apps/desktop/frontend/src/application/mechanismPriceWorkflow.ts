import {Exact} from './economicDecimal';
import type {MechanismAdjustment} from './modelEconomicSettlement';
import type {ProjectType} from './simulationPresets';
export const mechanismRegion=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface MechanismApplicability{regionObjectIds:string[];priceAreaObjectIds:string[];policyYearFrom:number|null;policyYearTo:number|null;installationScope:'ANY'|'ONSHORE'|'OFFSHORE';competitionCategory:'ANY'|'INDEPENDENT'|'UNIFIED'}
export interface MechanismContext{regionPath:string[];priceAreaObjectId?:string|undefined;installationScope?:string|undefined;competitionCategory?:string|undefined}
export interface MechanismRecord{
 release:{releaseId:string;objectId:string;categoryCode:'MECHANISM_PRICE';schemaVersion:'1.0.0'|'2.0.0'|'3.0.0'|'4.0.0'|'5.0.0';scopeType:'GLOBAL';ownerOemId:null;status:'PUBLISHED';version:number;sourceRefs:Record<string,unknown>[];[key:string]:unknown};
 data:{applicableRegionObjectIds?:string[];notes?:string|null;applicability?:MechanismApplicability;coalBenchmarkCnyPerKwh?:string|null;executionYears?:number|null;executionStartRule?:string|null;countryCode:string;regionObjectId:string;displayName:string;modelCode:'PV'|'WIND';projectType:ProjectType;projectBatch:string|null;applicableCondition:string|null;effectiveFromMonth:string;effectiveToMonthExclusive:string|null;mechanismPriceCnyPerKwh:string|null;marketReferenceCnyPerKwh:string|null;eligibleRatio:string|null;eligibleLimitKwh:string|null;currency:'CNY';taxIncluded:boolean|null};
}
export interface MechanismList{contractVersion:'1.0.0';formalRevision:number;records:MechanismRecord[]}
export interface MechanismPricePort{read(regionObjectId:string):Promise<MechanismList>}
const fail=():never=>{throw Error('MECHANISM_PRICE_RESPONSE_INVALID');};
const object=(v:any):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const month=(v:unknown)=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export function validMechanismApplicability(a:unknown):a is MechanismApplicability{
 if(!object(a)||Object.keys(a).sort().join('|')!=='competitionCategory|installationScope|policyYearFrom|policyYearTo|priceAreaObjectIds|regionObjectIds')return false;
 for(const key of ['regionObjectIds','priceAreaObjectIds']){const ids=a[key];if(!Array.isArray(ids)||ids.length>(key==='regionObjectIds'?10000:100)||key==='regionObjectIds'&&!ids.length||ids.some(v=>typeof v!=='string'||!mechanismRegion.test(v))||new Set(ids.map(v=>v.toLowerCase())).size!==ids.length)return false;}
 if((a.policyYearFrom===null)!==(a.policyYearTo===null)||a.policyYearFrom!==null&&(!Number.isSafeInteger(a.policyYearFrom)||!Number.isSafeInteger(a.policyYearTo)||a.policyYearFrom<1||a.policyYearTo>9999||a.policyYearFrom>a.policyYearTo))return false;
 return ['ANY','ONSHORE','OFFSHORE'].includes(a.installationScope)&&['ANY','INDEPENDENT','UNIFIED'].includes(a.competitionCategory);
}
export function parseMechanismPrices(value:unknown,country:string,region:string):MechanismList{
 if(!object(value)||Object.keys(value).sort().join('|')!=='contractVersion|formalRevision|records'||value.contractVersion!=='1.0.0'||!Number.isSafeInteger(value.formalRevision)||value.formalRevision<0||!Array.isArray(value.records))fail();
 const seen=new Set<string>();
 for(const row of (value as Record<string,any>).records){
  if(!object(row)||Object.keys(row).sort().join('|')!=='data|release'||!object(row.release)||!object(row.data))fail();
  const r=row.release,d=row.data;
  if(r.categoryCode!=='MECHANISM_PRICE'||!['1.0.0','2.0.0','3.0.0','4.0.0','5.0.0'].includes(r.schemaVersion)||r.scopeType!=='GLOBAL'||r.ownerOemId!==null||r.status!=='PUBLISHED'||!Number.isSafeInteger(r.version)||r.version<1||!mechanismRegion.test(r.releaseId)||!mechanismRegion.test(r.objectId)||seen.has(r.objectId))fail();
  seen.add(r.objectId);
  if(!Array.isArray(r.sourceRefs)||!r.sourceRefs.length||r.sourceRefs.some((s:any)=>!object(s)||typeof s.sourceId!=='string'||!mechanismRegion.test(s.sourceId)||typeof s.sourceTypeCode!=='string'||!s.sourceTypeCode||typeof s.locator!=='string'||!s.locator.trim()))fail();
  const keys=['countryCode','regionObjectId','displayName','modelCode','projectType','projectBatch','applicableCondition','effectiveFromMonth','effectiveToMonthExclusive','mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh','currency','taxIncluded'];

  if(r.schemaVersion!=='1.0.0'){
   keys.push('executionYears','executionStartRule');
   if(d.executionYears!==null&&(!Number.isSafeInteger(d.executionYears)||d.executionYears<1||d.executionYears>9999)||d.executionStartRule!==null&&(typeof d.executionStartRule!=='string'||!d.executionStartRule.trim()))fail();
  }
  if(r.schemaVersion==='3.0.0'||r.schemaVersion==='4.0.0'||r.schemaVersion==='5.0.0'){
   keys.push('coalBenchmarkCnyPerKwh');
   if(d.coalBenchmarkCnyPerKwh!==null&&(typeof d.coalBenchmarkCnyPerKwh!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/.test(d.coalBenchmarkCnyPerKwh)))fail();
  }
  if(r.schemaVersion==='4.0.0'){keys.push('applicability');if(!validMechanismApplicability(d.applicability))fail();}
  if(r.schemaVersion==='5.0.0'){
   keys.push('applicableRegionObjectIds','notes');const ids=d.applicableRegionObjectIds;
   if(!Array.isArray(ids)||!ids.length||ids.length>10000||ids.some(id=>typeof id!=='string'||!mechanismRegion.test(id))||new Set(ids.map(id=>id.toLowerCase())).size!==ids.length||d.notes!==null&&(typeof d.notes!=='string'||d.notes.length>10000))fail();
  }
  if(Object.keys(d).sort().join('|')!==keys.sort().join('|')||d.countryCode!==country||d.regionObjectId!==region||!['PV','WIND'].includes(d.modelCode)||!['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'].includes(d.projectType)||d.currency!=='CNY'||d.taxIncluded!==null&&typeof d.taxIncluded!=='boolean')fail();
  for(const key of ['displayName','projectBatch','applicableCondition']){if(r.schemaVersion==='5.0.0'&&key!=='displayName'&&d[key]===null)continue;if(typeof d[key]!=='string'||!d[key].trim())fail();}
  if(!month(d.effectiveFromMonth)||d.effectiveToMonthExclusive!==null&&(!month(d.effectiveToMonthExclusive)||d.effectiveToMonthExclusive<=d.effectiveFromMonth))fail();
  for(const key of ['mechanismPriceCnyPerKwh','marketReferenceCnyPerKwh','eligibleRatio','eligibleLimitKwh']){
   const v=d[key];if(v===null)continue;
   if(typeof v!=='string'||! /^-?\d{1,30}(?:\.\d{1,24})?$/.test(v))fail();
   if(key.startsWith('eligible')&&(Exact.of(v).compare('0')<0||key==='eligibleRatio'&&Exact.of(v).compare('1')>0))fail();
  }
 }
 return JSON.parse(JSON.stringify(value));
}
export function selectMechanism(list:MechanismList,model:'PV'|'WIND',projectType:ProjectType,batch:string,month:string){
 const records=list.records.filter(({data:d})=>d.modelCode===model&&d.projectType===projectType&&d.projectBatch===batch&&d.effectiveFromMonth<=month&&(d.effectiveToMonthExclusive===null||month<d.effectiveToMonthExclusive));
 return {status:records.length===1?'AVAILABLE' as const:records.length?'AMBIGUOUS' as const:'MISSING' as const,record:records.length===1?records[0]!:null};
}
export function selectEffectiveMechanism(list:MechanismList,model:'PV'|'WIND',type:ProjectType,m:string,context:MechanismContext){
 const simple=list.records.filter(r=>r.release.schemaVersion==='5.0.0'&&r.data.modelCode===model&&r.data.projectType===type&&month(m)&&r.data.effectiveFromMonth<=m&&r.data.applicableRegionObjectIds?.some(id=>context.regionPath.includes(id)));
 if(simple.length){
  const candidates=simple.filter(r=>r.data.effectiveToMonthExclusive===null||m<r.data.effectiveToMonthExclusive).map(record=>({record,position:Math.min(...record.data.applicableRegionObjectIds!.map(id=>context.regionPath.indexOf(id)).filter(i=>i>=0))}));
  const position=Math.min(...candidates.map(r=>r.position)),local=candidates.filter(r=>r.position===position),latest=local.map(r=>r.record.data.effectiveFromMonth).sort().at(-1);
  let rows=local.filter(r=>r.record.data.effectiveFromMonth===latest).map(r=>r.record);
  const known=rows.filter(r=>r.data.mechanismPriceCnyPerKwh!==null);
  if(known.length){const low=known.reduce((a,b)=>Exact.of(a.data.mechanismPriceCnyPerKwh!).compare(b.data.mechanismPriceCnyPerKwh!)<=0?a:b);rows=known.filter(r=>Exact.of(r.data.mechanismPriceCnyPerKwh!).compare(low.data.mechanismPriceCnyPerKwh!)===0);}
  return {status:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:rows.length===1?rows[0]!:null,missingConditions:[] as string[]};
 }
 const candidates:{rank:string;record:MechanismRecord;missing:string[]}[]=[];
 for(const record of list.records){const d=record.data,a=d.applicability;if(!a||record.release.schemaVersion!=='4.0.0'||d.modelCode!==model||d.projectType!==type||!month(m)||d.effectiveFromMonth>m||d.effectiveToMonthExclusive!==null&&m>=d.effectiveToMonthExclusive||a.policyYearFrom!==null&&a.policyYearFrom>Number(m.slice(0,4)))continue;
  const positions=a.regionObjectIds.map(id=>context.regionPath.indexOf(id)).filter(i=>i>=0);if(!positions.length)continue;const missing:string[]=[];
  if(a.priceAreaObjectIds.length){if(!context.priceAreaObjectId)missing.push('priceAreaObjectId');else if(!a.priceAreaObjectIds.includes(context.priceAreaObjectId))continue;}
  let rejected=false;for(const key of ['installationScope','competitionCategory'] as const)if(a[key]!=='ANY'){if(!context[key])missing.push(key);else if(context[key]!==a[key])rejected=true;}
  if(rejected)continue;candidates.push({rank:`${context.regionPath.length-Math.min(...positions)}:${String(a.policyYearFrom??0).padStart(4,'0')}:${d.effectiveFromMonth}`,record,missing});
 }
 const rank=candidates.map(r=>r.rank).sort().at(-1),rows=candidates.filter(r=>r.rank===rank),missingConditions=[...new Set(rows.flatMap(r=>r.missing))].sort();
 return {status:missingConditions.length?'NEEDS_CONDITIONS' as const:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:!missingConditions.length&&rows.length===1?rows[0]!.record:null,missingConditions};
}
export function mechanismAdjustments(list:MechanismList,model:'PV'|'WIND',projectType:ProjectType,batch:string,months:{year:number;month:string;exportKwh:string|null}[],executionStartMonth?:string):MechanismAdjustment[]{
 const used=new Map<string,Exact>(),firstMonth=new Map<string,string>();
 return months.map(({year,month,exportKwh})=>{
  const selected=selectMechanism(list,model,projectType,batch,month),record=selected.record,d=record?.data;
  let eligible=d?.eligibleRatio!=null&&exportKwh!==null?Exact.of(exportKwh).mul(d.eligibleRatio):null;
  if(record&&!firstMonth.has(record.release.releaseId))firstMonth.set(record.release.releaseId,month);
  const knownTerm=record?.release.schemaVersion!=='1.0.0'&&d?.executionYears!=null&&!!executionStartMonth&&/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(executionStartMonth);
  if(record?.release.schemaVersion!=='1.0.0'&&d?.executionYears!=null){
   if(!executionStartMonth||!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(executionStartMonth))eligible=null;
   else {
    const offset=(Number(month.slice(0,4))-Number(executionStartMonth.slice(0,4)))*12+Number(month.slice(5))-Number(executionStartMonth.slice(5));
    if(offset<0||offset>=d.executionYears*12)eligible=Exact.of('0');
   }
  }
  if(d?.effectiveToMonthExclusive===null&&!knownTerm||(d?.eligibleLimitKwh!=null&&record&&firstMonth.get(record.release.releaseId)!==d.effectiveFromMonth))eligible=null;
  // A period cap is not an instruction to invent a monthly allocation.
  if(eligible&&record){const sum=(used.get(record.release.releaseId)??Exact.of('0')).add(eligible);used.set(record.release.releaseId,sum);if(d?.eligibleLimitKwh!==null&&d?.eligibleLimitKwh!==undefined&&sum.compare(d.eligibleLimitKwh)>0)eligible=null;}
  return {year,month,status:selected.status==='AVAILABLE'&&eligible===null?'MISSING':selected.status,eligibleKwh:eligible?.text()??null,mechanismPrice:d?.mechanismPriceCnyPerKwh??null,marketReference:d?.marketReferenceCnyPerKwh??null,source:record?{formalRevision:list.formalRevision,release:record.release,conditions:d}:null};
 });
}
