import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../../contracts/coupled-parameter-suite/v1/schema.json';
import schemaV2 from '../../../../../contracts/coupled-parameter-suite/v2/schema.json';
import {copyFormal,parsePresetRelease,type PresetRelease,type ProjectType} from './simulationPresets';
import {parseSimulationPreviewDefaults,type SimulationPreviewDefaults} from './simulationPreviewDefaults';
import {sha256Data} from './projectWorkflow';
import type {CommonFinancialInput,ModelCode} from './couplingTypes';
export type SuiteStatus='PUBLISHED'|'MISSING'|'STOPPED'|'REMOVED'|'LEGACY_ONLY'|'UNAVAILABLE';
export interface SuiteBinding{
 availability:'AVAILABLE'|'MISSING';owner:{modelCode:ModelCode;revision:number;sha256:string};
 source:SimulationPreviewDefaults;changes:Record<string,unknown>;
}
export interface CoupledParameterSuite{
 profile:PresetRelease;suiteSha256:string;
 payload:{contractVersion:'1.0.0'|'2.0.0';financialPolicy?:{mode:'COUNTRY_CURRENT';category:'FINANCIAL_CALCULATION_PLUGIN';presetKey:'COUNTRY_FINANCE_DEFAULT'};countryCode:string;projectType:ProjectType;
  profileReference:{objectId:string;releaseId:string;version:number;contentSha256:string};
  models:Record<ModelCode,SuiteBinding>;commonFinance:CommonFinancialInput;sourceRefs:unknown[]};
}
export interface CoupledSuiteCurrent{contractVersion:'1.0.0';countryCode:string;projectType:ProjectType;revision:number;status:Exclude<SuiteStatus,'UNAVAILABLE'>;suite:CoupledParameterSuite|null}
export interface CoupledParameterSuitePort{
 current(countryCode:string,projectType:ProjectType,refresh?:boolean):Promise<CoupledSuiteCurrent>;
 history(countryCode:string,projectType:ProjectType,releaseId:string):Promise<CoupledParameterSuite>;
}
export const suiteModels:ModelCode[]=['WIND','PV','DIESEL','STORAGE','CHARGING'];
const validate=new Ajv2020({strict:true,allErrors:true}).compile(schema);
const validateV2=new Ajv2020({strict:true,allErrors:true}).compile(schemaV2);
const bad=():never=>{throw Error('COUPLED_PARAMETER_SUITE_INVALID');};
function closed(v:unknown,keys:string[]):Record<string,unknown>{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join('|')!==[...keys].sort().join('|'))return bad();
 return v as Record<string,unknown>;
}
export function mergeSuiteValues(base:Record<string,unknown>,patch:Record<string,unknown>):Record<string,unknown>{
 const out=copyFormal(base);
 for(const [key,value] of Object.entries(patch)){
  if(['__proto__','constructor','prototype'].includes(key))bad();
  out[key]=value!==null&&typeof value==='object'&&!Array.isArray(value)
   ?mergeSuiteValues(out[key]&&typeof out[key]==='object'&&!Array.isArray(out[key])?out[key] as Record<string,unknown>:{},value as Record<string,unknown>):copyFormal(value);
 }
 return out;
}
export async function parseCoupledParameterSuite(value:unknown,scope:{countryCode:string;projectType:ProjectType}):Promise<CoupledParameterSuite>{
 const root=closed(value,['profile','payload','suiteSha256']);
 if(new TextEncoder().encode(JSON.stringify(root.payload)).length>1048576||!((root.payload as any)?.contractVersion==='2.0.0'?validateV2:validate)(root.payload))return bad();
 const payload=root.payload as CoupledParameterSuite['payload'];
 if(payload.countryCode!==scope.countryCode||payload.projectType!==scope.projectType)return bad();
 const profile=parsePresetRelease(root.profile,{...scope,category:'COUPLED_SIMULATION_PROFILE'},true);
 if(profile.configuration.projectTypes.length!==1)return bad();
 for(const key of ['objectId','releaseId','version','contentSha256'] as const)if(profile[key]!==payload.profileReference[key])return bad();
 if(JSON.stringify(profile.configuration.sourceRefs)!==JSON.stringify(payload.sourceRefs))return bad();
 if(root.suiteSha256!==await sha256Data(payload as unknown as Record<string,unknown>))return bad();
 for(const model of suiteModels){
  const binding=payload.models[model],source=binding.source;
  if(binding.owner.modelCode!==model||source.modelCode!==model||binding.owner.revision!==source.revision
   ||binding.availability!==(source.revision>0?'AVAILABLE':'MISSING')
   ||binding.owner.sha256!==await sha256Data(source as unknown as Record<string,unknown>))return bad();
  for(const defaults of [source.defaults,binding.changes])for(const field of ['economicProfiles','formalProfiles']){
   const values=defaults[field];if(values!==null&&values!==undefined&&Object.keys(values as object).some(k=>k!==scope.projectType))return bad();
  }
  if(binding.availability==='AVAILABLE'){
   parseSimulationPreviewDefaults(source,model);
   parseSimulationPreviewDefaults({...source,defaults:mergeSuiteValues(source.defaults,binding.changes)},model);
  }
 }
 return copyFormal({profile,payload,suiteSha256:root.suiteSha256}) as CoupledParameterSuite;
}
export function resolveCoupledDefaults(suite:CoupledParameterSuite,model:ModelCode):SimulationPreviewDefaults|null{
 const binding=suite.payload.models[model];if(binding.availability!=='AVAILABLE')return null;
 return parseSimulationPreviewDefaults({...binding.source,defaults:mergeSuiteValues(binding.source.defaults,binding.changes)},model);
}
/** True for the very record the suite was published with, and for one that was saved after it. */
export async function suiteAcceptsSource(suite:CoupledParameterSuite,model:ModelCode,source:SimulationPreviewDefaults|null|undefined):Promise<boolean>{
 if(!source)return false;
 const {owner,source:published}=suite.payload.models[model],project=suite.payload.projectType;
 const steps=[source.revision-owner.revision,(source.threshold?.revision??0)-(published.threshold?.revision??0)];
 if(steps.some(step=>step<0))return false;
 if(steps.some(step=>step>0))return true;
 const scoped=copyFormal(source);
 for(const field of ['economicProfiles','formalProfiles']){
  const profiles=scoped.defaults[field] as Record<string,unknown>|null|undefined;
  if(profiles&&typeof profiles==='object')scoped.defaults[field]=Object.hasOwn(profiles,project)?{[project]:profiles[project]}:{};
 }
 return await sha256Data(scoped as unknown as Record<string,unknown>)===owner.sha256;
}
export async function parseCoupledSuiteCurrent(value:unknown,scope:{countryCode:string;projectType:ProjectType}):Promise<CoupledSuiteCurrent>{
 const v=closed(value,['contractVersion','countryCode','projectType','revision','status','suite']);
 if(v.contractVersion!=='1.0.0'||v.countryCode!==scope.countryCode||v.projectType!==scope.projectType||!Number.isSafeInteger(v.revision)||Number(v.revision)<0
  ||!['PUBLISHED','MISSING','STOPPED','REMOVED','LEGACY_ONLY'].includes(String(v.status))||(v.status==='PUBLISHED')!==(v.suite!==null))return bad();
 const suite=v.suite===null?null:await parseCoupledParameterSuite(v.suite,scope);
 return {...v,suite} as unknown as CoupledSuiteCurrent;
}
export function suiteAvailabilityMessage(status:SuiteStatus):string{
 return {PUBLISHED:'本分类测算参数已读取。',MISSING:'本分类尚未发布测算参数，请联系客服。',STOPPED:'本分类测算参数已停用，请联系客服。',REMOVED:'本分类测算参数已从当前列表移除，旧项目资料仍保留。',LEGACY_ONLY:'当前仅有旧公共参数，尚未发布本分类测算参数。',UNAVAILABLE:'测算参数读取未完成，请检查连接后重试。'}[status];
}
