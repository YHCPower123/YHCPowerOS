import {copyFormal,type FormalSimulationPort,type ProjectType} from './simulationPresets';
import {readSceneWeatherField,readSceneWindEquipment,type WindLocation,type ScenePeriod} from './scenePreviewWorkflow';
import type {WeatherResourcePort,WeatherResourceReference} from './weatherResourceWorkflow';
import type {WindParameters,WindProfile,WindRegional} from '../infrastructure/windParametersBridge';
import type {ProductRecord} from './productCatalog';
import type {SimulationPreviewDefaults} from './simulationPreviewDefaults';
import type {PreviewResult} from './loadConfigurations';
import type {PvBandClassification,PvHistoricalSpotClassification} from './pvGenerationClassification';
import type {FormalPvProjectionResult} from './formalPvWorkflow';
import {storageDeviceQuantity} from './formalStorageWorkflow';
import {Exact} from './economicDecimal';
export {adjustStorageCapacity as adjustWindCapacity} from './formalStorageWorkflow';
export function windDisplayDecimal(value:string|number|Exact|null|undefined):string{
 if(value===null||value===undefined||value==='')return '';
 try{const [whole,tail='']=(value instanceof Exact?value:Exact.of(String(value))).text(2).split('.');return whole+'.'+tail.padEnd(2,'0');}catch{return String(value);}
}
export function windDeviceQuantity(capacity:string,rated:string){
 return {...storageDeviceQuantity(capacity,rated),display:windDisplayDecimal(Exact.of(capacity).div(rated))};
}
export interface WindLifecycle{operatingYears:number;annualDegradationRatio:string;confidenceRatio:string}
export type WindSiteOverrides=Partial<Pick<ReturnType<typeof readSceneWindEquipment>,'hubHeightM'|'regionalCoefficient'>>;
export function windRegionalReference(parameters:WindParameters|null,location:WindLocation):WindRegional|null{
 for(const [key,level] of [['countyObjectId','COUNTY'],['cityObjectId','CITY'],['provinceObjectId','PROVINCE']] as const){
  const id=location[key];if(!id)continue;
  const rows=parameters?.items.filter(r=>r.configuration.kind==='REGIONAL'&&r.configuration.regionObjectId===id&&r.configuration.regionLevel===level)??[];
  if(rows.length>1)throw Error('WIND_REGIONAL_PARAMETER_AMBIGUOUS');
  if(rows.length)return rows[0]!.configuration as WindRegional;
 }return null;
}
export interface WindFormalRequest{
 contractVersion:'1.0.0';requestId:string;context:{scope:'TOOL';countryCode:string;projectType:ProjectType;sessionId:string};
 period:ScenePeriod;timestamps:string[];capacityKw:string;
 wind:{values:number[];missingFlags:boolean[]};equipment:ReturnType<typeof readSceneWindEquipment>;
 lifecycle:WindLifecycle;loadKwh:(string|null)[]|null;classification:PvBandClassification|null;confidenceClassification:PvHistoricalSpotClassification|null;
 sources:{defaults:SimulationPreviewDefaults;parameters:WindParameters;profileId:string;location:WindLocation;weather:WeatherResourceReference;product:ProductRecord;overrides?:WindSiteOverrides};
}
export interface WindFormalResult{
 contractVersion:'1.0.0';methodVersion:'WIND_FORMAL_FIRST_YEAR_V1';requestId:string;context:WindFormalRequest['context'];period:ScenePeriod;
 inputSha256:string;capacityKw:string;timestamps:string[];hourlyGenerationKwh:string[];projection:FormalPvProjectionResult;
 missingIndexes:number[];negativeIndexes:number[];warnings:string[];
}
export async function assembleWindFormal(selection:{
 context:WindFormalRequest['context'];period:ScenePeriod;capacityKw:string;weather:WeatherResourceReference;product:ProductRecord;parameters:WindParameters;
 defaults:SimulationPreviewDefaults;location:WindLocation;profileId:string;utilization:string;lifecycle:WindLifecycle;overrides?:WindSiteOverrides;
 load:PreviewResult|null;zeroLoad:boolean;classification:PvBandClassification|null;confidenceClassification:PvHistoricalSpotClassification|null;
},weatherPort:WeatherResourcePort):Promise<Omit<WindFormalRequest,'requestId'>>{
 const s=copyFormal(selection),country=s.context.countryCode;
 if(s.defaults.modelCode!=='WIND'||s.parameters.countryCode!==country||s.weather.countryCode!==country)throw Error('WIND_RESOURCE_INVALID');
 const equipment=readSceneWindEquipment(s.product,s.parameters,s.location,s.profileId,s.utilization);
 const overrides:WindSiteOverrides={};
 for(const [key,value] of Object.entries(s.overrides??{})){
  if(!['hubHeightM','regionalCoefficient'].includes(key)||typeof value!=='string'||!/^(0|[1-9]\d{0,23})(\.\d{1,24})?$/.test(value)
   ||key==='hubHeightM'&&Number(value)<=0)throw Error('WIND_SITE_OVERRIDE_INVALID');
  const field=key as keyof WindSiteOverrides;
  if(value!==equipment[field]){overrides[field]=value;equipment[field]=value;}
 }
 const profile=s.parameters.items.find(r=>r.parameterId===s.profileId)!.configuration as WindProfile;
 const [whole,fraction='']=equipment.hubHeightM.split('.');
 equipment.influenceFactor=BigInt(whole!)>10n||BigInt(whole!)===10n&&/[1-9]/.test(fraction)?profile.influenceFactor:null;
 const mapped=await readSceneWeatherField(weatherPort,s.weather,'wind_10m_m_s',s.period);
 if(mapped.unit!=='m/s'||mapped.missingFlags.every(Boolean))throw Error('WIND_RESOURCE_INVALID');
 let loads:(string|null)[]|null=null;
 if(s.zeroLoad)loads=mapped.timestamps.map(()=>'0');
 else if(s.load){
  if(s.load.algorithmVersion!=='5.0.0'||s.load.hours.length!==8760||s.load.hours.some((row,i)=>row[0]!==mapped.timestamps[i]))throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');
  loads=s.load.hours.map(row=>String(row[1]));
 }
 return {contractVersion:'1.0.0',context:s.context,period:s.period,timestamps:mapped.timestamps,capacityKw:s.capacityKw,
  wind:{values:mapped.values,missingFlags:mapped.missingFlags},equipment,lifecycle:s.lifecycle,loadKwh:loads,
  classification:s.classification,confidenceClassification:s.confidenceClassification,
  sources:{defaults:s.defaults,parameters:s.parameters,profileId:s.profileId,location:s.location,weather:s.weather,product:s.product,...(Object.keys(overrides).length?{overrides}:{})}};
}
export class FormalWindSession{
 private generation=0;private activeId:string|null=null;
 constructor(private readonly port:FormalSimulationPort){}
 async cancel(){const previous=this.activeId;this.activeId=null;this.generation++;if(previous)await this.port.cancel(previous);}
 async run(selection:Omit<WindFormalRequest,'requestId'>):Promise<WindFormalResult|null>{
  const ticket=++this.generation,previous=this.activeId,id=crypto.randomUUID();this.activeId=id;
  try{if(previous)await this.port.cancel(previous);if(ticket!==this.generation)return null;
   const result=await this.port.calculate<WindFormalResult>('WIND_FORMAL_FIRST_YEAR_V1',id,{...copyFormal(selection),requestId:id});
   return ticket===this.generation?result:null;
  }finally{if(ticket===this.generation)this.activeId=null;}
 }
}

