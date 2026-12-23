import {catalogFetch} from '../lib/acceptanceSession';
import type {CatalogDraftPayload,CatalogRecord} from './catalog';
export type MechanismList={contractVersion:'1.0.0';formalRevision:number;records:CatalogRecord[]};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validSimpleData(d:any){const ids=d?.applicableRegionObjectIds;return Array.isArray(ids)&&ids.length>0&&ids.length<=10000&&ids.every((id:any)=>typeof id==='string'&&uuid.test(id))&&new Set(ids.map((id:string)=>id.toLowerCase())).size===ids.length&&d.applicability===undefined&&(d.notes===null||typeof d.notes==='string'&&d.notes.length<=10000);}
function validApplicability(a:any){
 if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).sort().join('|')!=='competitionCategory|installationScope|policyYearFrom|policyYearTo|priceAreaObjectIds|regionObjectIds')return false;
 for(const key of ['regionObjectIds','priceAreaObjectIds']){const ids=a[key];if(!Array.isArray(ids)||ids.length>(key==='regionObjectIds'?10000:100)||key==='regionObjectIds'&&!ids.length||ids.some((v:any)=>typeof v!=='string'||!uuid.test(v))||new Set(ids.map((v:string)=>v.toLowerCase())).size!==ids.length)return false;}
 if((a.policyYearFrom===null)!==(a.policyYearTo===null)||a.policyYearFrom!==null&&(!Number.isSafeInteger(a.policyYearFrom)||!Number.isSafeInteger(a.policyYearTo)||a.policyYearFrom<1||a.policyYearTo>9999||a.policyYearFrom>a.policyYearTo))return false;
 return ['ANY','ONSHORE','OFFSHORE'].includes(a.installationScope)&&['ANY','INDEPENDENT','UNIFIED'].includes(a.competitionCategory);
}
export async function listMechanismPrices(country:string,region:string,actor:string,signal?:AbortSignal):Promise<MechanismList>{
 if(!/^[A-Z]{2}$/.test(country)||!uuid.test(region))throw Error('请选择已发布省级区域。');
 const params=new URLSearchParams({countryCode:country,regionObjectId:region,scopeType:'GLOBAL'});
 const response=await catalogFetch('/api/v2/admin/catalog/mechanism-prices?'+params,{headers:{'X-Actor-Id':actor},...(signal?{signal}:{})});
 if(!response.ok)throw Error(response.status===401||response.status===403?'请检查管理员权限。':'机制电价读取失败，请重试。');
 const body=await response.json();
 if(body?.contractVersion!=='1.0.0'||!Number.isSafeInteger(body.formalRevision)||!Array.isArray(body.records)||body.records.some((r:any)=>r?.release?.categoryCode!=='MECHANISM_PRICE'||!['1.0.0','2.0.0','3.0.0','4.0.0','5.0.0'].includes(r.release.schemaVersion)||r.data?.countryCode!==country||r.data?.regionObjectId!==region||(r.release.schemaVersion==='5.0.0'?!validSimpleData(r.data):r.release.schemaVersion==='4.0.0'?!validApplicability(r.data.applicability):r.data.applicability!==undefined||r.data.applicableRegionObjectIds!==undefined||r.data.notes!==undefined)))throw Error('读取的数据不完整，请刷新后重试。');
 return body;
}
export const mechanismFields=[
 ['displayName','记录名称','text'],['projectBatch','项目批次','text'],['applicableCondition','适用条件及纳入电量规则','text'],
 ['effectiveFromMonth','生效月份','month'],['effectiveToMonthExclusive','截止月份（不含，空白表示无已知截止）','month'],
 ['mechanismPriceCnyPerKwh','机制电价（元/kWh）','decimal'],['marketReferenceCnyPerKwh','政策结算参考价（元/kWh，非实际市场售价）','decimal'],
 ['coalBenchmarkCnyPerKwh','燃煤标杆电价（元/kWh，仅参考）','decimal'],
 ['eligibleRatio','纳入机制比例（0–1）','decimal'],['eligibleLimitKwh','本记录期间电量上限（kWh）','decimal'],
 ['sourceLocator','来源网址和页码','text'],['sourceVersion','文件版本或发布日期','text'],
["executionYears","执行年限（年，未知留空）","decimal"],["executionStartRule","执行起算规则（不等同政策生效月份）","text"],
] as const;
export function mechanismPayload(form:Record<string,string>,sourceId:string,record?:CatalogRecord):CatalogDraftPayload{
 const optional=(key:string)=>form[key]?.trim()||null;
 const original=(record?.release.sourceRefs as {sourceTypeCode?:string;locator?:string;sha256?:string}[]|undefined)?.[0];
 return {categoryCode:'MECHANISM_PRICE',objectId:record?.release.objectId??null,scopeType:'GLOBAL',ownerOemId:null,
  validFrom:record?.release.validFrom??form.effectiveFromMonth+'-01T00:00:00Z',validTo:record?.release.validTo??null,
  sourceRefs:[{sourceId,sourceTypeCode:original?.sourceTypeCode??form.sourceTypeCode??'OFFICIAL_DOCUMENT',locator:form.sourceLocator?.trim(),...(original?.sha256&&original.locator===form.sourceLocator?.trim()?{sha256:original.sha256}:{}),...(optional('sourceVersion')?{version:optional('sourceVersion')}:{})},...(Array.isArray(record?.release.sourceRefs)?record.release.sourceRefs.slice(1):[])],
  data:{...(form.simpleMode==='true'?{applicableRegionObjectIds:(form.applicabilityRegions??'').split(/[\s,]+/).filter(Boolean),notes:optional('notes')}:form.applicabilityEnabled==='true'?{applicability:{regionObjectIds:(form.applicabilityRegions??'').split(/[\s,]+/).filter(Boolean),priceAreaObjectIds:(form.applicabilityPriceAreas??'').split(/[\s,]+/).filter(Boolean),policyYearFrom:optional('policyYearFrom')===null?null:Number(form.policyYearFrom),policyYearTo:optional('policyYearTo')===null?null:Number(form.policyYearTo),installationScope:form.installationScope,competitionCategory:form.competitionCategory}}:{}),executionYears:optional('executionYears')===null?null:Number(form.executionYears),executionStartRule:form.simpleMode==='true'?null:optional('executionStartRule'),countryCode:form.countryCode,regionObjectId:form.regionObjectId,displayName:form.displayName?.trim(),
   modelCode:form.modelCode,projectType:form.projectType,projectBatch:form.simpleMode==='true'?null:form.projectBatch?.trim(),applicableCondition:form.simpleMode==='true'?null:form.applicableCondition?.trim(),
   effectiveFromMonth:form.effectiveFromMonth,effectiveToMonthExclusive:optional('effectiveToMonthExclusive'),
   mechanismPriceCnyPerKwh:optional('mechanismPriceCnyPerKwh'),marketReferenceCnyPerKwh:form.simpleMode==='true'?null:optional('marketReferenceCnyPerKwh'),
   coalBenchmarkCnyPerKwh:optional('coalBenchmarkCnyPerKwh'),
   eligibleRatio:optional('eligibleRatio'),eligibleLimitKwh:form.simpleMode==='true'?null:optional('eligibleLimitKwh'),currency:'CNY',
   taxIncluded:form.taxIncluded==='true'?true:form.taxIncluded==='false'?false:null}};
}

