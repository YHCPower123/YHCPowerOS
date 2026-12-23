import {catalogFetch} from '../lib/acceptanceSession';
import type {LoadPreviewRequest,LoadPreviewResult} from './loadPolicy';
import type {ProductRecord,ProductCategory} from './products';
import {resolvePublishedPriceArea,type PriceAreaAdministrativeSelection} from './catalog';

export interface ScenePeriod {start:string;endExclusive:string}
export interface SceneWindPreviewInputs {period:ScenePeriod;loadPreview:LoadPreviewResult;selection:SceneProductReference&{profileParameterId:string|null};
 location:{provinceObjectId:string;cityObjectId:string|null;countyObjectId:string|null};weather:ScenePvGenerationInputs['weather'];advanced:{generationUtilizationRatio:string};transformer:{ratedCapacityKva:string|null;safetyRatio:string|null}}
export interface SceneWindTier {kind:string;status:string;consumptionTarget:string|null;capacityKw:string|null;equivalentTurbineCount:string|null;actualConsumptionRatio:string|null;integerCandidates:{turbineCount:number;capacityKw:string;actualConsumptionRatio:string|null;meetsTarget:boolean|null;withinTransformer:boolean|null}[]}
export interface SceneWindPreviewResult {schemaVersion:1;operation:'WIND_SCENE_PREVIEW';methodVersion:'WIND_CURVE_HEIGHT_V1';tierMethodVersion:'WIND_CONTINUOUS_CONSUMPTION_TIERS_V1';period:ScenePeriod;loadAlgorithmVersion:'5.0.0';timestamps:string[];singleTurbineKwh:string[];missingFlags:boolean[];coverage:[number,number,number,number][];tiers:SceneWindTier[]}
export function parseSceneWindPreviewResult(value:unknown,period:ScenePeriod):SceneWindPreviewResult{
 const numeric=(v:unknown)=>typeof v==='string'&&/^(0|[1-9][0-9]{0,63})(\.[0-9]{1,12})?$/.test(v),ratio=(v:unknown)=>numeric(v)&&Number(v)<=1;
 const stamps=sceneApplicationAxis(period);
 if(!fields(value,['schemaVersion','operation','methodVersion','tierMethodVersion','period','loadAlgorithmVersion','timestamps','singleTurbineKwh','missingFlags','coverage','tiers'])||value.schemaVersion!==1||value.operation!=='WIND_SCENE_PREVIEW'||value.methodVersion!=='WIND_CURVE_HEIGHT_V1'||value.tierMethodVersion!=='WIND_CONTINUOUS_CONSUMPTION_TIERS_V1'||value.loadAlgorithmVersion!=='5.0.0'
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==period.start||value.period.endExclusive!==period.endExclusive||!Array.isArray(value.timestamps)||value.timestamps.length!==8760||value.timestamps.some((v,i)=>v!==stamps[i])
  ||!Array.isArray(value.singleTurbineKwh)||value.singleTurbineKwh.length!==8760||value.singleTurbineKwh.some(v=>!numeric(v))
  ||!Array.isArray(value.missingFlags)||value.missingFlags.length!==8760||value.missingFlags.some(v=>typeof v!=='boolean')||value.missingFlags.every(Boolean)
  ||!Array.isArray(value.coverage)||value.coverage.length!==8760||!Array.isArray(value.tiers)||value.tiers.length!==6)invalid();
 for(let i=0;i<8760;i++){const c=value.coverage[i],missing=value.missingFlags[i];if(!Array.isArray(c)||c.length!==4||c.some(n=>!Number.isSafeInteger(n)||n<0)||c[0]>c[1]||c[2]>c[3]||missing!==(c[0]===0)||missing&&value.singleTurbineKwh[i]!=='0')invalid();}
 for(let i=0;i<6;i++){const row=value.tiers[i];
  if(!fields(row,['kind','status','consumptionTarget','capacityKw','equivalentTurbineCount','actualConsumptionRatio','integerCandidates'])||row.kind!==kinds[i]||row.consumptionTarget!==(i<5?String((90-i*10)/100):null)||row.actualConsumptionRatio!==null&&!ratio(row.actualConsumptionRatio)||!Array.isArray(row.integerCandidates))invalid();
  if(row.status==='SUCCESS'){if(!numeric(row.capacityKw)||!numeric(row.equivalentTurbineCount)||row.integerCandidates.length<1||row.integerCandidates.length>2)invalid();}
  else if(i<5&&['TARGET_NOT_REACHABLE','GENERATION_RESOURCE_EMPTY'].includes(String(row.status))||i===5&&row.status==='TRANSFORMER_LIMIT_MISSING'){
   if(row.capacityKw!==null||row.equivalentTurbineCount!==null||row.actualConsumptionRatio!==null||row.integerCandidates.length)invalid();
  }else invalid();
  let prior:number|null=null;for(const c of row.integerCandidates){if(!fields(c,['turbineCount','capacityKw','actualConsumptionRatio','meetsTarget','withinTransformer'])||!Number.isSafeInteger(c.turbineCount)||Number(c.turbineCount)<0||!numeric(c.capacityKw)||c.actualConsumptionRatio!==null&&!ratio(c.actualConsumptionRatio)||c.meetsTarget!==null&&typeof c.meetsTarget!=='boolean'||c.withinTransformer!==null&&typeof c.withinTransformer!=='boolean'||prior!==null&&c.turbineCount!==prior+1)invalid();prior=Number(c.turbineCount);}
 }
 return structuredClone(value) as unknown as SceneWindPreviewResult;
}
export interface SceneFutureContext {asOfBusinessMonth:string;sourcePeriod:ScenePeriod}
export function futureScenePeriod(asOfBusinessMonth:string):ScenePeriod {
 if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(asOfBusinessMonth))throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const [year,month]=asOfBusinessMonth.split('-').map(Number),y=year!+(month===12?1:0),m=month===12?1:month!+1;
 if(y>=9999)throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 return {start:`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-01`,endExclusive:`${String(y+1).padStart(4,'0')}-${String(m).padStart(2,'0')}-01`};
}
function sceneApplicationAxis(period:ScenePeriod):string[]{
 if(![period.start,period.endExclusive].every(value=>/^(?!0000)\d{4}-(0[1-9]|1[0-2])-01$/.test(value)))throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const [sy,sm]=period.start.split('-').map(Number),[ey,em]=period.endExclusive.split('-').map(Number);
 if((ey! - sy!) * 12 + em! - sm! !== 12)throw Error('SCENE_PREVIEW_PERIOD_INVALID');
 const hours:string[]=[];
 for(let value=Date.parse(period.start+'T00:00:00Z'),end=Date.parse(period.endExclusive+'T00:00:00Z');value<end;value+=3600000){
  const stamp=new Date(value).toISOString().slice(0,19);if(stamp.slice(5,10)!=='02-29')hours.push(stamp);
 }
 if(hours.length!==8760)throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');return hours;
}
export function mapSceneLoadToPeriod(load:LoadPreviewResult,sourcePeriod:ScenePeriod,targetPeriod:ScenePeriod):LoadPreviewResult {
 const source=sceneApplicationAxis(sourcePeriod),target=sceneApplicationAxis(targetPeriod);
 if(load.algorithmVersion!=='5.0.0'||load.hours.length!==8760||load.hours.some((row,i)=>row.length!==6||row[0]!==source[i]))throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');
 const rows=new Map(load.hours.map(row=>[(row[0] as string).slice(5),row])),months=new Map(target.map(stamp=>[stamp.slice(5,7),stamp.slice(0,7)]));
 const originalMonths=new Map(source.map(stamp=>[stamp.slice(5,7),stamp.slice(0,7)]));
 return {...JSON.parse(JSON.stringify(load)),hours:target.map(stamp=>[stamp,...JSON.parse(JSON.stringify(rows.get(stamp.slice(5))!.slice(1)))]),
  monthlyTargets:load.monthlyTargets.map(row=>{if(originalMonths.get(row.period.slice(5))!==row.period)throw Error('SCENE_PREVIEW_TIME_AXIS_MISMATCH');return {...row,period:months.get(row.period.slice(5))!};})};
}
export interface SceneStorageEstimateInputs {
 future?:SceneFutureContext;
 operation:'STORAGE_WINDOW_BUDGET_ESTIMATE';period:ScenePeriod;loadPreview:LoadPreviewResult;selection:SceneProductReference;
 equipmentOverrides:{ratedEnergyKwh:string|null;ratedChargePowerKw:string|null;ratedDischargePowerKw:string|null};
 physics:{minSoc:string;maxSoc:string;initialSoc:string;soh:string;chargeEfficiency:string;dischargeEfficiency:string};
 transformer:ScenePvPreviewInputs['transformer'];prices:{kind:'TARIFF'|'SPOT';selection:Record<string,unknown>};minimumSpread:string;dischargeLoadReserveKw:string;
}
export interface SceneEstimateTariffSelection extends PriceAreaAdministrativeSelection {
 scopeType:'GLOBAL';ownerOemId:null;dimensions:Record<string,string|boolean>;
 releaseIds:Record<string,{touReleaseId:string|null;tariffReleaseId:string|null}>;
}
export interface SceneEstimateSpotNode {nodeId:string;regionObjectId:string;displayName:string;releaseIds:Record<string,string>}
export interface StorageExactFraction {numerator:string;denominator:string}
export interface SceneStorageEstimateTier {
 tierIndex:number;cycleTarget:string;cycleTargetExact:StorageExactFraction;status:'REACHABLE'|'UNREACHABLE'|'NOT_APPLICABLE';
 capacityExact:StorageExactFraction|null;countExact:StorageExactFraction|null;capacityKwh:string|null;equivalentCount:string|null;
 platformInterval:{lower:StorageExactFraction;upper:StorageExactFraction;lowerInclusive:boolean;upperInclusive:true}|null;
}
export interface SceneStorageEstimateResult {
 schemaVersion:1;operation:'STORAGE_WINDOW_BUDGET_ESTIMATE';methodVersion:'REGIONAL_WINDOW_BUDGET_V1';period:ScenePeriod;
 loadAlgorithmVersion:'5.0.0';unitEnergy:'kWh';unitCount:'unit';unitCycles:'cycles/day';inputSha256:string;runtimeSourceSha256:Record<string,string>;
 initialSoc:string;initialInventoryUsed:false;groupCount:number;effectiveDays:365;maximumDailyCycles:string;maximumDailyCyclesExact:StorageExactFraction;tiers:SceneStorageEstimateTier[];
}
export interface SceneLocationOptions {
 regions:Array<{regionObjectId:string;displayName:string;level:'PROVINCE'|'CITY'|'COUNTY'|'DISTRICT';parentRegionObjectId:string|null}>;
 resources:Array<{regionObjectId:string;year:number;level:string;resourceVersion:string;displayName:string}>;
}
export interface SceneProductReference {productId:string;configurationVersion:string}
export interface ScenePvGenerationInputs {
 period:ScenePeriod;loadRequest:LoadPreviewRequest;
 selection:{panel:SceneProductReference;inverter:SceneProductReference;dcCable:SceneProductReference;
  acCable:SceneProductReference;methodConfigurationVersion:string};
 advanced:{tiltDeg:string|null;azimuthDeg:string|null;groundAlbedo:string|null;modulesPerString:string|null;
  dcLengthM:string|null;acLengthM:string|null;powerFactor:string|null};
 weather:{countryCode:string;regionObjectId:string;sourceYear:2024;resourceVersion:string;artifactSha256:string};
 transformer:{ratedCapacityKva:string|null;safetyRatio:string|null;importLimitKw:string|null;exportLimitKw:string|null;
  monthlyDemandLimitKw:Record<string,string|null>};
 limits:{availableAreaM2:string};
 areaCoefficients?:{areaUtilizationRatio:string;projectionFactor:string};
 selectedVoltageAcV?:string|null;
}
export interface ScenePvPreviewInputs extends Omit<ScenePvGenerationInputs,'selection'|'advanced'|'selectedVoltageAcV'|'loadRequest'> {
 loadPreview:LoadPreviewResult;
 selection:{panel:SceneProductReference;methodConfigurationVersion:string};
 advanced:{tiltDeg:string|null;azimuthDeg:string|null;groundAlbedo:string|null};
 totalEfficiencyRatio?:string;
}
export interface SceneStoragePreviewInputs {
 period:ScenePeriod;loadRequest:LoadPreviewRequest;selection:SceneProductReference;
 physical:{parameterSnapshotId:string;minSocPercent:string|null;maxSocPercent:string|null;sohPercent:string|null;auxiliaryBatteryLossKwh:(string|null)[]};
 transformer:ScenePvPreviewInputs['transformer'];capacity:null;minimumSpread:string|null;
 numeric:{contractId:string;version:number;inputScale:4;maxIntegerDigits:number;maxFractionDigits:number;checkedIntegerBits:number;
  maxCandidateEvaluations:number;maxSolverIterationsPerCandidate:number;maxEnergyLots:number;maxOverlappingReserveWindows:number};
 opportunity:{countryCode:'CN'|'VN';moduleOrder:'RENEWABLES_BEFORE_STORAGE'|'STORAGE_BEFORE_RENEWABLES';
  dispatchObjective:'RENEWABLE_ABSORPTION_FIRST'|'TOU_ARBITRAGE_FIRST';sourceAllocation:'WIND_FIRST'|'PV_FIRST'|'BALANCED_50_50_TRANSFER';
  prices:{kind:'TARIFF'|'SPOT';selection:Record<string,unknown>};grid:{ownerId:string}|null;
  pv:{sceneId:string;selection:ScenePvGenerationInputs['selection'];advanced:ScenePvGenerationInputs['advanced'];weather:ScenePvGenerationInputs['weather'];
   installedCapacityKw:string;ownerId:string;priceCnyPerKwh:string|null}|null};
}
export interface SceneStorageHardware {
 count:number;capacityKwh:string;chargePowerKw:string;dischargePowerKw:string;status:'NOT_CONFIGURED'|'SUCCESS';
 dailyCycles:string|null;batteryDischargeKwh:string|null;powerSatisfied:boolean|null;cycleSatisfied:boolean|null;
}
export interface SceneStorageTier {
 tierIndex:number;cycleTarget:string;status:'SUCCESS'|'NOT_APPLICABLE'|'TARGET_NOT_REACHABLE'|'TARGET_NOT_BRACKETED';capacityKwh:string|null;
 chargePowerKw:string|null;dischargePowerKw:string|null;dailyCycles:string|null;batteryDischargeKwh:string|null;
 remainingBatteryKwh:string|null;inventoryChangeKwh:string|null;netPriceValueCny:string|null;equivalentCount:string|null;
 integerConfigurations:SceneStorageHardware[];
}
export interface SceneStorageResult {
 schemaVersion:1;operation:'STORAGE_SCENE_PREVIEW';methodVersion:'DAILY_PRICE_PREPLAN_V1';loadAlgorithmVersion:'5.0.0';
 period:ScenePeriod;candidateCount:number;maximumDailyCycles:string;resultSha256:string;tiers:SceneStorageTier[];
}
// Independent Admin input projection, not a shared Desktop UI implementation.
export function scenePvLimitsFromMaximum(panel:ProductRecord,maximum:string,area:string) {
 const scale=10n**24n;
 function exact(value:unknown):bigint {
  if(typeof value!=='string'||value.length>160||!/^\d+(?:\.\d{1,24})?$/.test(value))throw Error('请填写有效的最大容量和面积。');
  const [whole,fraction='']=value.split('.');return BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
 }
 function text(value:bigint){const fraction=(value%scale).toString().padStart(24,'0').replace(/0+$/,'');return (value/scale).toString()+(fraction?'.'+fraction:'');}
 if(panel.draft.parameters.kind!=='PV_MODULE')throw Error('请选择有效的光伏组件。');
 const wp=exact(panel.draft.parameters.ratedPowerWp),upper=exact(maximum),available=exact(area);
 if(wp<=0n||wp%1000n!==0n||upper<=0n)throw Error('请填写大于零的最大容量，并检查组件功率。');
 const quantum=wp/1000n,budget=upper/quantum+3n;
 if(budget>BigInt(Number.MAX_SAFE_INTEGER))throw Error('本次模拟范围过大，无法完整计算。');
 return {availableAreaM2:text(available),capacityQuantumKw:text(quantum),maximumCapacityKw:text(upper),maxCandidateEvaluations:Number(budget),referenceIrradianceKwPerM2:'1'};
}
const kinds=['CONSUMPTION_90','CONSUMPTION_80','CONSUMPTION_70','CONSUMPTION_60','CONSUMPTION_50','TRANSFORMER','AREA'] as const;
export interface ScenePvTier {
 kind:typeof kinds[number];status:'SUCCESS'|'AREA_LIMIT_REACHED'|'SIMULATION_LIMIT_REACHED'|'NO_MODULE_FITS'|'TARGET_NOT_REACHABLE'|'GENERATION_RESOURCE_EMPTY';
 consumptionTarget:string|null;capacityKw:string|null;moduleCount:number|null;
 installedCapacityKw:string|null;actualConsumptionRatio:string|null;
 requiredAreaM2?:string|null;fitsAvailableArea?:boolean|null;generationKwh:string[]|null;
}
export interface ScenePvResult {
 schemaVersion:1;operation:'PV_SCENE_PREVIEW';methodVersion:'NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1';
 period:ScenePeriod;loadAlgorithmVersion:'5.0.0';tiers:ScenePvTier[];
 tierMethodVersion:'PV_TOTAL_EFFICIENCY_TIERS_V1';totalEfficiencyRatio:string;timestamps:string[];loadKwh:string[];
}
function fields(value:unknown,names:string[]):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===names.length
  &&names.every(key=>Object.hasOwn(value,key));
}
function invalid():never{throw Error('返回的模拟结果与当前输入不一致，请重新计算。');}
function decimal(value:unknown,places:number):boolean{
 return typeof value==='string'&&new RegExp(`^(0|[1-9][0-9]{0,63})(\\.[0-9]{1,${places}})?$`).test(value);
}
function ratio(value:unknown):boolean{
 if(!decimal(value,4))return false;
 const [whole,fraction='']=(value as string).split('.');
 return BigInt(whole!)*10000n+BigInt(fraction.padEnd(4,'0'))<=10000n;
}
// Admin-specific transport/view validation, no Desktop UI import or calculation.
function tierAxisMatches(stamps:unknown[],period:ScenePeriod):boolean{
 const start=Date.parse(period.start+'T00:00:00Z'),end=Date.parse(period.endExclusive+'T00:00:00Z');
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>366*24*3600000)return false;
 let index=0;
 for(let hour=start;hour<end;hour+=3600000){const date=new Date(hour);
  if(date.getUTCMonth()===1&&date.getUTCDate()===29)continue;
  if(stamps[index++]!==date.toISOString().slice(0,19))return false;
 }
 return index===8760;
}
function tierEfficiency(value:unknown):boolean{
 if(!decimal(value,24))return false;
 const [whole,fraction='']=(value as string).split('.'),scale=10n**24n;
 const exact=BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
 return exact>0n&&exact<=scale;
}
export function parseScenePvPreviewResult(value:unknown,period:ScenePeriod,efficiency?:string):ScenePvResult{
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','tiers','tierMethodVersion','totalEfficiencyRatio','timestamps','loadKwh'])
  ||value.schemaVersion!==1||value.operation!=='PV_SCENE_PREVIEW'||value.methodVersion!=='NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'
  ||value.loadAlgorithmVersion!=='5.0.0'||!fields(value.period,['start','endExclusive'])
  ||value.period.start!==period.start||value.period.endExclusive!==period.endExclusive
  ||value.tierMethodVersion!=='PV_TOTAL_EFFICIENCY_TIERS_V1'||!tierEfficiency(value.totalEfficiencyRatio)
  ||(efficiency!==undefined&&value.totalEfficiencyRatio!==efficiency)
  ||!Array.isArray(value.timestamps)||value.timestamps.length!==8760||!tierAxisMatches(value.timestamps,period)
  ||!Array.isArray(value.loadKwh)||value.loadKwh.length!==8760||value.loadKwh.some(v=>!decimal(v,24))
  ||!Array.isArray(value.tiers)||value.tiers.length!==7)invalid();
 for(let i=0;i<7;i++){
  const row=value.tiers[i];
  const base=['kind','status','consumptionTarget','capacityKw','moduleCount','installedCapacityKw','actualConsumptionRatio','generationKwh'];
  const areaFields=fields(row,[...base,'requiredAreaM2','fitsAvailableArea']);
  if(row.moduleCount===null?row.generationKwh!==null:!Array.isArray(row.generationKwh)||row.generationKwh.length!==8760||row.generationKwh.some((v:unknown)=>!decimal(v,2)))invalid();
  if((!areaFields&&!fields(row,base))
   ||row.kind!==kinds[i]||!['SUCCESS','AREA_LIMIT_REACHED','SIMULATION_LIMIT_REACHED','NO_MODULE_FITS','TARGET_NOT_REACHABLE','GENERATION_RESOURCE_EMPTY'].includes(String(row.status))
   ||(['AREA_LIMIT_REACHED','SIMULATION_LIMIT_REACHED'].includes(String(row.status))&&i>=5)
   ||row.consumptionTarget!==(i<5?String((90-i*10)/100):null)
   ||(row.actualConsumptionRatio!==null&&!ratio(row.actualConsumptionRatio)))invalid();
  if(row.status==='TARGET_NOT_REACHABLE'||row.status==='GENERATION_RESOURCE_EMPTY'){
   if(i>=5||['capacityKw','moduleCount','installedCapacityKw','actualConsumptionRatio'].some(key=>row[key]!==null))invalid();
  }else if(!decimal(row.capacityKw,2)||!decimal(row.installedCapacityKw,2)||!Number.isSafeInteger(row.moduleCount)
   ||Number(row.moduleCount)<0||(['SUCCESS','AREA_LIMIT_REACHED','SIMULATION_LIMIT_REACHED'].includes(String(row.status))&&Number(row.moduleCount)===0)
   ||(row.status==='NO_MODULE_FITS'&&(row.moduleCount!==0||row.installedCapacityKw!=='0'||row.actualConsumptionRatio!==null)))invalid();
  if(areaFields&&(row.moduleCount===null
   ?row.requiredAreaM2!==null||row.fitsAvailableArea!==null
   :!decimal(row.requiredAreaM2,2)||typeof row.fitsAvailableArea!=='boolean'))invalid();
  if(row.status==='AREA_LIMIT_REACHED'&&(!areaFields||row.fitsAvailableArea!==true))invalid();
 }
 return JSON.parse(JSON.stringify(value)) as ScenePvResult;
}
/** Independent Admin view validation, consuming the same fixed professional
 * output but no Desktop component, calculator or result synthesis. */
