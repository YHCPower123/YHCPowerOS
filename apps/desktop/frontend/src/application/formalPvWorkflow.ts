/** Project-owned, read-only assembly for the new fixed local PV operation.
 * No Save, LOAD generation, latest-resource selection or model calculation. */
import {readScenePvRadiation,mapSceneLoadToPeriod,type ScenePeriod} from './scenePreviewWorkflow';
import type {WeatherResourcePort,WeatherResourceReference,WeatherMonth} from './weatherResourceWorkflow';
import {publishedPvGeometry,type PublishedPvGeometry} from './pvReferenceGeometry';
import {assertAdoptedWeatherCoordinates,type WeatherCoordinateReference} from './weatherCoordinates';
import type {ProductRecord} from './productCatalog';
import {pvVoltageDecimal,pvVoltageChoices} from './productCatalog';
import type {PvAdvancedInputs} from './workingDraft';
import type {PreviewResult} from './loadConfigurations';
import type {MeterLoadPort} from './meterLoadWorkflow';
import {isProjectPriceClassificationSource,type PvBandClassification,type PvHistoricalSpotClassification} from './pvGenerationClassification';
import {copyFormal,isUuid,parsePresetRelease,pvParameters,cableParameters,type PresetRelease,type ProjectType,type FormalSimulationPort} from './simulationPresets';

