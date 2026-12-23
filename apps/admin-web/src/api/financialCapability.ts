import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../contracts/financial-capability/v1/schema.json';
export const financialCategory='FINANCIAL_CALCULATION_PLUGIN' as const;
export const financialKey='COUNTRY_FINANCE_DEFAULT' as const;
export type TaxTier='LOW'|'MIDDLE'|'HIGH';
export type TaxRate='vatRatio'|'localEducationRatio'|'cityConstructionRatio'|'educationRatio'|'propertyRatio'|'landUseRatio'|'incomeTaxRatio';
export interface FinancialConfiguration{category:typeof financialCategory;countryCode:string;presetKey:typeof financialKey;name:string;projectTypes:string[];contractVersion:'1.0.0';methodVersion:'MODEL_FINANCIAL_STATEMENTS_V1';sourceRefs:unknown[];parameters:{pluginCode:typeof financialKey;taxMethodVersion:'CN_FIRST_YEAR_PROFIT_TIERS_V1'|null;tiers:Record<TaxTier,Record<TaxRate,string|null>>}}
export interface FinancialRelease{objectId:string;releaseId:string;version:number;countryCode:string;category:typeof financialCategory;presetKey:typeof financialKey;status:'PUBLISHED'|'INACTIVE'|'DRAFT';configuration:FinancialConfiguration;contentSha256:string;updatedBy:string;publishedBy?:string}
export interface FinancialCurrent{countryCode:string;category:typeof financialCategory;revision:number;status:'PUBLISHED'|'MISSING'|'STOPPED'|'REMOVED';items:FinancialRelease[]}
export async function currentFinancialCapability(country:string):Promise<FinancialCurrent>{if(!/^[A-Z]{2}$/.test(country))throw Error('请选择国家/地区。');const r=await catalogFetch('/api/v2/system/financial-capability?countryCode='+country);if(!r.ok)throw Error('财务规则暂不可读取。');const v=await r.json();if(v.countryCode!==country||v.category!==financialCategory||!Array.isArray(v.items)||v.items.some((r:FinancialRelease)=>!valid(r.configuration)||r.countryCode!==country))throw Error('财务规则不兼容。');return v;}
import {catalogFetch} from '../lib/acceptanceSession';
export interface FinancialState{countryCode:string;category:typeof financialCategory;presetKey:typeof financialKey;objectId:string|null;revision:number;status:'MISSING'|'DRAFT'|'PUBLISHED'|'STOPPED'|'REMOVED';draft:FinancialRelease|null;current:FinancialRelease|null;template?:FinancialConfiguration|null;removedAt?:string}
const valid=new Ajv2020({strict:true,allErrors:true,formats:{uuid:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i}}).compile({...schema,$ref:'#/$defs/Configuration'});
export function financialApi(country:string){
 if(!/^[A-Z]{2}$/.test(country))throw Error('请选择国家/地区。');
 const root='/api/v2/admin/system/financial-capabilities',query='?countryCode='+country,path=root+'/'+financialKey;
 async function call(url:string,method='GET',body?:unknown){const r=await catalogFetch(url+query,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});if(!r.ok){const conflict=r.status===409;throw Error(conflict?'其他人刚刚改过，请重新读取。':r.status===403?'当前账号无维护权限。':r.status===422?'请核对参数和来源后重试。':'读取或保存未完成，请稍后重试。');}return r.json();}
 function state(v:FinancialState):FinancialState{if(!v||v.countryCode!==country||v.category!==financialCategory||v.presetKey!==financialKey||!Number.isSafeInteger(v.revision)||v.revision<0||!['MISSING','DRAFT','PUBLISHED','STOPPED','REMOVED'].includes(v.status))throw Error('能力包状态不一致。');for(const row of [v.draft,v.current])if(row&&(!valid(row.configuration)||row.countryCode!==country||row.presetKey!==financialKey))throw Error('能力包内容不兼容。');if(v.template&&!valid(v.template))throw Error('新建内容不可读取。');return structuredClone(v);}
 return {async list(){const v=await call(root);if(!v||!Array.isArray(v.items))throw Error('能力包列表不可读取。');return v.items.map(state) as FinancialState[];},async read(){return state(await call(path));},
  async save(expectedRevision:number,configuration:FinancialConfiguration){if(!valid(configuration)||configuration.countryCode!==country)throw Error('请核对税率和来源。');return state(await call(path,'PUT',{expectedRevision,configuration}));},
  async validate(expectedRevision:number){const r=await call(path+'/validate','POST',{expectedRevision});if(r.revision!==expectedRevision||!/^[a-f0-9]{64}$/.test(r.validationFingerprint))throw Error('内容刚刚有变化，请重新核对。');return r.validationFingerprint as string;},
  async publish(expectedRevision:number,validationFingerprint:string){return state(await call(path+'/publish','POST',{expectedRevision,validationFingerprint}));},
  async stop(expectedRevision:number,expectedReleaseId:string|null){return state(await call(path+'/stop','POST',{expectedRevision,expectedReleaseId}));},
  async remove(expectedRevision:number,expectedReleaseId:string|null){return state(await call(path+'/remove','POST',{expectedRevision,expectedReleaseId}));},
  async history(releaseId:string){if(!/^[a-f0-9-]{36}$/.test(releaseId))throw Error('历史记录无效。');const r=await catalogFetch('/api/v2/system/financial-capability/releases/'+releaseId+query);if(!r.ok)throw Error('历史记录暂不可读取。');const v=await r.json();if(!valid(v.configuration)||v.releaseId!==releaseId||v.countryCode!==country)throw Error('历史记录不一致。');return v as FinancialRelease;}
 };
}