export function parseSceneStoragePreviewResult(value:unknown,period:ScenePeriod,budget:number):SceneStorageResult {
 const signed=(v:unknown,places:number)=>typeof v==='string'&&decimal(v.startsWith('-')?v.slice(1):v,places);
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','candidateCount','maximumDailyCycles','resultSha256','tiers'])
  ||value.schemaVersion!==1||value.operation!=='STORAGE_SCENE_PREVIEW'||value.methodVersion!=='DAILY_PRICE_PREPLAN_V1'||value.loadAlgorithmVersion!=='5.0.0'
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==period.start||value.period.endExclusive!==period.endExclusive
  ||!Number.isSafeInteger(budget)||budget<=0||!Number.isSafeInteger(value.candidateCount)||Number(value.candidateCount)<=0||Number(value.candidateCount)>budget
  ||!decimal(value.maximumDailyCycles,4)||typeof value.resultSha256!=='string'||!/^[a-f0-9]{64}$/.test(value.resultSha256)
  ||!Array.isArray(value.tiers)||value.tiers.length!==7)invalid();
 const nullable=['capacityKwh','chargePowerKw','dischargePowerKw','dailyCycles','batteryDischargeKwh','remainingBatteryKwh','inventoryChangeKwh','netPriceValueCny','equivalentCount'];
 for(let i=0;i<7;i++){
  const row=value.tiers[i];
  if(!fields(row,['tierIndex','cycleTarget','status',...nullable,'integerConfigurations'])||row.tierIndex!==i||!signed(row.cycleTarget,4)
   ||!Array.isArray(row.integerConfigurations)||row.integerConfigurations.length>2)invalid();
  if(row.status==='NOT_APPLICABLE'||row.status==='TARGET_NOT_REACHABLE'||row.status==='TARGET_NOT_BRACKETED'){
   if(nullable.some(key=>row[key]!==null)||row.integerConfigurations.length!==0)invalid();
   continue;
  }
  if(row.status!=='SUCCESS'||row.capacityKwh==='0'||row.integerConfigurations.length===0
   ||['capacityKwh','batteryDischargeKwh','remainingBatteryKwh'].some(key=>!decimal(row[key],2))
   ||['chargePowerKw','dischargePowerKw','dailyCycles','equivalentCount'].some(key=>!decimal(row[key],4))
   ||['inventoryChangeKwh','netPriceValueCny'].some(key=>!signed(row[key],2)))invalid();
  let previous=-1;
  for(const hardware of row.integerConfigurations){
   if(!fields(hardware,['count','capacityKwh','chargePowerKw','dischargePowerKw','status','dailyCycles','batteryDischargeKwh','powerSatisfied','cycleSatisfied'])
    ||!Number.isSafeInteger(hardware.count)||Number(hardware.count)<=previous
    ||!decimal(hardware.capacityKwh,2)||!decimal(hardware.chargePowerKw,4)||!decimal(hardware.dischargePowerKw,4))invalid();
   previous=Number(hardware.count);
   if(hardware.count===0){
    if(hardware.status!=='NOT_CONFIGURED'||['capacityKwh','chargePowerKw','dischargePowerKw'].some(key=>hardware[key]!=='0')
     ||['dailyCycles','batteryDischargeKwh','powerSatisfied','cycleSatisfied'].some(key=>hardware[key]!==null))invalid();
   }else if(hardware.status!=='SUCCESS'||hardware.capacityKwh==='0'||!decimal(hardware.dailyCycles,4)||!decimal(hardware.batteryDischargeKwh,2)
    ||typeof hardware.powerSatisfied!=='boolean'||typeof hardware.cycleSatisfied!=='boolean')invalid();
  }
 }
 return JSON.parse(JSON.stringify(value)) as SceneStorageResult;
}
export function scenePreviewApi(country:'CN'|'VN'){
 async function budgetCatalog(path:string,query:Record<string,string>,signal?:AbortSignal):Promise<Record<string,unknown>>{
  const response=await catalogFetch('/api/v2/catalog/'+path+'?'+new URLSearchParams({countryCode:country,scopeType:'GLOBAL',...query}),{headers:{accept:'application/json'},...(signal?{signal}:{})});
  if(!response.ok)throw Error('电价数据暂时无法读取，请稍后重试。');const body:unknown=await response.json();if(!body||typeof body!=='object'||Array.isArray(body))invalid();return body as Record<string,unknown>;
 }
 async function storageTariffSelection(period:ScenePeriod,location:PriceAreaAdministrativeSelection,dimensions:Record<string,string|boolean>,signal?:AbortSignal,asOfBusinessMonth?:string):Promise<SceneEstimateTariffSelection>{
  if(country!=='CN'||!location.provinceObjectId)throw Error('请选择中国地区。');const pinned=JSON.parse(JSON.stringify({period,location,dimensions})) as {period:ScenePeriod;location:PriceAreaAdministrativeSelection;dimensions:Record<string,string|boolean>};
  const releaseIds:SceneEstimateTariffSelection['releaseIds']={};
  const first=Number(pinned.period.start.slice(0,4))*12+Number(pinned.period.start.slice(5,7))-1,end=Number(pinned.period.endExclusive.slice(0,4))*12+Number(pinned.period.endExclusive.slice(5,7))-1;
  if(!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(pinned.period.start)||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(pinned.period.endExclusive)||end-first!==12)invalid();
  let fixedTou:{area:string;row:Record<string,unknown>}|null=null;
  if(asOfBusinessMonth!==undefined){
   futureScenePeriod(asOfBusinessMonth);if(pinned.period.endExclusive!==asOfBusinessMonth+'-01')invalid();
   const geo=await resolvePublishedPriceArea(pinned.location,asOfBusinessMonth,country,null,catalogFetch,signal,false,'tou-plans');
   if(geo.status!=='RESOLVED'||!geo.priceAreaObjectId)throw Error('所选地区暂无可用分时时段。');
   const row=await budgetCatalog('tou-plans/effective',{priceAreaObjectId:geo.priceAreaObjectId,projection:'business-1',simulationMonth:asOfBusinessMonth},signal);
   if(row.status!=='RESOLVED'||!row.record)throw Error('所选地区暂无可用分时时段。');fixedTou={area:geo.priceAreaObjectId,row};
  }
  for(let index=first;index<end;index++){
   const month=String(Math.floor(index/12)).padStart(4,'0')+'-'+String(index%12+1).padStart(2,'0');const refs={touReleaseId:null as string|null,tariffReleaseId:null as string|null};releaseIds[month]=refs;
   const geo=await resolvePublishedPriceArea(pinned.location,month,country,null,catalogFetch,signal,false,'tou-plans');
   if(geo.status!=='RESOLVED'){
    if(!['MISSING','STOPPED','UNRESOLVED','NO_EFFECTIVE_RELEASE'].includes(geo.status))throw Error('所选地区电价匹配不明确，请核对地区。');continue;}
   if(!geo.priceAreaObjectId)invalid();
   for(const [type,key,category] of [['tou-plans','touReleaseId','TOU_PLAN'],['proxy-tariffs','tariffReleaseId','PROXY_TARIFF']] as const){
    const selected=type==='tou-plans'?{}:Object.fromEntries(Object.entries(pinned.dimensions).map(([key,value])=>[key,String(value)]));
    const row=type==='tou-plans'&&fixedTou?fixedTou.row:await budgetCatalog(type+'/effective',{priceAreaObjectId:geo.priceAreaObjectId,projection:'business-1',...(type==='tou-plans'?{simulationMonth:month}:{billingPeriod:month}),...selected},signal);
    const expectedArea=type==='tou-plans'&&fixedTou?fixedTou.area:geo.priceAreaObjectId,expectedMonth=type==='tou-plans'&&fixedTou?asOfBusinessMonth:month;
    if(row.projection!=='business-1'||row.countryCode!==undefined&&row.countryCode!==country||row.priceAreaObjectId!==expectedArea||row.simulationMonth!==expectedMonth||!['RESOLVED','MISSING','STOPPED','UNRESOLVED'].includes(String(row.status)))invalid();
    if(row.record!==null){const record=row.record as {release:Record<string,unknown>;data:Record<string,unknown>},release=record?.release;
     if(!release||typeof release.releaseId!=='string'||!release.releaseId||release.status!=='PUBLISHED'||release.categoryCode!==category||release.scopeType!=='GLOBAL'||(release.ownerOemId??null)!==null)invalid();
     // The effective owner resolves inheritance for the requested area above;
     // record.data retains the published source area, not a rewritten target.
     if(type==='proxy-tariffs'&&(record.data?.billingPeriod!==month||Object.entries(pinned.dimensions).some(([key,value])=>record.data[key]!==value)))invalid();refs[key]=release.releaseId;
    }else if(row.status==='RESOLVED')invalid();
   }
  }
  return {...pinned.location,scopeType:'GLOBAL',ownerOemId:null,dimensions:pinned.dimensions,releaseIds};
 }
 async function storageSpotNodes(regionObjectIds:readonly string[],signal?:AbortSignal):Promise<SceneEstimateSpotNode[]>{
  const allowed=[...regionObjectIds];if(!allowed.length||allowed.some(id=>!id))throw Error('请选择实时电价地区。');
  const body=await budgetCatalog('realtime-tariffs/head',{},signal),scope=body.scope as Record<string,unknown>;
  if(body.countryCode!==country||!scope||scope.scopeType!=='GLOBAL'||scope.ownerOemId!==null||!Array.isArray(body.months))invalid();
  const rows=new Map<string,SceneEstimateSpotNode>();
  for(const value of body.months){const row=value as Record<string,unknown>;
   if(typeof row.regionObjectId!=='string'||typeof row.nodeId!=='string'||typeof row.displayName!=='string'||typeof row.billingPeriod!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.billingPeriod)||typeof row.releaseId!=='string'||!row.releaseId)invalid();
   if(!allowed.includes(row.regionObjectId))continue;const prior=rows.get(row.nodeId);
   if(prior&&(prior.regionObjectId!==row.regionObjectId||Object.hasOwn(prior.releaseIds,row.billingPeriod)))invalid();
   const node=prior??{nodeId:row.nodeId,regionObjectId:row.regionObjectId,displayName:row.displayName,releaseIds:{}};node.releaseIds[row.billingPeriod]=row.releaseId;rows.set(row.nodeId,node);
  }
  return [...rows.values()];
 }
 async function storageThresholdReference(month:string,location:PriceAreaAdministrativeSelection,dimensions:Record<string,string|boolean>,signal?:AbortSignal):Promise<{peakPrice:string;valleyPrice:string}|null>{
  const pinned=JSON.parse(JSON.stringify({location,dimensions})) as {location:PriceAreaAdministrativeSelection;dimensions:Record<string,string|boolean>};
  const geo=await resolvePublishedPriceArea(pinned.location,month,country,null,catalogFetch,signal,false,'tou-plans');
  if(geo.status!=='RESOLVED'||!geo.priceAreaObjectId)return null;
  const selected=Object.fromEntries(Object.entries(pinned.dimensions).map(([key,value])=>[key,String(value)]));
  const row=await budgetCatalog('proxy-tariffs/current',{priceAreaObjectId:geo.priceAreaObjectId,latestValidMonth:'true',projection:'business-1',...selected},signal);
  if(row.projection!=='business-1'||row.countryCode!==country||row.priceAreaObjectId!==geo.priceAreaObjectId||row.latestValidMonth!==true||row.selection!=='EXPLICIT_REQUIRED'||!Array.isArray(row.items)||row.items.length>1)invalid();
  if(row.simulationMonth===null){if(row.items.length)invalid();return null;}if(typeof row.simulationMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.simulationMonth))invalid();
  const item=row.items[0] as {status:string;record:{release:Record<string,unknown>;data:Record<string,unknown>}|null}|undefined;if(!item)return null;
  if(item.status!=='RESOLVED'){if(item.record!==null||!['MISSING','STOPPED','UNRESOLVED'].includes(item.status))invalid();return null;}
  const release=item.record?.release,data=item.record?.data;
  if(!release||!data||release.status!=='PUBLISHED'||release.categoryCode!=='PROXY_TARIFF'||release.scopeType!=='GLOBAL'||(release.ownerOemId??null)!==null||data.priceAreaObjectId!==geo.priceAreaObjectId||data.billingPeriod!==row.simulationMonth||data.currency!=='CNY'||data.energyUnit!=='CNY/kWh'||Object.entries(pinned.dimensions).some(([key,value])=>data[key]!==value)||!Array.isArray(data.rates))invalid();
  const rates=data.rates as {tierCode:string;energyPrice:string|null}[];if(new Set(rates.map(rate=>rate.tierCode)).size!==rates.length)invalid();
  const peak=rates.find(rate=>rate.tierCode==='PEAK')?.energyPrice,valley=rates.find(rate=>rate.tierCode==='VALLEY')?.energyPrice;
  if(peak==null||valley==null)return null;if(typeof peak!=='string'||typeof valley!=='string'||![peak,valley].every(price=>/^-?\d+(?:\.\d{1,12})?$/.test(price)))invalid();return {peakPrice:peak,valleyPrice:valley};
 }
 async function read(path:string,query:Record<string,string>,signal?:AbortSignal):Promise<unknown>{
  const response=await catalogFetch('/api/v2/catalog/weather-resources/'+path+'?'+new URLSearchParams({countryCode:country,...query}),
   {headers:{accept:'application/json'},...(signal?{signal}:{})});
  if(!response.ok)throw Error(response.status===409?'所选地区数据已更新，请重新选择。':'暂时无法读取地区，请检查连接和权限后重试。');
  return response.json();
 }
 async function countyReference(region:string,version:string,signal?:AbortSignal):Promise<{reference:ScenePvPreviewInputs['weather'];referenceTiltDeg:string|null}>{
  if(!region||!/^[a-f0-9]{64}$/.test(version))throw Error('请选择模拟区县。');
  const value=await read('metadata',{regionObjectId:region,year:'2024',resourceVersion:version},signal) as Record<string,unknown>;
  const metadata=value?.metadata as Record<string,unknown>|undefined;
  if(value?.contractVersion!=='1.0.0'||!metadata||metadata.countryCode!==country||metadata.regionObjectId!==region
   ||metadata.year!==2024||metadata.level!=='COUNTY'||metadata.resourceVersion!==version
   ||typeof metadata.artifactSha256!=='string'||!/^[a-f0-9]{64}$/.test(metadata.artifactSha256))throw Error('所选区县数据不一致，请重新选择。');
  const reference:ScenePvPreviewInputs['weather']={countryCode:country,regionObjectId:region,sourceYear:2024,resourceVersion:version,artifactSha256:metadata.artifactSha256};
  const tilt=metadata.pvReferenceTilt as Record<string,unknown>|null|undefined;
  if(!tilt||tilt.status!=='AVAILABLE')return {reference,referenceTiltDeg:null};
  if(tilt.referenceYear!==2024||tilt.sourceArtifactSha256!==reference.artifactSha256
   ||tilt.methodVersion!=='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'||typeof tilt.tiltDeg!=='string'
   ||!/^\d{1,2}\.\d{2}$/.test(tilt.tiltDeg)||Number(tilt.tiltDeg)>90)throw Error('所选区县的参考倾角无效，请重新选择。');
  return {reference,referenceTiltDeg:tilt.tiltDeg};
 }
 async function storageTariffClasses(month:string,location:PriceAreaAdministrativeSelection,signal?:AbortSignal):Promise<Array<Record<'userCategory'|'userType'|'billingMode'|'voltageLevel',string>>>{
  const pinned=JSON.parse(JSON.stringify(location)) as PriceAreaAdministrativeSelection;
  const geo=await resolvePublishedPriceArea(pinned,month,country,null,catalogFetch,signal,false,'tou-plans');
  if(geo.status!=='RESOLVED'||!geo.priceAreaObjectId)return [];
  const row=await budgetCatalog('proxy-tariffs/current',{priceAreaObjectId:geo.priceAreaObjectId,latestValidMonth:'true',projection:'business-1',priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:'true'},signal);
  if(row.projection!=='business-1'||row.countryCode!==country||row.priceAreaObjectId!==geo.priceAreaObjectId||row.latestValidMonth!==true||row.selection!=='EXPLICIT_REQUIRED'||!Array.isArray(row.items))invalid();
  if(row.simulationMonth===null){if(row.items.length)invalid();return [];}
  if(typeof row.simulationMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.simulationMonth))invalid();
  const keys=['userCategory','userType','billingMode','voltageLevel'] as const,rows=new Map<string,Record<typeof keys[number],string>>();
  for(const raw of row.items){const item=raw as Record<string,any>;
   if(item.status!=='RESOLVED'){if(item.record!==null||!['MISSING','STOPPED','UNRESOLVED'].includes(item.status))invalid();continue;}
   const release=item.record?.release,data=item.record?.data;
   if(!release||!data||typeof release.releaseId!=='string'||!release.releaseId||release.schemaVersion!=='3.0.0'||release.status!=='PUBLISHED'||release.categoryCode!=='PROXY_TARIFF'||release.scopeType!=='GLOBAL'||(release.ownerOemId??null)!==null
    ||item.countryCode!==undefined&&item.countryCode!==country||item.priceAreaObjectId!==geo.priceAreaObjectId||item.simulationMonth!==row.simulationMonth
    ||data.priceAreaObjectId!==geo.priceAreaObjectId||data.billingPeriod!==row.simulationMonth||data.priceComponent!=='TOTAL_RETAIL_TOU'||data.taxIncluded!==true
    ||keys.some(key=>typeof data[key]!=='string'||!data[key]||item.dimensions?.[key]!==data[key]))invalid();
   const values=Object.fromEntries(keys.map(key=>[key,data[key]])) as Record<typeof keys[number],string>;rows.set(JSON.stringify(values),values);
  }return [...rows.values()];
 }
 return {storageTariffSelection,storageSpotNodes,storageThresholdReference,storageTariffClasses,
  async wind(sceneId:string,inputs:SceneWindPreviewInputs,signal?:AbortSignal):Promise<SceneWindPreviewResult>{
   if(!['CN','VN'].includes(country)||!sceneId.trim()||inputs.weather.countryCode!==country)throw Error('请选择国家与应用场景。');
   const pinned=JSON.parse(JSON.stringify(inputs)) as SceneWindPreviewInputs;
   const response=await catalogFetch(`/api/v2/admin/product-scenes/${encodeURIComponent(sceneId)}/preview?${new URLSearchParams({countryCode:country})}`,{method:'POST',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify({modelCode:'WIND',inputs:pinned}),...(signal?{signal}:{})});
   if(!response.ok)throw Error(response.status===401||response.status===403?'请检查总后台登录与场景管理权限。':response.status===409?'风机参数已变化，请更新后重试。':response.status===422?'请核对地区风速、配套参数、所选塔高和测算数值。':'风电测算暂时无法完成，请重试。');
   const value:unknown=await response.json();if(!fields(value,['countryCode','sceneId','modelCode','result'])||value.countryCode!==country||value.sceneId!==sceneId||value.modelCode!=='WIND')invalid();
   return parseSceneWindPreviewResult(value.result,pinned.period);
  },async products(category:ProductCategory,signal?:AbortSignal):Promise<ProductRecord[]>{
  // Preview consumes current catalog values; Admin draft filtering must not
  // hide an existing published product or treat its draft as current.
  const result:ProductRecord[]=[];const seen=new Set<string>();let total:number|null=null;
  while(true){
   const response=await catalogFetch('/api/v2/catalog/products?'+new URLSearchParams({countryCode:country,category,limit:'200',offset:String(result.length)}),
    {headers:{accept:'application/json'},...(signal?{signal}:{})});
   if(!response.ok)throw Error('暂时无法读取可选产品，请检查连接和权限后重试。');
   const page=await response.json();
   if(!page||!Array.isArray(page.items)||page.items.length>200||!Number.isSafeInteger(page.total)||page.total<0
    ||(total!==null&&total!==page.total))throw Error('可选产品已变化，请重新读取。');
   const pageTotal:number=page.total;total=pageTotal;
   for(const row of page.items){if(!row||typeof row.productId!=='string'||!row.productId||seen.has(row.productId)
     ||row.status!=='PUBLISHED'||row.ownership!=='PLATFORM'||row.draft?.category!==category||row.draft?.parameters?.kind!==category
     ||typeof row.configurationVersion!=='string'||!row.configurationVersion)throw Error('可选产品已变化，请重新读取。');
    seen.add(row.productId);result.push(row);
   }
   if(result.length===pageTotal)return result;
   if(result.length>pageTotal||page.items.length!==200)throw Error('可选产品已变化，请重新读取。');
  }
 },async locations(month:string,signal?:AbortSignal):Promise<SceneLocationOptions>{
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('请选择有效的模拟月份。');
  const value=await read('distribution',{relationBusinessMonth:month,year:'2024'},signal) as Record<string,unknown>;
  if(!value||value.contractVersion!=='1.0.0'||value.countryCode!==country||value.sourceYear!==2024||value.relationBusinessMonth!==month
   ||!fields(value.scope,['scopeType','ownerOemId'])||value.scope.scopeType!=='GLOBAL'||value.scope.ownerOemId!==null
   ||!Array.isArray(value.regions)||!Array.isArray(value.resources))throw Error('地区响应与当前选择不一致，请重试。');
  const ids=new Set<string>();
  for(const region of value.regions){
   if(!region||typeof region.regionObjectId!=='string'||!region.regionObjectId||ids.has(region.regionObjectId)
    ||typeof region.displayName!=='string'||!region.displayName||!['PROVINCE','CITY','COUNTY','DISTRICT'].includes(region.level)
    ||!(region.parentRegionObjectId===null||typeof region.parentRegionObjectId==='string'))throw Error('地区响应与当前选择不一致，请重试。');
   ids.add(region.regionObjectId);
  }
  for(const resource of value.resources)if(!resource||!ids.has(resource.regionObjectId)||resource.year!==2024
   ||!['PROVINCE','CITY','COUNTY'].includes(resource.level)||!/^[a-f0-9]{64}$/.test(resource.resourceVersion)
   ||typeof resource.displayName!=='string')throw Error('地区响应与当前选择不一致，请重试。');
  return JSON.parse(JSON.stringify({regions:value.regions,resources:value.resources})) as SceneLocationOptions;
 },async windReference(region:string,version:string,level:'PROVINCE'|'CITY'|'COUNTY',signal?:AbortSignal):Promise<SceneWindPreviewInputs['weather']>{
  if(!region||!/^[a-f0-9]{64}$/.test(version)||!['PROVINCE','CITY','COUNTY'].includes(level))throw Error('请选择风电测算地区。');
  const value=await read('metadata',{regionObjectId:region,year:'2024',resourceVersion:version},signal) as Record<string,unknown>,metadata=value?.metadata as Record<string,unknown>|undefined;
  if(value?.contractVersion!=='1.0.0'||!metadata||metadata.countryCode!==country||metadata.regionObjectId!==region||metadata.year!==2024||metadata.level!==level||metadata.resourceVersion!==version||typeof metadata.artifactSha256!=='string'||!/^[a-f0-9]{64}$/.test(metadata.artifactSha256))throw Error('所选地区风资源不一致，请重新选择。');
  return {countryCode:country,regionObjectId:region,sourceYear:2024,resourceVersion:version,artifactSha256:metadata.artifactSha256};
 },countyReference,async county(region:string,version:string,signal?:AbortSignal):Promise<ScenePvPreviewInputs['weather']>{
  return (await countyReference(region,version,signal)).reference;
 },async pv(sceneId:string,inputs:ScenePvPreviewInputs,signal?:AbortSignal):Promise<ScenePvResult>{
  const pinned=JSON.parse(JSON.stringify(inputs)) as ScenePvPreviewInputs;
  if(!['CN','VN'].includes(country)||!sceneId.trim()||sceneId!==sceneId.trim())throw Error('请选择国家与应用场景。');
  const response=await catalogFetch(`/api/v2/admin/product-scenes/${encodeURIComponent(sceneId)}/preview?${new URLSearchParams({countryCode:country})}`,
   {method:'POST',headers:{accept:'application/json','content-type':'application/json'},
    body:JSON.stringify({modelCode:'PV',inputs:pinned}),...(signal?{signal}:{})});
  if(!response.ok)throw Error(response.status===401||response.status===403?'请检查当前登录和场景管理权限。':
   response.status===409?'所选数据已发生变化，请重新选择后计算。':response.status===422?'请检查所选产品、地区数据与本次模拟输入。':
   '暂时无法计算，请稍后重试。');
  const value:unknown=await response.json();
  if(!fields(value,['countryCode','sceneId','modelCode','result'])||value.countryCode!==country
   ||value.sceneId!==sceneId||value.modelCode!=='PV')invalid();
  return parseScenePvPreviewResult(value.result,pinned.period,pinned.totalEfficiencyRatio);
 },async storageEstimate(sceneId:string,inputs:SceneStorageEstimateInputs,nominalEnergy:string,signal?:AbortSignal):Promise<SceneStorageEstimateResult>{
  const pinned=JSON.parse(JSON.stringify(inputs)) as SceneStorageEstimateInputs;
  if(!['CN','VN'].includes(country)||!sceneId.trim()||sceneId!==sceneId.trim()||pinned.operation!=='STORAGE_WINDOW_BUDGET_ESTIMATE')throw Error('请选择国家与应用场景。');
  const response=await catalogFetch(`/api/v2/admin/product-scenes/${encodeURIComponent(sceneId)}/preview?${new URLSearchParams({countryCode:country})}`,
   {method:'POST',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify({modelCode:'STORAGE',inputs:pinned}),...(signal?{signal}:{})});
  if(!response.ok)throw Error(response.status===401||response.status===403?'请检查当前登录和场景管理权限。':response.status===409?'所选数据已发生变化，请重新选择后测算。':response.status===422?'请检查所选产品、电价覆盖与测算参数。':'暂时无法测算，请稍后重试。');
  const value:unknown=await response.json();
  if(!fields(value,['countryCode','sceneId','modelCode','result'])||value.countryCode!==country||value.sceneId!==sceneId||value.modelCode!=='STORAGE')invalid();
  return parseSceneStorageEstimateResult(value.result,pinned,nominalEnergy);
 },async storage(sceneId:string,inputs:SceneStoragePreviewInputs,signal?:AbortSignal):Promise<SceneStorageResult>{
  const pinned=JSON.parse(JSON.stringify(inputs)) as SceneStoragePreviewInputs;
  if(!['CN','VN'].includes(country)||!sceneId.trim()||sceneId!==sceneId.trim()||pinned.opportunity.countryCode!==country)throw Error('请选择国家与应用场景。');
  const response=await catalogFetch(`/api/v2/admin/product-scenes/${encodeURIComponent(sceneId)}/preview?${new URLSearchParams({countryCode:country})}`,
   {method:'POST',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify({modelCode:'STORAGE',inputs:pinned}),...(signal?{signal}:{})});
  if(!response.ok)throw Error(response.status===401||response.status===403?'请检查当前登录和场景管理权限。':
   response.status===409?'所选数据已发生变化，请重新选择后计算。':response.status===422?'请检查所选产品、地区数据与本次模拟输入。':'暂时无法计算，请稍后重试。');
  const value:unknown=await response.json();
  if(!fields(value,['countryCode','sceneId','modelCode','result'])||value.countryCode!==country||value.sceneId!==sceneId||value.modelCode!=='STORAGE')invalid();
  return parseSceneStoragePreviewResult(value.result,pinned.period,pinned.numeric.maxCandidateEvaluations);
 }};
}

