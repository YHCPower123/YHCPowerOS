import type {ScenePvTierRequest,ScenePvGenerationRequest,SceneStorageRequest,SceneStorageEstimateRequest,ScenePeriod} from '../application/scenePreviewWorkflow';
import type {ProductInvoke} from './productBridge';
import type {SceneWindRequest} from '../application/scenePreviewWorkflow';
export interface SceneWindCandidate {turbineCount:number;capacityKw:string;actualConsumptionRatio:string|null;meetsTarget:boolean|null;withinTransformer:boolean|null}
export interface SceneWindTier {kind:string;status:'SUCCESS'|'TARGET_NOT_REACHABLE'|'GENERATION_RESOURCE_EMPTY'|'TRANSFORMER_LIMIT_MISSING';consumptionTarget:string|null;capacityKw:string|null;equivalentTurbineCount:string|null;actualConsumptionRatio:string|null;integerCandidates:SceneWindCandidate[]}
export interface SceneWindResult {schemaVersion:1;operation:'WIND_SCENE_PREVIEW';methodVersion:'WIND_CURVE_HEIGHT_V1';tierMethodVersion:'WIND_CONTINUOUS_CONSUMPTION_TIERS_V1';period:ScenePeriod;loadAlgorithmVersion:string;timestamps:string[];singleTurbineKwh:string[];missingFlags:boolean[];coverage:[number,number,number,number][];tiers:SceneWindTier[]}
export function parseSceneWindResult(value:unknown,request:SceneWindRequest):SceneWindResult{
 if(!fields(value,['schemaVersion','operation','methodVersion','tierMethodVersion','period','loadAlgorithmVersion','timestamps','singleTurbineKwh','missingFlags','coverage','tiers'])
  ||value.schemaVersion!==1||value.operation!=='WIND_SCENE_PREVIEW'||value.methodVersion!=='WIND_CURVE_HEIGHT_V1'||value.tierMethodVersion!=='WIND_CONTINUOUS_CONSUMPTION_TIERS_V1'
  ||value.loadAlgorithmVersion!=='5.0.0'||value.loadAlgorithmVersion!==request.loadAlgorithmVersion||!fields(value.period,['start','endExclusive'])||value.period.start!==request.period.start||value.period.endExclusive!==request.period.endExclusive
  ||!Array.isArray(value.timestamps)||value.timestamps.length!==8760||value.timestamps.some((t,i)=>t!==request.timestamps[i])
  ||!Array.isArray(value.singleTurbineKwh)||value.singleTurbineKwh.length!==8760||value.singleTurbineKwh.some(v=>!decimal(v,12))
  ||!Array.isArray(value.missingFlags)||value.missingFlags.length!==8760||value.missingFlags.some((v,i)=>typeof v!=='boolean'||v!==request.wind.missingFlags[i])
  ||JSON.stringify(value.coverage)!==JSON.stringify(request.wind.coverage)||!Array.isArray(value.tiers)||value.tiers.length!==6)invalid();
 const r=(v:unknown)=>decimal(v,12)&&Number(v)<=1;
 for(let i=0;i<6;i++){const row=value.tiers[i];
  if(!fields(row,['kind','status','consumptionTarget','capacityKw','equivalentTurbineCount','actualConsumptionRatio','integerCandidates'])
   ||row.kind!==kinds[i]||row.consumptionTarget!==(i<5?String((90-i*10)/100):null)||row.actualConsumptionRatio!==null&&!r(row.actualConsumptionRatio)||!Array.isArray(row.integerCandidates))invalid();
  if(row.status==='SUCCESS'){if(!decimal(row.capacityKw,12)||!decimal(row.equivalentTurbineCount,12)||row.integerCandidates.length<1||row.integerCandidates.length>2)invalid();}
  else if((i<5&&['TARGET_NOT_REACHABLE','GENERATION_RESOURCE_EMPTY'].includes(String(row.status))||i===5&&row.status==='TRANSFORMER_LIMIT_MISSING')){
   if(row.capacityKw!==null||row.equivalentTurbineCount!==null||row.actualConsumptionRatio!==null||row.integerCandidates.length)invalid();
  }else invalid();
  let prior:number|null=null;
  for(const c of row.integerCandidates){if(!fields(c,['turbineCount','capacityKw','actualConsumptionRatio','meetsTarget','withinTransformer'])||!Number.isSafeInteger(c.turbineCount)||Number(c.turbineCount)<0||!decimal(c.capacityKw,12)
    ||c.actualConsumptionRatio!==null&&!r(c.actualConsumptionRatio)||c.meetsTarget!==null&&typeof c.meetsTarget!=='boolean'||c.withinTransformer!==null&&typeof c.withinTransformer!=='boolean'||prior!==null&&c.turbineCount!==prior+1)invalid();prior=Number(c.turbineCount);}
 }
 return structuredClone(value) as unknown as SceneWindResult;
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
 period:ScenePeriod;loadAlgorithmVersion:string;tiers:ScenePvTier[];
 tierMethodVersion:'PV_TOTAL_EFFICIENCY_TIERS_V1';totalEfficiencyRatio:string;timestamps:string[];loadKwh:string[];
}
export interface ScenePvGenerationResult {
 schemaVersion:1;operation:'PV_FIRST_YEAR_GENERATION';methodVersion:'NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1';
 period:ScenePeriod;loadAlgorithmVersion:string;timestamps:string[];installedCapacityKw:string;
 generationKwh:string[];annualFirstYearGenerationKwh:string;
}
export interface SceneStorageHardware {
 count:number;capacityKwh:string;chargePowerKw:string;dischargePowerKw:string;
 status:'NOT_CONFIGURED'|'SUCCESS';dailyCycles:string|null;batteryDischargeKwh:string|null;
 powerSatisfied:boolean|null;cycleSatisfied:boolean|null;
}
export interface SceneStorageTier {
 tierIndex:number;cycleTarget:string;status:'SUCCESS'|'NOT_APPLICABLE'|'TARGET_NOT_REACHABLE'|'TARGET_NOT_BRACKETED';
 capacityKwh:string|null;chargePowerKw:string|null;dischargePowerKw:string|null;dailyCycles:string|null;
 batteryDischargeKwh:string|null;remainingBatteryKwh:string|null;inventoryChangeKwh:string|null;
 netPriceValueCny:string|null;equivalentCount:string|null;integerConfigurations:SceneStorageHardware[];
}
export interface SceneStorageResult {
 schemaVersion:1;operation:'STORAGE_SCENE_PREVIEW';methodVersion:'DAILY_PRICE_PREPLAN_V1';
 period:ScenePeriod;loadAlgorithmVersion:string;candidateCount:number;maximumDailyCycles:string;
 resultSha256:string;tiers:SceneStorageTier[];
}
export interface ScenePreviewPort {
 wind?(request:SceneWindRequest):Promise<SceneWindResult>;
 pv(request:ScenePvTierRequest):Promise<ScenePvResult>;
 pvGeneration?(request:ScenePvGenerationRequest):Promise<ScenePvGenerationResult>;
 storage(request:SceneStorageRequest):Promise<SceneStorageResult>;
 storageEstimate?(request:SceneStorageEstimateRequest):Promise<SceneStorageEstimateResult>;
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function fields(value:unknown,names:string[]):value is Record<string,unknown>{return object(value)&&Object.keys(value).length===names.length&&names.every(key=>Object.hasOwn(value,key));}
function invalid():never{throw Error('SCENE_PREVIEW_RESPONSE_INVALID');}
function decimal(value:unknown,places:number):boolean{return typeof value==='string'&&new RegExp(`^(0|[1-9][0-9]{0,63})(\\.[0-9]{1,${places}})?$`).test(value);}
function ratio(value:unknown):boolean{
 if(!decimal(value,4))return false;
 const [whole,fraction='']=(value as string).split('.');return BigInt(whole!)*10000n+BigInt(fraction.padEnd(4,'0'))<=10000n;
}
export function parseScenePvGenerationResult(value:unknown,request:ScenePvGenerationRequest):ScenePvGenerationResult {
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','timestamps',
  'installedCapacityKw','generationKwh','annualFirstYearGenerationKwh'])||value.schemaVersion!==1
  ||value.operation!=='PV_FIRST_YEAR_GENERATION'||value.methodVersion!=='NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'
  ||value.loadAlgorithmVersion!=='5.0.0'||value.loadAlgorithmVersion!==request.loadAlgorithmVersion
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==request.period.start||value.period.endExclusive!==request.period.endExclusive
  ||!decimal(value.installedCapacityKw,24)||value.installedCapacityKw==='0'||value.installedCapacityKw!==request.installedCapacityKw
  ||!Array.isArray(value.timestamps)||value.timestamps.length!==8760||request.timestamps.length!==8760
  ||value.timestamps.some((stamp,i)=>stamp!==request.timestamps[i])
  ||!Array.isArray(value.generationKwh)||value.generationKwh.length!==8760||value.generationKwh.some(v=>!decimal(v,2))
  ||!decimal(value.annualFirstYearGenerationKwh,2))invalid();
 return JSON.parse(JSON.stringify(value)) as ScenePvGenerationResult;
}
export function parseScenePvResult(value:unknown,request:ScenePvTierRequest):ScenePvResult {
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','tiers','tierMethodVersion','totalEfficiencyRatio','timestamps','loadKwh'])
  ||value.schemaVersion!==1||value.operation!=='PV_SCENE_PREVIEW'||value.methodVersion!=='NOAA_ISOTROPIC_HOURLY_MIDPOINT_V1'
  ||value.loadAlgorithmVersion!=='5.0.0'||value.loadAlgorithmVersion!==request.loadAlgorithmVersion
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==request.period.start||value.period.endExclusive!==request.period.endExclusive
  ||value.tierMethodVersion!=='PV_TOTAL_EFFICIENCY_TIERS_V1'||value.totalEfficiencyRatio!==request.equipment.totalEfficiencyRatio
  ||!Array.isArray(value.timestamps)||value.timestamps.length!==8760||value.timestamps.some((v,i)=>v!==request.timestamps[i])
  ||!Array.isArray(value.loadKwh)||value.loadKwh.length!==8760||value.loadKwh.some((v,i)=>v!==request.loadKwh[i])
  ||!Array.isArray(value.tiers)||value.tiers.length!==7)invalid();
 for(let i=0;i<7;i++){
  const row=value.tiers[i];
  const base=['kind','status','consumptionTarget','capacityKw','moduleCount','installedCapacityKw','actualConsumptionRatio','generationKwh'];
  // Old installed preview output may lack the additive facts. Keep them unknown,
  // never compute or infer a feasibility value in the transport/UI.
  const areaFields=fields(row,[...base,'requiredAreaM2','fitsAvailableArea']);
  if(row.moduleCount===null?row.generationKwh!==null:!Array.isArray(row.generationKwh)||row.generationKwh.length!==8760||row.generationKwh.some((v:unknown)=>!decimal(v,2)))invalid();
  if((!areaFields&&!fields(row,base))
    ||row.kind!==kinds[i]||!['SUCCESS','AREA_LIMIT_REACHED','SIMULATION_LIMIT_REACHED','NO_MODULE_FITS','TARGET_NOT_REACHABLE','GENERATION_RESOURCE_EMPTY'].includes(String(row.status))
    ||(['AREA_LIMIT_REACHED','SIMULATION_LIMIT_REACHED'].includes(String(row.status))&&i>=5)
    ||row.consumptionTarget!==(i<5?String((90-i*10)/100):null)
    ||(row.actualConsumptionRatio!==null&&!ratio(row.actualConsumptionRatio)))invalid();
  if(row.status==='TARGET_NOT_REACHABLE'||row.status==='GENERATION_RESOURCE_EMPTY'){
   if(i>=5||row.capacityKw!==null||row.moduleCount!==null||row.installedCapacityKw!==null||row.actualConsumptionRatio!==null)invalid();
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
function signedDecimal(value:unknown,places:number):boolean{
 return typeof value==='string'&&decimal(value.startsWith('-')?value.slice(1):value,places);
}
export function parseSceneStorageResult(value:unknown,request:SceneStorageRequest):SceneStorageResult {
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','candidateCount','maximumDailyCycles','resultSha256','tiers'])
  ||value.schemaVersion!==1||value.operation!=='STORAGE_SCENE_PREVIEW'||value.methodVersion!=='DAILY_PRICE_PREPLAN_V1'
  ||value.loadAlgorithmVersion!=='5.0.0'||value.loadAlgorithmVersion!==request.loadAlgorithmVersion
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==request.opportunity.period.start
  ||value.period.endExclusive!==request.opportunity.period.endExclusive
  ||!Number.isSafeInteger(value.candidateCount)||Number(value.candidateCount)<=0||Number(value.candidateCount)>request.numeric.maxCandidateEvaluations
  ||!decimal(value.maximumDailyCycles,4)||typeof value.resultSha256!=='string'||!/^[a-f0-9]{64}$/.test(value.resultSha256)
  ||!Array.isArray(value.tiers)||value.tiers.length!==7)invalid();
 for(let i=0;i<7;i++){
  const row=value.tiers[i];
  if(!fields(row,['tierIndex','cycleTarget','status','capacityKwh','chargePowerKw','dischargePowerKw','dailyCycles','batteryDischargeKwh',
   'remainingBatteryKwh','inventoryChangeKwh','netPriceValueCny','equivalentCount','integerConfigurations'])
   ||row.tierIndex!==i||!signedDecimal(row.cycleTarget,4)||!Array.isArray(row.integerConfigurations)||row.integerConfigurations.length>2)invalid();
  if(row.status==='NOT_APPLICABLE'||row.status==='TARGET_NOT_REACHABLE'||row.status==='TARGET_NOT_BRACKETED'){
   if(['capacityKwh','chargePowerKw','dischargePowerKw','dailyCycles','batteryDischargeKwh','remainingBatteryKwh','inventoryChangeKwh','netPriceValueCny','equivalentCount']
    .some(key=>row[key]!==null)||row.integerConfigurations.length!==0)invalid();
   continue;
  }
  if(row.status!=='SUCCESS'||row.capacityKwh==='0'||row.integerConfigurations.length===0
   ||['capacityKwh','batteryDischargeKwh','remainingBatteryKwh'].some(key=>!decimal(row[key],2))
   ||['chargePowerKw','dischargePowerKw','dailyCycles','equivalentCount'].some(key=>!decimal(row[key],4))
   ||['inventoryChangeKwh','netPriceValueCny'].some(key=>!signedDecimal(row[key],2)))invalid();
  let previous=-1;
  for(const actual of row.integerConfigurations){
   if(!fields(actual,['count','capacityKwh','chargePowerKw','dischargePowerKw','status','dailyCycles','batteryDischargeKwh','powerSatisfied','cycleSatisfied'])
    ||!Number.isSafeInteger(actual.count)||Number(actual.count)<=previous
    ||!decimal(actual.capacityKwh,2)||!decimal(actual.chargePowerKw,4)||!decimal(actual.dischargePowerKw,4))invalid();
   previous=Number(actual.count);
   if(actual.count===0){
    if(actual.status!=='NOT_CONFIGURED'||['capacityKwh','chargePowerKw','dischargePowerKw'].some(key=>actual[key]!=='0')
     ||['dailyCycles','batteryDischargeKwh','powerSatisfied','cycleSatisfied'].some(key=>actual[key]!==null))invalid();
   }else if(actual.status!=='SUCCESS'||actual.capacityKwh==='0'||!decimal(actual.dailyCycles,4)||!decimal(actual.batteryDischargeKwh,2)
    ||typeof actual.powerSatisfied!=='boolean'||typeof actual.cycleSatisfied!=='boolean')invalid();
  }
 }
 return JSON.parse(JSON.stringify(value)) as SceneStorageResult;
}
export function createScenePreviewPort(invoke:ProductInvoke):ScenePreviewPort {
 return {async wind(request){return parseSceneWindResult(await invoke('scene_wind_preview',{request}),request);},async pvGeneration(request){
  const result=await invoke<unknown>('scene_pv_preview',{request});
  return parseScenePvGenerationResult(result,request);
 },async pv(request){
  const result=await invoke<unknown>('scene_pv_preview',{request});
  return parseScenePvResult(result,request);
 },async storage(request){
  const result=await invoke<unknown>('compute_storage_scene_sizing',{request});
  return parseSceneStorageResult(result,request);
 },async storageEstimate(request){
  const result=await invoke<unknown>('compute_storage_window_budget',{request});
  return parseSceneStorageEstimateResult(result,request);
 }};
}

export interface SceneExactFraction {numerator:string;denominator:string}
export interface SceneStorageEstimateTier {
 tierIndex:number;cycleTarget:string;cycleTargetExact:SceneExactFraction;status:'REACHABLE'|'UNREACHABLE'|'NOT_APPLICABLE';
 capacityExact:SceneExactFraction|null;countExact:SceneExactFraction|null;capacityKwh:string|null;equivalentCount:string|null;
 platformInterval:{lower:SceneExactFraction;upper:SceneExactFraction;lowerInclusive:boolean;upperInclusive:true}|null;
}
export interface SceneStorageEstimateResult {
 schemaVersion:1;operation:'STORAGE_WINDOW_BUDGET_ESTIMATE';methodVersion:'REGIONAL_WINDOW_BUDGET_V2';period:ScenePeriod;
 loadAlgorithmVersion:string;unitEnergy:'kWh';unitCount:'unit';unitCycles:'cycles/day';inputSha256:string;runtimeSourceSha256:Record<string,string>;
 initialSoc:string;initialInventoryUsed:false;groupCount:number;effectiveDays:365;maximumDailyCycles:string;
 maximumDailyCyclesExact:SceneExactFraction;tiers:SceneStorageEstimateTier[];
}
const budgetMembers=['__init__.py','__main__.py','contract.py','numeric.py','opportunity.py','dispatch.py','tiers.py','highs.py','estimate.py','window_budget.py'];
export async function sceneStorageEstimateInputHash(value:unknown):Promise<string>{
 const canonical=(item:any):any=>Array.isArray(item)?item.map(canonical):item&&typeof item==='object'
  ?Object.fromEntries(Object.keys(item).sort().map(key=>[key,canonical(item[key])])):item;
 const bytes=new TextEncoder().encode(JSON.stringify(canonical(value)));
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}
function exactFraction(value:unknown,signed=false):[bigint,bigint]{
 if(!fields(value,['numerator','denominator'])||typeof value.numerator!=='string'||typeof value.denominator!=='string'
  ||value.numerator.length>1235||value.denominator.length>1234||!new RegExp(signed?'^-?(0|[1-9][0-9]*)$':'^(0|[1-9][0-9]*)$').test(value.numerator)
  ||value.numerator==='-0'||!/^[1-9][0-9]*$/.test(value.denominator))invalid();
 const a=BigInt(value.numerator),b=BigInt(value.denominator);if((a<0n?-a:a).toString(2).length>4096||b.toString(2).length>4096)invalid();
 let x=a<0n?-a:a,y=b;while(y){const remainder=x%y;x=y;y=remainder;}if(x!==1n)invalid();return [a,b];
}
function fractionDisplay([a,b]:[bigint,bigint],places:number){
 const factor=10n**BigInt(places),mag=a<0n?-a:a;let units=mag*factor/b;if(2n*(mag*factor%b)>=b)units++;
 return (a<0n&&units?'-':'')+(units/factor).toString()+'.'+(units%factor).toString().padStart(places,'0');
}
export async function parseSceneStorageEstimateResult(value:unknown,request:SceneStorageEstimateRequest):Promise<SceneStorageEstimateResult>{
 if(!fields(value,['schemaVersion','operation','methodVersion','period','loadAlgorithmVersion','unitEnergy','unitCount','unitCycles','inputSha256','runtimeSourceSha256',
  'initialSoc','initialInventoryUsed','groupCount','effectiveDays','maximumDailyCycles','maximumDailyCyclesExact','tiers'])
  ||value.schemaVersion!==1||value.operation!=='STORAGE_WINDOW_BUDGET_ESTIMATE'||value.methodVersion!=='REGIONAL_WINDOW_BUDGET_V2'
  ||!fields(value.period,['start','endExclusive'])||value.period.start!==request.period.start||value.period.endExclusive!==request.period.endExclusive
  ||value.loadAlgorithmVersion!=='5.0.0'||value.loadAlgorithmVersion!==request.loadAlgorithmVersion||value.unitEnergy!=='kWh'||value.unitCount!=='unit'||value.unitCycles!=='cycles/day'
  ||value.inputSha256!==await sceneStorageEstimateInputHash(request)||value.initialSoc!==request.physics.initialSoc||value.initialInventoryUsed!==false
  ||value.effectiveDays!==365||!Number.isSafeInteger(value.groupCount)||Number(value.groupCount)<0||Number(value.groupCount)>4380
  ||!fields(value.runtimeSourceSha256,budgetMembers)||Object.values(value.runtimeSourceSha256).some(hash=>typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))
  ||!Array.isArray(value.tiers)||value.tiers.length!==7)invalid();
 const maximum=exactFraction(value.maximumDailyCyclesExact),count=BigInt(Number(value.groupCount));
 if(maximum[0]*365n!==count*maximum[1]||value.maximumDailyCycles!==fractionDisplay(maximum,4))invalid();
 // Existing selected nominal energy enters the core at its two-place boundary.
 const [whole,tail='']=request.product.ratedEnergyKwh.split('.'),factor=10n**BigInt(tail.length);
 const nominal=BigInt(whole!)*factor+BigInt(tail||'0');let nominalHundred=nominal*100n/factor;
 if(2n*(nominal*100n%factor)>=factor)nominalHundred++;if(nominalHundred<=0n)invalid();
 for(let index=0;index<7;index++){
  const row=value.tiers[index];
  if(!fields(row,['tierIndex','cycleTarget','cycleTargetExact','status','capacityExact','countExact','capacityKwh','equivalentCount','platformInterval'])||row.tierIndex!==index)invalid();
  const target=exactFraction(row.cycleTargetExact,true),expected=(count*20n+365n)/730n-BigInt(index);
  if(target[0]*10n!==expected*target[1]||row.cycleTarget!==fractionDisplay(target,1))invalid();
  if(row.status==='NOT_APPLICABLE'||row.status==='UNREACHABLE'){
   if((row.status==='NOT_APPLICABLE')!==(target[0]<=0n)||['capacityExact','countExact','capacityKwh','equivalentCount','platformInterval'].some(key=>row[key]!==null))invalid();continue;
  }
  if(row.status!=='REACHABLE'||target[0]<=0n)invalid();
  const capacity=exactFraction(row.capacityExact),equivalent=exactFraction(row.countExact);
  if(capacity[0]<=0n||equivalent[0]<=0n||capacity[0]*100n*equivalent[1]!==equivalent[0]*capacity[1]*nominalHundred
   ||row.capacityKwh!==fractionDisplay(capacity,2)||row.equivalentCount!==fractionDisplay(equivalent,2))invalid();
  if(row.platformInterval!==null){const interval=row.platformInterval;
   if(!fields(interval,['lower','upper','lowerInclusive','upperInclusive']))invalid();
   const lo=exactFraction(interval.lower),hi=exactFraction(interval.upper);
   if(lo[0]*hi[1]>hi[0]*lo[1]||hi[0]*capacity[1]!==capacity[0]*hi[1]||interval.lowerInclusive!==(lo[0]>0n)||interval.upperInclusive!==true)invalid();}
 }
 return JSON.parse(JSON.stringify(value)) as SceneStorageEstimateResult;
}
