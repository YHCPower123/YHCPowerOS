/** Internal, read-only scene input assembly. No project/catalog mutations.
 * kVA -> planning kW follows the confirmed unified contract section 7; safety
 * is an explicit input, not an inferred or hardcoded 90% default. */
import {readAgencyPrice} from './billAgencyPrice';
import type {PreviewResult} from './loadConfigurations';
import type {WeatherMonth,WeatherResourcePort,WeatherResourceReference,WeatherDistribution} from './weatherResourceWorkflow';
import {publishedPvGeometry} from './pvReferenceGeometry';
import {weatherCoordinates,type WeatherCoordinateReference} from './weatherCoordinates';
import {pvVoltageDecimal,type ProductRecord} from './productCatalog';
import {productSnapshot,validateScene,type SceneProductRecord,type ProjectProductChoice} from './sceneProductMatching';
import type {ProductPort} from './productWorkflow';
import {parsePvAdvancedInputs,type PvAdvancedInputs} from './workingDraft';
import {parsePublishedSceneMethods,type PublishedSceneMethods} from '../infrastructure/sceneMethodsBridge';
import type {ScenePreviewPort,ScenePvResult,SceneStorageResult} from '../infrastructure/scenePreviewBridge';
import type {SpotPricePort,SpotContext} from './spotPriceLibrary';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {CatalogContentScope} from './catalogTypes';
import {pvAreaSizing,type PvFacts} from '../../../../../packages/domain/src/sceneSizing';
import type {WindParametersPort,WindParameters,WindProfile,WindCurve} from '../infrastructure/windParametersBridge';
import type {SceneWindResult} from '../infrastructure/scenePreviewBridge';
export interface SceneWindEquipment {ratedPowerKw:string;hubHeightM:string;regionalCoefficient:string;influenceFactor:string|null;generationUtilizationRatio:string;curve:{cutInMS:string;ratedMS:string;cutOutMS:string;points:{windSpeedMS:string;powerKw:string}[]}}
export interface WindLocation {provinceObjectId:string;cityObjectId:string|null;countyObjectId:string|null}
export function sceneWindLocation(index:WeatherDistribution,location:WindLocation){
 let parent:string|null=null,leaf:WeatherDistribution['regions'][number]|null=null;
 for(const [key,level] of [['provinceObjectId','PROVINCE'],['cityObjectId','CITY'],['countyObjectId','COUNTY']] as const){
  const id=location[key];if(id===null)continue;
  const rows=index.regions.filter(r=>r.regionObjectId===id&&r.level===level);
  if(rows.length!==1||level!=='PROVINCE'&&rows[0]!.parentRegionObjectId!==parent)throw Error('WIND_LOCATION_INVALID');
  leaf=rows[0]!;parent=id;
 }
 if(!location.provinceObjectId||!leaf)throw Error('WIND_LOCATION_INVALID');return leaf;
}
export function readSceneWindEquipment(product:ProductRecord,parameters:WindParameters,location:WindLocation,profileId:string|null,utilization:string):SceneWindEquipment{
 const invalid=(code='WIND_PRODUCT_REFERENCE_INVALID'):never=>{throw Error(code);};
 const facts=product.draft.parameters;
 if(product.ownership!=='PLATFORM'||product.status!=='PUBLISHED'||product.draft.category!=='WIND'||facts.kind!=='WIND')invalid();
 const profiles=parameters.items.filter(r=>r.configuration.kind==='PROFILE'&&r.configuration.productId===product.productId
  &&(profileId===null||r.parameterId===profileId));
 if(!profiles.length)invalid('WIND_PRODUCT_PROFILE_MISSING');if(profiles.length!==1)invalid('WIND_HEIGHT_SELECTION_REQUIRED');
 const profile=profiles[0]!.configuration as WindProfile;
 const curves=parameters.items.filter(r=>r.configuration.kind==='CURVE'&&r.configuration.productId===product.productId);
 if(curves.length!==1)invalid('WIND_POWER_CURVE_REQUIRED');const curve=curves[0]!.configuration as WindCurve;
 for(const config of [profile,curve])if(config.productConfigurationVersion!==product.configurationVersion||config.productConfigurationCode!==product.draft.model)invalid();
 for(const [key,fact] of [['ratedPowerKw','ratedPowerKw'],['cutInMS','cutInSpeedMps'],['ratedMS','ratedSpeedMps'],['cutOutMS','cutOutSpeedMps']] as const){
  if(facts.kind!=='WIND'||decimal(facts[fact])!==decimal(curve[key]))invalid();
 }
 let coefficient:string|null=null;
 for(const [key,level] of [['countyObjectId','COUNTY'],['cityObjectId','CITY'],['provinceObjectId','PROVINCE']] as const){
  const id=location[key];if(!id)continue;
  const rows=parameters.items.filter(r=>r.configuration.kind==='REGIONAL'&&r.configuration.regionObjectId===id&&r.configuration.regionLevel===level);
  if(rows.length>1)invalid('WIND_REGIONAL_PARAMETER_AMBIGUOUS');if(rows.length){const c=rows[0]!.configuration;if(c.kind==='REGIONAL')coefficient=c.calculationCoefficient;break;}
 }
 if(coefficient===null)invalid('WIND_REGIONAL_PARAMETER_MISSING');const u=decimal(utilization);if(u<=0n||u>SCALE)invalid('WIND_PREVIEW_INPUT_INVALID');
 return {ratedPowerKw:curve.ratedPowerKw,hubHeightM:profile.hubHeightM,regionalCoefficient:coefficient!,influenceFactor:decimal(profile.hubHeightM)>10n*SCALE?profile.influenceFactor:null,
  generationUtilizationRatio:text(u),curve:{cutInMS:curve.cutInMS,ratedMS:curve.ratedMS,cutOutMS:curve.cutOutMS,points:structuredClone(curve.points)}};
}
export function assembleSceneWindRequest(load:PreviewResult,period:ScenePeriod,wind:{unit:'m/s';heightM:'10';values:number[];missingFlags:boolean[];coverage:[number,number,number,number][]},equipment:SceneWindEquipment,transformer:Pick<SceneTransformer,'ratedCapacityKva'|'safetyRatio'>){
 const timestamps=axis(period);if(load.algorithmVersion!=='5.0.0'||load.hours.length!==8760||load.hours.some((r,i)=>r.length!==6||r[0]!==timestamps[i]))throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');
 if(wind.unit!=='m/s'||wind.heightM!=='10'||wind.values.length!==8760||wind.values.some(v=>typeof v!=='number'||!Number.isFinite(v))||wind.missingFlags.length!==8760||wind.coverage.length!==8760||wind.missingFlags.every(Boolean))throw Error('WIND_RESOURCE_INVALID');
 for(let i=0;i<8760;i++){const flag=wind.missingFlags[i],c=wind.coverage[i];if(typeof flag!=='boolean'||!Array.isArray(c)||c.length!==4||c.some(v=>!Number.isSafeInteger(v)||v<0)||c[0]>c[1]||c[2]>c[3]||flag!==(c[0]===0)||flag&&wind.values[i]!==0)throw Error('WIND_RESOURCE_INVALID');}
 let limit:string|null=null;
 if(transformer.ratedCapacityKva!==null&&transformer.safetyRatio!==null){const c=decimal(transformer.ratedCapacityKva),s=decimal(transformer.safetyRatio);
  if(c<=0n||s<=0n||s>SCALE||c*s%SCALE!==0n)throw Error('WIND_PREVIEW_INPUT_INVALID');limit=text(c*s/SCALE);
 }else if(transformer.ratedCapacityKva!==null||transformer.safetyRatio!==null)throw Error('WIND_PREVIEW_INPUT_INVALID');
 return {schemaVersion:1 as const,operation:'WIND_SCENE_PREVIEW' as const,period:{...period},loadAlgorithmVersion:'5.0.0',timestamps,
  loadKwh:load.hours.map(r=>text(decimal(r[1]))),wind:structuredClone(wind),equipment:structuredClone(equipment),limits:{transformerLimitKw:limit}};
}
export type SceneWindRequest=ReturnType<typeof assembleSceneWindRequest>;
export async function selectSceneWindResource(port:WeatherResourcePort,index:WeatherDistribution,location:WindLocation):Promise<WeatherResourceReference>{
 const leaf=sceneWindLocation(index,location),rows=index.resources.filter(r=>r.regionObjectId===leaf.regionObjectId&&r.level===leaf.level&&r.year===2024);
 if(rows.length!==1)throw Error('WIND_RESOURCE_REQUIRED');const row=await port.month(index.countryCode,leaf.regionObjectId,2024,rows[0]!.resourceVersion,1,'wind_10m_m_s');
 const reference=weatherReference(row.reference);
 if(reference.countryCode!==index.countryCode||reference.regionObjectId!==leaf.regionObjectId||reference.resourceVersion!==rows[0]!.resourceVersion||row.field!=='wind_10m_m_s'||row.unit!=='m/s')throw Error('WIND_RESOURCE_INVALID');
 return reference;
}
export interface SceneWindSelection {countryCode:string;period:ScenePeriod;load:PreviewResult;index:WeatherDistribution;location:WindLocation;product:ProductRecord;profileParameterId:string|null;generationUtilizationRatio:string;weather:WeatherResourceReference;transformer:Pick<SceneTransformer,'ratedCapacityKva'|'safetyRatio'>}
export async function previewSceneWind(selection:SceneWindSelection,weather:WeatherResourcePort,parameters:WindParametersPort,professional:ScenePreviewPort):Promise<SceneWindResult>{
 const pinned=JSON.parse(JSON.stringify(selection)) as SceneWindSelection;
 if(pinned.index.countryCode!==pinned.countryCode||pinned.weather.countryCode!==pinned.countryCode||!professional.wind)throw Error('WIND_COUNTRY_REQUIRED');
 sceneWindLocation(pinned.index,pinned.location);
 // The climate of a province or city comes from the county where its government sits.
 if(!pinned.index.resources.some(row=>row.regionObjectId===pinned.weather.regionObjectId&&row.resourceVersion===pinned.weather.resourceVersion))throw Error('WIND_RESOURCE_INVALID');
 const [records,mapped]=await Promise.all([parameters.read(pinned.product.productId,Object.values(pinned.location).filter((id):id is string=>id!==null)),
  readSceneWeatherField(weather,pinned.weather,'wind_10m_m_s',pinned.period)]);
 if(records.countryCode!==pinned.countryCode||mapped.missingFlags.every(Boolean))throw Error('WIND_RESOURCE_INVALID');
 const equipment=readSceneWindEquipment(pinned.product,records,pinned.location,pinned.profileParameterId,pinned.generationUtilizationRatio);
 return professional.wind(assembleSceneWindRequest(pinned.load,pinned.period,{unit:'m/s',heightM:'10',values:mapped.values,missingFlags:mapped.missingFlags,coverage:mapped.coverage},equipment,pinned.transformer));
}
export interface ScenePeriod {start:string;endExclusive:string}
export interface SceneFutureContext {asOfBusinessMonth:string;sourcePeriod:ScenePeriod}
function sceneSourcePeriod(target:ScenePeriod,context?:SceneFutureContext):ScenePeriod {
 if(!context)return target;
 const future=futureScenePeriod(context.asOfBusinessMonth);
 if(target.start!==future.start||target.endExclusive!==future.endExclusive
  ||context.sourcePeriod.endExclusive!==context.asOfBusinessMonth+'-01')throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 axis(context.sourcePeriod);return context.sourcePeriod;
}
function mapSceneHourlyValues<T>(sourcePeriod:ScenePeriod,targetPeriod:ScenePeriod,values:readonly T[]):T[]{
 const source=axis(sourcePeriod),target=axis(targetPeriod);
 if(values.length!==source.length)throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');
 const byHour=new Map(source.map((stamp,i)=>[stamp.slice(5),i]));
 return target.map(stamp=>{const index=byHour.get(stamp.slice(5));if(index===undefined)throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');return values[index]!;});
}
export interface SceneTransformer {
 ratedCapacityKva:string|null;safetyRatio:string|null;importLimitKw:string|null;exportLimitKw:string|null;
 monthlyDemandLimitKw:Record<string,string|null>;
}
export interface SceneHourlyInputs {
 period:ScenePeriod;loadAlgorithmVersion:string;timestamps:string[];loadKwh:string[];
 gridChargeHeadroomKwh:string[];gridExportLimitKw:string|null;
}
type SceneWeatherField='ghi_w_m2'|'dhi_w_m2'|'dni_w_m2'|'temp_c'|'wind_10m_m_s'|'rh_pct'|'pressure_kpa';
const WEATHER_UNITS:Record<SceneWeatherField,string>={ghi_w_m2:'W/m2',dhi_w_m2:'W/m2',dni_w_m2:'W/m2',temp_c:'degC',wind_10m_m_s:'m/s',rh_pct:'%',pressure_kpa:'kPa'};
export interface SceneMappedWeather {
 period:ScenePeriod;timestamps:string[];reference:WeatherResourceReference;field:SceneWeatherField;unit:string;
 mappingBasis:'REFERENCE_MONTH_DAY_HOUR';values:number[];missingFlags:boolean[];coverage:[number,number,number,number][];
}
const SCALE=10n**24n;
// UI uses south-zero; stored and fixed-runtime azimuth remains north-zero.
// Rotation is involutive, and is used only at preview display/save boundaries.
export function rotatePvAzimuth(value:string):string{
 const angle=decimal(value);if(angle<0n||angle>360n*SCALE)throw Error('PV_AZIMUTH_INVALID');
 return text((angle+180n*SCALE)%(360n*SCALE));
}
function decimal(value:unknown):bigint {
 if(typeof value!=='string'||value.length>160||!/^\d+(?:\.\d{1,24})?$/.test(value))throw Error('SCENE_PREVIEW_INPUT_INVALID');
 const [whole,fraction='']=value.split('.');return BigInt(whole!)*SCALE+BigInt(fraction.padEnd(24,'0'));
}
function text(value:bigint):string{
 const fraction=(value%SCALE).toString().padStart(24,'0').replace(/0+$/,'');return (value/SCALE).toString()+(fraction?'.'+fraction:'');
}
function monthStart(value:string):number{
 if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])-01$/.test(value))throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const result=new Date(value+'T00:00:00Z');if(!Number.isFinite(result.getTime())||result.toISOString().slice(0,10)!==value)throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 return result.getTime();
}
function axis(period:ScenePeriod):string[]{
 const start=monthStart(period.start),end=monthStart(period.endExclusive);
 const [sy,sm]=period.start.split('-').map(Number),[ey,em]=period.endExclusive.split('-').map(Number);
 if((ey!-sy!)*12+em!-sm! !==12)throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const result:string[]=[];
 // UTC is used only as deterministic Gregorian calendar arithmetic, never as a
 // timezone conversion of business timestamps or catalog selection.
 for(let value=start;value<end;value+=3600000){const stamp=new Date(value).toISOString().slice(0,19);if(stamp.slice(5,10)!=='02-29')result.push(stamp);}
 if(result.length!==8760)throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');return result;
}
/** A business-calendar decision, not a host clock/time-zone conversion. */
export function futureScenePeriod(asOfBusinessMonth:string):ScenePeriod {
 if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(asOfBusinessMonth))throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const [year,month]=asOfBusinessMonth.split('-').map(Number);
 const nextYear=year!+(month===12?1:0),nextMonth=month===12?1:month!+1;
 if(nextYear>=9999)throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const start=`${String(nextYear).padStart(4,'0')}-${String(nextMonth).padStart(2,'0')}-01`;
 return {start,endExclusive:`${String(nextYear+1).padStart(4,'0')}-${String(nextMonth).padStart(2,'0')}-01`};
}
/** Preserve the already generated historical realization. Only its application
 * timestamps change; no LOAD call, random seed, weekday or holiday resampling. */
