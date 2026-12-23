import {freshPvArea,pvTiersForArea} from './freshPvArea';
import {pvRequiredArea,type PvFacts} from '../../../../../packages/domain/src/sceneSizing';
import {isImmutableCouplingData} from './couplingProjection';
import {monthlyImportLimits,simulatedMonthlyPeaks,importLimitsForAxis} from './couplingBill';
import {Exact} from './economicDecimal';
import {sha256Data} from './projectWorkflow';
import {couplingLoadForSimulation} from './couplingPeriods';
import {sceneDraft} from './sceneLibrary';
import {pvParameters,cableParameters,type PresetRelease} from './simulationPresets';
import {resolveFormalGeometry,type FormalPvOverrides,type FormalPvSelection} from './formalPvWorkflow';
import {assertAdoptedWeatherCoordinates} from './weatherCoordinates';
import {withPublishedPvDefaults,readCouplingResourceDisplay} from './couplingResourceDisplay';
import {assembleScenePvTierEquipment,assembleScenePvTierRequest,scenePvTierLimitsFromArea,readScenePvRadiation,futureScenePeriod,rotatePvAzimuth} from './scenePreviewWorkflow';
import type {ScenePvResult,ScenePvTier} from '../infrastructure/scenePreviewBridge';
import {couplingSelectedScene,couplingSelectedProduct,type CouplingWorkspaceInput,type CouplingCatalogValue,type CouplingPreparedSources} from './couplingCatalog';
import {CouplingInputError} from './couplingValidation';
const qualifiedTierPlans=new WeakMap<object,WeakMap<object,{load:object;climate:unknown;key:string;plan:CouplingPvTierPlan}>>();
const tierMethods=new WeakMap<object,Map<string,Promise<NonNullable<CouplingPvTierPlan['methods']>>>>();
const tierPlans=new WeakMap<object,WeakMap<object,{key:string;value:Promise<{result:ScenePvResult;missingRadiationHours:number}>}>>();
const labels:Record<ScenePvTier['kind'],string>={CONSUMPTION_90:'90%消纳',CONSUMPTION_80:'80%消纳',CONSUMPTION_70:'70%消纳',CONSUMPTION_60:'60%消纳',CONSUMPTION_50:'50%消纳',TRANSFORMER:'变压器容量',AREA:'可用面积'};
export interface CouplingPvTierPlan {
 version:'PV_TIERS_PROJECT_V1';dependencySha256:string;sceneId:string;
 methods:Awaited<ReturnType<NonNullable<CouplingPreparedSources['readers']['methods']>['read']>>;
 tiers:ScenePvTier[];missingRadiationHours?:number;
}
/** The area on screen; with facts, area-dependent rows follow it at once. */
export interface PvAreaDisplay {availableAreaM2:string|null;facts?:PvFacts|null}
/** Persist only seven sizing rows, never duplicate their 8760 generation arrays. */
export function savedCouplingPvTier(plan:CouplingPvTierPlan|undefined,selection:unknown,areaDisplay?:PvAreaDisplay){
 if(!plan||plan.version!=='PV_TIERS_PROJECT_V1'||! /^[a-f0-9]{64}$/.test(plan.dependencySha256)||!Array.isArray(plan.tiers)||plan.tiers.length!==7)return null;
 const kinds=Object.keys(labels),statuses=['SUCCESS','AREA_LIMIT_REACHED','SIMULATION_LIMIT_REACHED','NO_MODULE_FITS','TARGET_NOT_REACHABLE','GENERATION_RESOURCE_EMPTY'];
 for(let i=0;i<7;i++){const row=plan.tiers[i];if(!row||row.kind!==kinds[i]||!statuses.includes(row.status)||row.generationKwh!==null)return null;
  if(row.installedCapacityKw!==null&&(typeof row.installedCapacityKw!=='string'||! /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(row.installedCapacityKw)))return null;
 }
 return {...selectCouplingPvTier({tiers:plan.tiers},selection,areaDisplay),missingRadiationHours:plan.missingRadiationHours??0};
}
export function selectCouplingPvTier(result:Pick<ScenePvResult,'tiers'>,selection:unknown,areaDisplay?:PvAreaDisplay){
 if(areaDisplay?.facts)result={tiers:pvTiersForArea(result.tiers,areaDisplay.facts,areaDisplay.availableAreaM2)};
 const available=(r:ScenePvTier)=>r.status==='SUCCESS'&&r.installedCapacityKw!==null&&Exact.of(r.installedCapacityKw).compare('0')>0;
 const selected=(selection==null?result.tiers.slice(1).find(available):result.tiers.find(r=>r.kind===selection&&available(r)))??null;
 const options=result.tiers.map(row=>{
  const ready=available(row);
  let label=labels[row.kind]+(ready?' · '+row.installedCapacityKw+' kW':' · 暂不可用');
  if(row.kind==='AREA'&&areaDisplay?.availableAreaM2!=null)label+=`（当前面积 ${areaDisplay.availableAreaM2} m²）`;
  else if(row.kind==='AREA'&&areaDisplay?.facts)label=labels.AREA+' · 填写面积后可选';
  else if(ready&&(row.fitsAvailableArea===false||areaDisplay?.facts)){
   if(!areaDisplay)label+='（超出可用面积）';
   else if(row.requiredAreaM2!=null)label+=`（需 ${row.requiredAreaM2} m² 的面积）`;
  }
  return {value:row.kind,label};
 });
 return {selected,options};
}
async function pvSizingMethods(s:CouplingPreparedSources,sceneId:string){
 let methodReads=tierMethods.get(s.readers);if(!methodReads){methodReads=new Map();tierMethods.set(s.readers,methodReads);}
 let method=methodReads.get(sceneId);if(!method){method=Promise.resolve(s.restored&&s.pvCapacityPlan?.sceneId===sceneId?s.pvCapacityPlan.methods:s.readers.methods!.read(sceneId)) as Promise<NonNullable<CouplingPvTierPlan['methods']>>;methodReads.set(sceneId,method);const owned=method;void method.catch(()=>{if(methodReads!.get(sceneId)===owned)methodReads!.delete(sceneId);});}
 return method;
}
function pvSizingCoefficients(values:Record<string,unknown>,current:CouplingCatalogValue,methods:NonNullable<CouplingPvTierPlan['methods']>){
 const fail=(field:string,reason:'MISSING'|'INVALID'|'SOURCE'='SOURCE'):never=>{throw new CouplingInputError([{model:'PV',field,reason}]);};
 // The project override is a coefficient of gross area, not another area
 // subtraction. Keep the existing published projection/spacing coefficient.
 const defaults=current.defaults.PV?.defaults??{},publishedArea=methods!.configuration.methods.find(m=>m.methodId==='PV_AREA')?.parameters;
 const ratio=Object.hasOwn(values,'areaUtilizationRatio')?values.areaUtilizationRatio:defaults.areaUtilizationRatio??publishedArea?.areaUtilizationRatio;
 if(typeof ratio!=='string'||ratio==='')fail('areaUtilizationRatio','MISSING');
 try{if(Exact.of(ratio as string).compare('0')<=0||Exact.of(ratio as string).compare('1')>0)fail('areaUtilizationRatio','INVALID');}catch{fail('areaUtilizationRatio','INVALID');}
 const projection=typeof defaults.projectionFactor==='string'?defaults.projectionFactor:publishedArea?.projectionFactor;
 if(typeof projection!=='string')fail('capacityTier');
 const coefficients={areaUtilizationRatio:ratio as string,projectionFactor:projection as string};
 return {defaults,coefficients};
}

