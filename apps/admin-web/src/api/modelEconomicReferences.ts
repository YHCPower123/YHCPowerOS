import type {CatalogRecord} from './catalog';
import {listMechanismPrices} from './mechanismPrice';
import {listCarbonReferences} from './provinceCarbonReference';
import {listEsgMarketReferences} from './esgMarketReference';
const month=(v:string)=>/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(v);
const effective=(r:CatalogRecord,m:string)=>r.release.status==='PUBLISHED'&&month(m)&&typeof r.data.effectiveFromMonth==='string'&&r.data.effectiveFromMonth<=m&&(r.data.effectiveToMonthExclusive===null||typeof r.data.effectiveToMonthExclusive==='string'&&m<r.data.effectiveToMonthExclusive);
function selection(rows:CatalogRecord[]){return {status:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:rows.length===1?rows[0]!:null};}
export function policyReferences(rows:readonly CatalogRecord[],model:string,type:string,m:string){return rows.filter(r=>effective(r,m)&&r.data.modelCode===model&&r.data.projectType===type);}
export interface PolicyContext{regionPath:string[];priceAreaObjectId?:string|undefined;installationScope?:string|undefined;competitionCategory?:string|undefined}
export function currentPolicyRecords(records:readonly CatalogRecord[]){
 const heads=new Map<string,CatalogRecord>();for(const record of records){if(!['PUBLISHED','INACTIVE'].includes(String(record.release.status)))continue;const key=String(record.release.objectId??record.release.releaseId),old=heads.get(key);if(!old||Number(record.release.version??0)>Number(old.release.version??0))heads.set(key,record);}
 return [...heads.values()];
}
export function selectEffectivePolicy(records:readonly CatalogRecord[],model:string,type:string,m:string,context:PolicyContext){
 records=currentPolicyRecords(records);
 const simple=records.filter(r=>r.release.schemaVersion==='5.0.0'&&r.data.modelCode===model&&r.data.projectType===type&&month(m)&&typeof r.data.effectiveFromMonth==='string'&&r.data.effectiveFromMonth<=m&&Array.isArray(r.data.applicableRegionObjectIds)&&r.data.applicableRegionObjectIds.some((id:string)=>context.regionPath.includes(id)));
 if(simple.length){
  const candidates=simple.filter(r=>effective(r,m)).map(record=>({record,position:Math.min(...(record.data.applicableRegionObjectIds as string[]).map(id=>context.regionPath.indexOf(id)).filter(i=>i>=0))}));
  const position=Math.min(...candidates.map(r=>r.position)),local=candidates.filter(r=>r.position===position),latest=local.map(r=>String(r.record.data.effectiveFromMonth)).sort().at(-1);
  let rows=local.filter(r=>r.record.data.effectiveFromMonth===latest).map(r=>r.record);
  const amount=(v:unknown)=>{if(typeof v!=='string'||! /^-?[0-9]{1,30}(?:\.[0-9]{1,24})?$/.test(v))throw Error('机制电价数值无效。');const [w,f='']=v.replace(/^-/,'').split('.'),n=BigInt(w!)*10n**24n+BigInt(f.padEnd(24,'0'));return v.startsWith('-')?-n:n;};
  const known=rows.filter(r=>r.data.mechanismPriceCnyPerKwh!==null);
  if(known.length){const low=known.reduce((a,b)=>amount(a.data.mechanismPriceCnyPerKwh)<=amount(b.data.mechanismPriceCnyPerKwh)?a:b);rows=known.filter(r=>amount(r.data.mechanismPriceCnyPerKwh)===amount(low.data.mechanismPriceCnyPerKwh));}
  return {...selection(rows),missingConditions:[] as string[]};
 }
 const candidates:{rank:string;record:CatalogRecord;missing:string[]}[]=[];
 for(const record of policyReferences(records,model,type,m)){const d=record.data,a=d.applicability as {regionObjectIds:string[];priceAreaObjectIds:string[];policyYearFrom:number|null;installationScope:string;competitionCategory:string}|undefined;
  if(!a||record.release.schemaVersion!=='4.0.0'||a.policyYearFrom!==null&&a.policyYearFrom>Number(m.slice(0,4)))continue;
  const positions=a.regionObjectIds.map(id=>context.regionPath.indexOf(id)).filter(i=>i>=0);if(!positions.length)continue;const missing:string[]=[];
  if(a.priceAreaObjectIds.length){if(!context.priceAreaObjectId)missing.push('priceAreaObjectId');else if(!a.priceAreaObjectIds.includes(context.priceAreaObjectId))continue;}
  let rejected=false;for(const key of ['installationScope','competitionCategory'] as const)if(a[key]!=='ANY'){if(!context[key])missing.push(key);else if(context[key]!==a[key])rejected=true;}
  if(rejected)continue;candidates.push({rank:`${context.regionPath.length-Math.min(...positions)}:${String(a.policyYearFrom??0).padStart(4,'0')}:${d.effectiveFromMonth}`,record,missing});
 }
 const rank=candidates.map(r=>r.rank).sort().at(-1),rows=candidates.filter(r=>r.rank===rank),missingConditions=[...new Set(rows.flatMap(r=>r.missing))].sort();
 return {status:missingConditions.length?'NEEDS_CONDITIONS' as const:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:!missingConditions.length&&rows.length===1?rows[0]!.record:null,missingConditions};
}
export function latestFactor(rows:readonly CatalogRecord[],m:string){
 const valid=rows.filter(r=>effective(r,m)),latest=valid.map(r=>String(r.data.effectiveFromMonth)).sort().at(-1);
 return selection(valid.filter(r=>r.data.effectiveFromMonth===latest));
}
export function latestCea(rows:readonly CatalogRecord[],businessMonth:string){
 if(!month(businessMonth)||businessMonth==='0001-01')return selection([]);
 const y=Number(businessMonth.slice(0,4)),m=Number(businessMonth.slice(5)),limit=m===1?String(y-1).padStart(4,'0')+'-12':String(y).padStart(4,'0')+'-'+String(m-1).padStart(2,'0');
 const valid=rows.filter(r=>r.release.status==='PUBLISHED'&&r.data.referenceKind==='CARBON_CEA'&&r.data.regionObjectId===null&&r.data.modelCode===null&&typeof r.data.referenceMonth==='string'&&month(r.data.referenceMonth)&&r.data.referenceMonth<=limit);
 const latest=valid.map(r=>String(r.data.referenceMonth)).sort().at(-1);return selection(valid.filter(r=>r.data.referenceMonth===latest));
}
export async function readModelEconomicReferences(country:string,province:string,actor:string,signal?:AbortSignal){
 const [mechanism,carbon,market]=await Promise.all([listMechanismPrices(country,province,actor,signal),listCarbonReferences(country,province,actor,signal),listEsgMarketReferences(country,province,actor,signal)]);
 return {mechanism,carbon,market};
}
