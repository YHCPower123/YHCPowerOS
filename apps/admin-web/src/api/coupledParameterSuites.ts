import {catalogFetch} from '../lib/acceptanceSession';
import type {PresetConfiguration,PresetRelease} from './simulationPresets';
import type {PreviewModel,EconomicProjectType} from './systemSettings';
export type SuiteGroup='SCENE'|'OPERATION'|'FINANCE'|'REFERENCE'|'COMMON';
export interface SuiteModel{availability:'AVAILABLE'|'MISSING';owner:{modelCode:PreviewModel;revision:number;sha256:string};source:{modelCode:PreviewModel;revision:number;defaults:Record<string,unknown>;threshold:unknown};changes:Record<string,unknown>}
export interface SuitePair{profile:PresetRelease;payload:{contractVersion:'1.0.0'|'2.0.0';financialPolicy?:CountryFinancialPolicy;countryCode:string;projectType:EconomicProjectType;profileReference:{objectId:string;releaseId:string;version:number;contentSha256:string};models:Record<PreviewModel,SuiteModel>;commonFinance:{enabled:boolean;values:Record<string,unknown>};sourceRefs:unknown[]};suiteSha256:string}
export interface CountryFinancialPolicy{mode:'COUNTRY_CURRENT';category:'FINANCIAL_CALCULATION_PLUGIN';presetKey:'COUNTRY_FINANCE_DEFAULT'}
export const countryFinancialPolicy:CountryFinancialPolicy={mode:'COUNTRY_CURRENT',category:'FINANCIAL_CALCULATION_PLUGIN',presetKey:'COUNTRY_FINANCE_DEFAULT'};
export interface SuiteDraft{contractVersion:'1.0.0'|'2.0.0';financialPolicy?:CountryFinancialPolicy;projectType:EconomicProjectType;profile:PresetConfiguration;models:Record<PreviewModel,{sourceRevision:number;changes:Record<string,unknown>}>;commonFinance:{enabled:boolean;values:Record<string,unknown>}}
export interface SuiteState{countryCode:string;presetKey:string;revision:number;status:'MISSING'|'DRAFT'|'PUBLISHED'|'STOPPED'|'REMOVED';removedAt:string|null;draft:SuitePair|null;current:SuitePair|null;legacyProfile:PresetRelease|null;owners?:Record<PreviewModel,Omit<SuiteModel,'changes'>>}
export const suiteModels:PreviewModel[]=['PV','STORAGE','CHARGING','WIND','DIESEL'];
export const suiteGroups:[SuiteGroup,string][]=[['SCENE','项目场景参数（主要参数）'],['OPERATION','运行/运维参数'],['FINANCE','财务/贷款参数'],['REFERENCE','机制电价与财务参数'],['COMMON','公共费用参数']];
export const suiteModelLabels:Record<PreviewModel,string>={PV:'光伏',STORAGE:'储能',WIND:'风电',CHARGING:'充电桩',DIESEL:'柴油发电'};
const base='/api/v2/admin/system/coupled-parameter-suites';
export function copySuiteValue<T>(value:T):T{return JSON.parse(JSON.stringify(value,(_key,v)=>{if(typeof v==='number'&&!Number.isFinite(v))throw Error('请填写有效数值。');return v;})) as T;}
const invalid=()=>Error('参数资料格式不完整，请重新读取。');
function object(v:unknown):v is Record<string,unknown>{return v!==null&&typeof v==='object'&&!Array.isArray(v);}
function state(v:unknown,country:string,key?:string):SuiteState{
 if(!object(v)||v.countryCode!==country||typeof v.presetKey!=='string'||key!==undefined&&key!==v.presetKey||!Number.isSafeInteger(v.revision)||Number(v.revision)<0||!['MISSING','DRAFT','PUBLISHED','STOPPED','REMOVED'].includes(String(v.status)))throw invalid();
 for(const field of ['draft','current']){const pair=v[field];if(pair!==null&&(!object(pair)||!object(pair.profile)||!object(pair.payload)||typeof pair.suiteSha256!=='string'))throw invalid();}
 return copySuiteValue(v) as unknown as SuiteState;
}
async function request(url:string,method='GET',body?:unknown){
 const response=await catalogFetch(url,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 const value:unknown=await response.json();
 if(!response.ok){
  const detail=object(value)?value.detail:null,code=typeof detail==='string'?detail:object(detail)?String(detail.code):'';
  const messages:Record<string,string>={COUPLED_SUITE_SOURCE_CHANGED:'原参数刚刚有变化，请重新读取并核对后再保存。',COUPLED_SUITE_CLASS_ALREADY_PUBLISHED:'该项目分类已有有效整套参数，请编辑已有记录。',SIMULATION_PRESET_REVISION_CONFLICT:'记录已被其他操作修改，本次输入保留，请核对后重新读取。',COUPLED_SUITE_REMOVED:'该记录已从当前列表移除，不能重新保存启用。',COUPLED_SUITE_VALIDATION_CHANGED:'草稿刚刚有变化，请重新保存并核对。',SIMULATION_PRESET_INCOMPLETE:'公共参数或数据来源还没有填完整。'};
  throw Error(messages[code]??(response.status===401?'登录已失效，请重新登录。':response.status===403?'当前账号无此操作权限。':response.status===503?'参数服务暂不可用，原输入保留，请稍后重试。':'操作没有完成，请核对参数和来源后重试。'));
 }
 return value;
}
const url=(country:string,key?:string,action?:string)=>base+(key?'/'+encodeURIComponent(key):'')+(action?'/'+action:'')+'?countryCode='+encodeURIComponent(country);
export async function fetchSuiteList(country:string){
 const value=await request(url(country));
 if(!object(value)||value.countryCode!==country||!Array.isArray(value.items))throw invalid();
 return {countryCode:country,items:value.items.map(v=>state(v,country))};
}
export async function fetchSuiteState(country:string,key:string,projectType?:EconomicProjectType){return state(await request(url(country,key)+(projectType?'&projectType='+encodeURIComponent(projectType):'')),country,key);}
export async function saveSuiteDraft(current:SuiteState,draft:SuiteDraft){return state(await request(url(current.countryCode,current.presetKey),'PUT',{expectedRevision:current.revision,draft:countrySuiteDraft(draft)}),current.countryCode,current.presetKey);}
export async function validateSuite(current:SuiteState){
 const value=await request(url(current.countryCode,current.presetKey,'validate'),'POST',{expectedRevision:current.revision});
 if(!object(value)||typeof value.validationFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(value.validationFingerprint)||!Array.isArray(value.issues))throw invalid();
 return value as unknown as {validationFingerprint:string;issues:{model:string|null;field:string;reason:string}[];owners:unknown};
}
export async function publishSuite(current:SuiteState,fingerprint:string){return state(await request(url(current.countryCode,current.presetKey,'publish'),'POST',{expectedRevision:current.revision,validationFingerprint:fingerprint}),current.countryCode,current.presetKey);}
export async function stopSuite(current:SuiteState){return state(await request(url(current.countryCode,current.presetKey,'stop'),'POST',{expectedRevision:current.revision}),current.countryCode,current.presetKey);}
export async function removeSuite(current:SuiteState){
 const value=await request(url(current.countryCode,current.presetKey,'remove'),'POST',{expectedRevision:current.revision,expectedReleaseId:current.current?.profile.releaseId??current.legacyProfile?.releaseId??null});
 if(!object(value)||value.presetKey!==current.presetKey||typeof value.removedAt!=='string'||!Number.isSafeInteger(value.revision))throw invalid();
 return value;
}
export function suiteDraft(current:SuiteState,kind:EconomicProjectType):SuiteDraft{
 const pair=current.draft??current.current,profile=pair?.profile.configuration??current.legacyProfile?.configuration;
 if(!profile)throw Error('请先填写公共参数和来源。');
 return {contractVersion:'1.0.0',projectType:pair?.payload.projectType??kind,profile:{...copySuiteValue(profile),projectTypes:[pair?.payload.projectType??kind]},
  models:Object.fromEntries(suiteModels.map(m=>[m,{sourceRevision:pair?.payload.models[m].owner.revision??current.owners?.[m].owner.revision??0,changes:copySuiteValue(pair?.payload.models[m].changes??{})}])) as SuiteDraft['models'],
  commonFinance:copySuiteValue(pair?.payload.commonFinance??{enabled:false,values:{}})};
}
export function mergeSuiteDefaults(base:Record<string,unknown>,changes:Record<string,unknown>):Record<string,unknown>{
 const out=copySuiteValue(base);for(const [key,v] of Object.entries(changes))out[key]=object(v)?mergeSuiteDefaults(object(out[key])?out[key]:{},v):copySuiteValue(v);return out;
}

export function countrySuiteDraft(draft:SuiteDraft):SuiteDraft{const out=copySuiteValue(draft);out.contractVersion='2.0.0';out.financialPolicy={...countryFinancialPolicy};for(const binding of Object.values(out.models)){const profiles=binding.changes.economicProfiles as Record<string,any>|null|undefined;for(const p of Object.values(profiles??{}))if(p?.taxParameters)delete p.taxParameters.tiers;}for(const k of Object.keys(out.commonFinance.values))if(k.startsWith('taxes.tiers.'))delete out.commonFinance.values[k];return out;}