// The optional PROJECT tag accepts only the closed context already used by 040.
// TOOL is an independent session, never a surrogate project or saved source.
export interface FormalPvContext{countryCode:string;scope?:'PROJECT'|'TOOL';projectId?:string;projectType:ProjectType;sessionId:string}
export type FormalPvOverrides=Partial<Record<'baselineEfficiencyRatio'|'dcLengthM'|'acLengthM'|'tiltDeg'|'azimuthDeg'|'groundAlbedoRatio',string>>;
export type FormalPvGeometryReference=PublishedPvGeometry;
export interface FormalPvProjectionInput{operatingYears:number;firstYearLidRatio:string|null;annualDegradationRatio:string|null;confidenceRatio:string|null;classification:PvBandClassification|null;confidenceClassification?:PvHistoricalSpotClassification|null}
export interface FormalPvProjectionResult{
 classificationMode:'TOU'|'SPOT'|null;operatingYears:number;
 monthly:{period:string;generationKwh:string;bandGenerationKwh:(string|null)[];confidencePercent:string|null;complete:boolean;confidenceComplete?:boolean;selfConsumedKwh?:string|null;selfConsumptionPercent?:string|null}[];
 years:{year:number;generationKwh:string;selfConsumedKwh?:string|null;selfConsumptionPercent?:string|null;annualConfidencePercent?:string|null;monthly:{period:string;generationKwh:string;bandGenerationKwh:(string|null)[];selfConsumedKwh?:string|null;selfConsumptionPercent?:string|null;confidencePercent?:string|null;confidenceComplete?:boolean}[];monthlyRoundingDifferenceKwh:string}[];
 operatingGenerationKwh:string;averageAnnualGenerationKwh:string;averageAnnualGenerationHours:string;firstYearGenerationHours?:string;annualConfidencePercent:string|null;peakCapacityKw:string|null;
}
export interface FormalPvSelection{
 executionContractVersion?:'1.2.0'|'1.3.0'|'1.4.0'|'1.5.0';
 explicitZeroLoad?:true;
 coordinateReference?:WeatherCoordinateReference;
 requestId:string;context:FormalPvContext;defaults:PresetRelease;cableProfiles:Partial<Record<'DC'|'AC',PresetRelease>>;overrides:FormalPvOverrides;
 period:ScenePeriod;weather:WeatherResourceReference;advanced:PvAdvancedInputs|null;load:PreviewResult|null;
 installedCapacityKw:string;module:ProductRecord;inverter:ProductRecord;inverterQuantity:number|null;
 projection?:FormalPvProjectionInput;
}
export interface FormalPvResult{
 irradianceCorrection?:{status:'AVAILABLE'|'UNCALIBRATED';ratio:string|null;sampleCount:number;methodVersion?:'PV_IRRADIANCE_CITY_ESTIMATE_V1'|'PV_IRRADIANCE_PUBLIC_REFERENCE_V1'|'PV_IRRADIANCE_MANUAL_V1';manual?:{reason:string};reference?:{level:'COUNTY'|'CITY'|'PROVINCE';regionId:string;regionName:string;hours:string;year:number|null;resourceClass:1|2|3|4|null;upliftRatio:string;targetHours:string;sourceRefs:{title:string;locator:string;url?:string}[]};estimate?:{sourceCityId:string;sourceCityName:string;sourceYear:number;sourceSampleCount:number;sourceMedianHours:string;upliftRatio:string;targetHours:string;sourceSnapshotSha256:string}};
 referenceAssessment?:'MATCHED'|'REFERENCE_ESTIMATE';
 requestId:string;context:FormalPvContext;period:ScenePeriod;timestamps:string[];generationKwh:string[];annualGenerationKwh:string;roundingDifferenceKwh:string;
 baselineEfficiencyPercent:string;correctedEfficiencyPercent:string;defaultReference:Record<string,unknown>;productReferences:Record<string,unknown>;
 cableResults:Record<string,unknown>;quality:{missingRadiationIndexes:number[];missingLoadIndexes:number[];negativeRadiationIndexes:number[];issues:{level:'WARNING';code:string;count:number}[]};
 projection?:FormalPvProjectionResult;
 geometryComparison?:{actualTiltDeg:string;referenceTiltDeg:string|null;actualAzimuthDeg:string;actualGroundAlbedoRatio:string;referenceYear:number|null;referenceAzimuthDeg:string|null;referenceGroundAlbedoRatio:string|null;referenceConditionsMatched:boolean;poaRatio:string|null;equivalentEfficiencyPercent:string|null};
}
function fail(code='INPUT_REQUIRED'):never{throw Error('PV_FORMAL_'+code);}
function numeric(value:unknown,positive=false,places=12,signed=false):string{
 if(typeof value!=='string'||!new RegExp('^'+(signed?'-?':'')+'(?:0|[1-9][0-9]{0,29})(?:\\.[0-9]{1,'+places+'})?$').test(value)||positive&&Number(value)<=0)fail();return value;
}
const sameReference=(a:WeatherResourceReference,b:WeatherResourceReference)=>['countryCode','regionObjectId','sourceYear','resourceVersion','artifactSha256'].every(k=>a[k as keyof typeof a]===b[k as keyof typeof b]);
function exactDecimal12(value:string,places=12){numeric(value,true,places);const [whole,fraction='']=value.split('.');return BigInt(whole!)*10n**12n+BigInt(fraction.padEnd(12,'0'));}
export function pvModuleQuantity(capacity:string,ratedWp:string){
 const n=exactDecimal12(capacity,4)*1000n,d=exactDecimal12(ratedWp),shown=(n*10000n+d/2n)/d;
 const tail=(shown%10000n).toString().padStart(4,'0').replace(/0+$/,'');
 return {display:(shown/10000n).toString()+(tail?'.'+tail:''),integer:n%d===0n,canDecrease:n>d};
}
export function adjustPvCapacity(capacity:string,ratedWp:string,direction:'UP'|'DOWN'){
 const n=exactDecimal12(capacity,4)*1000n,d=exactDecimal12(ratedWp),floor=n/d;
 if(direction!=='UP'&&direction!=='DOWN')fail('COMPONENT_DIRECTION');
 const count=direction==='UP'?floor+1n:n%d===0n?floor-1n:floor;
 if(count<=0n)fail('COMPONENT_MINIMUM');
 const numerator=count*d*10000n,denominator=1000n*10n**12n;if(numerator%denominator!==0n)fail('COMPONENT_PRECISION');
 const scaled=numerator/denominator,tail=(scaled%10000n).toString().padStart(4,'0').replace(/0+$/,'');
 return numeric((scaled/10000n).toString()+(tail?'.'+tail:''),true,4);
}
function projectSourceNumber(value:string){
 if(!/^\d{1,30}(?:\.\d{1,12})?$/.test(value))fail('PROJECT_SOURCE_INVALID');
 const [whole,fraction]=value.split('.');return (whole!.replace(/^0+(?=\d)/,'')||'0')+(fraction===undefined?'':'.'+fraction);
}
export function savedPvAzimuthToSouth(value:string){
 value=projectSourceNumber(value);const n=Number(value);if(n<0||n>360)fail('INSTALLATION_INPUT_REQUIRED');
 // Exact subtraction on the existing decimal source; not a floating precision policy.
 const [whole,fraction='']=value.split('.'),scale=10n**BigInt(fraction.length),angle=(BigInt(whole!)*scale+BigInt(fraction||'0'))%(360n*scale)-180n*scale;
 const magnitude=angle<0n?-angle:angle,tail=(magnitude%scale).toString().padStart(fraction.length,'0').replace(/0+$/,'');
 return (angle<0n?'-':'')+(magnitude/scale).toString()+(tail?'.'+tail:'');
}
export async function resolveFormalGeometry(selection:FormalPvSelection,readJanuary:()=>Promise<WeatherMonth>):Promise<FormalPvOverrides>{
 const overrides:FormalPvOverrides={},saved=selection.advanced,p=pvParameters(selection.defaults);
 if(selection.context.scope==='TOOL'&&saved!==null)fail('PROJECT_SOURCE_INVALID');
 if(saved){
  if(saved.countryCode!==selection.context.countryCode)fail('COUNTRY_MISMATCH');
  if(saved.tiltDeg!==null)overrides.tiltDeg=projectSourceNumber(saved.tiltDeg);
  if(saved.azimuthDeg!==null)overrides.azimuthDeg=savedPvAzimuthToSouth(saved.azimuthDeg);
  if(saved.groundAlbedo!==null)overrides.groundAlbedoRatio=projectSourceNumber(saved.groundAlbedo);
  if(saved.dcLengthM!==null)overrides.dcLengthM=projectSourceNumber(saved.dcLengthM);
  if(saved.acLengthM!==null)overrides.acLengthM=projectSourceNumber(saved.acLengthM);
 }
 // Existing project values are not new manual edits. Native independently
 // verifies any over-manual-precision value against this exact saved project.
 for(const [key,value] of Object.entries(overrides)){
  numeric(value,false,12,key==='azimuthDeg');
  if(key==='groundAlbedoRatio'&&Number(value)>1||key==='tiltDeg'&&Number(value)>180||key==='azimuthDeg'&&Math.abs(Number(value))>180)fail('PROJECT_SOURCE_INVALID');
 }
 for(const [key,value] of Object.entries(selection.overrides)){
  if(!['baselineEfficiencyRatio','dcLengthM','acLengthM','tiltDeg','azimuthDeg','groundAlbedoRatio'].includes(key))fail('OVERRIDE_INVALID');
  const ratio=key==='baselineEfficiencyRatio'||key==='groundAlbedoRatio';numeric(value,key==='baselineEfficiencyRatio',ratio?6:4,key==='azimuthDeg');
  if(ratio&&Number(value)>1||key==='tiltDeg'&&Number(value)>180||key==='azimuthDeg'&&Math.abs(Number(value))>180)fail('OVERRIDE_INVALID');
 }
 Object.assign(overrides,selection.overrides);
 if(overrides.tiltDeg===undefined&&saved){
  if(saved.installationMode==='FLAT')overrides.tiltDeg='0';
  else if(saved.installationMode==='ROOF'||saved.installationMode==='BALANCED')fail('INSTALLATION_INPUT_REQUIRED');
 }
 if(overrides.tiltDeg===undefined&&p.tiltStrategy==='RESOURCE_REFERENCE'){
  const row=await readJanuary(),r=row.reference,resource=row.resource as unknown as Record<string,unknown>,v=resource.pvReferenceTilt as Record<string,unknown>|null;
  if(['1.4.0','1.5.0'].includes(selection.executionContractVersion??'')&&resource.level!=='COUNTY'){
   const geometry=publishedPvGeometry(resource,r,true);
   if(!sameReference(r,selection.weather)||row.year!==r.sourceYear||row.month!==1||row.field!=='ghi_w_m2'||row.unit!=='W/m2'||!geometry)fail('REFERENCE_TILT_REQUIRED');
   overrides.tiltDeg=geometry.tiltDeg;
  }else{
  if(!sameReference(r,selection.weather)||row.year!==r.sourceYear||row.month!==1||row.field!=='ghi_w_m2'||row.unit!=='W/m2'
   ||resource.level!=='COUNTY'||resource.countryCode!==r.countryCode||resource.regionObjectId!==r.regionObjectId||resource.year!==r.sourceYear||resource.resourceVersion!==r.resourceVersion
   ||!v||v.status!=='AVAILABLE'||v.referenceYear!==r.sourceYear||v.sourceArtifactSha256!==r.artifactSha256
   ||v.methodVersion!=='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'||typeof v.tiltDeg!=='string'||!/^\d{1,2}\.\d{2}$/.test(v.tiltDeg)||Number(v.tiltDeg)>90)fail('REFERENCE_TILT_REQUIRED');
  overrides.tiltDeg=v.tiltDeg;
  }
 }
 if(!['EXPLICIT','RESOURCE_REFERENCE'].includes(p.tiltStrategy)||p.tiltStrategy==='EXPLICIT'&&p.tiltDeg===null)fail('INSTALLATION_INPUT_REQUIRED');
 return overrides;
}
function validateProjection(s:FormalPvSelection){
 function failProjection():never{return fail('PROJECTION_INVALID');}
 if(!['1.1.0','1.2.0'].includes(s.defaults.configuration.contractVersion)){if(s.projection!==undefined)failProjection();return;}
 const p=s.projection;
 const v12=['1.2.0','1.3.0','1.4.0','1.5.0'].includes(s.executionContractVersion??'');
 if(!p||Object.keys(p).sort().join('|')!==(v12?'annualDegradationRatio|classification|confidenceClassification|confidenceRatio|firstYearLidRatio|operatingYears':'annualDegradationRatio|classification|confidenceRatio|firstYearLidRatio|operatingYears')
  ||!Number.isSafeInteger(p.operatingYears)||p.operatingYears<1)failProjection();
 for(const key of ['firstYearLidRatio','annualDegradationRatio','confidenceRatio'] as const){
  const value=p[key];if(value===null)continue;
  if(typeof value!=='string'||! /^(?:0|1)(?:\.\d{1,6})?$/.test(value)||Number(value)>1||key!=='confidenceRatio'&&Number(value)>=1)failProjection();
 }
 if(v12&&p.confidenceClassification!==null){
  const h=p.confidenceClassification;
  if(!h||Object.keys(h).sort().join('|')!==('countryCode|mappingRule|minuteCounts|mode|nodeId|regionObjectId|sourceEndMonth|sourceMonths|sourceStartMonth'+(Object.hasOwn(h,'sourceInput')?'|sourceInput':'')).split('|').sort().join('|')
   ||h.mode!=='SPOT'||h.countryCode!==s.context.countryCode||!isUuid(h.nodeId)||!isUuid(h.regionObjectId)||h.mappingRule!=='REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1'
   ||!/^\d{4}-(0[1-9]|1[0-2])$/.test(h.sourceStartMonth)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(h.sourceEndMonth)
   ||!Array.isArray(h.sourceMonths)||h.sourceMonths.length!==12||!Array.isArray(h.minuteCounts)||h.minuteCounts.length!==8760
   ||h.minuteCounts.some(r=>!Array.isArray(r)||r.length!==5||r.some(n=>!Number.isInteger(n)||n<0||n>60)||r.reduce((a,b)=>a+b,0)>60))failProjection();
  const serial=(ym:string)=>Number(ym.slice(0,4))*12+Number(ym.slice(5))-1,start=serial(h.sourceStartMonth);
  if(Object.hasOwn(h,'sourceInput')&&(!isProjectPriceClassificationSource(h.sourceInput,s.context.countryCode)||h.sourceInput.importId!==h.nodeId||h.sourceMonths.some(m=>m.releaseId!==null)))failProjection();
  if(serial(h.sourceEndMonth)!==start+11||serial(h.sourceEndMonth)>=serial(s.period.start.slice(0,7))-1||h.sourceMonths.some((m,i)=>Object.keys(m).sort().join('|')!=='releaseId|sourceMonth'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m.sourceMonth)||serial(m.sourceMonth)!==start+i||m.releaseId!==null&&!isUuid(m.releaseId)))failProjection();
 }
 const c=p.classification;if(c===null)return;
 if(!c||Object.keys(c).sort().join('|')!=='minuteCounts|mode|sourceReferences'||!['TOU','SPOT'].includes(c.mode)
  ||!Array.isArray(c.minuteCounts)||c.minuteCounts.length!==8760||c.minuteCounts.some(row=>!Array.isArray(row)||row.length!==5||row.some(v=>!Number.isInteger(v)||v<0||v>60)||row.reduce((a,b)=>a+b,0)>60)
  ||!Array.isArray(c.sourceReferences)||!c.sourceReferences.length||c.sourceReferences.some(r=>{
   if(r&&Object.hasOwn(r,'sourceKind'))return c.mode!=='SPOT'||c.sourceReferences.length!==1||!isProjectPriceClassificationSource(r,s.context.countryCode);
   if(!r||r.countryCode!==s.context.countryCode||!isUuid(r.releaseId))return true;
   if(Object.hasOwn(r,'copyId')||Object.hasOwn(r,'copyRevision'))return Object.keys(r).sort().join('|')!=='copyId|copyRevision|countryCode|releaseId'||!isUuid(r.copyId)||!Number.isSafeInteger(r.copyRevision)||Number(r.copyRevision)<1;
   return Object.keys(r).sort().join('|')!=='countryCode|releaseId';
  })||new Set(c.sourceReferences.map(r=>JSON.stringify([r.releaseId,r.copyId??null,r.copyRevision??null]))).size!==c.sourceReferences.length)failProjection();
}
function validateSelection(selection:FormalPvSelection){
 const s=selection,c=s.context;
 const v13=['1.3.0','1.4.0','1.5.0'].includes(s.executionContractVersion??''),v12=s.executionContractVersion==='1.2.0'||v13,tool=c.scope==='TOOL',keys=tool?['scope','countryCode','projectType','sessionId']:['countryCode','projectType','sessionId','projectId',...(c.scope===undefined?[]:['scope'])];
 if(s.executionContractVersion!==undefined&&!v12||v12&&s.defaults.configuration.contractVersion!==(v13?'1.2.0':'1.1.0')||s.explicitZeroLoad!==undefined&&(!v13||!tool||s.explicitZeroLoad!==true))fail('PROJECTION_INVALID');
 if(!c||Object.keys(c).length!==keys.length||keys.some(key=>!Object.hasOwn(c,key))
  ||!tool&&c.scope!==undefined&&c.scope!=='PROJECT'||!tool&&!isUuid(c.projectId)
  ||tool&&(s.advanced!==null||s.load!==null&&!['1.1.0','1.2.0'].includes(s.defaults.configuration.contractVersion))||!isUuid(s.requestId)||typeof c.sessionId!=='string'||!c.sessionId.trim()
  ||c.countryCode!==s.weather.countryCode||!isUuid(s.weather.regionObjectId))fail('PROJECT_SELECTION_REQUIRED');
 parsePresetRelease(s.defaults,{countryCode:c.countryCode,category:'PV_FORMAL_DEFAULTS',projectType:c.projectType},true);
 validateProjection(s);
 const p=pvParameters(s.defaults);
 if(!Array.isArray(p.includedCableSegments)||new Set(p.includedCableSegments).size!==p.includedCableSegments.length
  ||Object.keys(s.cableProfiles).length!==p.includedCableSegments.length)fail('LINE_BASELINE_REQUIRED');
 for(const segment of p.includedCableSegments){
  const record=s.cableProfiles[segment],key=segment==='DC'?'baselineDcProfileReleaseId':'baselineAcProfileReleaseId';
  if(!record||record.releaseId!==p[key])fail('LINE_BASELINE_REQUIRED');
  parsePresetRelease(record,{countryCode:c.countryCode,category:'CABLE_LOSS_PROFILE',projectType:c.projectType},true);
  if(cableParameters(record).currentKind!==segment)fail('LINE_BASELINE_REQUIRED');
 }
 const module=s.module?.draft.parameters,inverter=s.inverter?.draft.parameters;
 if(module?.kind!=='PV_MODULE'||inverter?.kind!=='PV_INVERTER'||s.module.draft.category!=='PV_MODULE'||s.inverter.draft.category!=='PV_INVERTER'
  ||![s.module.productId,s.module.configurationVersion,s.inverter.productId,s.inverter.configurationVersion].every(v=>typeof v==='string'&&v.trim()))fail('EQUIPMENT_REQUIRED');
 const applicability=assessFormalPvReference(s);
 if(!v12&&applicability==='REFERENCE_ESTIMATE')fail('REFERENCE_APPLICABILITY');
 const ratedPowerWp=pvVoltageDecimal(module.ratedPowerWp),ratedAcKw=v12&&inverter.ratedPowerKw==null?null:pvVoltageDecimal(inverter.ratedPowerKw);
 numeric(ratedPowerWp,true);if(!v12||inverter.ratedPowerKw!=null)numeric(ratedAcKw,true);numeric(s.installedCapacityKw,true,4);
 const exact=(v:string)=>{const [whole,fraction='']=v.split('.');return BigInt(whole!)*10n**12n+BigInt(fraction.padEnd(12,'0'));};
 if(!v13&&exact(s.installedCapacityKw)*1000n%exact(ratedPowerWp)!==0n)fail('CAPACITY_INVALID');
 if(!(v12&&s.inverterQuantity===null)&&(!Number.isSafeInteger(s.inverterQuantity)||s.inverterQuantity!<1))fail('EQUIPMENT_REQUIRED');
 const maximumAcKw=inverter.maximumActivePowerKw==null?null:pvVoltageDecimal(inverter.maximumActivePowerKw);if(inverter.maximumActivePowerKw!=null)numeric(maximumAcKw,true);
 return {module:{productId:s.module.productId,configurationVersion:s.module.configurationVersion,ratedPowerWp},inverter:{productId:s.inverter.productId,configurationVersion:s.inverter.configurationVersion,ratedAcKw,maximumAcKw,quantity:s.inverterQuantity}};
}
/** A reference-line estimate never invents the chosen product's electrical facts. */
export function assessFormalPvReference(s:FormalPvSelection):'MATCHED'|'REFERENCE_ESTIMATE'{
 const inverter=s.inverter?.draft.parameters;if(inverter?.kind!=='PV_INVERTER')fail('EQUIPMENT_REQUIRED');
 if(s.cableProfiles.AC){
  const reference=cableParameters(s.cableProfiles.AC),voltage=pvVoltageDecimal(reference.operatingVoltageV),phase=reference.phase==='THREE_PHASE_BALANCED'?'THREE':reference.phase==='SINGLE_PHASE'?'SINGLE':null;
  if(!voltage||!phase)fail('REFERENCE_APPLICABILITY');
  const supported=pvVoltageChoices(s.inverter);
  // Known conflicts always win, even for a product pinned by this reference.
  if(inverter.voltageAcV!=null&&!pvVoltageDecimal(inverter.voltageAcV)||inverter.voltageAcOptionsV?.some(v=>!pvVoltageDecimal(v))
   )fail('EQUIPMENT_REQUIRED');
  if(supported.length&&!supported.includes(voltage)||inverter.phase!=null&&inverter.phase!==phase)return 'REFERENCE_ESTIMATE';
  // Missing product facts are not invented. Only this exact, already-published
  // reference point can supply its explicitly approved operating conditions.
  const exactReference=reference.productReferences.some(row=>row.productId===s.inverter.productId&&row.configurationVersion===s.inverter.configurationVersion);
  if((!supported.length||inverter.phase==null)&&!exactReference)return 'REFERENCE_ESTIMATE';
  if(['1.2.0','1.3.0','1.4.0','1.5.0'].includes(s.executionContractVersion??'')&&(inverter.ratedPowerKw==null||pvVoltageDecimal(inverter.ratedPowerKw)!==pvVoltageDecimal(reference.referenceInputKw)))return 'REFERENCE_ESTIMATE';
 }
 return 'MATCHED';
}
function publishedGeometry(row:WeatherMonth,reference:WeatherResourceReference,allowSeatCopy=false):FormalPvGeometryReference|null{
 if(!sameReference(row.reference,reference)||row.year!==reference.sourceYear||row.month!==1)return null;
 return publishedPvGeometry(row.resource as unknown as Record<string,any>,reference,allowSeatCopy);
}
function memoWeather(port:WeatherResourcePort):WeatherResourcePort{
 const months=new Map<string,Promise<WeatherMonth>>();
 return {distribution:(...args)=>port.distribution(...args),month(...args){const key=JSON.stringify(args),existing=months.get(key);if(existing)return existing;
  const pending=port.month(...args).then(row=>copyFormal(row));months.set(key,pending);void pending.catch(()=>{if(months.get(key)===pending)months.delete(key);});return pending;
 }};
}
async function assemble(selection:FormalPvSelection,weather:WeatherResourcePort,onCoordinates?:(reference:WeatherCoordinateReference)=>void){
 const s=copyFormal(selection),equipment=validateSelection(s);
 // Same exact January month is reused by radiation and reference-angle reads.
 const overrides=await resolveFormalGeometry(s,()=>weather.month(s.weather.countryCode,s.weather.regionObjectId,s.weather.sourceYear,s.weather.resourceVersion,1,'ghi_w_m2'));
 const radiation=await readScenePvRadiation(weather,s.weather,s.period,['1.4.0','1.5.0'].includes(s.executionContractVersion??''));
 assertAdoptedWeatherCoordinates(s.coordinateReference,radiation.coordinateReference);
 if(radiation.coordinateReference)onCoordinates?.(radiation.coordinateReference);
 const v12=['1.2.0','1.3.0','1.4.0','1.5.0'].includes(s.executionContractVersion??''),geometryReference=v12?publishedGeometry(await weather.month(s.weather.countryCode,s.weather.regionObjectId,s.weather.sourceYear,s.weather.resourceVersion,1,'ghi_w_m2'),s.weather,['1.4.0','1.5.0'].includes(s.executionContractVersion??'')):null;
 let loadKwh:(string|null)[]=Array(8760).fill(null);
 if(s.explicitZeroLoad===true)loadKwh=Array(8760).fill('0');
 else if(s.load!==null){
  if(s.load.algorithmVersion!=='5.0.0'||s.load.hours.length!==8760||s.load.hours.some((row,i)=>!Array.isArray(row)||row.length!==6||row[0]!==radiation.timestamps[i]))fail('LOAD_AXIS_MISMATCH');
  loadKwh=s.load.hours.map(row=>numeric(row[1]));
 }
 return {contractVersion:s.executionContractVersion??s.defaults.configuration.contractVersion,...(['1.1.0','1.2.0'].includes(s.defaults.configuration.contractVersion)?{projection:v12?{...s.projection!,geometryReference}:s.projection}:{}),requestId:s.requestId,context:s.context,defaults:s.defaults,cableProfiles:s.cableProfiles,overrides,period:s.period,
  timestamps:radiation.timestamps,loadKwh,radiation:{reference:radiation.reference,timeStandard:radiation.timeStandard,utcOffsetHours:radiation.utcOffsetHours,unit:radiation.unit,
   latitudeDeg:radiation.location.latitudeDeg,longitudeDeg:radiation.location.longitudeDeg,ghi:radiation.ghi,dni:radiation.dni,dhi:radiation.dhi},installedCapacityKw:s.installedCapacityKw,equipment};
}
export function assembleFormalPvRequest(selection:FormalPvSelection,weather:WeatherResourcePort,onCoordinates?:(reference:WeatherCoordinateReference)=>void){return assemble(selection,memoWeather(weather),onCoordinates);}
/** Reuse the existing saved realization, never trigger LOAD or change a meter.
 * A stale/missing group is explicitly unavailable; do not silently sum a subset. */
