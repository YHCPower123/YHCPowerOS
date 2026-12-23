import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../../contracts/optimization-analysis/v1/schema.json';
import {sha256Data} from './projectWorkflow';
import type {ModelCode} from './couplingTypes';
export interface OptimizationConfiguration{category:'OPTIMIZATION_ANALYSIS_PLUGIN';countryCode:string;presetKey:'OPTIMIZATION_SENSITIVITY';name:string;projectTypes:string[];contractVersion:'1.0.0';methodVersion:'OPTIMIZATION_MEMORY_V1';sourceRefs:unknown[];parameters:{pluginCode:'OPTIMIZATION_SENSITIVITY';defaultStepPercent:string;stepsEachSide:3;defaultMetric:'IRR';supportedModels:ModelCode[];notes:string}}
export interface OptimizationRelease{objectId:string;releaseId:string;version:number;countryCode:string;category:'OPTIMIZATION_ANALYSIS_PLUGIN';presetKey:'OPTIMIZATION_SENSITIVITY';status:'PUBLISHED';configuration:OptimizationConfiguration;contentSha256:string;updatedBy:string;publishedBy?:string}
export interface OptimizationCurrent{countryCode:string;category:'OPTIMIZATION_ANALYSIS_PLUGIN';revision:number;status:'PUBLISHED'|'MISSING'|'STOPPED'|'REMOVED';items:OptimizationRelease[]}
export interface OptimizationPluginPort{current(country:string,refresh?:boolean):Promise<OptimizationCurrent>}
const valid=new Ajv2020({strict:true,formats:{uuid:/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i}}).compile(schema);
export async function parseOptimizationCurrent(raw:unknown,country:string):Promise<OptimizationCurrent>{
 const v=raw as OptimizationCurrent,bad=()=>{throw Error('寻优分析需要更新，请点导航栏的更新按钮。');};
 if(!v||Object.keys(v).sort().join()!=='category,countryCode,items,revision,status'||v.countryCode!==country||v.category!=='OPTIMIZATION_ANALYSIS_PLUGIN'||!Number.isSafeInteger(v.revision)||v.revision<0||!['PUBLISHED','MISSING','STOPPED','REMOVED'].includes(v.status)||!Array.isArray(v.items)||v.items.length!==(v.status==='PUBLISHED'?1:0))return bad();
 for(const r of v.items){const c=r.configuration,keys=['objectId','releaseId','version','countryCode','category','presetKey','status','configuration','contentSha256','updatedBy','publishedBy'];if(Object.keys(r).some(k=>!keys.includes(k))||!valid(c)||c.countryCode!==country||r.countryCode!==country||r.category!==v.category||r.presetKey!==c.presetKey||r.status!=='PUBLISHED'||!Number.isSafeInteger(r.version)||r.version<1||['objectId','releaseId','updatedBy',...(r.publishedBy?['publishedBy']:[])].some(k=>!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(String((r as any)[k])))||!c.sourceRefs.length||new Set(c.projectTypes).size!==3||new Set(c.parameters.supportedModels).size!==c.parameters.supportedModels.length||Number(c.parameters.defaultStepPercent)<=0||Number(c.parameters.defaultStepPercent)>33.3333||await sha256Data(c as unknown as Record<string,unknown>)!==r.contentSha256)return bad();}
 return structuredClone(v);
}
