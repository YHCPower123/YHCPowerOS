import {catalogFetch} from '../lib/acceptanceSession';
import type {CatalogDraftPayload,CatalogRecord} from './catalog';

export type StorageRevenueSelection={contractVersion:'1.0.0';countryCode:string;regionObjectId:string;actualRegionObjectId:string;
 businessMonth:string;projectType:'UTILITY_SCALE';formalRevision:number;status:'AVAILABLE'|'MISSING'|'STOPPED'|'AMBIGUOUS';record:CatalogRecord|null;records:CatalogRecord[]};
export const storageRevenueFields=[
 ['capacityPriceCnyPerKwYear','容量电价基准（元/kW·年）'],['peakReferenceDurationHours','净负荷高峰基准时长（小时）'],
 ['leasePriceCnyPerKwhYear','容量租赁参考单价（元/kWh·年）'],['peakServicePriceCnyPerKwh','调峰服务补偿价（元/kWh）'],
 ['frequencyMileagePriceCnyPerKw','调频里程价（元/kW累计里程）']
] as const;
export const storageRuleFields=[
 ['frequencyPerformanceMode','调频性能系数口径',[['NONE','不另乘系数'],['SEPARATE','另乘项目填写系数'],['INCLUDED_IN_PRICE','单价已含系数']]],
 ['leasedCapacityPaymentRule','出租部分容量收益资格',[['ELIGIBLE','允许计取'],['INELIGIBLE','不允许计取']]],
 ['peakServiceResourceRule','调峰资源占用规则',[['DEDICATED','专用资源，从自营套利扣除']]],
 ['frequencyServiceResourceRule','调频资源占用规则',[['DEDICATED','专用资源，从自营套利扣除']]],
 ['peakServiceStackingRule','调峰与自营收益叠加规则',[['ALLOWED','规则明确允许'],['NOT_ALLOWED','规则不允许']]],
 ['frequencyServiceStackingRule','调频与自营收益叠加规则',[['ALLOWED','规则明确允许'],['NOT_ALLOWED','规则不允许']]]
] as const;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const month=/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/;
function object(value:unknown):value is Record<string,any>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
async function decode(response:Response){
 const body=await response.json().catch(()=>null);
 if(!response.ok)throw Error(body?.message??(response.status===401||response.status===403?'请核对登录状态和删除密码。':'操作未确认，请重新读取后核对。'));
 return body;
}
export async function listStorageRevenueReferences(country:string,region:string,businessMonth:string,actor:string,signal?:AbortSignal):Promise<StorageRevenueSelection>{
 if(!/^[A-Z]{2}$/.test(country)||!uuid.test(region)||!month.test(businessMonth))throw Error('请选择有效省份和年月。');
 const query=new URLSearchParams({countryCode:country,regionObjectId:region,businessMonth,projectType:'UTILITY_SCALE',scopeType:'GLOBAL'});
 const body=await decode(await catalogFetch('/api/v2/admin/catalog/storage-revenue-references?'+query,
  {headers:{'X-YHCPower-Actor-Id':actor},...(signal?{signal}:{})}));
 const validRow=(row:unknown)=>{
  if(!object(row)||!object(row.release)||!object(row.data))return false;
  const r=row.release,d=row.data;
  return r.categoryCode==='STORAGE_REVENUE_REFERENCE'&&r.schemaVersion==='1.0.0'&&r.scopeType==='GLOBAL'&&r.ownerOemId===null
   &&['DRAFT','PUBLISHED'].includes(r.status)&&uuid.test(String(r.releaseId))&&uuid.test(String(r.objectId))
   &&d.countryCode===country&&d.regionObjectId===region&&d.projectType==='UTILITY_SCALE'
   &&month.test(d.effectiveFromMonth)&&(d.effectiveToMonthExclusive===null||month.test(d.effectiveToMonthExclusive)&&d.effectiveToMonthExclusive>d.effectiveFromMonth)
   &&storageRevenueFields.every(([key])=>d[key]===null||typeof d[key]==='string'&&/^[0-9]{1,30}(\.[0-9]{1,24})?$/.test(d[key]))
   &&storageRuleFields.every(([key,,choices])=>d[key]===null||choices.some(([value])=>value===d[key]));
 };
 if(!object(body)||body.contractVersion!=='1.0.0'||body.countryCode!==country||body.regionObjectId!==region||body.actualRegionObjectId!==region
  ||body.businessMonth!==businessMonth||body.projectType!=='UTILITY_SCALE'||!Number.isSafeInteger(body.formalRevision)||body.formalRevision<0
  ||!['AVAILABLE','MISSING','STOPPED','AMBIGUOUS'].includes(body.status)||!Array.isArray(body.records)||!body.records.every(validRow)
  ||(body.status==='AVAILABLE'?!validRow(body.record):body.record!==null))throw Error('储能收益参考读取不完整，请刷新后重试。');
 return body as StorageRevenueSelection;
}
export function storageRevenuePayload(form:Record<string,string>,sourceId:string,record?:CatalogRecord):CatalogDraftPayload{
 const optional=(key:string)=>form[key]?.trim()||null;
 const data:Record<string,unknown>={countryCode:form.countryCode,regionObjectId:form.regionObjectId,projectType:'UTILITY_SCALE',
  displayName:form.displayName?.trim(),effectiveFromMonth:form.effectiveFromMonth,effectiveToMonthExclusive:optional('effectiveToMonthExclusive')};
 for(const [key] of [...storageRevenueFields,...storageRuleFields])data[key]=optional(key);
 const prior=Array.isArray(record?.release.sourceRefs)?record.release.sourceRefs:[];
 const sourceType=form.sourceTypeCode?.trim()||prior[0]?.sourceTypeCode||'USER_PROVIDED_REFERENCE';
 if(!['OFFICIAL_DOCUMENT','USER_PROVIDED_REFERENCE'].includes(sourceType))throw Error('请选择规则来源。');
 return {categoryCode:'STORAGE_REVENUE_REFERENCE',objectId:record?.release.objectId??null,scopeType:'GLOBAL',ownerOemId:null,
  validFrom:form.effectiveFromMonth+'-01T00:00:00Z',validTo:optional('effectiveToMonthExclusive')?optional('effectiveToMonthExclusive')+'-01T00:00:00Z':null,
  businessMonth:form.effectiveFromMonth,businessEndMonth:optional('effectiveToMonthExclusive'),
  sourceRefs:[{sourceId,sourceTypeCode:sourceType,locator:form.sourceLocator?.trim(),
   ...(optional('sourceVersion')?{version:optional('sourceVersion')}:{})},...prior.slice(1)],data};
}
export type StorageMaintenancePreview={targetReleaseId:string;provinceObjectId:string;effectiveFromMonth:string;effectiveMonth:string|null;
 operation:'STOP'|'DELETE';formalRevision:number;fingerprint:string;blockingReferences:readonly {table:string;count:number}[]};