/** Module and area coefficients already adopted by this project. Area is site
 * information: it sizes one choice and a reminder, and never blocks a run. */
export function pvAreaFacts(values:Record<string,unknown>,current:CouplingCatalogValue,
 s:Pick<CouplingPreparedSources,'products'|'scenes'|'pvCapacityPlan'>):PvFacts|null{
 const methods=s.pvCapacityPlan?.methods,scene=couplingSelectedScene(s as CouplingPreparedSources,'PV',values);
 if(!methods||!scene||sceneDraft(scene).baseSceneId!==s.pvCapacityPlan!.sceneId)return null;
 const panel=couplingSelectedProduct(s,'PV',values,'moduleId','PV_MODULE');
 if(!panel||panel.draft.parameters.kind!=='PV_MODULE')return null;
 try{
  const {coefficients}=pvSizingCoefficients(values,current,methods),{parameters,dimensions}=panel.draft;
  const facts={lengthMm:dimensions.lengthMm??null,widthMm:dimensions.widthMm??null,ratedPowerWp:parameters.ratedPowerWp??null,...coefficients};
  return pvRequiredArea({...facts,count:1})&&facts;
 }catch{return null;}
}
/** Read-only coupling adapter to the existing seven-tier professional operation.
 * Its hourly DTO is projected from the adopted common load, not a fabricated
 * old model result. No sizing or generation formula is implemented here. */