export function mapSceneLoadToPeriod(load:PreviewResult,sourcePeriod:ScenePeriod,targetPeriod:ScenePeriod):PreviewResult {
 const source=axis(sourcePeriod),target=axis(targetPeriod),invalid=()=>{throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');};
 if(load.algorithmVersion!=='5.0.0'||load.hours.length!==source.length
  ||load.hours.some((row,i)=>!Array.isArray(row)||row.length!==6||row[0]!==source[i]))invalid();
 const rows=new Map(load.hours.map(row=>[row[0].slice(5),row]));
 const sourceMonths=new Map(source.map(stamp=>[stamp.slice(5,7),stamp.slice(0,7)]));
 const targets=new Map(target.map(stamp=>[stamp.slice(5,7),stamp.slice(0,7)]));
 if(rows.size!==8760)invalid();
 return {algorithmVersion:load.algorithmVersion,hours:target.map(stamp=>{
  const row=rows.get(stamp.slice(5));if(!row)invalid();
  return [stamp,...JSON.parse(JSON.stringify(row!.slice(1)))] as PreviewResult['hours'][number];
 }),monthlyTargets:load.monthlyTargets.map(row=>{
  const month=row.period.slice(5);if(sourceMonths.get(month)!==row.period||!targets.has(month))invalid();
  return {...row,period:targets.get(month)!};
 })};
}
export function assembleSceneHourlyInputs(load:PreviewResult,period:ScenePeriod,transformer:SceneTransformer):SceneHourlyInputs {
 const timestamps=axis(period);
 if(load.algorithmVersion!=='5.0.0'||!Array.isArray(load.hours)||load.hours.length!==timestamps.length
  ||load.hours.some((row,i)=>!Array.isArray(row)||row.length!==6||row[0]!==timestamps[i]))throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');
 if(transformer.ratedCapacityKva===null||transformer.safetyRatio===null)throw Error('SCENE_PREVIEW_TRANSFORMER_REQUIRED');
 const rated=decimal(transformer.ratedCapacityKva),safety=decimal(transformer.safetyRatio);
 if(rated<=0n||safety<=0n||safety>SCALE)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 // Preserve exact decimal multiplication; reject excess precision rather than
 // round a physical boundary silently. Explicit inputs normally use <=12 places.
 if((rated*safety)%SCALE!==0n)throw Error('SCENE_PREVIEW_INPUT_PRECISION');
 const transformerLimit=rated*safety/SCALE;
 const importLimit=transformer.importLimitKw===null?transformerLimit:decimal(transformer.importLimitKw);
 const baseLimit=importLimit<transformerLimit?importLimit:transformerLimit;
 const months=new Set(timestamps.map(stamp=>stamp.slice(0,7)));
 if(!transformer.monthlyDemandLimitKw||typeof transformer.monthlyDemandLimitKw!=='object'||Array.isArray(transformer.monthlyDemandLimitKw))throw Error('SCENE_PREVIEW_INPUT_INVALID');
 const monthly=new Map<string,bigint>();
 for(const [month,value] of Object.entries(transformer.monthlyDemandLimitKw)){
  if(!months.has(month))throw Error('SCENE_PREVIEW_INPUT_INVALID');if(value!==null)monthly.set(month,decimal(value));
 }
 const loads=load.hours.map(row=>decimal(row[1]));
 const headroom=loads.map((value,i)=>{const demand=monthly.get(timestamps[i]!.slice(0,7));const limit=demand!==undefined&&demand<baseLimit?demand:baseLimit;return text(limit>value?limit-value:0n);});
 const exportLimit=transformer.exportLimitKw===null?null:decimal(transformer.exportLimitKw);
 return {period:{...period},loadAlgorithmVersion:load.algorithmVersion,timestamps,loadKwh:loads.map(text),
  gridChargeHeadroomKwh:headroom,gridExportLimitKw:exportLimit===null?null:text(exportLimit<transformerLimit?exportLimit:transformerLimit)};
}

function weatherReference(value:WeatherResourceReference):WeatherResourceReference {
 if(!value||typeof value.countryCode!=='string'||!/^[A-Z]{2}$/.test(value.countryCode)
  ||typeof value.regionObjectId!=='string'||!value.regionObjectId.trim()||value.sourceYear!==2024
  ||typeof value.resourceVersion!=='string'||! /^[a-f0-9]{64}$/.test(value.resourceVersion)
  ||typeof value.artifactSha256!=='string'||! /^[a-f0-9]{64}$/.test(value.artifactSha256))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 return {countryCode:value.countryCode,regionObjectId:value.regionObjectId,sourceYear:value.sourceYear,
  resourceVersion:value.resourceVersion,artifactSha256:value.artifactSha256};
}
function weatherField(field:SceneWeatherField):string {
 if(!Object.hasOwn(WEATHER_UNITS,field))throw Error('SCENE_PREVIEW_WEATHER_INVALID');return WEATHER_UNITS[field];
}
/** Map the existing exact month DTO, whose array begins at day1/hour0. Source
 * values remain untouched. Like the existing derive_8760 contract, computational
 * zero for a missing point MUST travel with its true missing flag and coverage.
 * This is reference-year mapping, not measured weather for the target year. */
export function mapSceneWeatherMonths(months:readonly WeatherMonth[],period:ScenePeriod,reference:WeatherResourceReference,field:SceneWeatherField):SceneMappedWeather {
 const pinned=weatherReference(reference),unit=weatherField(field),timestamps=axis(period);
 if(!Array.isArray(months)||months.length!==12)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 const byMonth=new Map<number,WeatherMonth>();
 for(const row of months){
  if(!row||!Number.isInteger(row.month)||row.month<1||row.month>12||byMonth.has(row.month)
   ||row.year!==pinned.sourceYear||row.field!==field||row.unit!==unit)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
  const actual=weatherReference(row.reference);
  if(actual.countryCode!==pinned.countryCode||actual.regionObjectId!==pinned.regionObjectId
   ||actual.resourceVersion!==pinned.resourceVersion||actual.artifactSha256!==pinned.artifactSha256)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
  const expected=new Date(Date.UTC(pinned.sourceYear,row.month,0)).getUTCDate()*24;
  if(!Array.isArray(row.values)||!Array.isArray(row.coverage)||row.values.length!==expected||row.coverage.length!==expected)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
  for(let i=0;i<expected;i++){
   const value=row.values[i],cov=row.coverage[i];
   if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
   if(!Array.isArray(cov)||cov.length!==4)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
   for(let j=0;j<4;j++)if(!Number.isSafeInteger(cov[j])||cov[j]!<0)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
   if(cov[0]>cov[1]||cov[2]>cov[3]||(value===null)!==(cov[0]===0))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
  }
  byMonth.set(row.month,row);
 }
 const values:number[]=[],missingFlags:boolean[]=[],coverage:[number,number,number,number][]=[];
 for(const stamp of timestamps){
  const row=byMonth.get(Number(stamp.slice(5,7)))!,index=(Number(stamp.slice(8,10))-1)*24+Number(stamp.slice(11,13));
  const value=row.values[index]!;values.push(value??0);missingFlags.push(value===null);coverage.push([...row.coverage[index]!]);
 }
 return {period:{...period},timestamps,reference:pinned,field,unit,mappingBasis:'REFERENCE_MONTH_DAY_HOUR',values,missingFlags,coverage};
}
export async function readSceneWeatherField(port:WeatherResourcePort,reference:WeatherResourceReference,field:SceneWeatherField,period:ScenePeriod):Promise<SceneMappedWeather> {
 const pinned=weatherReference(reference),target={...period};weatherField(field);axis(target);
 const months=await Promise.all(Array.from({length:12},(_,i)=>port.month(pinned.countryCode,pinned.regionObjectId,
  pinned.sourceYear,pinned.resourceVersion,i+1,field)));
 return mapSceneWeatherMonths(months,target,pinned,field);
}

export interface ScenePvRadiation {
 period:ScenePeriod;timestamps:string[];reference:WeatherResourceReference;
 location:{latitudeDeg:number;longitudeDeg:number;coordinateSource:string};
 timeStandard:'BJT';utcOffsetHours:8;unit:'W/m2';
 ghi:(number|null)[];dni:(number|null)[];dhi:(number|null)[];
 coordinateReference?:WeatherCoordinateReference;
}
function pvWeatherLocation(month:WeatherMonth,pinned:WeatherResourceReference,allowSeatCopy=false):WeatherCoordinateReference {
 const resource=month.resource as unknown as Record<string,unknown>;
 if((resource.level!=='COUNTY'&&(!allowSeatCopy||!['PROVINCE','CITY'].includes(String(resource.level))))||resource.countryCode!==pinned.countryCode||resource.regionObjectId!==pinned.regionObjectId
  ||resource.year!==pinned.sourceYear||resource.resourceVersion!==pinned.resourceVersion
  ||!['LST_VERIFIED_TO_BJT_START_0_23_V1','LST_FIELD_VERIFIED_TO_BJT_START_0_23_V2'].includes(String(resource.normalizationRule)))throw Error('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
 return weatherCoordinates(month,pinned);
}
/** Existing read-only distribution; no implicit county or representative point. */
export async function readSceneCountyIndex(port:WeatherResourcePort,countryCode:string,businessMonth:string):Promise<WeatherDistribution> {
 if(!/^[A-Z]{2}$/.test(countryCode)||!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 const index=await port.distribution(countryCode,businessMonth,false);
 if(index.countryCode!==countryCode||!Array.isArray(index.regions)||!Array.isArray(index.resources))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 return {...index,regions:index.regions.map(row=>({...row})),resources:index.resources
  .filter(row=>row.level==='COUNTY'&&row.year===2024).map(row=>({...row}))};
}
/** Only an explicit county selection obtains a pinned resource reference. */
export async function selectSceneCountyResource(port:WeatherResourcePort,index:WeatherDistribution,countyId:string):Promise<WeatherResourceReference> {
 return (await readSceneCountySelection(port,index,countyId)).reference;
}
export async function readSceneCountySelection(port:WeatherResourcePort,index:WeatherDistribution,countyId:string):Promise<{reference:WeatherResourceReference;referenceTiltDeg:string|null}> {
 const region=index.regions.find(row=>row.regionObjectId===countyId&&row.level==='COUNTY');
 const resources=index.resources.filter(row=>row.regionObjectId===countyId&&row.level==='COUNTY'&&row.year===2024);
 if(!region||resources.length!==1)throw Error('SCENE_PREVIEW_COUNTY_REQUIRED');
 const resource=resources[0]!;
 if(!/^[A-Z]{2}$/.test(index.countryCode)||!/^[a-f0-9]{64}$/.test(resource.resourceVersion))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 const row=await port.month(index.countryCode,countyId,2024,resource.resourceVersion,1,'ghi_w_m2');
 const pinned=weatherReference(row.reference);
 if(row.year!==2024||row.month!==1||row.field!=='ghi_w_m2'||row.unit!=='W/m2'
  ||pinned.countryCode!==index.countryCode||pinned.regionObjectId!==countyId
  ||pinned.resourceVersion!==resource.resourceVersion)throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 pvWeatherLocation(row,pinned);
 const value=row.resource.pvReferenceTilt as Record<string,unknown>|null|undefined;
 if(!value||value.status!=='AVAILABLE')return {reference:pinned,referenceTiltDeg:null};
 if(value.referenceYear!==2024||value.sourceArtifactSha256!==pinned.artifactSha256
  ||value.methodVersion!=='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'||typeof value.tiltDeg!=='string'
  ||!/^\d{1,2}\.\d{2}$/.test(value.tiltDeg)||Number(value.tiltDeg)>90)throw Error('SCENE_PREVIEW_REFERENCE_TILT_INVALID');
 return {reference:pinned,referenceTiltDeg:value.tiltDeg};
}
/** Read exact existing county facts; does not select a county, define project
 * location precedence, or install/persist a new UI default. The caller must
 * already have an explicit reference. Geometry uses the formal BJT axis;
 * historical LST proof offsets are never applied to the normalized data again. */
export async function readScenePvRadiation(port:WeatherResourcePort,reference:WeatherResourceReference,period:ScenePeriod,allowSeatCopy=false):Promise<ScenePvRadiation> {
 const pinned=weatherReference(reference),target={...period};axis(target);
 const fields=['ghi_w_m2','dni_w_m2','dhi_w_m2'] as const;
 const rows=await Promise.all(fields.map(field=>Promise.all(Array.from({length:12},(_,i)=>
  port.month(pinned.countryCode,pinned.regionObjectId,pinned.sourceYear,pinned.resourceVersion,i+1,field)))));
 const mapped=rows.map((months,i)=>mapSceneWeatherMonths(months,target,pinned,fields[i]!));
 let location:ScenePvRadiation['location']|undefined,coordinateReference:WeatherCoordinateReference|undefined;
 for(const months of rows)for(const month of months){
  const actual=pvWeatherLocation(month,pinned,allowSeatCopy);
  if(location&&(location.latitudeDeg!==actual.latitudeDeg||location.longitudeDeg!==actual.longitudeDeg
   ||location.coordinateSource!==actual.coordinateSource))throw Error('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
  if(coordinateReference&&JSON.stringify(coordinateReference)!==JSON.stringify(actual))throw Error('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
  coordinateReference=actual;location={latitudeDeg:actual.latitudeDeg,longitudeDeg:actual.longitudeDeg,coordinateSource:actual.coordinateSource};
 }
 const observations=(item:SceneMappedWeather)=>item.values.map((value,i)=>item.missingFlags[i]?null:value);
 return {period:target,timestamps:mapped[0]!.timestamps,reference:pinned,location:location!,...(coordinateReference?{coordinateReference}:{}),
  timeStandard:'BJT',utcOffsetHours:8,unit:'W/m2',ghi:observations(mapped[0]!),dni:observations(mapped[1]!),dhi:observations(mapped[2]!)};
}

/** Internal preview producer, actual selected product snapshots only. This
 * equivalent circuit does not infer MPPT wiring/ports or publish a model.
 * Explicit recommendations come from the selected published scene record;
 * inverter maximum efficiency is deliberately not multiplied a second time. */
export function assembleScenePvEquipment(panel:ProductRecord,inverter:ProductRecord,
 advanced:PvAdvancedInputs,methods:PublishedSceneMethods,
 areaCoefficients?:{areaUtilizationRatio:string;projectionFactor:string},selectedVoltageAcV?:string|null){
 const selectedPanel=productSnapshot('PV_MODULE',panel),selectedInverter=productSnapshot('PV_INVERTER',inverter);
 const draft=parsePvAdvancedInputs(JSON.parse(JSON.stringify(advanced)),advanced.countryCode);
 const published=parsePublishedSceneMethods(methods,draft.countryCode,draft.sceneId),generation=published?.configuration.pvGeneration;
 if(!published||!generation)throw Error('SCENE_PREVIEW_GENERATION_REQUIRED');
 const positive=(value:unknown)=>{const n=decimal(value);if(n<=0n)throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');return n;};
 const required=(value:unknown)=>{if(value===null||value===undefined)throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');return text(decimal(value));};
 const module=selectedPanel.product.draft.parameters,device=selectedInverter.product.draft.parameters;
 if(module.kind!=='PV_MODULE'||device.kind!=='PV_INVERTER')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const power=positive(module.ratedPowerWp),length=positive(panel.draft.dimensions.lengthMm),width=positive(panel.draft.dimensions.widthMm);
 if(power%1000n!==0n||(length*width)%(SCALE*1000000n)!==0n)throw Error('SCENE_PREVIEW_INPUT_PRECISION');
 const modulePowerKw=text(power/1000n),moduleAreaM2=text(length*width/(SCALE*1000000n));
 const moduleVmpV=text(positive(module.vmpV)),ratedAcKw=text(positive(device.ratedPowerKw));
 const maximumAcKw=device.maximumActivePowerKw===null||device.maximumActivePowerKw===undefined?null:text(positive(device.maximumActivePowerKw));
 if(!['SINGLE','THREE'].includes(String(device.phase)))throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const supported=(device.voltageAcOptionsV?.length?device.voltageAcOptionsV:device.voltageAcV==null?[]:[device.voltageAcV]).map(v=>positive(pvVoltageDecimal(v)));
 const chosen=selectedVoltageAcV??device.voltageAcDefaultV??(supported.length===1?text(supported[0]!):null);
 if(chosen==null)throw Error('SCENE_PREVIEW_VOLTAGE_REQUIRED');
 const voltage=positive(pvVoltageDecimal(chosen));if(!supported.includes(voltage))throw Error('SCENE_PREVIEW_VOLTAGE_UNSUPPORTED');
 const voltageV=text(voltage);
 if(draft.modulesPerString===null||BigInt(draft.modulesPerString)>BigInt(Number.MAX_SAFE_INTEGER))throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const modulesPerString=Number(draft.modulesPerString),oneWayLengthM=required(draft.dcLengthM),acLength=decimal(required(draft.acLengthM));
 const cable=(choice:ProjectProductChoice|null)=>{
  if(choice?.role!=='MATERIAL'||choice.product.draft.parameters.kind!=='MATERIAL'
   ||choice.product.draft.subcategory!=='CABLE')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
  return required(choice.product.draft.parameters.resistanceOhmPerKm);
 };
 const dcResistance=cable(draft.dcCable),acResistance=decimal(cable(draft.acCable));
 const factor=device.phase==='SINGLE'?2n:1n;
 if((acLength*acResistance*factor)%(SCALE*1000n)!==0n)throw Error('SCENE_PREVIEW_INPUT_PRECISION');
 const area=areaCoefficients??published.configuration.methods.find(row=>row.methodId==='PV_AREA')?.parameters;
 if(!area)throw Error('SCENE_PREVIEW_AREA_METHOD_REQUIRED');
 if(positive(area.areaUtilizationRatio)>SCALE)throw Error('SCENE_PREVIEW_INPUT_INVALID');positive(area.projectionFactor);
 return {modulePowerKw,moduleAreaM2,moduleVmpV,inverter:{ratedAcKw,maximumAcKw},
  dcEquivalent:{modulesPerString,oneWayLengthM,resistanceOhmPerKm:dcResistance},
  acLine:{configuration:device.phase==='THREE'?'THREE_PHASE_BALANCED' as const:'SINGLE_PHASE' as const,
   voltageV,powerFactor:required(draft.powerFactor),equivalentResistanceOhm:text(acLength*acResistance*factor/(SCALE*1000n))},
  tiltDeg:required(draft.tiltDeg),azimuthDeg:required(draft.azimuthDeg),groundAlbedo:required(draft.groundAlbedo),
  systemEfficiency:generation.systemEfficiencyRatio,firstYearLid:generation.firstYearLidRatio,dcAcRatio:generation.dcAcRatio,
  areaUtilizationRatio:area.areaUtilizationRatio,projectionFactor:area.projectionFactor,
  methods:published,products:[selectedPanel,selectedInverter,draft.dcCable!,draft.acCable!].map(row=>JSON.parse(JSON.stringify(row)) as ProjectProductChoice)};
}

/** Read-only choices on explicit preview opening. Exact platform scene roles,
 * explicit cable classification and complete pagination; no default selection. */
export async function readScenePvCables(port:ProductPort,source:'PLATFORM'|'PERSONAL'){
 const rows:ProductRecord[]=[],ids=new Set<string>();let total:number|null=null;
 for(let offset=0;;offset+=50){
  const result=await port.list({source,category:'MATERIAL',subcategory:'CABLE',limit:50,offset});
  if(!Number.isSafeInteger(result.total)||result.total<0||result.total>1000||!Array.isArray(result.items)||result.items.length>50
    ||total!==null&&result.total!==total)throw Error('SCENE_PRODUCT_NOT_CURRENT');
  total=result.total;
  for(const row of result.items){
   if(row.ownership!==source||row.draft.category!=='MATERIAL'||row.draft.subcategory!=='CABLE'||source==='PLATFORM'&&row.status!=='PUBLISHED'||ids.has(row.productId))throw Error('SCENE_PRODUCT_NOT_CURRENT');
   productSnapshot('MATERIAL',row);ids.add(row.productId);rows.push(row);
  }
  if(rows.length===total)return rows;
  if(rows.length>total||result.items.length!==50)throw Error('SCENE_PRODUCT_NOT_CURRENT');
 }
}
export async function readScenePvProducts(port:ProductPort,scene:SceneProductRecord,source:'PLATFORM'|'PERSONAL'){
 const actual=validateScene(scene);
 if(actual.association.modelCode!=='PV'||!['PLATFORM','PERSONAL'].includes(source))throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 function check(row:ProductRecord,category:'PV_INVERTER'|'MATERIAL',id?:string){
  if(row.ownership!==source||row.draft.category!==category||(id!==undefined&&row.productId!==id)
    ||(source==='PLATFORM'&&row.status!=='PUBLISHED'))throw Error('SCENE_PRODUCT_NOT_CURRENT');
  productSnapshot(category,row);return row;
 }
 async function pages(){
  const category='PV_INVERTER' as const;
  const rows:ProductRecord[]=[],ids=new Set<string>();let total:number|null=null;
  for(let offset=0;;offset+=50){
   const result=await port.list({source,category,limit:50,offset});
   if(!Number.isSafeInteger(result.total)||result.total<0||!Array.isArray(result.items)||result.items.length>50
     ||(total!==null&&result.total!==total))throw Error('SCENE_PRODUCT_NOT_CURRENT');
   total=result.total;
   for(const row of result.items){check(row,category);if(ids.has(row.productId))throw Error('SCENE_PRODUCT_NOT_CURRENT');ids.add(row.productId);rows.push(row);}
   if(rows.length===total)break;
   if(rows.length>total||result.items.length!==50)throw Error('SCENE_PRODUCT_NOT_CURRENT');
  }
  return rows;
 }
 const roles=actual.association.roles,ids=[...new Set([...roles.PV_INVERTER??[],...roles.PV_INVERTER_1500_800??[],...roles.PV_INVERTER_1600_1000??[]])];
 const [inverters,cables]=await Promise.all([source==='PLATFORM'?Promise.all(ids.map(async id=>check(await port.read(source,id),'PV_INVERTER',id))):pages(),readScenePvCables(port,source)]);
 return {inverters,cables};
}

export interface ScenePvLimits {
 availableAreaM2:string;capacityQuantumKw:string;maximumCapacityKw:string;
 maxCandidateEvaluations:number;referenceIrradianceKwPerM2:string;
}
/** The approved roof cap is the only business capacity range. Reuse the
 * exact area formula; the transport quantum/budget are not another user input. */
export function scenePvLimitsFromArea(panel:ProductRecord,area:string,
 coefficients:Pick<PvFacts,'areaUtilizationRatio'|'projectionFactor'>):ScenePvLimits {
 const parameters=panel.draft.parameters;
 if(parameters.kind!=='PV_MODULE')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const sizing=pvAreaSizing({areaM2:area,lengthMm:panel.draft.dimensions.lengthMm??null,
  widthMm:panel.draft.dimensions.widthMm??null,ratedPowerWp:parameters.ratedPowerWp??null,...coefficients});
 const wp=decimal(parameters.ratedPowerWp),available=decimal(area);
 if(wp<=0n||wp%1000n!==0n)throw Error('SCENE_PREVIEW_INPUT_PRECISION');
 const quantum=wp/1000n,budget=BigInt(sizing.count)+3n;
 if(budget>BigInt(Number.MAX_SAFE_INTEGER))throw Error('SCENE_PREVIEW_RESOURCE_LIMIT');
 return {availableAreaM2:text(available),capacityQuantumKw:text(quantum),maximumCapacityKw:text(quantum*BigInt(sizing.count)),
  maxCandidateEvaluations:Number(budget),referenceIrradianceKwPerM2:'1'};
}
/** Explicit simulation range; STC1kW/m² only normalizes actual rated Wp.
 * Candidate budget covers the entire component grid plus existing references,
 * never a policy cap or sampled approximation. No user maximum is invented. */
export function scenePvLimitsFromMaximum(panel:ProductRecord,maximum:string,area:string):ScenePvLimits {
 const parameters=panel.draft.parameters;
 if(parameters.kind!=='PV_MODULE')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const wp=decimal(parameters.ratedPowerWp),upper=decimal(maximum),available=decimal(area);
 if(wp<=0n||wp%1000n!==0n||upper<=0n)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 const quantum=wp/1000n,budget=upper/quantum+3n;
 if(budget>BigInt(Number.MAX_SAFE_INTEGER))throw Error('SCENE_PREVIEW_RESOURCE_LIMIT');
 return {availableAreaM2:text(available),capacityQuantumKw:text(quantum),maximumCapacityKw:text(upper),
  maxCandidateEvaluations:Number(budget),referenceIrradianceKwPerM2:'1'};
}
export interface SceneStoragePhysicalInputs {
 parameterSnapshotId:string;minSocPercent:string|null;maxSocPercent:string|null;
 sohPercent:string|null;auxiliaryBatteryLossKwh:readonly (string|null)[];
}
/** Read-only selected facts. Manufacturer SOC is not a user input, business
 * capacity is not actual rated energy, and PCS/continuous/output power cannot
 * substitute for a missing separately rated charge/discharge power. */
export function assembleSceneStorageEquipment(record:ProductRecord,inputs:SceneStoragePhysicalInputs){
 const selected=productSnapshot('STORAGE',record),parameters=selected.product.draft.parameters;
 if(parameters.kind!=='STORAGE')throw Error('SCENE_PREVIEW_STORAGE_EQUIPMENT_REQUIRED');
 const required=(value:unknown,positive=false)=>{
  if(value===null||value===undefined)throw Error('SCENE_PREVIEW_STORAGE_EQUIPMENT_REQUIRED');
  const result=decimal(value);if(positive&&result<=0n)throw Error('SCENE_PREVIEW_STORAGE_EQUIPMENT_REQUIRED');return result;
 };
 const percent=(value:unknown,positive=false)=>{
  const n=required(value,positive);if(n>100n*SCALE)throw Error('SCENE_PREVIEW_STORAGE_INPUT_INVALID');
  if(n%100n!==0n)throw Error('SCENE_PREVIEW_INPUT_PRECISION');return n/100n;
 };
 const minimum=percent(inputs.minSocPercent),maximum=percent(inputs.maxSocPercent),soh=percent(inputs.sohPercent);
 if(minimum>maximum||typeof inputs.parameterSnapshotId!=='string'||!inputs.parameterSnapshotId.trim()
  ||inputs.parameterSnapshotId!==inputs.parameterSnapshotId.trim()||!Array.isArray(inputs.auxiliaryBatteryLossKwh)
  ||inputs.auxiliaryBatteryLossKwh.length!==8760)throw Error('SCENE_PREVIEW_STORAGE_INPUT_INVALID');
 return {product:{productId:selected.product.productId,configurationVersion:selected.product.configurationVersion,
  ratedEnergyKwh:text(required(parameters.ratedEnergyKwh,true)),ratedChargePowerKw:text(required(parameters.ratedChargePowerKw)),
  ratedDischargePowerKw:text(required(parameters.ratedDischargePowerKw))},
  physics:{parameterSnapshotId:inputs.parameterSnapshotId,minSoc:text(minimum),maxSoc:text(maximum),
   chargeEfficiency:text(percent(parameters.chargeEfficiencyPercent,true)),
   dischargeEfficiency:text(percent(parameters.dischargeEfficiencyPercent,true)),soh:text(soh),
   auxiliaryBatteryLossKwh:inputs.auxiliaryBatteryLossKwh.map(value=>text(required(value)))},products:[selected]};
}
export interface SceneTariffSelection {
 scope:CatalogContentScope;provinceObjectId:string;cityObjectId:string|null;countyObjectId:string|null;
 dimensions:Record<string,string|boolean>;
 releaseIds:Record<string,{touReleaseId:string|null;tariffReleaseId:string|null}>;
}
/** Read original GEO and classified owners for each actual business month.
 * No complete-package scan, guessed area, latest-month fallback or write. */
export async function readSceneTariffPrices(workflow:CatalogQueryWorkflow,period:ScenePeriod,selection:SceneTariffSelection,context?:SceneFutureContext,includeFacts=false){
 const sourcePeriod=sceneSourcePeriod(period,context);
 const pinned=JSON.parse(JSON.stringify(selection)) as SceneTariffSelection,stamps=axis(sourcePeriod);
 const months=[...new Set(stamps.map(stamp=>stamp.slice(0,7)))],invalid=()=>{throw Error('SCENE_PREVIEW_TARIFF_SELECTION_INVALID');};
 if(pinned.scope.countryCode!=='CN')throw Error('SCENE_PREVIEW_TARIFF_COUNTRY_UNSUPPORTED');
 const allowed=new Set(['userCategory','userType','voltageLevel','billingMode','city','gridZone','capacityBand','priceComponent','taxIncluded']);
 if(!pinned.provinceObjectId||!pinned.dimensions||Object.keys(pinned.dimensions).some(key=>!allowed.has(key))
  ||['userCategory','userType','voltageLevel','billingMode'].some(key=>typeof pinned.dimensions[key]!=='string'||!(pinned.dimensions[key] as string).trim())
  ||!pinned.releaseIds||Object.keys(pinned.releaseIds).length!==months.length||months.some(month=>!pinned.releaseIds[month]))invalid();
 const facts:Record<string,SceneTariffMonthFacts|null>={},refs:SceneTariffSelection['releaseIds']={};
 let identity:string|null=null;
 const sameCatalog=(entry:{packageId:string;formalRevision:number})=>{
  const current=entry.packageId+':'+entry.formalRevision;
  if(identity!==null&&identity!==current)throw Error('SCENE_PREVIEW_TARIFF_CATALOG_CHANGED');identity=current;
 };
 let fixedTou:Awaited<ReturnType<CatalogQueryWorkflow['query']>>|null=null;
 if(context){
  const dimensions:Record<string,string>={provinceObjectId:pinned.provinceObjectId,catalogType:'tou-plans'};
  if(pinned.cityObjectId!==null)dimensions.cityObjectId=pinned.cityObjectId;
  if(pinned.countyObjectId!==null)dimensions.countyObjectId=pinned.countyObjectId;
  const geo=await workflow.geo(pinned.scope,{priceAreaObjectId:'',month:context.asOfBusinessMonth,dimensions});sameCatalog(geo);
  if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
  fixedTou=await workflow.query(pinned.scope,{catalogType:'tou-plans',priceAreaObjectId:geo.response.priceAreaObjectId,month:context.asOfBusinessMonth,dimensions:{}});sameCatalog(fixedTou);
  if(fixedTou.response.status!=='RESOLVED'||!fixedTou.response.record)throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
 }
 for(const month of months){
  const expected=pinned.releaseIds[month]!;
  if(Object.keys(expected).sort().join('|')!=='tariffReleaseId|touReleaseId'
   ||Object.values(expected).some(value=>value!==null&&(typeof value!=='string'||!value.trim())))invalid();
  const dimensions:Record<string,string>={provinceObjectId:pinned.provinceObjectId,catalogType:'tou-plans'};
  if(pinned.cityObjectId!==null)dimensions.cityObjectId=pinned.cityObjectId;
  if(pinned.countyObjectId!==null)dimensions.countyObjectId=pinned.countyObjectId;
  const geo=await workflow.geo(pinned.scope,{priceAreaObjectId:'',month,dimensions});sameCatalog(geo);
  const references={touReleaseId:null as string|null,tariffReleaseId:null as string|null};refs[month]=references;facts[month]=null;
  if(geo.response.status!=='RESOLVED'){
   if(!['MISSING','STOPPED','UNRESOLVED','NO_EFFECTIVE_RELEASE'].includes(geo.response.status)
    ||expected.touReleaseId!==null||expected.tariffReleaseId!==null)invalid();continue;
  }
  const priceAreaObjectId=geo.response.priceAreaObjectId!;
  const tou=fixedTou??await workflow.query(pinned.scope,{catalogType:'tou-plans',priceAreaObjectId,month,dimensions:{}});sameCatalog(tou);
  const price=await workflow.query(pinned.scope,{catalogType:'proxy-tariffs',priceAreaObjectId,month,dimensions:pinned.dimensions});sameCatalog(price);
  for(const [key,category,row] of [
   ['touReleaseId','TOU_PLAN',tou.response],['tariffReleaseId','PROXY_TARIFF',price.response]] as const){
   const record=row.record;
   if(!['RESOLVED','MISSING','STOPPED','UNRESOLVED'].includes(row.status))invalid();
   if(record){
    references[key]=record.release.releaseId;
    if(record.release.status!=='PUBLISHED'||record.release.categoryCode!==category
     ||record.release.scopeType!==pinned.scope.scopeType||(record.release.ownerOemId??null)!==pinned.scope.ownerOemId)invalid();
   }
   if(references[key]!==expected[key])invalid();
  }
  if(tou.response.status!=='RESOLVED'||price.response.status!=='RESOLVED')continue;
  const data=price.response.record!.data;
  if(data.billingPeriod!==month||Object.entries(pinned.dimensions).some(([key,value])=>data[key]!==value))invalid();
  facts[month]={periods:tou.response.record!.data.periods,currency:data.currency,energyUnit:data.energyUnit,rates:data.rates,agencyPurchasePriceCnyPerKwh:readAgencyPrice(data)};
 }
 const sourcePrices=sceneTariffHourPrices(pinned.scope.countryCode,sourcePeriod,facts);
 return {timestamps:axis(period),priceCnyPerKwh:context?mapSceneHourlyValues(sourcePeriod,period,sourcePrices.priceCnyPerKwh):sourcePrices.priceCnyPerKwh,releaseIds:refs,
  ...(includeFacts?{facts,sourceTimestamps:stamps}: {})};
}

export interface SceneTariffMonthFacts {
 agencyPurchasePriceCnyPerKwh?:string|null;
 periods:{month:number;dayTypeCode:string;startMinute:number;endMinute:number;tierCode:string;order:number}[];
 currency:string;energyUnit:string;rates:{tierCode:string;energyPrice:string|null}[];
}
/** Private projection of selected domestic ALL_DAYS facts, not a catalog value.
 * Exact minute weights; complete natural hours; a single HALF_UP four-place
 * exit. Missing is never divided by covered minutes or filled with zero. */
export function sceneTariffHourPrices(country:string,period:ScenePeriod,months:Record<string,SceneTariffMonthFacts|null>){
 if(country!=='CN')throw Error('SCENE_PREVIEW_TARIFF_COUNTRY_UNSUPPORTED');
 const pinned=JSON.parse(JSON.stringify(months)) as typeof months,stamps=axis(period),projected=new Map<string,(string|null)[]>();
 for(const month of new Set(stamps.map(stamp=>stamp.slice(0,7)))){
  const row=pinned[month],values=Array<string|null>(24).fill(null);projected.set(month,values);
  if(row==null)continue;
  if(row.currency!=='CNY'||row.energyUnit!=='CNY/kWh'||!Array.isArray(row.periods)||!Array.isArray(row.rates))throw Error('SCENE_PREVIEW_TARIFF_INPUT_INVALID');
  const rates=new Map<string,bigint|null>();
  for(const rate of row.rates){
   if(rates.has(rate.tierCode))throw Error('SCENE_PREVIEW_TARIFF_INPUT_INVALID');
   const value=rate.energyPrice;
   if(value!==null){const negative=value.startsWith('-'),n=decimal(negative?value.slice(1):value);rates.set(rate.tierCode,negative?-n:n);}
   else rates.set(rate.tierCode,null);
  }
  const seen=new Set<number>(),minutePrices=Array<bigint|null|undefined>(1440).fill(undefined);
  for(const interval of row.periods.filter(item=>item.month===Number(month.slice(5)))){
   if(interval.dayTypeCode!=='ALL_DAYS')throw Error('SCENE_PREVIEW_TARIFF_CALENDAR_UNSUPPORTED');
   const start=interval.startMinute,end=interval.endMinute;
   if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end>1440||end<=start)throw Error('SCENE_PREVIEW_TARIFF_INPUT_INVALID');
   for(let minute=start;minute<end;minute++){
    if(seen.has(minute))throw Error('SCENE_PREVIEW_TARIFF_INPUT_INVALID');seen.add(minute);
    minutePrices[minute]=rates.get(interval.tierCode)??null;
   }
  }
  for(let hour=0;hour<24;hour++){
   const slots=minutePrices.slice(hour*60,(hour+1)*60);if(slots.some(value=>value===null||value===undefined))continue;
   const weighted=slots.reduce<bigint>((sum,value)=>sum+value!,0n),denominator=60n*(SCALE/10000n);
   const magnitude=weighted<0n?-weighted:weighted;
   let units=magnitude/denominator;if(2n*(magnitude%denominator)>=denominator)units++;
   values[hour]=(weighted<0n&&units!==0n?'-':'')+(units/10000n).toString()+'.'+(units%10000n).toString().padStart(4,'0');
  }
 }
 return {timestamps:stamps,priceCnyPerKwh:stamps.map(stamp=>projected.get(stamp.slice(0,7))![Number(stamp.slice(11,13))]!)};
}

/** Existing Spot owner supplies original hour values, not its band averages.
 * Every business month and release is explicit. Missing stays null; no refresh,
 * inherited node choice, other month, or time-zone conversion is added here. */
export async function readSceneSpotPrices(port:SpotPricePort,context:SpotContext,hourly:SceneHourlyInputs,
 releases:Record<string,string>){
 const selected=JSON.parse(JSON.stringify(context)) as SpotContext,frame=JSON.parse(JSON.stringify(hourly)) as SceneHourlyInputs;
 const pinned={...releases},stamps=axis(frame.period),months=[...new Set(stamps.map(stamp=>stamp.slice(0,7)))];
 const invalid=()=>{throw Error('SCENE_PREVIEW_SPOT_SELECTION_INVALID');};
 if(!['CN','VN'].includes(selected.countryCode)||!selected.nodeId||!selected.regionObjectIds?.length
  ||frame.loadAlgorithmVersion!=='5.0.0'||frame.timestamps.length!==8760
  ||stamps.some((stamp,i)=>frame.timestamps[i]!==stamp)||Object.keys(pinned).length!==months.length
  ||months.some(month=>typeof pinned[month]!=='string'||!pinned[month]!.trim()))invalid();
 const rows=await Promise.all(months.map(month=>port.month(selected,month,pinned[month])));
 const prices=new Map<string,string|null>();
 rows.forEach((row,index)=>{
  if(row===null)return;
  const month=months[index]!;
  if(row.countryCode!==selected.countryCode||row.nodeId!==selected.nodeId||row.billingPeriod!==month
   ||row.releaseId!==pinned[month]||!selected.regionObjectIds!.includes(row.regionObjectId)||!Array.isArray(row.hourly))invalid();
  for(const hour of row.hourly!){
   if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00$/.test(hour.timestamp)||!hour.timestamp.startsWith(month)
    ||hour.durationMinutes!==60||prices.has(hour.timestamp))invalid();
   const value=hour.priceCnyPerKwh;
   if(value!==null){
    const negative=value.startsWith('-');decimal(negative?value.slice(1):value);
   }
   prices.set(hour.timestamp,value);
  }
 });
 return {timestamps:[...stamps],priceCnyPerKwh:stamps.map(stamp=>prices.has(stamp)?prices.get(stamp)!:null),releases:pinned};
}

export interface SceneStorageNumeric {
 contractId:string;version:number;inputScale:4;maxIntegerDigits:number;maxFractionDigits:number;checkedIntegerBits:number;
 maxCandidateEvaluations:number;maxSolverIterationsPerCandidate:number;maxEnergyLots:number;maxOverlappingReserveWindows:number;
}
export interface SceneStorageCapacity {
 policyId:string;version:number;lowerBoundKwh:string;upperBoundKwh:string;quantumKwh:string;
 lowerSource:string;upperSource:string;upperMarginPolicy:string;
}
export interface SceneStorageOpportunityInputs {
 countryCode:'CN'|'VN';timestamps:readonly string[];loadKwh:readonly (string|null)[];upstreamFingerprint:string;
 moduleOrder:'RENEWABLES_BEFORE_STORAGE'|'STORAGE_BEFORE_RENEWABLES';
 dispatchObjective:'RENEWABLE_ABSORPTION_FIRST'|'TOU_ARBITRAGE_FIRST';
 sourceAllocation:'WIND_FIRST'|'PV_FIRST'|'BALANCED_50_50_TRANSFER';
 loadDeliveredSpaceKwh:readonly (string|null)[];avoidedPurchasePriceCnyPerKwh:readonly (string|null)[];
 sources:{countryCode:'CN'|'VN';sourceType:'GRID'|'WIND'|'PV';sourceSnapshotId:string;ownerId:string;
  availableAcKwh:readonly (string|null)[];priceCnyPerKwh:readonly (string|null)[]}[];
}
export type SceneStorageRequest=ReturnType<typeof assembleSceneStorageRequest>;
export interface SceneStoragePreviewSelection<T=SceneStorageOpportunityInputs> {
 countryCode:string;load:PreviewResult;period:ScenePeriod;transformer:SceneTransformer;
 record:ProductRecord;physical:SceneStoragePhysicalInputs;opportunity:T;
 numeric:SceneStorageNumeric;capacity:SceneStorageCapacity|null;minimumSpread:string|null;
}
/** Pin the complete explicit frame before professional execution. This action
 * does not choose products, infer prices/surplus, Save, or publish parameters. */
export async function previewSceneStorage<T extends SceneStorageOpportunityInputs|SceneStorageSourceSelection=SceneStorageOpportunityInputs>(selection:SceneStoragePreviewSelection<T>,professional:ScenePreviewPort,
 opportunityBuilder:null|((hourly:SceneHourlyInputs,upstream:T)=>Promise<SceneStorageOpportunityInputs>)=null):Promise<SceneStorageResult>{
 const pinned=JSON.parse(JSON.stringify(selection)) as SceneStoragePreviewSelection<T>;
 if(pinned.countryCode!==pinned.opportunity.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
 if(!opportunityBuilder)throw Error('SCENE_PREVIEW_RUNTIME_UNAVAILABLE');
 const hourly=assembleSceneHourlyInputs(pinned.load,pinned.period,pinned.transformer);
 const equipment=assembleSceneStorageEquipment(pinned.record,pinned.physical);
 // No second LOAD call: the fixed Application function derives the frame from
 // this actual result and pinned owner facts. The value check below is necessary
 // but is not a substitute for a real load-dependent upstream producer.
 const opportunity=await opportunityBuilder(JSON.parse(JSON.stringify(hourly)) as SceneHourlyInputs,pinned.opportunity);
 if(opportunity.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
 return professional.storage(assembleSceneStorageRequest(hourly,equipment,opportunity,pinned.numeric,pinned.capacity,pinned.minimumSpread));
}
/** Fixed professional request. The caller supplies exact hourly price/surplus
 * frames and explicit bounds; this never reads a catalog, derives hourly prices
 * from month averages, infers surplus, chooses a country or publishes defaults. */
export function assembleSceneStorageRequest(hourly:SceneHourlyInputs,equipment:ReturnType<typeof assembleSceneStorageEquipment>,
 opportunity:SceneStorageOpportunityInputs,numeric:SceneStorageNumeric,capacity:SceneStorageCapacity|null,minimumSpread:string|null){
 const expected=axis(hourly.period),invalid=()=>{throw Error('SCENE_PREVIEW_STORAGE_INPUT_INVALID');};
 if(hourly.loadAlgorithmVersion!=='5.0.0'||hourly.timestamps.length!==8760||opportunity.timestamps.length!==8760
  ||expected.some((stamp,i)=>hourly.timestamps[i]!==stamp||opportunity.timestamps[i]!==stamp))throw Error('SCENE_PREVIEW_AXIS_MISMATCH');
 const identity=(value:unknown)=>{if(typeof value!=='string'||!value.trim()||value!==value.trim())invalid();return value as string;};
 const series=(values:readonly (string|null)[],signed=false)=>{
  if(!Array.isArray(values)||values.length!==8760)invalid();
  return values.map(value=>{
   if(typeof value!=='string')invalid();
   const negative=signed&&(value as string).startsWith('-'),n=decimal(negative?(value as string).slice(1):value);
   return (negative&&n!==0n?'-':'')+text(n);
  });
 };
 const actualLoad=series(hourly.loadKwh),frameLoad=series(opportunity.loadKwh);
 if(frameLoad.some((value,index)=>value!==actualLoad[index]))throw Error('SCENE_PREVIEW_LOAD_FRAME_MISMATCH');
 if(!['CN','VN'].includes(opportunity.countryCode)||!['RENEWABLES_BEFORE_STORAGE','STORAGE_BEFORE_RENEWABLES'].includes(opportunity.moduleOrder)
  ||!['RENEWABLE_ABSORPTION_FIRST','TOU_ARBITRAGE_FIRST'].includes(opportunity.dispatchObjective)
  ||!['WIND_FIRST','PV_FIRST','BALANCED_50_50_TRANSFER'].includes(opportunity.sourceAllocation)
  ||!Array.isArray(opportunity.sources)||opportunity.sources.length<1||opportunity.sources.length>3)invalid();
 const seen=new Set<string>(),sources=opportunity.sources.map(source=>{
  if(source.countryCode!==opportunity.countryCode||!['GRID','WIND','PV'].includes(source.sourceType)||seen.has(source.sourceType))invalid();
  seen.add(source.sourceType);
  return {sourceType:source.sourceType,sourceSnapshotId:identity(source.sourceSnapshotId),ownerId:identity(source.ownerId),
   pathType:source.sourceType==='GRID'?'GRID_TOU_ARBITRAGE':'RENEWABLE_ABSORPTION_DRIVEN',
   availableAcKwh:series(source.availableAcKwh),priceCnyPerKwh:series(source.priceCnyPerKwh,true)};
 });
 if(opportunity.moduleOrder==='STORAGE_BEFORE_RENEWABLES'&&(seen.size!==1||!seen.has('GRID')||opportunity.dispatchObjective!=='TOU_ARBITRAGE_FIRST'))invalid();
 identity(numeric.contractId);
 if(numeric.inputScale!==4
  ||Object.entries(numeric).some(([key,value])=>key!=='contractId'&&(!Number.isSafeInteger(value)||Number(value)<=0)))invalid();
 // Explicit null selects the professional entry's approved annual Q/36.5
 // domain. Never estimate that upper bound here or alter resource protection.
 if(capacity!==null){
  identity(capacity.policyId);identity(capacity.lowerSource);identity(capacity.upperSource);identity(capacity.upperMarginPolicy);
  if(!Number.isSafeInteger(capacity.version)||capacity.version<=0)invalid();
  const lower=decimal(capacity.lowerBoundKwh),upper=decimal(capacity.upperBoundKwh),quantum=decimal(capacity.quantumKwh);
  if(lower<=0n||upper<lower||quantum<=0n)invalid();
 }
 return {schemaVersion:1 as const,operation:'STORAGE_SCENE_PREVIEW' as const,loadAlgorithmVersion:hourly.loadAlgorithmVersion,
  numeric:{...numeric},product:{...equipment.product},physics:JSON.parse(JSON.stringify(equipment.physics)) as typeof equipment.physics,
  capacityPolicy:capacity===null?null:{...capacity},minimumSpread:minimumSpread===null?null:text(decimal(minimumSpread)),
  opportunity:{countryCode:opportunity.countryCode,period:{...hourly.period},timestamps:[...expected],hourIndices:expected.map((_,i)=>i),
   upstreamFingerprint:identity(opportunity.upstreamFingerprint),moduleOrder:opportunity.moduleOrder,
   dispatchObjective:opportunity.dispatchObjective,sourceAllocation:opportunity.sourceAllocation,
   loadKwh:series(hourly.loadKwh),gridChargeHeadroomKwh:series(hourly.gridChargeHeadroomKwh),
   loadDeliveredSpaceKwh:series(opportunity.loadDeliveredSpaceKwh),
   avoidedPurchasePriceCnyPerKwh:series(opportunity.avoidedPurchasePriceCnyPerKwh,true),sources}};
}
export type ScenePvRequest=ReturnType<typeof assembleScenePvRequest>;
export type ScenePvGenerationRequest=Omit<ScenePvRequest,'operation'|'limits'>&{operation:'PV_FIRST_YEAR_GENERATION';installedCapacityKw:string};
/** Fixed professional request: only physical inputs, not catalog/DB commands.
 * Resource/product/rule references remain in the Application's selected values.
 * Engineering budgets do not redefine the explicit complete capacity domain. */
export function assembleScenePvRequest(hourly:SceneHourlyInputs,radiation:ScenePvRadiation,
 equipment:ReturnType<typeof assembleScenePvEquipment>,transformer:SceneTransformer,limits:ScenePvLimits){
 const expected=axis(hourly.period);
 if(hourly.loadAlgorithmVersion!=='5.0.0'||hourly.loadKwh.length!==8760||hourly.timestamps.length!==8760
   ||radiation.period.start!==hourly.period.start||radiation.period.endExclusive!==hourly.period.endExclusive
   ||radiation.timestamps.length!==8760||expected.some((stamp,i)=>hourly.timestamps[i]!==stamp||radiation.timestamps[i]!==stamp))throw Error('SCENE_PREVIEW_AXIS_MISMATCH');
 if(transformer.ratedCapacityKva===null||transformer.safetyRatio===null)throw Error('SCENE_PREVIEW_TRANSFORMER_REQUIRED');
 const rated=decimal(transformer.ratedCapacityKva),safety=decimal(transformer.safetyRatio);
 if(rated<=0n||safety<=0n||safety>SCALE||(rated*safety)%SCALE!==0n)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 const quantity=(value:string,positive=false)=>{const n=decimal(value);if(positive&&n<=0n)throw Error('SCENE_PREVIEW_INPUT_INVALID');return text(n);};
 if(!Number.isSafeInteger(limits.maxCandidateEvaluations)||limits.maxCandidateEvaluations<=0)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 if(radiation.timeStandard!=='BJT'||radiation.utcOffsetHours!==8||radiation.unit!=='W/m2'
   ||[radiation.ghi,radiation.dni,radiation.dhi].some(values=>values.length!==8760||values.some(v=>v!==null&&(typeof v!=='number'||!Number.isFinite(v)))))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 const {methods:unusedMethods,products:unusedProducts,...physical}=equipment;
 return {schemaVersion:1 as const,operation:'PV_SCENE_PREVIEW' as const,period:{...hourly.period},loadAlgorithmVersion:hourly.loadAlgorithmVersion,
  timestamps:[...hourly.timestamps],loadKwh:hourly.loadKwh.map(v=>quantity(v)),
  radiation:{timeStandard:radiation.timeStandard,utcOffsetHours:radiation.utcOffsetHours,unit:radiation.unit,
   latitudeDeg:radiation.location.latitudeDeg,longitudeDeg:radiation.location.longitudeDeg,
   ghi:[...radiation.ghi],dni:[...radiation.dni],dhi:[...radiation.dhi]},
  equipment:{...JSON.parse(JSON.stringify(physical)) as typeof physical,referenceIrradianceKwPerM2:quantity(limits.referenceIrradianceKwPerM2,true)},
  limits:{availableAreaM2:quantity(limits.availableAreaM2),transformerLimitKw:text(rated*safety/SCALE),
   capacityQuantumKw:quantity(limits.capacityQuantumKw,true),maximumCapacityKw:quantity(limits.maximumCapacityKw),maxCandidateEvaluations:limits.maxCandidateEvaluations}};
}

export interface ScenePvPreviewSelection {
 countryCode:string;load:PreviewResult;period:ScenePeriod;transformer:SceneTransformer;
 panel:ProductRecord;inverter:ProductRecord;advanced:PvAdvancedInputs;methods:PublishedSceneMethods;
 weather:WeatherResourceReference;limits:ScenePvLimits;
 areaCoefficients?:{areaUtilizationRatio:string;projectionFactor:string};
 selectedVoltageAcV?:string|null;
}
export interface ScenePvTierGeometry {countryCode:string;sceneId:string;tiltDeg:string|null;azimuthDeg:string|null;groundAlbedo:string|null}
export function assembleScenePvTierEquipment(panel:ProductRecord,geometry:ScenePvTierGeometry,methods:PublishedSceneMethods,
 areaCoefficients?:{areaUtilizationRatio:string;projectionFactor:string},totalEfficiencyRatio?:string){
 const selected=productSnapshot('PV_MODULE',panel),published=parsePublishedSceneMethods(methods,geometry.countryCode,geometry.sceneId);
 if(!published?.configuration.pvTier)throw Error('SCENE_PREVIEW_TIER_METHOD_REQUIRED');
 const positive=(value:unknown)=>{const n=decimal(value);if(n<=0n)throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');return n;};
 const module=selected.product.draft.parameters;if(module.kind!=='PV_MODULE')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const power=positive(module.ratedPowerWp),length=positive(panel.draft.dimensions.lengthMm),width=positive(panel.draft.dimensions.widthMm);
 if(power%1000n!==0n||length*width%(SCALE*1000000n)!==0n)throw Error('SCENE_PREVIEW_INPUT_PRECISION');
 const area=areaCoefficients??published.configuration.methods.find(row=>row.methodId==='PV_AREA')?.parameters;
 if(!area)throw Error('SCENE_PREVIEW_AREA_METHOD_REQUIRED');
 const efficiency=positive(totalEfficiencyRatio??published.configuration.pvTier.totalEfficiencyRatio);
 if(efficiency>SCALE||positive(area.areaUtilizationRatio)>SCALE)throw Error('SCENE_PREVIEW_INPUT_INVALID');positive(area.projectionFactor);
 const tilt=decimal(geometry.tiltDeg),azimuth=decimal(geometry.azimuthDeg),albedo=decimal(geometry.groundAlbedo);
 if(tilt>180n*SCALE||azimuth>360n*SCALE||albedo>SCALE)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 return {modulePowerKw:text(power/1000n),moduleAreaM2:text(length*width/(SCALE*1000000n)),
  tiltDeg:text(tilt),azimuthDeg:text(azimuth),groundAlbedo:text(albedo),totalEfficiencyRatio:text(efficiency),
  areaUtilizationRatio:area.areaUtilizationRatio,projectionFactor:area.projectionFactor,methods:published,products:[selected]};
}
export function assembleScenePvTierRequest(hourly:SceneHourlyInputs,radiation:ScenePvRadiation,
 equipment:ReturnType<typeof assembleScenePvTierEquipment>,transformer:SceneTransformer,limits:ScenePvTierLimits){
 const expected=axis(hourly.period);
 if(hourly.loadAlgorithmVersion!=='5.0.0'||hourly.loadKwh.length!==8760||hourly.timestamps.length!==8760
  ||radiation.period.start!==hourly.period.start||radiation.period.endExclusive!==hourly.period.endExclusive
  ||radiation.timestamps.length!==8760||expected.some((v,i)=>v!==hourly.timestamps[i]||v!==radiation.timestamps[i]))throw Error('SCENE_PREVIEW_AXIS_MISMATCH');
 const rated=decimal(transformer.ratedCapacityKva),safety=decimal(transformer.safetyRatio);
 if(rated<=0n||safety<=0n||safety>SCALE||rated*safety%SCALE!==0n)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 if(radiation.timeStandard!=='BJT'||radiation.utcOffsetHours!==8||radiation.unit!=='W/m2'
  ||[radiation.ghi,radiation.dni,radiation.dhi].some(a=>a.length!==8760||a.some(v=>v!==null&&(typeof v!=='number'||!Number.isFinite(v)))))throw Error('SCENE_PREVIEW_WEATHER_INVALID');
 const {methods:unusedMethods,products:unusedProducts,...physical}=equipment;
 const reference=decimal(limits.referenceIrradianceKwPerM2),quantum=decimal(limits.capacityQuantumKw);
 if(reference<=0n||quantum<=0n)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 return {schemaVersion:1 as const,operation:'PV_SCENE_PREVIEW' as const,period:{...hourly.period},loadAlgorithmVersion:hourly.loadAlgorithmVersion,
  timestamps:[...expected],loadKwh:hourly.loadKwh.map(v=>text(decimal(v))),
  radiation:{timeStandard:radiation.timeStandard,utcOffsetHours:radiation.utcOffsetHours,unit:radiation.unit,
   latitudeDeg:radiation.location.latitudeDeg,longitudeDeg:radiation.location.longitudeDeg,
   ghi:[...radiation.ghi],dni:[...radiation.dni],dhi:[...radiation.dhi]},
  equipment:{...physical,referenceIrradianceKwPerM2:text(reference)},
  limits:{availableAreaM2:text(decimal(limits.availableAreaM2)),transformerLimitKw:text(rated*safety/SCALE),
   capacityQuantumKw:text(quantum)}};
}
export type ScenePvTierRequest=ReturnType<typeof assembleScenePvTierRequest>;
export type ScenePvTierLimits=Pick<ScenePvLimits,'availableAreaM2'|'capacityQuantumKw'|'referenceIrradianceKwPerM2'>;
/** Roof feasibility facts only. The professional tier method derives its
 * complete consumption domain from actual hourly load and resource. */
export function scenePvTierLimitsFromArea(panel:ProductRecord,area:string,coefficients:Pick<PvFacts,'areaUtilizationRatio'|'projectionFactor'>):ScenePvTierLimits {
 const parameters=panel.draft.parameters;
 if(parameters.kind!=='PV_MODULE')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const wp=decimal(parameters.ratedPowerWp),available=decimal(area),u=decimal(coefficients.areaUtilizationRatio),k=decimal(coefficients.projectionFactor);
 if(wp<=0n||wp%1000n!==0n||u<=0n||u>SCALE||k<=0n)throw Error('SCENE_PREVIEW_INPUT_INVALID');
 return {availableAreaM2:text(available),capacityQuantumKw:text(wp/1000n),referenceIrradianceKwPerM2:'1'};
}
export interface ScenePvTierPreviewSelection {
 countryCode:string;load:PreviewResult;period:ScenePeriod;transformer:SceneTransformer;
 panel:ProductRecord;advanced:ScenePvTierGeometry;methods:PublishedSceneMethods;
 weather:WeatherResourceReference;limits:ScenePvTierLimits;totalEfficiencyRatio?:string;
 areaCoefficients?:{areaUtilizationRatio:string;projectionFactor:string};
}
/** One read-only Application action. Pin mutable selections before any await;
 * resource reads and fixed professional execution never Save or adopt values. */
export async function previewScenePv(selection:ScenePvTierPreviewSelection,weather:WeatherResourcePort,
 professional:ScenePreviewPort):Promise<ScenePvResult>{
 const pinned=JSON.parse(JSON.stringify(selection)) as ScenePvTierPreviewSelection;
 if(pinned.countryCode!==pinned.advanced.countryCode||pinned.countryCode!==pinned.methods.countryCode
  ||pinned.countryCode!==pinned.weather.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
 const hourly=assembleSceneHourlyInputs(pinned.load,pinned.period,pinned.transformer);
 const equipment=assembleScenePvTierEquipment(pinned.panel,pinned.advanced,pinned.methods,pinned.areaCoefficients,pinned.totalEfficiencyRatio);
 const radiation=await readScenePvRadiation(weather,pinned.weather,pinned.period);
 return professional.pv(assembleScenePvTierRequest(hourly,radiation,equipment,pinned.transformer,pinned.limits));
}

export interface ScenePvGenerationSelection {
 countryCode:string;hourly:SceneHourlyInputs;panel:ProductRecord;inverter:ProductRecord;
 advanced:PvAdvancedInputs;methods:PublishedSceneMethods;weather:WeatherResourceReference;installedCapacityKw:string;
}
/** Fixed PV source action for this same LOAD. No second LOAD, sizing summary,
 * capacity search, catalog write or implicit choice of installed capacity. */
export async function readScenePvGeneration(selection:ScenePvGenerationSelection,weather:WeatherResourcePort,
 professional:ScenePreviewPort){
 const pinned=JSON.parse(JSON.stringify(selection)) as ScenePvGenerationSelection;
 if(pinned.countryCode!==pinned.advanced.countryCode||pinned.countryCode!==pinned.methods.countryCode
  ||pinned.countryCode!==pinned.weather.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
 if(!professional.pvGeneration)throw Error('SCENE_PREVIEW_RUNTIME_UNAVAILABLE');
 const equipment=assembleScenePvEquipment(pinned.panel,pinned.inverter,pinned.advanced,pinned.methods);
 const capacity=decimal(pinned.installedCapacityKw),modulePower=decimal(equipment.modulePowerKw);
 if(capacity<=0n||modulePower<=0n||capacity%modulePower!==0n)throw Error('PV_GENERATION_CAPACITY_INVALID');
 const hourly=pinned.hourly,expected=axis(hourly.period);
 if(hourly.loadAlgorithmVersion!=='5.0.0'||hourly.timestamps.length!==8760||hourly.loadKwh.length!==8760
  ||expected.some((stamp,i)=>stamp!==hourly.timestamps[i]))throw Error('SCENE_PREVIEW_AXIS_MISMATCH');
 const radiation=await readScenePvRadiation(weather,pinned.weather,hourly.period);
 if(radiation.timestamps.some((stamp,i)=>stamp!==expected[i]))throw Error('SCENE_PREVIEW_AXIS_MISMATCH');
 const {methods:unusedMethods,products:unusedProducts,...physical}=equipment;
 const request:ScenePvGenerationRequest={schemaVersion:1,operation:'PV_FIRST_YEAR_GENERATION',period:{...hourly.period},
  loadAlgorithmVersion:hourly.loadAlgorithmVersion,timestamps:[...expected],loadKwh:hourly.loadKwh.map(v=>text(decimal(v))),
  radiation:{timeStandard:radiation.timeStandard,utcOffsetHours:radiation.utcOffsetHours,unit:radiation.unit,
   latitudeDeg:radiation.location.latitudeDeg,longitudeDeg:radiation.location.longitudeDeg,
   ghi:[...radiation.ghi],dni:[...radiation.dni],dhi:[...radiation.dhi]},
  equipment:{...JSON.parse(JSON.stringify(physical)) as typeof physical,referenceIrradianceKwPerM2:'1'},installedCapacityKw:text(capacity)};
 return professional.pvGeneration(request);
}

export interface SceneStorageSourceSelection {
 countryCode:'CN'|'VN';moduleOrder:SceneStorageOpportunityInputs['moduleOrder'];
 dispatchObjective:SceneStorageOpportunityInputs['dispatchObjective'];sourceAllocation:SceneStorageOpportunityInputs['sourceAllocation'];
 prices:{kind:'TARIFF';selection:SceneTariffSelection}|{kind:'SPOT';context:SpotContext;releaseIds:Record<string,string>};
 grid:{ownerId:string}|null;
 pv:(Omit<ScenePvGenerationSelection,'countryCode'|'hourly'> & {ownerId:string;priceCnyPerKwh:string|null})|null;
}
/** Fixed Desktop owner composition. References select actual read-only ports;
 * no user-supplied surplus array, summary-derived generation or implicit cost. */
export async function readSceneStorageOpportunity(hourly:SceneHourlyInputs,selection:SceneStorageSourceSelection,
 ports:{catalog:CatalogQueryWorkflow|null;spot:SpotPricePort|null;weather:WeatherResourcePort|null;professional:ScenePreviewPort}):Promise<SceneStorageOpportunityInputs>{
 const actual=JSON.parse(JSON.stringify(hourly)) as SceneHourlyInputs;
 const pinned=JSON.parse(JSON.stringify(selection)) as SceneStorageSourceSelection;
 const invalid=()=>{throw Error('SCENE_PREVIEW_STORAGE_INPUT_INVALID');};
 const required=()=>{throw Error('SCENE_PREVIEW_SOURCE_REQUIRED');};
 const expected=axis(actual.period);
 if(!['CN','VN'].includes(pinned.countryCode)||actual.loadAlgorithmVersion!=='5.0.0'
  ||actual.timestamps.length!==8760||actual.loadKwh.length!==8760||actual.gridChargeHeadroomKwh.length!==8760
  ||expected.some((stamp,i)=>stamp!==actual.timestamps[i]))invalid();
 actual.loadKwh.forEach(decimal);actual.gridChargeHeadroomKwh.forEach(decimal);
 if(!['RENEWABLES_BEFORE_STORAGE','STORAGE_BEFORE_RENEWABLES'].includes(pinned.moduleOrder)
  ||!['RENEWABLE_ABSORPTION_FIRST','TOU_ARBITRAGE_FIRST'].includes(pinned.dispatchObjective)
  ||!['WIND_FIRST','PV_FIRST','BALANCED_50_50_TRANSFER'].includes(pinned.sourceAllocation))invalid();
 if(!pinned.grid&&!pinned.pv)required();
 const owner=(value:string)=>{if(typeof value!=='string'||!value.trim()||value!==value.trim())required();};
 if(pinned.grid)owner(pinned.grid.ownerId);
 if(pinned.pv){
  owner(pinned.pv.ownerId);
  if(typeof pinned.pv.priceCnyPerKwh!=='string')required();
  const cost=pinned.pv.priceCnyPerKwh!;decimal(cost.startsWith('-')?cost.slice(1):cost);
 }
 if(pinned.moduleOrder==='STORAGE_BEFORE_RENEWABLES'&&(!pinned.grid||pinned.pv||pinned.dispatchObjective!=='TOU_ARBITRAGE_FIRST'))invalid();
 let prices:{timestamps:string[];priceCnyPerKwh:(string|null)[]};
 if(pinned.prices.kind==='TARIFF'){
  if(!ports.catalog)required();
  if(pinned.prices.selection.scope.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
  prices=await readSceneTariffPrices(ports.catalog!,actual.period,pinned.prices.selection);
 }else if(pinned.prices.kind==='SPOT'){
  if(!ports.spot)required();
  if(pinned.prices.context.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
  prices=await readSceneSpotPrices(ports.spot!,pinned.prices.context,actual,pinned.prices.releaseIds);
 }else return invalid();
 if(prices.timestamps.length!==8760||prices.priceCnyPerKwh.length!==8760
  ||expected.some((stamp,i)=>stamp!==prices.timestamps[i]))invalid();
 if(prices.priceCnyPerKwh.some(value=>value===null))throw Error('SCENE_PREVIEW_PRICE_REQUIRED');
 let generation:Awaited<ReturnType<typeof readScenePvGeneration>>|null=null;
 if(pinned.pv){
  if(!ports.weather)required();
  generation=await readScenePvGeneration({...pinned.pv,countryCode:pinned.countryCode,hourly:actual},ports.weather!,ports.professional);
  if(generation.schemaVersion!==1||generation.operation!=='PV_FIRST_YEAR_GENERATION'
   ||generation.methodVersion!=='NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'||generation.loadAlgorithmVersion!=='5.0.0'
   ||generation.period.start!==actual.period.start||generation.period.endExclusive!==actual.period.endExclusive
   ||decimal(generation.installedCapacityKw)!==decimal(pinned.pv.installedCapacityKw)
   ||generation.timestamps.length!==8760||generation.generationKwh.length!==8760
   ||expected.some((stamp,i)=>stamp!==generation!.timestamps[i]))invalid();
  decimal(generation.annualFirstYearGenerationKwh);
  generation.generationKwh.forEach(value=>{decimal(value);if(!/^\d+(?:\.\d{1,2})?$/.test(value))invalid();});
 }
 // This is a request-local derived identity, not a published release identity.
 const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const bytes=new TextEncoder().encode(JSON.stringify(canonical({hourly:actual,selection:pinned,prices,generation})));
 const fingerprint=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
 const generated=generation?.generationKwh??Array<string>(8760).fill('0');
 const remaining=actual.loadKwh.map((value,i)=>text(decimal(value)>decimal(generated[i])?decimal(value)-decimal(generated[i]):0n));
 const sources:SceneStorageOpportunityInputs['sources']=[];
 if(pinned.grid)sources.push({countryCode:pinned.countryCode,sourceType:'GRID',sourceSnapshotId:'GRID:'+fingerprint,ownerId:pinned.grid.ownerId,
  availableAcKwh:[...actual.gridChargeHeadroomKwh],priceCnyPerKwh:[...prices.priceCnyPerKwh]});
 if(pinned.pv)sources.push({countryCode:pinned.countryCode,sourceType:'PV',sourceSnapshotId:'PV:'+fingerprint,ownerId:pinned.pv.ownerId,
  availableAcKwh:generated.map((value,i)=>text(decimal(value)>decimal(actual.loadKwh[i])?decimal(value)-decimal(actual.loadKwh[i]):0n)),
  priceCnyPerKwh:Array<string>(8760).fill(pinned.pv.priceCnyPerKwh!)});
 return {countryCode:pinned.countryCode,timestamps:[...expected],loadKwh:[...actual.loadKwh],upstreamFingerprint:fingerprint,
  moduleOrder:pinned.moduleOrder,dispatchObjective:pinned.dispatchObjective,sourceAllocation:pinned.sourceAllocation,
  loadDeliveredSpaceKwh:remaining,avoidedPurchasePriceCnyPerKwh:[...prices.priceCnyPerKwh],sources};
}

export interface SceneStorageEstimatePhysics {
 minSoc:string;maxSoc:string;initialSoc:string;soh:string;chargeEfficiency:string;dischargeEfficiency:string;
}
/** Pin existing owner records for the actual twelve-month window. Selection
 * remains internal; no area/release identifier is presented as a user choice. */
export async function selectSceneStorageEstimateTariffs(workflow:CatalogQueryWorkflow,period:ScenePeriod,
 selection:Omit<SceneTariffSelection,'releaseIds'>,asOfBusinessMonth?:string,monthConcurrency:1|4=1):Promise<SceneTariffSelection>{
 const fixed=JSON.parse(JSON.stringify(selection)) as typeof selection;
 if(fixed.scope.countryCode!=='CN'||!fixed.provinceObjectId)throw Error('SCENE_PREVIEW_TARIFF_SELECTION_INVALID');
 const months=[...new Set(axis(period).map(stamp=>stamp.slice(0,7)))],releaseIds:SceneTariffSelection['releaseIds']={};
 let identity:string|null=null;
 const check=(entry:{packageId:string;formalRevision:number})=>{const current=entry.packageId+':'+entry.formalRevision;
  if(identity!==null&&identity!==current)throw Error('SCENE_PREVIEW_TARIFF_CATALOG_CHANGED');identity=current;};
 let fixedTou:Awaited<ReturnType<CatalogQueryWorkflow['query']>>|null=null;
 if(asOfBusinessMonth!==undefined){
  sceneSourcePeriod(futureScenePeriod(asOfBusinessMonth),{asOfBusinessMonth,sourcePeriod:period});
  const dimensions:Record<string,string>={provinceObjectId:fixed.provinceObjectId,catalogType:'tou-plans'};
  if(fixed.cityObjectId!==null)dimensions.cityObjectId=fixed.cityObjectId;if(fixed.countyObjectId!==null)dimensions.countyObjectId=fixed.countyObjectId;
  const geo=await workflow.geo(fixed.scope,{priceAreaObjectId:'',month:asOfBusinessMonth,dimensions});check(geo);
  if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
  fixedTou=await workflow.query(fixed.scope,{catalogType:'tou-plans',priceAreaObjectId:geo.response.priceAreaObjectId,month:asOfBusinessMonth,dimensions:{}});check(fixedTou);
  if(fixedTou.response.status!=='RESOLVED'||fixedTou.response.record?.release.status!=='PUBLISHED')throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
 }
 for(let offset=0;offset<months.length;offset+=monthConcurrency){
  await Promise.all(months.slice(offset,offset+monthConcurrency).map(async month=>{
  // Insert in chronological order before awaiting; source identity serialization is unchanged.
  const refs={touReleaseId:null as string|null,tariffReleaseId:null as string|null};releaseIds[month]=refs;
  const dimensions:Record<string,string>={provinceObjectId:fixed.provinceObjectId,catalogType:'tou-plans'};
  if(fixed.cityObjectId!==null)dimensions.cityObjectId=fixed.cityObjectId;
  if(fixed.countyObjectId!==null)dimensions.countyObjectId=fixed.countyObjectId;
  const geo=await workflow.geo(fixed.scope,{priceAreaObjectId:'',month,dimensions});check(geo);
  if(geo.response.status!=='RESOLVED'){
   if(!['MISSING','STOPPED','UNRESOLVED','NO_EFFECTIVE_RELEASE'].includes(geo.response.status))throw Error('SCENE_PREVIEW_TARIFF_SELECTION_INVALID');return;}
  if(!geo.response.priceAreaObjectId)throw Error('SCENE_PREVIEW_TARIFF_SELECTION_INVALID');
  for(const [catalogType,key] of [['tou-plans','touReleaseId'],['proxy-tariffs','tariffReleaseId']] as const){
   const row=catalogType==='tou-plans'&&fixedTou?fixedTou:await workflow.query(fixed.scope,{catalogType,priceAreaObjectId:geo.response.priceAreaObjectId,month,dimensions:catalogType==='tou-plans'?{}:fixed.dimensions});check(row);
   if(!['RESOLVED','MISSING','STOPPED','UNRESOLVED'].includes(row.response.status))throw Error('SCENE_PREVIEW_TARIFF_SELECTION_INVALID');
   refs[key]=row.response.record?.release.releaseId??null;
  }
  }));
 }
 return {...fixed,releaseIds};
}
/** Charging-only preparation: reuse exact validated reads within this operation,
 * never across refreshes or contexts. Existing pin/validation/projection rules stay intact. */
export async function readChargingTariffPrices(workflow:CatalogQueryWorkflow,period:ScenePeriod,
 input:Omit<SceneTariffSelection,'releaseIds'>,context:SceneFutureContext,includeFacts=false){
 const pinned=JSON.parse(JSON.stringify(input)) as typeof input;
 const target={...period},future=JSON.parse(JSON.stringify(context)) as SceneFutureContext;
 const geos=new Map<string,ReturnType<CatalogQueryWorkflow['geo']>>();
 const queries=new Map<string,ReturnType<CatalogQueryWorkflow['query']>>();
 const reader={
  geo(...args:Parameters<CatalogQueryWorkflow['geo']>){const key=JSON.stringify(args),prior=geos.get(key);if(prior)return prior;
   const value=workflow.geo(...args);geos.set(key,value);return value;},
  query(...args:Parameters<CatalogQueryWorkflow['query']>){const key=JSON.stringify(args),prior=queries.get(key);if(prior)return prior;
   const value=workflow.query(...args);queries.set(key,value);return value;}
 } as CatalogQueryWorkflow;
 const selection=await selectSceneStorageEstimateTariffs(reader,sceneSourcePeriod(target,future),pinned,future.asOfBusinessMonth,4);
 return {selection,...await readSceneTariffPrices(reader,target,selection,future,includeFacts)};
}
export interface SceneStorageEstimateSelection {
 countryCode:string;load:PreviewResult;period:ScenePeriod;transformer:SceneTransformer;record:ProductRecord;
 future?:SceneFutureContext;
 physics:SceneStorageEstimatePhysics;minimumSpread:string;dischargeLoadReserveKw:string;
 equipmentOverrides?:{ratedEnergyKwh:string|null;ratedChargePowerKw:string|null;ratedDischargePowerKw:string|null};
}
export interface SceneStorageEstimatePrices {kind:'TARIFF'|'SPOT';sourceIdentity:string;priceCnyPerKwh:readonly(string|null)[]}
export type SceneStorageEstimateRequest=ReturnType<typeof assembleSceneStorageEstimateRequest>;
/** New budget input only; do not mutate the old physical request or product. */
export function assembleSceneStorageEstimateParameters(selection:SceneStorageEstimateSelection){
 const pinned=JSON.parse(JSON.stringify(selection)) as SceneStorageEstimateSelection;
 if(!['CN','VN'].includes(pinned.countryCode))throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
 const sourcePeriod=sceneSourcePeriod(pinned.period,pinned.future);
 const hourly=assembleSceneHourlyInputs(pinned.future?mapSceneLoadToPeriod(pinned.load,sourcePeriod,pinned.period):pinned.load,pinned.period,pinned.transformer);
 const product=productSnapshot('STORAGE',pinned.record).product,parameters=product.draft.parameters;
 if(parameters.kind!=='STORAGE')throw Error('SCENE_PREVIEW_STORAGE_EQUIPMENT_REQUIRED');
 const positive=(value:unknown)=>{const n=decimal(value);if(n<=0n)throw Error('SCENE_PREVIEW_STORAGE_EQUIPMENT_REQUIRED');return text(n);};
 const overrides=pinned.equipmentOverrides;
 const facts={productId:product.productId,configurationVersion:product.configurationVersion,
  ratedEnergyKwh:positive(overrides?.ratedEnergyKwh??parameters.ratedEnergyKwh),
  ratedChargePowerKw:positive(overrides?.ratedChargePowerKw??parameters.ratedChargePowerKw),
  ratedDischargePowerKw:positive(overrides?.ratedDischargePowerKw??parameters.ratedDischargePowerKw)};
 const p=pinned.physics,n=Object.fromEntries(Object.entries(p).map(([key,value])=>[key,decimal(value)])) as Record<keyof SceneStorageEstimatePhysics,bigint>;
 if(Object.keys(p).sort().join('|')!==['minSoc','maxSoc','initialSoc','soh','chargeEfficiency','dischargeEfficiency'].sort().join('|')
  ||n.maxSoc<=n.minSoc||n.minSoc>n.initialSoc||n.initialSoc>n.maxSoc||n.maxSoc>SCALE||n.soh<=0n||n.soh>SCALE
  ||n.chargeEfficiency<=0n||n.chargeEfficiency>SCALE||n.dischargeEfficiency<=0n||n.dischargeEfficiency>SCALE)throw Error('SCENE_PREVIEW_STORAGE_INPUT_INVALID');
 return {schemaVersion:1 as const,operation:'STORAGE_WINDOW_BUDGET_ESTIMATE' as const,loadAlgorithmVersion:hourly.loadAlgorithmVersion,
  period:hourly.period,timestamps:hourly.timestamps,loadKwh:hourly.loadKwh,gridChargeHeadroomKwh:hourly.gridChargeHeadroomKwh,
  product:facts,physics:Object.fromEntries(Object.entries(n).map(([key,value])=>[key,text(value)])) as unknown as SceneStorageEstimatePhysics,
  minimumSpread:text(decimal(pinned.minimumSpread)),dischargeLoadReserveKw:text(decimal(pinned.dischargeLoadReserveKw))};
}
export function assembleSceneStorageEstimateRequest(selection:SceneStorageEstimateSelection,prices:SceneStorageEstimatePrices){
 const parameters=assembleSceneStorageEstimateParameters(selection);
 if(!['TARIFF','SPOT'].includes(prices.kind)||typeof prices.sourceIdentity!=='string'||!prices.sourceIdentity.trim()
  ||!Array.isArray(prices.priceCnyPerKwh)||prices.priceCnyPerKwh.length!==8760)throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
 const priceValues=prices.priceCnyPerKwh.map(value=>{if(typeof value!=='string')throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');decimal(value.startsWith('-')?value.slice(1):value);return value;});
 return {...parameters,regionalPriceInput:{kind:prices.kind,sourceIdentity:prices.sourceIdentity,priceCnyPerKwh:priceValues}};
}
/** Budget-only five-band projection; the original raw Spot reader is untouched. */
export async function readSceneStorageEstimateSpotPrices(port:SpotPricePort,context:SpotContext,hourly:SceneHourlyInputs,releases:Record<string,string>){
 const selected=JSON.parse(JSON.stringify(context)) as SpotContext,frame=JSON.parse(JSON.stringify(hourly)) as SceneHourlyInputs,pinned={...releases};
 const stamps=axis(frame.period),months=[...new Set(stamps.map(stamp=>stamp.slice(0,7)))];
 const invalid=()=>{throw Error('SCENE_PREVIEW_STORAGE_SPOT_SELECTION_INVALID');};
 const missing=()=>{throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');};
 if(!['CN','VN'].includes(selected.countryCode)||!selected.nodeId||!selected.regionObjectIds?.length
  ||frame.timestamps.length!==8760||stamps.some((stamp,i)=>stamp!==frame.timestamps[i])
  ||Object.keys(pinned).length!==months.length||months.some(month=>typeof pinned[month]!=='string'||!pinned[month]!.trim()))invalid();
 const rows=await Promise.all(months.map(month=>port.month(selected,month,pinned[month]))),prices=new Map<string,string>();
 rows.forEach((row,index)=>{
  if(!row)return missing();const month=months[index]!;
  if(row.countryCode!==selected.countryCode||row.nodeId!==selected.nodeId||row.billingPeriod!==month||row.releaseId!==pinned[month]
   ||!selected.regionObjectIds!.includes(row.regionObjectId)||!Array.isArray(row.hourly)||row.summary?.yearMonth!==month||!Array.isArray(row.summary.bands))invalid();
  const bands=new Map<number,string|null>();
  for(const band of row.summary.bands){if(!Number.isInteger(band.band)||band.band<1||band.band>5||bands.has(band.band))invalid();
   const value=band.averagePriceCnyPerKwh;if(value!==null){if(typeof value!=='string')invalid();decimal(value.startsWith('-')?value.slice(1):value);}bands.set(band.band,value);}
  if(bands.size!==5)invalid();
  for(const hour of row.hourly!){if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00$/.test(hour.timestamp)||!hour.timestamp.startsWith(month)
    ||hour.durationMinutes!==60||prices.has(hour.timestamp))invalid();
   const value=hour.band!==null?bands.get(hour.band):null;
   if(typeof value!=='string'||hour.priceCnyPerKwh===null)return missing();
   decimal(hour.priceCnyPerKwh.startsWith('-')?hour.priceCnyPerKwh.slice(1):hour.priceCnyPerKwh);prices.set(hour.timestamp,value);}
 });
 if(stamps.some(stamp=>!prices.has(stamp)))missing();
 return {timestamps:stamps,priceCnyPerKwh:stamps.map(stamp=>prices.get(stamp)!),releaseIds:pinned};
}
export async function previewSceneStorageEstimate(selection:SceneStorageEstimateSelection,choice:SceneStorageSourceSelection['prices'],
 professional:ScenePreviewPort,ports:{catalog:CatalogQueryWorkflow|null;spot:SpotPricePort|null}){
 const pinned=JSON.parse(JSON.stringify(selection)) as SceneStorageEstimateSelection,pricing=JSON.parse(JSON.stringify(choice)) as typeof choice;
 if(!professional.storageEstimate)throw Error('SCENE_PREVIEW_RUNTIME_UNAVAILABLE');
 const sourcePeriod=sceneSourcePeriod(pinned.period,pinned.future);
 const hourly=assembleSceneHourlyInputs(pinned.load,sourcePeriod,pinned.transformer);
 let prices:{priceCnyPerKwh:(string|null)[];releaseIds:Record<string,unknown>},normalized:Record<string,unknown>;
 if(pricing.kind==='TARIFF'){
  if(!ports.catalog||pricing.selection.scope.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
  prices=await readSceneTariffPrices(ports.catalog,pinned.period,pricing.selection,pinned.future);
  const {scope,...selected}=pricing.selection;normalized={kind:'TARIFF',selection:{...selected,scopeType:scope.scopeType,ownerOemId:scope.ownerOemId}};
 }else{
  if(!ports.spot||pricing.context.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
  prices=await readSceneStorageEstimateSpotPrices(ports.spot,pricing.context,hourly,pricing.releaseIds);
  if(pricing.context.regionObjectIds?.length!==1||!pricing.context.scope)throw Error('SCENE_PREVIEW_STORAGE_SPOT_SELECTION_INVALID');
  normalized={kind:'SPOT',selection:{regionObjectId:pricing.context.regionObjectIds[0],nodeId:pricing.context.nodeId,
   scopeType:pricing.context.scope.scopeType,ownerOemId:pricing.context.scope.ownerOemId,releaseIds:pricing.releaseIds}};
 }
 if(pinned.future){
  if(pricing.kind==='SPOT')prices.priceCnyPerKwh=mapSceneHourlyValues(sourcePeriod,pinned.period,prices.priceCnyPerKwh);
  normalized={...normalized,future:pinned.future};
 }
 const {sceneStorageEstimateInputHash}=await import('../infrastructure/scenePreviewBridge');
 const sourceIdentity=await sceneStorageEstimateInputHash({country:pinned.countryCode,selection:normalized,releases:prices.releaseIds});
 return professional.storageEstimate(assembleSceneStorageEstimateRequest(pinned,{kind:pricing.kind,sourceIdentity,priceCnyPerKwh:prices.priceCnyPerKwh}));
}
