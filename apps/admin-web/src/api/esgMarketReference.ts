import {catalogFetch} from '../lib/acceptanceSession';
import type {CatalogDraftPayload,CatalogRecord} from './catalog';
export async function listEsgMarketReferences(country:string,region:string,actor:string,signal?:AbortSignal):Promise<{contractVersion:'1.0.0';formalRevision:number;records:CatalogRecord[]}>{
 if(!/^[A-Z]{2}$/.test(country)||(region&&!/^[0-9a-f-]{36}$/i.test(region)))throw Error('请选择已发布省级区域。');
 const query=new URLSearchParams({countryCode:country,scopeType:'GLOBAL',...(region?{regionObjectId:region}:{})});
 const r=await catalogFetch('/api/v2/admin/catalog/esg-market-references?'+query,{headers:{'X-Actor-Id':actor},...(signal?{signal}:{})});
 if(!r.ok)throw Error(r.status===401||r.status===403?'请检查管理员权限。':'市场参考读取失败。');
 const body=await r.json();
 if(body?.contractVersion!=='1.0.0'||!Number.isSafeInteger(body.formalRevision)||body.formalRevision<0||!Array.isArray(body.records)||body.records.some((x:any)=>x?.release?.categoryCode!=='ESG_MARKET_REFERENCE'||!['1.0.0','2.0.0'].includes(x.release.schemaVersion)||x.release.scopeType!=='GLOBAL'||x.release.ownerOemId!==null||x.data?.countryCode!==country||(region&&x.data.regionObjectId!==null&&x.data.regionObjectId!==region)))throw Error('读取的数据不完整，请刷新后重试。');
 return body;
}
export const esgMarketFields=[
 ['displayName','记录名称','text'],['referenceMonth','参考月份（完整月）','month'],['marketName','市场名称及统计口径','text'],
 ['price','参考单价（CEA元/吨CO₂；上网元/kWh，未知留空）','decimal'],
 ['sourceLocator','来源、依据及备注','text'],['sourceVersion','文件版本或发布日期','text']
] as const;
export function esgMarketPayload(form:Record<string,string>,sourceId:string,record?:CatalogRecord):CatalogDraftPayload{
 const optional=(k:string)=>form[k]?.trim()||null,cea=form.referenceKind==='CARBON_CEA',manual=form.priceBasis==='USER_SPECIFIED_REFERENCE';
 return {categoryCode:'ESG_MARKET_REFERENCE',objectId:record?.release.objectId??null,scopeType:'GLOBAL',ownerOemId:null,
 validFrom:record?.release.validFrom??form.referenceMonth+'-01T00:00:00Z',validTo:record?.release.validTo??null,
 sourceRefs:[{sourceId,sourceTypeCode:manual?'USER_PROVIDED_REFERENCE':(Array.isArray(record?.release.sourceRefs)?record.release.sourceRefs[0]?.sourceTypeCode:undefined)??'OFFICIAL_DOCUMENT',locator:form.sourceLocator?.trim(),...(optional('sourceVersion')?{version:optional('sourceVersion')}:{})},...(Array.isArray(record?.release.sourceRefs)?record.release.sourceRefs.slice(1):[])],
 data:{countryCode:form.countryCode,regionObjectId:cea?null:optional('regionObjectId'),displayName:form.displayName?.trim(),
 referenceKind:form.referenceKind,referenceMonth:form.referenceMonth,modelCode:cea?null:optional('modelCode'),marketName:form.marketName?.trim(),
 price:optional('price'),unit:cea?'CNY/tCO2':'CNY/kWh',taxIncluded:form.taxIncluded==='true'?true:form.taxIncluded==='false'?false:null,
 priceBasis:manual?'USER_SPECIFIED_REFERENCE':cea?'TURNOVER_VOLUME':'OFFICIAL_PUBLISHED_AVERAGE'}};
}