// Admin-only response projection. Backend binds its assembled physical input
// and source closure; this UI does not claim that HTTP body equals core input.
const estimateSources=['__init__.py','__main__.py','contract.py','numeric.py','opportunity.py','dispatch.py','tiers.py','highs.py','estimate.py','window_budget.py'];
function estimateFraction(value:unknown,signed=false):[bigint,bigint]{
 if(!fields(value,['numerator','denominator'])||typeof value.numerator!=='string'||typeof value.denominator!=='string'||value.numerator.length>1235||value.denominator.length>1234
  ||!new RegExp(signed?'^-?(0|[1-9][0-9]*)$':'^(0|[1-9][0-9]*)$').test(value.numerator)||value.numerator==='-0'||!/^[1-9][0-9]*$/.test(value.denominator))invalid();
 const a=BigInt(value.numerator),b=BigInt(value.denominator);if((a<0n?-a:a).toString(2).length>4096||b.toString(2).length>4096)invalid();let x=a<0n?-a:a,y=b;
 while(y){const rest=x%y;x=y;y=rest;}if(x!==1n)invalid();return [a,b];
}
function estimateDecimal(value:unknown):[bigint,bigint]{
 if(typeof value!=='string'||value.length>160||!/^\d+(?:\.\d{1,24})?$/.test(value))invalid();const [whole,tail='']=value.split('.');return [BigInt(whole!+tail),10n**BigInt(tail.length)];
}
function estimateDisplay([a,b]:[bigint,bigint],places:number){const factor=10n**BigInt(places),mag=a<0n?-a:a;let units=mag*factor/b;if(2n*(mag*factor%b)>=b)units++;
 return (a<0n&&units?'-':'')+(units/factor).toString()+'.'+(units%factor).toString().padStart(places,'0');}
