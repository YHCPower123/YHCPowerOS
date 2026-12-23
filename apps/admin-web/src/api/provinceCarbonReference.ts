import {catalogFetch} from '../lib/acceptanceSession';
import type {CatalogDraftPayload,CatalogRecord} from './catalog';
export async function listCarbonReferences(country:string,region:string,actor:string,signal?:AbortSignal):Promise<{contractVersion:'1.0.0';formalRevision:number;records:CatalogRecord[]}>{
 if(!/^[A-Z]{2}$/.test(country)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(region))throw Error('请选择已发布省级区域。');
 const params=new URLSearchParams({countryCode:country,regionObjectId:region,scopeType:'GLOBAL'});
 const response=await catalogFetch('/api/v2/admin/catalog/province-carbon-references?'+params,{headers:{'X-Actor-Id':actor},...(signal?{signal}:{})});
 if(!response.ok)throw Error(response.status===401||response.status===403?'请检查管理员权限。':'省级碳参考读取失败，请重试。');
 const body=await response.json();
 if(body?.contractVersion!=='1.0.0'||!Number.isSafeInteger(body.formalRevision)||body.formalRevision<0||!Array.isArray(body.records)||body.records.some((r:any)=>r?.release?.categoryCode!=='PROVINCE_CARBON_REFERENCE'||!['1.0.0','2.0.0'].includes(r.release.schemaVersion)||r.release.scopeType!=='GLOBAL'||r.release.ownerOemId!==null||r.data?.countryCode!==country||r.data?.regionObjectId!==region))throw Error('读取的数据不完整，请刷新后重试。');
 return body;
}
export const carbonFields=[
 ['displayName','记录名称','text'],['effectiveFromMonth','生效月份','month'],['effectiveToMonthExclusive','截止月份（不含，空白表示无已知截止）','month'],
 ['emissionFactorKgCo2PerKwh','碳排放因子（kgCO₂/kWh）','decimal'],['factorSource','因子来源和适用范围','text'],
 ['priceCnyPerTonne','碳参考单价（元/吨CO₂）','decimal'],['priceSource','价格来源和适用范围','text'],
 ['sourceLocator','来源定位','text'],['sourceVersion','文件版本或发布日期','text'],
["factorYear","因子所属年份（未知留空）","decimal"],
] as const;
export function carbonPayload(form:Record<string,string>,sourceId:string,record?:CatalogRecord):CatalogDraftPayload{
 const optional=(key:string)=>form[key]?.trim()||null;
 return {categoryCode:'PROVINCE_CARBON_REFERENCE',objectId:record?.release.objectId??null,scopeType:'GLOBAL',ownerOemId:null,
 validFrom:record?.release.validFrom??form.effectiveFromMonth+'-01T00:00:00Z',validTo:record?.release.validTo??null,
 sourceRefs:[{sourceId,sourceTypeCode:'REFERENCE_DOCUMENT',locator:form.sourceLocator?.trim(),...(optional('sourceVersion')?{version:optional('sourceVersion')}:{})},...(Array.isArray(record?.release.sourceRefs)?record.release.sourceRefs.slice(1):[])],
 data:{factorYear:optional('factorYear')===null?null:Number(form.factorYear),priceSourceMode:form.priceSourceMode||'RECORD_VALUE',countryCode:form.countryCode,regionObjectId:form.regionObjectId,displayName:form.displayName?.trim(),effectiveFromMonth:form.effectiveFromMonth,effectiveToMonthExclusive:optional('effectiveToMonthExclusive'),
 emissionFactorKgCo2PerKwh:optional('emissionFactorKgCo2PerKwh'),priceCnyPerTonne:optional('priceCnyPerTonne'),factorSource:optional('factorSource'),priceSource:optional('priceSource'),factorUnit:'kgCO2/kWh',priceUnit:'CNY/tCO2'}};
}
