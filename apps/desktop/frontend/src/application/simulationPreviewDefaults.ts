/** Module boundary for two explicit preview presets, not a general setting map. */
import {parseEconomicProfiles} from './modelEconomicDefaults';
export type PreviewModel='PV'|'STORAGE'|'WIND'|'CHARGING'|'DIESEL';
export interface SimulationPreviewDefaults {modelCode:PreviewModel;revision:number;defaults:Record<string,unknown>;threshold:{revision:number;defaultRatio:string}|null}
export interface SimulationPreviewDefaultsPort {read(refresh?:boolean):Promise<SimulationPreviewDefaults|null>}
const pv=['householdVoltageV','roof','availableAreaM2','ratedCapacityKva','safetyRatio','areaUtilizationRatio','projectionFactor','totalEfficiencyRatio','installationMode','tiltDeg','azimuthDeg','groundAlbedo','modulesPerString','dcLengthM','acLengthM','powerFactor'];
const storage=['chargingStrategy','ratedCapacityKva','safetyRatio','minSoc','maxSoc','initialSoc','soh','chargeEfficiency','dischargeEfficiency','dischargeLoadReserveKw','minimumSpreadMode','minimumSpreadCnyPerKwh','equipmentOverrides','operatingYears','replacementMode','sohThreshold','confidenceRatio'];
function invalid():never{throw Error('SIMULATION_DEFAULTS_RESPONSE_INVALID');}
function object(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
function exact(v:Record<string,unknown>,keys:string[]){if(Object.keys(v).sort().join('|')!==keys.sort().join('|'))invalid();}
const scale=10n**24n;
function decimal(v:unknown){if(typeof v!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/.test(v))invalid();const [w,f='']=v.split('.');return BigInt(w!)*scale+BigInt(f.padEnd(24,'0'));}
const chargingFields=['strategy','auxiliaryEnabled','auxiliaryPowerKw','importLimitKw','connectionSource','sceneProfiles','equipmentProfiles'];
function chargingDefaults(d:Record<string,unknown>){
 for(const [key,value] of Object.entries(d)){
  if(key==='economicProfiles'){parseEconomicProfiles(value);continue;}
  if(!chargingFields.includes(key))invalid();if(value===null)continue;
  if(key==='strategy'){if(!['IMMEDIATE','LOW_PRICE_FIRST','PEAK_SHAVING'].includes(value as string))invalid();continue;}
  if(key==='auxiliaryEnabled'){if(typeof value!=='boolean')invalid();continue;}
  if(key==='connectionSource'){if(typeof value!=='string'||value.length>1000)invalid();continue;}
  if(key==='importLimitKw'||key==='auxiliaryPowerKw'){decimal(value);continue;}
  if(!object(value))invalid();
  for(const [id,profile] of Object.entries(value)){
   if(!id.length||id.length>160||!object(profile))invalid();
   if(key==='equipmentProfiles'&&!['SUPER','FAST','SLOW'].includes(id))invalid();
   const allowed=key==='equipmentProfiles'?['source','equivalentEfficiency','effectivePowerRatio','availability']:['source','kind','count','ratedPowerKw','powerSide','areaPerEquipmentM2','averageDailySessions','averageDailySessionsPerPile','averageRequestedEnergyKwhPerSession','weekdayDemandWeights','weekendDemandWeights','weekdayAvailability','weekendAvailability'];
   for(const [field,v] of Object.entries(profile)){
    if(!allowed.includes(field))invalid();if(v===null)continue;
    if(field==='source'){if(typeof v!=='string'||v.length>1000)invalid();continue;}
    if(field==='kind'){if(!['SUPER','FAST','SLOW'].includes(v as string))invalid();continue;}
    if(field==='powerSide'){if(!['GRID','BATTERY'].includes(v as string))invalid();continue;}
    if(field==='count'){if(!Number.isSafeInteger(v)||Number(v)<0)invalid();continue;}
    if(field==='ratedPowerKw'){if(decimal(v)===0n)invalid();continue;}
    if(field.startsWith('weekday')||field.startsWith('weekend')){
     if(!Array.isArray(v)||v.length!==24)invalid();let sum=0n;
     for(const entry of v){const n=decimal(entry);if(n>scale)invalid();sum+=n;}
     if(field.endsWith('Weights')&&sum!==scale)invalid();
    }else{const n=decimal(v);if(key==='equipmentProfiles'&&(n>scale||field==='equivalentEfficiency'&&n===0n))invalid();}
   }
  }
 }
}
export const dieselEquipmentFields=['ratedPowerKw','minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio','fuelSlopeLPerKwh','fuelInterceptLPerHourPerOnlineUnit','startupFuelLPerStart'] as const;
export const dieselSceneFields=['noOutageAssumption','criticalLoadRatio','peakShavingLimitKw','initialOnlineUnits'] as const;
function dieselDefaults(d:Record<string,unknown>){
 for(const [key,value] of Object.entries(d)){
  if(key==='economicProfiles'){parseEconomicProfiles(value);continue;}
  if(!['strategy','fuelSupplyMode','equipmentProfiles','sceneProfiles'].includes(key))invalid();if(value===null)continue;
  if(key==='strategy'){if(!['EMERGENCY_BACKUP','PEAK_SHAVING'].includes(value as string))invalid();continue;}
  if(key==='fuelSupplyMode'){if(value!=='CONTINUOUS')invalid();continue;}
  if(!object(value))invalid();
  for(const [id,p] of Object.entries(value)){
   if(!id.length||id.length>160||!object(p))invalid();
   const allowed:string[]=key==='equipmentProfiles'?['source','configurationVersion',...dieselEquipmentFields]:['source',...dieselSceneFields];
   for(const [field,v] of Object.entries(p)){
    if(!allowed.includes(field))invalid();if(v===null)continue;
    if(field==='source'||field==='configurationVersion'){if(typeof v!=='string'||v.length>(field==='source'?1000:160)||field==='configurationVersion'&&!v.length)invalid();continue;}
    if(field==='initialOnlineUnits'){if(!Number.isSafeInteger(v)||Number(v)<0)invalid();continue;}
    if(field==='noOutageAssumption'){if(typeof v!=='boolean')invalid();continue;}
    const n=decimal(v);
    if(['minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio','criticalLoadRatio'].includes(field)&&n>scale)invalid();
    if(['ratedPowerKw','minStableLoadRatio','maxOutputRatio','fuelSlopeLPerKwh'].includes(field)&&n===0n)invalid();
   }
   if(p.minStableLoadRatio!=null&&p.maxOutputRatio!=null&&decimal(p.minStableLoadRatio)>decimal(p.maxOutputRatio))invalid();
  }
 }
}
export function parseSimulationPreviewDefaults(value:unknown,model:PreviewModel):SimulationPreviewDefaults|null{
 if(value===null)return null;if(!object(value))invalid();exact(value,['modelCode','revision','defaults','threshold']);
 if(value.modelCode!==model||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||!object(value.defaults))invalid();
 if(model==='CHARGING'||model==='DIESEL'){(model==='DIESEL'?dieselDefaults:chargingDefaults)(value.defaults);if(value.threshold!==null||new TextEncoder().encode(JSON.stringify(value)).length>(model==='CHARGING'?65536:16384))invalid();return structuredClone(value) as unknown as SimulationPreviewDefaults;}
 const d=value.defaults,allowed=model==='PV'?pv:model==='WIND'?['ratedCapacityKva','safetyRatio','generationUtilizationRatio','formalProfiles']:storage;
 for(const [key,v] of Object.entries(d)){
  if(key==='economicProfiles'){parseEconomicProfiles(v);continue;}
  if(!allowed.includes(key))invalid();if(v===null)continue;
  if(key==='householdVoltageV'){if(!['110','220','380'].includes(v as string))invalid();continue;}
  if(key==='formalProfiles'){
   if(!object(v))invalid();
   for(const [kind,profile] of Object.entries(v)){
    if(!['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'].includes(kind)||!object(profile))invalid();
    for(const [field,value] of Object.entries(profile)){
     if(!['generationUtilizationRatio','operatingYears','annualDegradationRatio','confidenceRatio'].includes(field))invalid();
     if(value===null)continue;
     if(field==='operatingYears'){if(typeof value!=='string'||!/^[1-9][0-9]{0,3}$/.test(value))invalid();continue;}
     const n=decimal(value);if(n>scale||field==='generationUtilizationRatio'&&n===0n||field==='annualDegradationRatio'&&n>=scale)invalid();
    }
   }continue;
  }
  if(key==='operatingYears'){if(typeof v!=='string'||!/^[1-9][0-9]{0,3}$/.test(v))invalid();continue;}
  if(key==='chargingStrategy'){if(!['AUTO','RENEWABLE_FIRST','ARBITRAGE_FIRST','VPP_FIRST'].includes(v as string))invalid();continue;}
   if(key==='replacementMode'){if(!['SOH_THRESHOLD','CUMULATIVE_EFC'].includes(v as string))invalid();continue;}
  if(key==='sohThreshold'||key==='confidenceRatio'){const n=decimal(v);if(n>scale||key==='sohThreshold'&&n===0n)invalid();continue;}
  if(key==='roof'){if(!['FLAT','SLOPED','COLOR_STEEL'].includes(v as string))invalid();continue;}
  if(key==='installationMode'){if(!['CUSTOM','FLAT','BALANCED','ROOF'].includes(v as string))invalid();continue;}
  if(key==='minimumSpreadMode'){if(!['REFERENCE_RATIO','EXPLICIT_AMOUNT'].includes(v as string))invalid();continue;}
  if(key==='equipmentOverrides'){
   if(!object(v))invalid();for(const [name,entry] of Object.entries(v)){
    if(!['ratedEnergyKwh','ratedChargePowerKw','ratedDischargePowerKw'].includes(name))invalid();if(entry===null)continue;
    if(!object(entry))invalid();if(entry.mode==='PRODUCT')exact(entry,['mode']);
    else if(entry.mode==='PREVIEW_OVERRIDE'){exact(entry,['mode','value']);if(entry.value!==null)decimal(entry.value);}else invalid();
   }continue;
  }
  if(key==='modulesPerString'){if(typeof v!=='string'||! /^[1-9]\d{0,29}$/.test(v))invalid();continue;}
  const n=decimal(v),positive=['safetyRatio','areaUtilizationRatio','totalEfficiencyRatio','powerFactor','soh','chargeEfficiency','dischargeEfficiency','generationUtilizationRatio'];
  if(positive.includes(key)&&(n<=0n||n>scale))invalid();
  if(['groundAlbedo','minSoc','maxSoc','initialSoc'].includes(key)&&n>scale)invalid();
  if(['availableAreaM2','ratedCapacityKva','projectionFactor'].includes(key)&&n<=0n)invalid();
  if(key==='tiltDeg'&&n>180n*scale||key==='azimuthDeg'&&n>360n*scale)invalid();
 }
 if(model!=='STORAGE'){if(value.threshold!==null)invalid();}
 else{
  if(!object(value.threshold))invalid();exact(value.threshold,['revision','defaultRatio']);
  if(!Number.isSafeInteger(value.threshold.revision)||Number(value.threshold.revision)<1||typeof value.threshold.defaultRatio!=='string'||value.threshold.defaultRatio.length>160||! /^-?(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(value.threshold.defaultRatio))invalid();
  if(Object.hasOwn(d,'minimumSpreadCnyPerKwh')&&d.minimumSpreadMode!=='EXPLICIT_AMOUNT'||d.minimumSpreadMode==='EXPLICIT_AMOUNT'&&!Object.hasOwn(d,'minimumSpreadCnyPerKwh'))invalid();
  if(d.minSoc!=null&&d.maxSoc!=null&&decimal(d.minSoc)>=decimal(d.maxSoc))invalid();
 }
 return structuredClone(value) as unknown as SimulationPreviewDefaults;
}
export function applySimulationPreviewDefaults(record:SimulationPreviewDefaults,touched:ReadonlySet<string>,saved:ReadonlySet<string>,apply:(key:string,value:unknown)=>void){
 for(const [key,value] of Object.entries(record.defaults))if(key!=='economicProfiles'&&!touched.has(key)&&!saved.has(key))apply(key,value);
}