export async function prepareCouplingPvCapacity(input:CouplingWorkspaceInput,current:CouplingCatalogValue,s:CouplingPreparedSources,values:Record<string,unknown>){
  values=withPublishedPvDefaults(values,current);
 const fail=(field:string,reason:'MISSING'|'INVALID'|'SOURCE'='SOURCE'):never=>{throw new CouplingInputError([{model:'PV',field,reason}]);};
 if(!input.load)return null;
 if(values.tiltDeg==null){const display=await readCouplingResourceDisplay({...input,modelInputs:{...input.modelInputs,PV:values}},current,s);if(display.tiltDeg!==null)values={...values,tiltDeg:display.tiltDeg};}

 const weather=s.readers.weather,professional=s.readers.professional,scene=couplingSelectedScene(s,'PV',values),reference=s.weatherReference;
 const panel=couplingSelectedProduct(s,'PV',values,'moduleId','PV_MODULE'),inverter=couplingSelectedProduct(s,'PV',values,'inverterId','PV_INVERTER');
 if(!panel||!inverter||!scene||!reference||!weather||!professional||!s.readers.methods)fail('capacityTier');
 const preset=current.snapshots.PV_FORMAL_DEFAULTS?.items.find(r=>r.releaseId===values.presetId);if(!preset)fail('presetId');
 const base=pvParameters(preset!),sceneId=sceneDraft(scene!).baseSceneId;
 const methods=await pvSizingMethods(s,sceneId);if(!methods?.configuration.pvTier)fail('capacityTier');
 // Consumption and transformer choices do not depend on area; an unknown
 // area only leaves the area choice itself unavailable.
 const area=typeof values.availableAreaM2==='string'&&values.availableAreaM2!==''?values.availableAreaM2:'0';
 const {defaults,coefficients}=pvSizingCoefficients(values,current,methods!);
 const pins:Partial<Record<'DC'|'AC',PresetRelease>>={};
 for(const segment of base.includedCableSegments){const id=base[segment==='DC'?'baselineDcProfileReleaseId':'baselineAcProfileReleaseId'],line=current.snapshots.CABLE_LOSS_PROFILE?.items.find(r=>r.releaseId===id);if(!line||cableParameters(line).currentKind!==segment)fail('presetId');pins[segment]=line!;}
 const overrides:FormalPvOverrides={};for(const key of ['baselineEfficiencyRatio','dcLengthM','acLengthM','tiltDeg','azimuthDeg','groundAlbedoRatio'] as const)if(typeof values[key]==='string')overrides[key]=values[key];
 const reusable=isImmutableCouplingData(input.load)&&isImmutableCouplingData(input.climate);
 const smallKey=reusable?JSON.stringify([input.common.countryCode,input.common.projectType,input.common.businessMonth,input.common.transformerCapacityKva,input.common.transformerSafetyRatio,input.common.gridImportLimitKw,input.common.gridExportLimitKw,input.common.basicChargeMethod,input.bill.months.map(r=>[r.month,r.billing??null]),scene,panel,inverter,preset,pins,methods,reference,overrides,area,coefficients,defaults.totalEfficiencyRatio??null]):'';
 let qualified=qualifiedTierPlans.get(professional!);if(!qualified){qualified=new WeakMap();qualifiedTierPlans.set(professional!,qualified);}
 const owned=qualified.get(weather!);
 if(reusable&&owned?.load===input.load&&owned.climate===input.climate&&owned.key===smallKey){s.pvCapacityPlan=owned.plan;return savedCouplingPvTier(owned.plan,values.capacityTier);}
 const load=couplingLoadForSimulation(input.load,input.common.businessMonth);if(!load)return null;
 const rememberQualified=()=>{if(reusable&&s.pvCapacityPlan)qualified!.set(weather!,{load:input.load!,climate:input.climate,key:smallKey,plan:s.pvCapacityPlan});};
 const selection:FormalPvSelection={executionContractVersion:preset!.configuration.contractVersion==='1.2.0'?'1.5.0':'1.2.0',requestId:crypto.randomUUID(),context:{scope:'TOOL',countryCode:input.common.countryCode,projectType:input.common.projectType,sessionId:s.sessionId},defaults:preset!,cableProfiles:pins,overrides,period:futureScenePeriod(input.common.businessMonth),weather:reference!,advanced:null,load:null,installedCapacityKw:typeof values.capacityKw==='string'?values.capacityKw:'',module:panel!,inverter:inverter!,inverterQuantity:null};
 // Exact adopted dependencies, scoped to both reader owners. Capacity, tier
 // selection and finance are consumers of the seven-tier result, not inputs.
 const monthly=monthlyImportLimits(input.common,input.bill,()=>simulatedMonthlyPeaks(input.load!.timestamps,input.load!.series.load_kw??[]),load.timestamps);
 const key=JSON.stringify([...(monthly?[monthly]:[]),input.common.countryCode,input.common.projectType,input.common.businessMonth,input.common.transformerCapacityKva,input.common.transformerSafetyRatio,input.common.gridImportLimitKw,input.common.gridExportLimitKw,load,input.climate,scene,panel,inverter,preset,pins,methods,reference,overrides,area,coefficients,defaults.totalEfficiencyRatio??null]);
 const dependencySha256=await sha256Data({key}),stored=s.pvCapacityPlan;
 if(stored?.dependencySha256===dependencySha256){const match=savedCouplingPvTier(stored,values.capacityTier);if(match){rememberQualified();return match;}}
 const remember=({result,missingRadiationHours}:{result:ScenePvResult;missingRadiationHours:number})=>{
  s.pvCapacityPlan={version:'PV_TIERS_PROJECT_V1',dependencySha256,sceneId,methods,tiers:result.tiers.map(row=>({...row,generationKwh:null})),
   ...(missingRadiationHours?{missingRadiationHours}:{})};
  rememberQualified();
  return {...selectCouplingPvTier(result,values.capacityTier),missingRadiationHours};
 };
 let readers=tierPlans.get(professional!);if(!readers){readers=new WeakMap();tierPlans.set(professional!,readers);}
 const previous=readers.get(weather!);if(previous?.key===key)return remember(await previous.value);
 const calculate=async()=>{
 const geometry=await resolveFormalGeometry(selection,()=>weather!.month(reference!.countryCode,reference!.regionObjectId,reference!.sourceYear,reference!.resourceVersion,1,'ghi_w_m2'));
 const azimuth=Exact.of(geometry.azimuthDeg??base.azimuthDeg),equipment=assembleScenePvTierEquipment(panel!,{countryCode:input.common.countryCode,sceneId:sceneDraft(scene!).baseSceneId,tiltDeg:geometry.tiltDeg??base.tiltDeg,azimuthDeg:rotatePvAzimuth(azimuth.compare('0')<0?azimuth.add('360').text():azimuth.text()),groundAlbedo:geometry.groundAlbedoRatio??base.groundAlbedoRatio},methods!,coefficients,typeof defaults.totalEfficiencyRatio==='string'?defaults.totalEfficiencyRatio:undefined);
 const radiation=await readScenePvRadiation(weather!,reference!,selection.period,true);
 assertAdoptedWeatherCoordinates(s.weatherCoordinateReference,radiation.coordinateReference);
 if(radiation.coordinateReference)s.weatherCoordinateReference=radiation.coordinateReference;
 if(input.climate?.series.ghi_w_m2)radiation.ghi=input.climate.series.ghi_w_m2.map(v=>v===null?null:Number(v));
 // Match formal PV's existing zero-generation treatment for incomplete hours.
 // These arrays belong to the recommendation request; the adopted observations stay unchanged.
 let missingRadiationHours=0;
 for(let i=0;i<radiation.timestamps.length;i++){
  if(radiation.ghi[i]!==null&&radiation.dni[i]!==null&&radiation.dhi[i]!==null)continue;
  missingRadiationHours++;
  radiation.ghi[i]=0;
  radiation.dni[i]=0;
  radiation.dhi[i]=0;
 }
 if(missingRadiationHours===radiation.timestamps.length)fail('capacityTier');
 const c=input.common,imports=importLimitsForAxis({gridImportLimitKw:input.common.gridImportLimitKw??'0',monthlyGridImportLimitKw:monthly??undefined,timestamps:load.timestamps}),loadKwh=load.series.load_kw!.map(q=>q??'0'),hourly={period:selection.period,loadAlgorithmVersion:'5.0.0',timestamps:[...load.timestamps],loadKwh,gridChargeHeadroomKwh:loadKwh.map((q,i)=>Exact.of(imports[i]!).sub(q).max('0').text()),gridExportLimitKw:c.gridExportLimitKw};
 const limits=scenePvTierLimitsFromArea(panel!,area!,equipment),request=assembleScenePvTierRequest(hourly,radiation,equipment,{ratedCapacityKva:c.transformerCapacityKva,safetyRatio:c.transformerSafetyRatio??null,importLimitKw:c.gridImportLimitKw,exportLimitKw:c.gridExportLimitKw,monthlyDemandLimitKw:monthly??{}},limits);
 const result=await professional!.pv(request);
 const {parameters,dimensions}=panel!.draft;
 if(parameters.kind!=='PV_MODULE')throw Error('SCENE_PREVIEW_EQUIPMENT_REQUIRED');
 const facts={lengthMm:dimensions.lengthMm??null,widthMm:dimensions.widthMm??null,ratedPowerWp:parameters.ratedPowerWp??null,...coefficients};
 return {result:{...result,tiers:result.tiers.map(row=>freshPvArea(row,facts))},missingRadiationHours};
 };
 const value=calculate(),entry={key,value};readers.set(weather!,entry);
 try{return remember(await value);}catch(error){if(readers.get(weather!)===entry)readers.delete(weather!);throw error;}
}
