import type {EconomicProfile} from './modelEconomicDefaults';
import type {CarbonMonth} from './modelEconomicSettlement';
import {previousCompleteMonth,selectEsgMarketReference,type EsgMarketList} from './esgMarketReferenceWorkflow';
import {mechanismRegion} from './mechanismPriceWorkflow';
export interface CarbonRecord {
 release:{releaseId:string;objectId:string;categoryCode:'PROVINCE_CARBON_REFERENCE';schemaVersion:'1.0.0'|'2.0.0';scopeType:'GLOBAL';ownerOemId:null;status:'PUBLISHED';version:number;sourceRefs:Record<string,unknown>[];[key:string]:unknown};
 data:{factorYear?:number|null;priceSourceMode?:'RECORD_VALUE'|'NATIONAL_CEA_MONTHLY';countryCode:string;regionObjectId:string;displayName:string;effectiveFromMonth:string;effectiveToMonthExclusive:string|null;emissionFactorKgCo2PerKwh:string|null;priceCnyPerTonne:string|null;factorSource:string|null;priceSource:string|null;factorUnit:'kgCO2/kWh';priceUnit:'CNY/tCO2'};
}
export interface CarbonList {contractVersion:'1.0.0';formalRevision:number;records:CarbonRecord[]}
export interface CarbonReferencePort {read(regionObjectId:string):Promise<CarbonList>}
export function latestCarbonRecord(list:CarbonList|null,month:string){
 const valid=list?.records.filter(({data:d})=>d.effectiveFromMonth<=month&&(d.effectiveToMonthExclusive===null||month<d.effectiveToMonthExclusive))??[];
 const latest=valid.map(r=>r.data.effectiveFromMonth).sort().at(-1),rows=valid.filter(r=>r.data.effectiveFromMonth===latest);
 return {status:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:rows.length===1?rows[0]!:null};
}
export function latestCarbonPrice(list:EsgMarketList|null,businessMonth:string){
 const limit=previousCompleteMonth(businessMonth);
 const latest=list?.records.filter(r=>r.data.referenceKind==='CARBON_CEA'&&r.data.regionObjectId===null&&r.data.modelCode===null&&r.data.referenceMonth<=limit).map(r=>r.data.referenceMonth).sort().at(-1);
 return selectEsgMarketReference(list,'CARBON_CEA',latest??limit,null,null);
}
const fail=():never=>{throw Error('PROVINCE_CARBON_RESPONSE_INVALID');};
const object=(v:any):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const month=(v:unknown)=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export function parseCarbonReferences(value:unknown,country:string,region:string):CarbonList{
 if(!object(value)||Object.keys(value).sort().join('|')!=='contractVersion|formalRevision|records'||value.contractVersion!=='1.0.0'||!Number.isSafeInteger(value.formalRevision)||value.formalRevision<0||!Array.isArray(value.records))fail();
 const seen=new Set<string>();
 for(const row of (value as Record<string,any>).records){
  if(!object(row)||Object.keys(row).sort().join('|')!=='data|release'||!object(row.release)||!object(row.data))fail();
  const r=row.release,d=row.data;
  if(r.categoryCode!=='PROVINCE_CARBON_REFERENCE'||!['1.0.0','2.0.0'].includes(r.schemaVersion)||r.scopeType!=='GLOBAL'||r.ownerOemId!==null||r.status!=='PUBLISHED'||!Number.isSafeInteger(r.version)||r.version<1||!mechanismRegion.test(r.releaseId)||!mechanismRegion.test(r.objectId)||seen.has(r.objectId))fail();
  seen.add(r.objectId);
  if(!Array.isArray(r.sourceRefs)||!r.sourceRefs.length||r.sourceRefs.some((s:any)=>!object(s)||typeof s.sourceId!=='string'||!mechanismRegion.test(s.sourceId)||typeof s.sourceTypeCode!=='string'||!s.sourceTypeCode||typeof s.locator!=='string'||!s.locator.trim()))fail();
  const keys=['countryCode','regionObjectId','displayName','effectiveFromMonth','effectiveToMonthExclusive','emissionFactorKgCo2PerKwh','priceCnyPerTonne','factorSource','priceSource','factorUnit','priceUnit'];

  if(r.schemaVersion==='2.0.0'){
   keys.push('factorYear','priceSourceMode');
   if(d.factorYear!==null&&(!Number.isSafeInteger(d.factorYear)||d.factorYear<1900||d.factorYear>9999)||!['RECORD_VALUE','NATIONAL_CEA_MONTHLY'].includes(d.priceSourceMode)||d.priceSourceMode==='NATIONAL_CEA_MONTHLY'&&d.priceCnyPerTonne!==null)fail();
  }
  if(Object.keys(d).sort().join('|')!==keys.sort().join('|')||d.countryCode!==country||d.regionObjectId!==region||typeof d.displayName!=='string'||!d.displayName.trim()||d.factorUnit!=='kgCO2/kWh'||d.priceUnit!=='CNY/tCO2')fail();
  if(!month(d.effectiveFromMonth)||d.effectiveToMonthExclusive!==null&&(!month(d.effectiveToMonthExclusive)||d.effectiveToMonthExclusive<=d.effectiveFromMonth))fail();
  for(const [key,source] of [['emissionFactorKgCo2PerKwh','factorSource'],['priceCnyPerTonne','priceSource']]){
   const v=d[key!],s=d[source!];
   if(s!==null&&(typeof s!=='string'||!s.trim()))fail();
   if(v!==null&&(typeof v!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/.test(v)||s===null))fail();
  }
 }
 return JSON.parse(JSON.stringify(value));
}
export function carbonMonths(list:CarbonList|null,profile:EconomicProfile,touched:ReadonlySet<string>,months:{year:number;month:string}[],market:EsgMarketList|null=null,businessMonth?:string):CarbonMonth[]{
 const p=(profile.carbon??{}) as Record<string,unknown>;
 return months.map(({year,month})=>{
  const selected=latestCarbonRecord(list,month),record=selected.record;
  const explicit=p.sourceMode==='EXPLICIT';
  const field=(key:string)=>explicit||touched.has('carbon.'+key)?p[key] as string|null??null:p.sourceMode==='PROVINCE'?record?.data[key as keyof CarbonRecord['data']] as string|null??null:null;
  const cea=record?.data.priceSourceMode==='NATIONAL_CEA_MONTHLY'&&!explicit&&!touched.has('carbon.priceCnyPerTonne')&&p.sourceMode==='PROVINCE';
  const reference=cea?latestCarbonPrice(market,businessMonth??month):null;
  return {year,month,factor:field('emissionFactorKgCo2PerKwh'),price:cea?reference?.record?.data.price??null:field('priceCnyPerTonne'),source:{mode:p.sourceMode??null,status:explicit?'EXPLICIT':selected.status,formalRevision:list?.formalRevision??null,record:p.sourceMode==='PROVINCE'?record:null,manualFields:[...touched].filter(k=>k.startsWith('carbon.')),explicit:explicit?p:null,...(cea?{marketReference:{formalRevision:market?.formalRevision??null,...reference}}:{})}};
 });
}