export async function readFormalProjectLoad(port:MeterLoadPort,projectId:string,period:ScenePeriod):Promise<PreviewResult|null>{
 if(!isUuid(projectId))fail('PROJECT_SELECTION_REQUIRED');const meters=await port.list(projectId);if(!meters.length)return null;
 if(new Set(meters.map(row=>row.meterId)).size!==meters.length||meters.some(row=>row.projectId!==projectId))fail('LOAD_IDENTITY_MISMATCH');
 const results=await Promise.all(meters.map(row=>port.result(projectId,row.meterId)));
 for(let i=0;i<results.length;i++)if(results[i]!.projectId!==projectId||results[i]!.meterId!==meters[i]!.meterId)fail('LOAD_IDENTITY_MISMATCH');
 if(results.some((row,i)=>row.status!=='CURRENT'||row.currentRevision!==meters[i]!.revision||row.lastSuccess?.sourceRevision!==meters[i]!.revision))return null;
 const mapped=results.map(row=>{
  const saved=row.lastSuccess!,output=saved.output.result as {hours?:PreviewResult['hours'];monthlyTargets?:PreviewResult['monthlyTargets']}|undefined;
  if(saved.algorithmVersion!=='5.0.0'||!output||!Array.isArray(output.hours)||!output.hours.length)fail('LOAD_INPUT_REQUIRED');
  const start=output.hours[0]![0].slice(0,10);if(!/^\d{4}-\d{2}-01$/.test(start))fail('LOAD_AXIS_MISMATCH');
  const sourcePeriod={start,endExclusive:String(Number(start.slice(0,4))+1).padStart(4,'0')+start.slice(4)};
  return mapSceneLoadToPeriod({algorithmVersion:saved.algorithmVersion,hours:output.hours,monthlyTargets:output.monthlyTargets??[]},sourcePeriod,period);
 });
 const scale=10n**12n,text=(n:bigint)=>{const tail=(n%scale).toString().padStart(12,'0').replace(/0+$/,'');return (n/scale).toString()+(tail?'.'+tail:'');};
 const hours=mapped[0]!.hours.map((row,index)=>{
  let total=0n;for(const load of mapped){const value=numeric(load.hours[index]![1]),[whole,fraction='']=value.split('.');total+=BigInt(whole!)*scale+BigInt(fraction.padEnd(12,'0'));}
  return [row[0],text(total),'','','',{}] as PreviewResult['hours'][number];
 });
 return {algorithmVersion:'5.0.0',hours,monthlyTargets:[]};
}
export class FormalPvSession{
 private generation=0;private activeId:string|null=null;private weather:WeatherResourcePort;private resourceKey='';
 constructor(private readonly port:FormalSimulationPort,private readonly source:WeatherResourcePort){this.weather=memoWeather(source);}
 async cancel(){const previous=this.activeId;this.activeId=null;this.generation++;if(previous)await this.port.cancel(previous);}
 async run(selection:FormalPvSelection):Promise<FormalPvResult|null>{
  const pinned=copyFormal(selection),previous=this.activeId,ticket=++this.generation;this.activeId=pinned.requestId;
  const key=JSON.stringify([pinned.context,pinned.weather,pinned.period]);if(key!==this.resourceKey){this.resourceKey=key;this.weather=memoWeather(this.source);}
  try{
   if(previous)await this.port.cancel(previous);if(ticket!==this.generation)return null;
   const input=await assemble(pinned,this.weather);if(ticket!==this.generation)return null;
   const result=await this.port.calculate<FormalPvResult>('PV_FORMAL_FIRST_YEAR_V1',pinned.requestId,input);
   if(ticket!==this.generation)return null;
   // Workflow-only display fact: never part of the closed professional wire.
   return ['1.2.0','1.3.0','1.4.0','1.5.0'].includes(pinned.executionContractVersion??'')?{...result,referenceAssessment:assessFormalPvReference(pinned)}:result;
  }catch(error){if(ticket!==this.generation)return null;throw error;}
  finally{if(ticket===this.generation)this.activeId=null;}
 }
}
