import type {ProductInvoke} from './productBridge';
export interface PvGenerationParameters {
  systemEfficiencyRatio:string;firstYearLidRatio:string;dcAcRatio:string;balancedTiltDeg:string;roofTiltDeg:string;
}
export interface PublishedSceneMethods {
  countryCode:string;sceneId:string;revision:number;configurationVersion:string;
  configuration:{methods:Array<{methodId:'PV_AREA';parameters:{areaUtilizationRatio:string;projectionFactor:string}}>;
    pvGeneration?:PvGenerationParameters;pvTier?:{totalEfficiencyRatio:string}};
}
export interface SceneMethodsPort {read(sceneId:string):Promise<PublishedSceneMethods|null>}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function invalid():never{throw new Error('SCENE_METHODS_RESPONSE_INVALID');}
function decimal(value:unknown,max:number|null,allowZero:boolean):boolean {
  if(typeof value!=='string'||!/^\d{1,30}(?:\.\d{1,12})?$/.test(value))return false;
  const [whole,fraction='']=value.split('.');
  const coefficient=BigInt(whole!+fraction),scale=10n**BigInt(fraction.length);
  return (allowZero||coefficient>0n)&&(max===null||coefficient<=BigInt(max)*scale);
}
export function parsePublishedSceneMethods(value:unknown,country:string,sceneId:string):PublishedSceneMethods|null {
  if(value===null)return null;
  if(!object(value)||Object.keys(value).length!==5||value.countryCode!==country||value.sceneId!==sceneId||
    !Number.isSafeInteger(value.revision)||Number(value.revision)<1||
    typeof value.configurationVersion!=='string'||!value.configurationVersion.trim()||value.configurationVersion.length>160||
    !object(value.configuration)||Object.keys(value.configuration).some(key=>!['methods','pvGeneration','pvTier'].includes(key))||
    !Array.isArray(value.configuration.methods)||
    value.configuration.methods.length>1)invalid();
  const configuration=value.configuration;
  if('pvTier' in configuration){
    const p=configuration.pvTier;
    if(!object(p)||Object.keys(p).length!==1||!decimal(p.totalEfficiencyRatio,1,false))invalid();
  }
  if('pvGeneration' in configuration){
    const p=configuration.pvGeneration;
    if(!object(p)||Object.keys(p).length!==5||!decimal(p.systemEfficiencyRatio,1,false)||
      !decimal(p.firstYearLidRatio,1,true)||!decimal(p.dcAcRatio,null,false)||
      !decimal(p.balancedTiltDeg,180,true)||!decimal(p.roofTiltDeg,180,true))invalid();
  }
  for(const method of configuration.methods as unknown[]){
    if(!object(method)||Object.keys(method).length!==2||method.methodId!=='PV_AREA'||!object(method.parameters)||
      Object.keys(method.parameters).length!==2||typeof method.parameters.areaUtilizationRatio!=='string'||
      typeof method.parameters.projectionFactor!=='string')invalid();
  }
  return JSON.parse(JSON.stringify(value)) as PublishedSceneMethods;
}
export function createSceneMethodsPort(invoke:ProductInvoke,countryCode:string):SceneMethodsPort {
  if(!['CN','VN'].includes(countryCode))throw new Error('PRODUCT_COUNTRY_REQUIRED');
  const epoch=invoke<{epoch:number}>('product_account_status').then(value=>value.epoch);
  return {async read(sceneId){
    if(!sceneId.trim()||sceneId.length>160)throw new Error('SCENE_METHODS_INPUT_INVALID');
    // Native owns installed/missing/authorization checks. Failure must propagate:
    // absence means no published method in an installed cache, not unsupported API.
    const value=await invoke<unknown>('read_scene_methods',{countryCode,accountEpoch:await epoch,sceneId});
    return parsePublishedSceneMethods(value,countryCode,sceneId);
  }};
}
