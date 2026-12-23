import {catalogFetch} from '../lib/acceptanceSession';
import type {CatalogRecord,CatalogDraftPayload} from './catalog';
export const ruleType='proxy-tariff-rules' as const;
export const ruleComponents=[['transmissionDistribution','输配电价'],['lineLoss','上网环节线损'],['systemOperation','系统运行费用'],['governmentFund','政府性基金'],['otherFees','其他费用']] as const;
export const ruleTiers=[['SHARP','尖'],['PEAK','峰'],['FLAT','平'],['VALLEY','谷'],['DEEP_VALLEY','深谷']] as const;
export async function readProxyRules(country:string,province:string,actor:string,signal?:AbortSignal):Promise<CatalogRecord[]>{
 const query=new URLSearchParams({countryCode:country,regionObjectId:province,scopeType:'GLOBAL'});
 const response=await catalogFetch('/api/v2/admin/catalog/proxy-tariff-rules?'+query,{headers:{'X-Actor-Id':actor},...(signal?{signal}:{})});
 const value=await response.json();
 if(!response.ok)throw Error(value.message??'计算规则读取失败，请重试。');
 if(value.contractVersion!=='1.0.0'||value.countryCode!==country||value.regionObjectId!==province||!Array.isArray(value.records))throw Error('计算规则范围不匹配，请重新读取。');
 if(value.records.some((r:CatalogRecord)=>r.release.categoryCode!=='PROXY_TARIFF_RULE'||r.data.countryCode!==country||r.data.regionObjectId!==province))throw Error('计算规则范围不匹配。');
 return value.records;
}
export function rulePayload(form:Record<string,string>,country:string,province:string,sourceId:string,saved:CatalogRecord|null):CatalogDraftPayload{
 if(!form.displayName?.trim()||!form.sourceLocator?.trim())throw Error('请填写名称和规则来源。没有确定的内容可以先留空，保存为草稿。');
 const main=form.areaKey!==undefined||saved?.release.schemaVersion==='2.0.0';
 if(main&&(!/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(form.areaKey??'')||!form.areaName?.trim()))throw Error('请填写区域标识和电网区域名称。');
 const from=form.effectiveFromMonth??'';
 if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(from??''))throw Error('请选择生效月份。');
 const end=form.effectiveToMonthExclusive||null;
 if(end&&end<=from)throw Error('截止月份必须晚于生效月份。');
 return {categoryCode:'PROXY_TARIFF_RULE',objectId:saved?.release.objectId??null,scopeType:'GLOBAL',ownerOemId:null,
 validFrom:from+'-01T00:00:00Z',validTo:end?end+'-01T00:00:00Z':null,businessMonth:from,businessEndMonth:end,
 sourceRefs:[{sourceId,sourceTypeCode:'OFFICIAL_POLICY_REFERENCE',locator:form.sourceLocator.trim()}],
 data:{countryCode:country,regionObjectId:province,displayName:form.displayName.trim(),effectiveFromMonth:from,effectiveToMonthExclusive:end,
 applicability:{...Object.fromEntries(['priceAreaObjectId','userCategory','userType','voltageLevel','billingMode','taxIncluded'].map(k=>[k,k==='taxIncluded'?(form[k]===''||form[k]===undefined?null:form[k]==='true'):form[k]?.trim()||null])),...(main?{priceAreaObjectIds:(form.priceAreaObjectIds??'').split(',').filter(Boolean)}:{})},
 ...(main?{areaKey:form.areaKey,areaName:(form.areaName??'').trim(),sourceMonth:form.sourceMonth||null,pricingMode:form.pricingMode||'RATIO',archiveNotes:form.archiveNotes??''}:{}),ruleDescription:form.ruleDescription?.trim()||null,calculation:{peakUpliftRatio:ratio(form.peakUpliftRatio),sharpEnabled:flag(form.sharpEnabled),sharpUpliftRatio:ratio(form.sharpUpliftRatio),sharpBase:form.sharpBase||null,valleyReductionRatio:ratio(form.valleyReductionRatio),deepValleyEnabled:flag(form.deepValleyEnabled),deepValleyReductionRatio:ratio(form.deepValleyReductionRatio),deepValleyBase:form.deepValleyBase||null,componentParticipation:Object.fromEntries(ruleComponents.map(([key])=>[key,main?(flag(form[key])??false):flag(form[key])]))}}};
}

const flag=(value:string|undefined)=>value==='true'?true:value==='false'?false:null;
function ratio(value:string|undefined):string|null {if(!value?.trim())return null;if(!/^\d{1,4}(\.\d{1,6})?$/.test(value.trim()))throw Error('浮动比例需填写非负百分数。');const [whole,fraction='']=value.trim().split('.');return ((whole??'').padStart(3,'0').slice(0,-2)+'.'+(whole??'').padStart(3,'0').slice(-2)+fraction).replace(/^0+(?=\d)/,'').replace(/0+$/,'').replace(/\.$/,'');}
export function ruleFormulaPreview(form:Record<string,string>):[string,string][] {
 const floating=['代理购电价',...ruleComponents.filter(([k])=>form[k]==='true').map(([,n])=>n)].join('＋');
 const fixed=ruleComponents.filter(([k])=>form[k]==='false'||form.areaKey!==undefined&&form[k]!=='true').map(([,n])=>n).join('＋');
 const unknown=form.areaKey===undefined&&ruleComponents.some(([k])=>!['true','false'].includes(form[k]??''));
 const make=(factor:string)=>unknown?'费用参与条件待补齐':`（${floating}）${factor}${fixed?'＋'+fixed:''}`;
 const peak=form.peakUpliftRatio, valley=form.valleyReductionRatio;
 return [['平',make('')],['峰',peak?make(`×（1＋${peak}%）`):'上浮比例待补齐'],['尖',form.sharpEnabled==='false'?'不执行':form.sharpEnabled==='true'&&form.sharpUpliftRatio&&form.sharpBase&&(form.sharpBase!=='PEAK'||peak)?make((form.sharpBase==='PEAK'?`×（1＋${peak}%）`:'')+`×（1＋${form.sharpUpliftRatio}%）`):'启用条件、基准或比例待补齐'],['谷',valley?make(`×（1－${valley}%）`):'下浮比例待补齐'],['深谷',form.deepValleyEnabled==='false'?'不执行':form.deepValleyEnabled==='true'&&form.deepValleyReductionRatio&&form.deepValleyBase&&(form.deepValleyBase!=='VALLEY'||valley)?make((form.deepValleyBase==='VALLEY'?`×（1－${valley}%）`:'')+`×（1－${form.deepValleyReductionRatio}%）`):'启用条件、基准或比例待补齐']];
}

export async function archiveProxyRule(releaseId:string,actor:string):Promise<void>{
 const root='/api/v2/admin/catalog/proxy-tariff-rules/'+encodeURIComponent(releaseId);
 const response=await catalogFetch(root+'/archive-preview',{headers:{'X-Actor-Id':actor}});const value=await response.json();if(!response.ok||typeof value.fingerprint!=='string')throw Error('删除预览失败，请重新读取。');
 if(!window.confirm('确定删除这条规则？已保存的项目不受影响。'))return;
 const result=await catalogFetch(root+'/archive',{method:'POST',headers:{'Content-Type':'application/json','X-Actor-Id':actor},body:JSON.stringify({expectedFingerprint:value.fingerprint})});if(!result.ok)throw Error('删除未完成，请重新读取核对。');
}
