import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import v1 from '../../../../../contracts/catalog/proxy-tariff-rules/v1/schema.json';
import v2 from '../../../../../contracts/catalog/proxy-tariff-rules/v2/schema.json';
import type {ProductInvoke} from './productBridge';
export interface ProxyTariffRuleRecord{release:{schemaVersion:string;objectId:string;releaseId:string;status:'PUBLISHED';[key:string]:unknown};data:{countryCode:string;regionObjectId:string;areaKey?:string;[key:string]:unknown}}
export interface ProxyTariffRules{contractVersion:'1.0.0';countryCode:string;regionObjectId:null;formalRevision:number;records:ProxyTariffRuleRecord[]}
const ajv=addFormats(new Ajv({strict:false}));const schemas={'1.0.0':ajv.compile(v1),'2.0.0':ajv.compile(v2)};
export function parseProxyTariffRules(value:unknown,country:string):ProxyTariffRules{
 const v=value as ProxyTariffRules;
 if(!v||typeof v!=='object'||Object.keys(v).sort().join('|')!=='contractVersion|countryCode|formalRevision|records|regionObjectId'||v.contractVersion!=='1.0.0'||v.countryCode!==country||v.regionObjectId!==null||!Number.isSafeInteger(v.formalRevision)||v.formalRevision<0||!Array.isArray(v.records)||v.records.length>10000)throw Error('PROXY_TARIFF_RULE_RESPONSE_INVALID');
 const objects=new Set<string>(),areas=new Set<string>();
 for(const row of v.records){
  const r=row?.release,d=row?.data;const schema=schemas[r?.schemaVersion as keyof typeof schemas];
  if(!schema||!schema(row)||r.status!=='PUBLISHED'||r.categoryCode!=='PROXY_TARIFF_RULE'||r.scopeType!=='GLOBAL'||r.ownerOemId!==null||d.countryCode!==country||!Array.isArray(r.sourceRefs)||!r.sourceRefs.length||objects.has(r.objectId))throw Error('PROXY_TARIFF_RULE_RESPONSE_INVALID');
  objects.add(r.objectId);if(r.schemaVersion==='2.0.0'){const key=d.regionObjectId+'/'+d.areaKey;if(areas.has(key))throw Error('PROXY_TARIFF_RULE_RESPONSE_INVALID');areas.add(key);}
 }
 return v;
}
/** SQLite only. Synchronize via the existing catalog data update command first. */
export function createProxyTariffRulePort(invoke:ProductInvoke,countryCode:string){
 if(!/^[A-Z]{2}$/.test(countryCode))throw Error('PROXY_TARIFF_RULE_SCOPE_INVALID');
 return {async read(){const {epoch}=await invoke<{epoch:number}>('product_account_status');return parseProxyTariffRules(await invoke('read_proxy_tariff_rules',{accountEpoch:epoch,countryCode}),countryCode);}};
}
export function selectProxyTariffRule(v:ProxyTariffRules,province:string,areaKey?:string,priceAreaObjectId?:string,dimensions:Record<string,string|boolean>={}){
 const rows=v.records.filter(r=>{
  if(r.data.regionObjectId!==province||(areaKey&&r.data.areaKey!==areaKey))return false;
  const a=(r.data.applicability??{}) as Record<string,unknown>,areas=a.priceAreaObjectIds as string[]|undefined;
  if(priceAreaObjectId&&((a.priceAreaObjectId&&a.priceAreaObjectId!==priceAreaObjectId)||(areas?.length&&!areas.includes(priceAreaObjectId))))return false;
  return Object.entries(a).every(([k,value])=>k==='priceAreaObjectId'||k==='priceAreaObjectIds'||value==null||String(dimensions[k])===String(value));
 });
 return rows.length===1?{status:'AVAILABLE' as const,record:rows[0]!}:rows.length?{status:'AMBIGUOUS' as const,record:null}:{status:'MISSING' as const,record:null};
}