function unlockHeaders(actor:string,secret:string){
 if(!secret)throw Error('请输入删除密码。');
 const value=btoa(String.fromCharCode(...new TextEncoder().encode('local-admin:'+secret)));
 return {'X-YHCPower-Actor-Id':actor,'content-type':'application/json',Authorization:'Basic '+value};
}
export async function previewStorageRevenueMaintenance(id:string,operation:'STOP'|'DELETE',effectiveMonth:string|null,actor:string,secret:string):Promise<StorageMaintenancePreview>{
 if(!uuid.test(id)||operation==='STOP'&&(!effectiveMonth||!month.test(effectiveMonth)))throw Error('请选择有效目标和停用月份。');
 const query=new URLSearchParams({operation,...(effectiveMonth?{effectiveMonth}:{})});
 const body=await decode(await catalogFetch('/api/v2/admin/catalog/storage-revenue-references/'+id+'/maintenance/preview?'+query,
  {headers:unlockHeaders(actor,secret)}));
 if(!object(body)||body.targetReleaseId!==id||body.operation!==operation||body.effectiveMonth!==effectiveMonth||!/^[0-9a-f]{64}$/.test(body.fingerprint)
  ||!Array.isArray(body.blockingReferences))throw Error('维护预览目标不一致，请重新读取。');
 return body as StorageMaintenancePreview;
}
export async function confirmStorageRevenueMaintenance(preview:StorageMaintenancePreview,actor:string,secret:string){
 const body=await decode(await catalogFetch('/api/v2/admin/catalog/storage-revenue-references/'+preview.targetReleaseId+'/maintenance',
  {method:'POST',headers:unlockHeaders(actor,secret),body:JSON.stringify({operation:preview.operation,effectiveMonth:preview.effectiveMonth,expectedFingerprint:preview.fingerprint})}));
 if(body?.targetReleaseId!==preview.targetReleaseId||body.status!==(preview.operation==='STOP'?'STOPPED':'DELETED'))throw Error('维护结果未确认，请重新读取。');
 return body;
}