export function parseSceneStorageEstimateResult(value:unknown,request:SceneStorageEstimateInputs,nominalEnergy:string):SceneStorageEstimateResult{
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','unitEnergy','unitCount','unitCycles','inputSha256','runtimeSourceSha256','initialSoc','initialInventoryUsed','groupCount','effectiveDays','maximumDailyCycles','maximumDailyCyclesExact','tiers'])
  ||value.schemaVersion!==1||value.operation!=='STORAGE_WINDOW_BUDGET_ESTIMATE'||value.methodVersion!=='REGIONAL_WINDOW_BUDGET_V2'||value.loadAlgorithmVersion!=='5.0.0'
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==request.period.start||value.period.endExclusive!==request.period.endExclusive
  ||value.unitEnergy!=='kWh'||value.unitCount!=='unit'||value.unitCycles!=='cycles/day'||value.initialInventoryUsed!==false||value.effectiveDays!==365
  ||typeof value.inputSha256!=='string'||!/^[a-f0-9]{64}$/.test(value.inputSha256)||!fields(value.runtimeSourceSha256,estimateSources)||Object.values(value.runtimeSourceSha256).some(hash=>typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))
  ||!Number.isSafeInteger(value.groupCount)||Number(value.groupCount)<0||Number(value.groupCount)>4380||!Array.isArray(value.tiers)||value.tiers.length!==7)invalid();
 const initial=estimateDecimal(value.initialSoc),expectedInitial=estimateDecimal(request.physics.initialSoc);
 if(initial[0]*expectedInitial[1]!==expectedInitial[0]*initial[1])invalid();
 const maximum=estimateFraction(value.maximumDailyCyclesExact),count=BigInt(Number(value.groupCount));if(maximum[0]*365n!==count*maximum[1]||value.maximumDailyCycles!==estimateDisplay(maximum,4))invalid();
 const nominal=estimateDecimal(nominalEnergy);let energyHundred=nominal[0]*100n/nominal[1];if(2n*(nominal[0]*100n%nominal[1])>=nominal[1])energyHundred++;if(energyHundred<=0n)invalid();
 for(let index=0;index<7;index++){
  const row=value.tiers[index];if(!fields(row,['tierIndex','cycleTarget','cycleTargetExact','status','capacityExact','countExact','capacityKwh','equivalentCount','platformInterval'])||row.tierIndex!==index)invalid();
  const target=estimateFraction(row.cycleTargetExact,true),expected=(count*20n+365n)/730n-BigInt(index);if(target[0]*10n!==expected*target[1]||row.cycleTarget!==estimateDisplay(target,1))invalid();
  if(row.status==='NOT_APPLICABLE'||row.status==='UNREACHABLE'){
   if((row.status==='NOT_APPLICABLE')!==(target[0]<=0n)||['capacityExact','countExact','capacityKwh','equivalentCount','platformInterval'].some(key=>row[key]!==null))invalid();continue;}
  if(row.status!=='REACHABLE'||target[0]<=0n)invalid();const capacity=estimateFraction(row.capacityExact),units=estimateFraction(row.countExact);
  if(capacity[0]<=0n||units[0]<=0n||capacity[0]*100n*units[1]!==units[0]*capacity[1]*energyHundred||row.capacityKwh!==estimateDisplay(capacity,2)||row.equivalentCount!==estimateDisplay(units,2))invalid();
  if(row.platformInterval!==null){const interval=row.platformInterval;if(!fields(interval,['lower','upper','lowerInclusive','upperInclusive']))invalid();const lo=estimateFraction(interval.lower),hi=estimateFraction(interval.upper);
   if(lo[0]*hi[1]>hi[0]*lo[1]||hi[0]*capacity[1]!==capacity[0]*hi[1]||interval.lowerInclusive!==(lo[0]>0n)||interval.upperInclusive!==true)invalid();}
 }
 return JSON.parse(JSON.stringify(value)) as SceneStorageEstimateResult;
}
