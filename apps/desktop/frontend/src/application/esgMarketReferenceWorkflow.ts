import {mechanismRegion} from './mechanismPriceWorkflow';
export interface EsgMarketRecord{
 release:{releaseId:string;objectId:string;categoryCode:'ESG_MARKET_REFERENCE';schemaVersion:'1.0.0'|'2.0.0';scopeType:'GLOBAL';ownerOemId:null;status:'PUBLISHED';version:number;sourceRefs:Record<string,unknown>[];[key:string]:unknown};
 data:{countryCode:string;regionObjectId:string|null;displayName:string;referenceKind:'CARBON_CEA'|'EXPORT_POWER';referenceMonth:string;modelCode:'PV'|'WIND'|null;marketName:string;price:string|null;unit:'CNY/tCO2'|'CNY/kWh';taxIncluded:boolean|null;priceBasis:'TURNOVER_VOLUME'|'OFFICIAL_PUBLISHED_AVERAGE'|'USER_SPECIFIED_REFERENCE'};
}
export interface EsgMarketList{contractVersion:'1.0.0';formalRevision:number;records:EsgMarketRecord[]}
export interface EsgMarketPort{read(regionObjectId?:string):Promise<EsgMarketList>}
const fail=():never=>{throw Error('ESG_MARKET_REFERENCE_RESPONSE_INVALID');};
const object=(v:any):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const month=(v:unknown):v is string=>typeof v==='string'&&/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(v)&&Number(v.slice(0,4))>0;
export function previousCompleteMonth(businessMonth:string):string{
 if(!month(businessMonth)||businessMonth==='0001-01')return fail();
 const y=Number(businessMonth.slice(0,4)),m=Number(businessMonth.slice(5));
 return m===1?String(y-1).padStart(4,'0')+'-12':String(y).padStart(4,'0')+'-'+String(m-1).padStart(2,'0');
}
export function parseEsgMarketReferences(value:unknown,country:string,region?:string):EsgMarketList{
 if(!object(value)||Object.keys(value).sort().join('|')!=='contractVersion|formalRevision|records'||value.contractVersion!=='1.0.0'||!Number.isSafeInteger(value.formalRevision)||value.formalRevision<0||!Array.isArray(value.records))fail();
 const seen=new Set<string>(),keys=['countryCode','regionObjectId','displayName','referenceKind','referenceMonth','modelCode','marketName','price','unit','taxIncluded','priceBasis'].sort().join('|');
 for(const row of (value as any).records){
  if(!object(row)||Object.keys(row).sort().join('|')!=='data|release'||!object(row.release)||!object(row.data))fail();
  const r=row.release,d=row.data;
  if(r.categoryCode!=='ESG_MARKET_REFERENCE'||!['1.0.0','2.0.0'].includes(r.schemaVersion)||r.status!=='PUBLISHED'||r.scopeType!=='GLOBAL'||r.ownerOemId!==null||!mechanismRegion.test(r.releaseId)||!mechanismRegion.test(r.objectId)||!Number.isSafeInteger(r.version)||r.version<1||seen.has(r.objectId))fail();
  seen.add(r.objectId);
  if(!Array.isArray(r.sourceRefs)||!r.sourceRefs.length||r.sourceRefs.some((s:any)=>!object(s)||!mechanismRegion.test(s.sourceId)||typeof s.sourceTypeCode!=='string'||!s.sourceTypeCode.trim()||typeof s.locator!=='string'||!s.locator.trim()))fail();
  const manual=r.schemaVersion==='2.0.0';
  if(manual&&(d.priceBasis!=='USER_SPECIFIED_REFERENCE'||!r.sourceRefs.some((s:any)=>s.sourceTypeCode==='USER_PROVIDED_REFERENCE')))fail();
  if(Object.keys(d).sort().join('|')!==keys||d.countryCode!==country||(region&&d.regionObjectId!==null&&d.regionObjectId!==region)||!month(d.referenceMonth)||typeof d.displayName!=='string'||!d.displayName.trim()||typeof d.marketName!=='string'||!d.marketName.trim()||(d.taxIncluded!==null&&typeof d.taxIncluded!=='boolean'))fail();
  if(d.price!==null&&(typeof d.price!=='string'||! /^-?\d{1,30}(?:\.\d{1,24})?$/.test(d.price)))fail();
  if(d.referenceKind==='CARBON_CEA'){
   if(country!=='CN'||d.regionObjectId!==null||d.modelCode!==null||d.unit!=='CNY/tCO2'||!manual&&d.priceBasis!=='TURNOVER_VOLUME'||d.price?.startsWith('-'))fail();
  }else if(d.referenceKind==='EXPORT_POWER'){
   if(!mechanismRegion.test(d.regionObjectId)||!['PV','WIND'].includes(d.modelCode)||d.unit!=='CNY/kWh'||!manual&&d.priceBasis!=='OFFICIAL_PUBLISHED_AVERAGE')fail();
  }else fail();
 }
 return JSON.parse(JSON.stringify(value));
}
export function selectEsgMarketReference(list:EsgMarketList|null,kind:EsgMarketRecord['data']['referenceKind'],month:string,region:string|null,model:'PV'|'WIND'|null){
 const rows=list?.records.filter(r=>r.data.referenceKind===kind&&r.data.referenceMonth===month&&r.data.regionObjectId===region&&r.data.modelCode===model)??[];
 return {status:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:rows.length===1?rows[0]!:null};
}
