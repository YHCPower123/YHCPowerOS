import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../contracts/optimization-analysis/v1/schema.json';
type ModelCode='PV'|'WIND'|'STORAGE'|'CHARGING'|'DIESEL';
export const optimizationCategory='OPTIMIZATION_ANALYSIS_PLUGIN' as const;
export const optimizationKey='OPTIMIZATION_SENSITIVITY' as const;
export interface OptimizationConfiguration{category:'OPTIMIZATION_ANALYSIS_PLUGIN';countryCode:string;presetKey:'OPTIMIZATION_SENSITIVITY';name:string;projectTypes:string[];contractVersion:'1.0.0';methodVersion:'OPTIMIZATION_MEMORY_V1';sourceRefs:unknown[];parameters:{pluginCode:'OPTIMIZATION_SENSITIVITY';defaultStepPercent:string;stepsEachSide:3;defaultMetric:'IRR';supportedModels:ModelCode[];notes:string}}
export interface OptimizationRelease{objectId:string;releaseId:string;version:number;countryCode:string;category:'OPTIMIZATION_ANALYSIS_PLUGIN';presetKey:'OPTIMIZATION_SENSITIVITY';status:'PUBLISHED'|'INACTIVE'|'DRAFT';configuration:OptimizationConfiguration;contentSha256:string;updatedBy:string;publishedBy?:string}
export interface OptimizationCurrent{countryCode:string;category:'OPTIMIZATION_ANALYSIS_PLUGIN';revision:number;status:'PUBLISHED'|'MISSING'|'STOPPED'|'REMOVED';items:OptimizationRelease[]}
import {catalogFetch} from '../lib/acceptanceSession';
export interface OptimizationState{countryCode:string;category:typeof optimizationCategory;presetKey:typeof optimizationKey;objectId:string|null;revision:number;status:'MISSING'|'DRAFT'|'PUBLISHED'|'STOPPED'|'REMOVED';draft:OptimizationRelease|null;current:OptimizationRelease|null;template?:OptimizationConfiguration|null;removedAt?:string}
const valid=new Ajv2020({strict:true,allErrors:true,formats:{uuid:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i}}).compile({...schema,$ref:'#/$defs/Configuration'});
export function optimizationApi(country:string){
 if(!/^[A-Z]{2}$/.test(country))throw Error('请选择国家/地区。');
 const root='/api/v2/admin/system/optimization-plugins',query='?countryCode='+country,path=root+'/'+optimizationKey;
 async function call(url:string,method='GET',body?:unknown){const r=await catalogFetch(url+query,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});if(!r.ok){const conflict=r.status===409;throw Error(conflict?'其他人刚刚改过，请重新读取。':r.status===403?'当前账号无维护权限。':r.status===422?'请核对参数和来源后重试。':'读取或保存未完成，请稍后重试。');}return r.json();}
 function state(v:OptimizationState):OptimizationState{if(!v||v.countryCode!==country||v.category!==optimizationCategory||v.presetKey!==optimizationKey||!Number.isSafeInteger(v.revision)||v.revision<0||!['MISSING','DRAFT','PUBLISHED','STOPPED','REMOVED'].includes(v.status))throw Error('能力包状态不一致。');for(const row of [v.draft,v.current])if(row&&(!valid(row.configuration)||row.countryCode!==country||row.presetKey!==optimizationKey))throw Error('能力包内容不兼容。');if(v.template&&!valid(v.template))throw Error('新建内容不可读取。');return structuredClone(v);}
 return {async list(){const v=await call(root);if(!v||!Array.isArray(v.items))throw Error('能力包列表不可读取。');return v.items.map(state) as OptimizationState[];},async read(){return state(await call(path));},
  async save(expectedRevision:number,configuration:OptimizationConfiguration){if(!valid(configuration)||configuration.countryCode!==country)throw Error('请核对参数和来源。');return state(await call(path,'PUT',{expectedRevision,configuration}));},
  async validate(expectedRevision:number){const r=await call(path+'/validate','POST',{expectedRevision});if(r.revision!==expectedRevision||!/^[a-f0-9]{64}$/.test(r.validationFingerprint))throw Error('内容刚刚有变化，请重新核对。');return r.validationFingerprint as string;},
  async publish(expectedRevision:number,validationFingerprint:string){return state(await call(path+'/publish','POST',{expectedRevision,validationFingerprint}));},
  async stop(expectedRevision:number,expectedReleaseId:string|null){return state(await call(path+'/stop','POST',{expectedRevision,expectedReleaseId}));},
  async remove(expectedRevision:number,expectedReleaseId:string|null){return state(await call(path+'/remove','POST',{expectedRevision,expectedReleaseId}));},
  async history(releaseId:string){if(!/^[a-f0-9-]{36}$/.test(releaseId))throw Error('历史记录无效。');const r=await catalogFetch('/api/v2/system/optimization-plugin/releases/'+releaseId+query);if(!r.ok)throw Error('历史记录暂不可读取。');const v=await r.json();if(!valid(v.configuration)||v.releaseId!==releaseId||v.countryCode!==country)throw Error('历史记录不一致。');return v as OptimizationRelease;}
 };
}
