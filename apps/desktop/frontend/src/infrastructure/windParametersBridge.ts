import type {ProductInvoke} from './productBridge';
interface Source {sourceRef:string;sourceSha256:string}
export interface WindRegional extends Source {kind:'REGIONAL';regionObjectId:string;regionCode:string;regionLevel:'PROVINCE'|'CITY'|'COUNTY';sourceCoefficient:string;calculationCoefficient:string;referenceRegionName?:string;referenceHours?:string;referenceStatisticsYear?:number;referencePrecision?:string;referenceHoursRange?:string;referenceRangeSource?:string}
interface ProductBinding extends Source {productId:string;productConfigurationCode:string;productConfigurationVersion:string}
export interface WindProfile extends ProductBinding {kind:'PROFILE';profileVersion:string;hubHeightM:string;hubHeightStatus:'EXACT'|'APPROXIMATE_SOURCE_HEIGHT';terrainCode:string;influenceFactor:string;provincesPassed:number;provincesTotal:number;maxAbsRelativeError:string}
export interface WindCurve extends ProductBinding {kind:'CURVE';curveVersion:string;ratedPowerKw:string;cutInMS:string;ratedMS:string;cutOutMS:string;evidenceGrade:string;generationMethod:string;points:{windSpeedMS:string;powerKw:string}[]}
export interface WindParameterRecord {countryCode:string;parameterId:string;status:'PUBLISHED';revision:number;configurationVersion:string;contentSha256:string;configuration:WindRegional|WindProfile|WindCurve}
export interface WindParameters {countryCode:string;windRevision:number;items:WindParameterRecord[]}
export interface WindParametersPort {read(productId:string,regionObjectIds:string[],refresh?:boolean):Promise<WindParameters>}
function invalid():never{throw Error('WIND_PARAMETERS_RESPONSE_INVALID');}
function object(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
function exact(v:unknown,keys:string[]):v is Record<string,unknown>{return object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));}
function text(v:unknown,max=160):v is string{return typeof v==='string'&&v.length>0&&v.length<=max&&v===v.trim()&&!/[\u0000-\u001f\u007f]/.test(v);}
function quantity(v:unknown):v is string{return typeof v==='string'&&/^(0|[1-9]\d{0,29})(\.\d{1,24})?$/.test(v);}
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const source=['kind','sourceRef','sourceSha256'],binding=['productId','productConfigurationCode','productConfigurationVersion'];
export function parseWindParameters(value:unknown,country:string,product:string,regions:string[]):WindParameters{
 if(!exact(value,['countryCode','windRevision','items'])||value.countryCode!==country||!Number.isSafeInteger(value.windRevision)||Number(value.windRevision)<0||!Array.isArray(value.items)||value.items.length>10000)invalid();
 const seen=new Set<string>();
 for(const row of value.items){
  if(!exact(row,['countryCode','parameterId','status','revision','configurationVersion','contentSha256','configuration'])
   ||row.countryCode!==country||row.status!=='PUBLISHED'||!text(row.parameterId,120)||! /^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(row.parameterId)
   ||seen.has(row.parameterId)||!Number.isSafeInteger(row.revision)||Number(row.revision)<1||!uuid(row.configurationVersion)||!hash(row.contentSha256)||!object(row.configuration))invalid();
  seen.add(row.parameterId);const c=row.configuration;
  if(!text(c.sourceRef,1000)||!hash(c.sourceSha256))invalid();
  if(c.kind==='REGIONAL'){
   const referenceKeys=['referenceRegionName','referenceHours','referenceStatisticsYear','referencePrecision'];
   const hasReference=referenceKeys.some(k=>Object.hasOwn(c,k));
   const rangeKeys=['referenceHoursRange','referenceRangeSource'],hasRange=rangeKeys.some(k=>Object.hasOwn(c,k));
   if(hasRange&&(!hasReference||!text(c.referenceHoursRange,200)||!text(c.referenceRangeSource,1000)))invalid();
   const validHours=quantity(c.referenceHours)&&/[1-9]/.test(c.referenceHours as string)&&(()=>{const [whole,fraction='']=(c.referenceHours as string).split('.');return BigInt(whole!)<8760n||(BigInt(whole!)===8760n&&!/[1-9]/.test(fraction));})();
   if(hasReference&&(!text(c.referenceRegionName,100)||!validHours
    ||!Number.isInteger(c.referenceStatisticsYear)||Number(c.referenceStatisticsYear)<1||Number(c.referenceStatisticsYear)>9999||!text(c.referencePrecision,200)))invalid();
   if(!exact(c,[...source,'regionObjectId','regionCode','regionLevel','sourceCoefficient','calculationCoefficient',...(hasReference?referenceKeys:[]),...(hasRange?rangeKeys:[])])||!uuid(c.regionObjectId)||!regions.includes(c.regionObjectId as string)
    ||!text(c.regionCode,32)||!['PROVINCE','CITY','COUNTY'].includes(c.regionLevel as string)||typeof c.sourceCoefficient!=='string'||!/^(0|[1-9]\d?)\.\d{6}$/.test(c.sourceCoefficient))invalid();
   const [whole,fraction]=c.sourceCoefficient.split('.'),n=BigInt(whole!)*10000n+BigInt(fraction!.slice(0,4))+(Number(fraction!.slice(4))>=50?1n:0n);
   if(c.calculationCoefficient!==`${n/10000n}.${String(n%10000n).padStart(4,'0')}`)invalid();
  }else{
   if(c.productId!==product||!text(c.productConfigurationCode,100)||!text(c.productConfigurationVersion))invalid();
   if(c.kind==='PROFILE'){
    if(!exact(c,[...source,...binding,'profileVersion','hubHeightM','hubHeightStatus','terrainCode','influenceFactor','provincesPassed','provincesTotal','maxAbsRelativeError'])
     ||!text(c.profileVersion,100)||!quantity(c.hubHeightM)||Number(c.hubHeightM)<=0||!['EXACT','APPROXIMATE_SOURCE_HEIGHT'].includes(c.hubHeightStatus as string)
     ||!['DISTRIBUTED_COMPOSITE_TERRAIN','CENTRALIZED_COMPOSITE_TERRAIN'].includes(c.terrainCode as string)
     ||typeof c.influenceFactor!=='string'||!/^(0|[1-9]\d?)\.\d{4}$/.test(c.influenceFactor)||Number(c.influenceFactor)<=0
     ||!Number.isSafeInteger(c.provincesPassed)||!Number.isSafeInteger(c.provincesTotal)||Number(c.provincesPassed)<0||Number(c.provincesPassed)>Number(c.provincesTotal)||Number(c.provincesTotal)<=0||!quantity(c.maxAbsRelativeError))invalid();
   }else if(c.kind==='CURVE'){
    if(!exact(c,[...source,...binding,'curveVersion','ratedPowerKw','cutInMS','ratedMS','cutOutMS','evidenceGrade','generationMethod','points'])
     ||!text(c.curveVersion,100)||!text(c.generationMethod,200)||!['A','B','C','D'].includes(c.evidenceGrade as string)
     ||['ratedPowerKw','cutInMS','ratedMS','cutOutMS'].some(k=>!quantity(c[k]))||!Array.isArray(c.points)||c.points.length<2||c.points.length>10000
     ||c.points.some(p=>!exact(p,['windSpeedMS','powerKw'])||!quantity(p.windSpeedMS)||!quantity(p.powerKw)))invalid();
   }else invalid();
  }
 }
 return structuredClone(value) as unknown as WindParameters;
}
export function createWindParametersPort(invoke:ProductInvoke,countryCode:string):WindParametersPort{
 if(!['CN','VN'].includes(countryCode))throw Error('WIND_COUNTRY_REQUIRED');
 const epoch=invoke<{epoch:number}>('product_account_status').then(v=>{if(!Number.isSafeInteger(v.epoch)||v.epoch<0)throw Error('ACCOUNT_RESPONSE_INVALID');return v.epoch;});
 return {async read(productId,regionObjectIds,refresh=false){
  if(!text(productId)||regionObjectIds.length>3||new Set(regionObjectIds).size!==regionObjectIds.length||regionObjectIds.some(id=>!uuid(id)))throw Error('WIND_PARAMETER_INPUT_INVALID');
  return parseWindParameters(await invoke('read_wind_parameters',{accountEpoch:await epoch,countryCode,productId,regionObjectIds,...(refresh?{refresh:true}:{})}),countryCode,productId,regionObjectIds);
 }};
}
