import {cachedChartClassification,type ChartBandSource} from './chartTime';
import {agencyContext,deriveAgencyBill,hasAgencyPriceInput,prepareAgencyBasis,type AgencyPriceBasis} from './billAgencyConversion';
import type {ProxyTariffRules} from '../infrastructure/proxyTariffRuleBridge';
import {readCouplingInvestment,type CouplingInvestmentDisplay} from './couplingInvestment';
import {readCouplingResourceDisplay,withPublishedPvDefaults,type CouplingResourceDisplay} from './couplingResourceDisplay';
import {pvInstallationFields} from './projectParameterEdit';
import type {RecognitionPort} from './dataRecognitionPlugin';
import type {CouplingResidentPort} from './couplingResident';
import {projectSpotBillMatrix,type ProjectSpotImportPort} from './projectSpotPrices';
import {billTouClassification,readBillTouPlan,parseBillTouPlan} from './couplingBillPeriods';
import {couplingPeriods} from './couplingPeriods';
import {copyFormal,parsePresetSnapshot,coupledParameters,pvParameters,cableParameters,type FormalSimulationPort,type PresetSnapshot,type PresetRelease,type PresetCategory,type ProjectType} from './simulationPresets';
import {readSpotBillMatrix,type BillDetails,type BillDetailKind} from './couplingBillDetails';
import {billAnnualTotal,billCellOrigin,billEnteredEnergy,billBands,billSimulationInput} from './couplingBill';
import {projectEnergyBill,bandEnergyAnalysis,isImmutableCouplingData,relabelLegacyMeasuredBill,type BandEnergyMonth} from './couplingProjection';
import {parseSimulationPreviewDefaults,type SimulationPreviewDefaults,type SimulationPreviewDefaultsPort} from './simulationPreviewDefaults';
import type {ModelCode} from './couplingTypes';
import type {CommonFinancialInput,CouplingCommon,EnergyBillInput,EvaluationParameters,CouplingParameterField,CoupledRequest} from './couplingTypes';
import {completeMeterLoad,loadForCoupling,measuredBillConflicts,type HourlyImport,type MeasuredBillConflict} from './couplingImports';
import {parseLoadPolicy,type CurrentLoadPolicy} from './loadPolicy';
import type {WeatherRegion} from './weatherResourceWorkflow';
import type {EconomicProfile} from './modelEconomicDefaults';
import type {CouplingEconomicAdoption} from './couplingEconomics';
import type {CouplingRunOptions} from './couplingWorkflow';
import type {ProductPort} from './productWorkflow';
import type {ProductRecord,ProductCategory} from './productCatalog';
import type {SceneWorkflow} from './sceneWorkflow';
import {sceneDraft,type SceneConfiguration} from './sceneLibrary';
import {simulationSceneChoices} from './simulationSelectionDefaults';
import {LoadConfigurations,type LoadConfigurationPort} from './loadConfigurations';
import type {WeatherResourcePort,WeatherDistribution,WeatherResourceReference} from './weatherResourceWorkflow';
import {sameWeatherReference} from './weatherResourceWorkflow';
import {weatherCoordinateKey} from './weatherCoordinates';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {CatalogContentScope} from './catalogTypes';
import {validateBusinessRecord} from './catalogBusiness';
import type {SpotPricePort} from './spotPriceLibrary';
import type {WindParameters,WindParametersPort} from '../infrastructure/windParametersBridge';
import {selectEffectiveMechanism,type MechanismPricePort} from './mechanismPriceWorkflow';
import {latestCarbonRecord,latestCarbonPrice,type CarbonReferencePort} from './provinceCarbonReferenceWorkflow';
import {selectEsgMarketReference,previousCompleteMonth,type EsgMarketPort} from './esgMarketReferenceWorkflow';
import {prepareCouplingWindCapacity,savedCouplingWindTier,type CouplingWindTierPlan} from './couplingWindCapacity';
import {resolvedStorageMode,resolvedStorageStrategy} from './storageCooperation';
import {storageNumericFields,storageRuleFields,type StorageRevenueReferencePort} from './storageRevenueReferenceWorkflow';
import {projectWeatherRegion,selectProjectWeather} from './projectWeatherRegion';
import {readSceneCountySelection,selectSceneWindResource,readSceneWeatherField,futureScenePeriod,mapSceneLoadToPeriod,type ScenePeriod} from './scenePreviewWorkflow';
import {pvClassificationAxis} from './pvGenerationClassification';
import {WEATHER_EXPORT_FIELDS} from './weatherResourceWorkflow';
import type {WeatherInputWorkbookData} from './projectInputWorkbook';
import {chargingDailySessions,chargingProductPower} from './formalChargingWorkflow';
import {dieselPresetPower,dieselOperatingFields} from './formalDieselWorkflow';
import {Exact} from './economicDecimal';
import {assembleCouplingWorkspace,readCouplingValuation,couplingPublishedBillPrices,exportCouplingValuations,shareCouplingValuations,adoptedCouplingValuations,couplingValuationVersion,type CouplingAssemblyMemo} from './couplingAdapters';
import {duringProjectPhase,type BeginProjectPhase} from './projectProgress';
import type {SceneMethodsPort} from '../infrastructure/sceneMethodsBridge';
import type {ScenePreviewPort} from '../infrastructure/scenePreviewBridge';
import {prepareCouplingStorageCapacity,savedCouplingStorageTier,type CouplingStorageTierPlan} from './couplingStorageCapacity';
import type {CouplingSizingFacts} from './couplingSizing';
import {roundedInverterQuantity} from './couplingSizing';
import {pvAreaFacts,prepareCouplingPvCapacity,savedCouplingPvTier,type CouplingPvTierPlan} from './couplingPvCapacity';
import {normaliseProductNumber,CouplingInputError,type CouplingInputIssue} from './couplingValidation';
import {parseCoupledSuiteCurrent,resolveCoupledDefaults,type CoupledParameterSuitePort,type CoupledParameterSuite} from './coupledParameterSuite';
import {sha256Data} from './projectWorkflow';
import {adoptFinancialRule,materializeFinancialProfile,type FinancialAdoption,type FinancialCapabilityPort} from './financialCapability';
export interface CouplingCatalogScope{countryCode:string;projectType:ProjectType;models:readonly ModelCode[];contextKey:string}
export interface CouplingCatalogPorts{optimizationPlugin?:import('./optimizationPlugin').OptimizationPluginPort|undefined;optimization?:import('./couplingOptimizationPort').OptimizationPort|null;financial?:FinancialCapabilityPort|null;resident?:CouplingResidentPort|null;formal:FormalSimulationPort|null;defaults:Partial<Record<ModelCode,SimulationPreviewDefaultsPort|null>>;suites?:CoupledParameterSuitePort|null}
export interface CouplingCatalogValue{
 countryCode:string;projectType:ProjectType;profile:PresetRelease|null;profileStatus:'PUBLISHED'|'MISSING'|'STOPPED'|'REMOVED'|'LEGACY_ONLY'|'AMBIGUOUS'|'UNAVAILABLE';
 financial?:FinancialAdoption; suite?:CoupledParameterSuite|null;sourceDefaults?:Partial<Record<ModelCode,SimulationPreviewDefaults|null>>;
 snapshots:Partial<Record<PresetCategory,PresetSnapshot>>;defaults:Partial<Record<ModelCode,SimulationPreviewDefaults|null>>;
 unavailable:(ModelCode|PresetCategory)[];
}
export interface CouplingWorkspaceInput{
 common:CouplingCommon;models:ModelCode[];modelInputs:Partial<Record<ModelCode,Record<string,unknown>>>;
 economicProfiles:Partial<Record<ModelCode,EconomicProfile>>;references:Partial<Record<ModelCode,Record<string,unknown>>>;
 bill:EnergyBillInput;load:HourlyImport|null;climate:HourlyImport|null;evaluation:EvaluationParameters;
 financial?:FinancialAdoption; commonFinance?:CommonFinancialInput;
}
export interface CouplingWorkspacePreparation{
 regions:WeatherRegion[];modelInputs:CouplingWorkspaceInput['modelInputs'];economicProfiles:CouplingWorkspaceInput['economicProfiles'];
 physicalFields:Partial<Record<ModelCode,CouplingParameterField[]>>;referenceFields:Partial<Record<ModelCode,CouplingParameterField[]>>;
 references:CouplingWorkspaceInput['references'];physicalReferenceKeys:Partial<Record<ModelCode,string[]>>;
 tariffOptions:{voltageLevel:string[];userCategory:string[];userType:string[];billingMode:string[]};spotNodes:{id:string;name:string}[];
 tariffClasses?:TariffDimensions[];
 inputIssues?:CouplingInputIssue[];
 pvTierMissingRadiationHours?:number;
 energyBands?:BandEnergyMonth[];
 loadBillConflicts?:MeasuredBillConflict[];
 loadPolicy:CurrentLoadPolicy|null;climate:Record<string,(string|null)[]>;readyToRun:boolean;load?:HourlyImport;bill?:EnergyBillInput;
}
/** Read/adapt ports only; there is no project, settings, publish or save method. */
export interface CouplingLoadSchedules{items:{key:string;name:string;current:CurrentLoadPolicy}[];defaultKey:string|null}
export type CouplingBillPreview=Pick<CouplingWorkspacePreparation,'tariffOptions'|'tariffClasses'> & {bill:EnergyBillInput;load:HourlyImport|undefined};
export interface CouplingWorkspacePorts extends CouplingCatalogPorts{
 /** The published grid capacity rule that new projects copy; null when the country has none. */
 capacityRules?:((country:string)=>Promise<import('./gridCapacity').ProjectCapacityRule|null>)|undefined;
 loadSchedules?(country:string,year:number):Promise<CouplingLoadSchedules>;
 chartBands?(input:Pick<CouplingWorkspaceInput,'common'|'bill'>,prepared:CouplingWorkspacePreparation):ChartBandSource;
 readProjectRegions?(country:string,month:string):Promise<WeatherRegion[]>;
 projectSpotImporter?:ProjectSpotImportPort|undefined;
 readPriceChart?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,basis?:'DISPLAY'|'ADOPTED'):Promise<{timestamps:string[];prices:(string|null)[];classification:import('./pvGenerationClassification').PvBandClassification|null}|null>;
 recognition?:RecognitionPort|undefined;
 prepareAgencyBill?(input:CouplingWorkspaceInput):Promise<AgencyPriceBasis>;
 investmentDisplay?(prepared:CouplingWorkspacePreparation,model:ModelCode,values:Record<string,unknown>,profile:EconomicProfile,references:Record<string,unknown>):CouplingInvestmentDisplay;
 resourceDisplay?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,current:CouplingCatalogValue):Promise<CouplingResourceDisplay>;
 readBillDetails?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,kind:BillDetailKind,nodeId?:string,projectId?:string):Promise<BillDetails>;
 sourceVersion?(prepared:CouplingWorkspacePreparation):string;
 readExportWeather?(common:CouplingCommon,reference?:WeatherResourceReference|null):Promise<WeatherInputWorkbookData|null>;
 readClimateField?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,key:string):Promise<(string|null)[]>;
 sizingFacts?(prepared:CouplingWorkspacePreparation,model:ModelCode,values:Record<string,unknown>):CouplingSizingFacts;
 readPvModuleChoices?(input:CouplingWorkspaceInput,prepared?:CouplingWorkspacePreparation):Promise<{products:ProductRecord[];selectedKey:string}>;
 selectWindCapacity?(prepared:CouplingWorkspacePreparation,selection:unknown):ReturnType<typeof savedCouplingWindTier>;
 prepareWindParameters?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,catalog:CouplingCatalogValue,begin?:BeginProjectPhase):Promise<CouplingWorkspacePreparation>;
 selectStorageCapacity?(prepared:CouplingWorkspacePreparation,selection:unknown):ReturnType<typeof savedCouplingStorageTier>;
 prepareCapacityRecommendations?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,current:CouplingCatalogValue):Promise<void>;
 /** Module facts that turn an area into a capacity and back; null while they are not adopted yet. */
 pvAreaFacts?(prepared:CouplingWorkspacePreparation,values:Record<string,unknown>,catalog:CouplingCatalogValue):ReturnType<typeof pvAreaFacts>;
 selectPvCapacity?(prepared:CouplingWorkspacePreparation,selection:unknown,areaDisplay?:Parameters<typeof savedCouplingPvTier>[2]):ReturnType<typeof savedCouplingPvTier>;
 preparePvParameters?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,catalog:CouplingCatalogValue,begin?:BeginProjectPhase):Promise<CouplingWorkspacePreparation>;
 chargingCountDefaults?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,catalog:CouplingCatalogValue):EconomicProfile|null;
 exportSources?(prepared:CouplingWorkspacePreparation):CouplingSourceSnapshot|null;
 restoreSources?(prepared:CouplingWorkspacePreparation,snapshot:CouplingSourceSnapshot,common?:CouplingCommon):void;
 retainedWeatherReference?(prepared:CouplingWorkspacePreparation,common:CouplingCommon):WeatherResourceReference|null;
 prepareBasics?(input:CouplingWorkspaceInput,refresh:boolean,previous?:CouplingWorkspacePreparation,onBillReady?:(preview:CouplingBillPreview)=>void,begin?:BeginProjectPhase,initialization?:{newProject:boolean;skipLoadSimulation?:boolean},retainedWeather?:WeatherResourceReference|null,retainedCoordinate?:import('./weatherCoordinates').WeatherCoordinateReference|null):Promise<CouplingWorkspacePreparation>;
 prepareBusinessReferences?(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation):Promise<CouplingWorkspacePreparation>;
 prepare(input:CouplingWorkspaceInput,catalog:CouplingCatalogValue,refresh:boolean,basic?:CouplingWorkspacePreparation,begin?:BeginProjectPhase):Promise<CouplingWorkspacePreparation>;
 assemble(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,catalog:CouplingCatalogValue,begin?:BeginProjectPhase):Promise<{request:CoupledRequest;adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>;financeOptions?:Omit<CouplingRunOptions,'evaluation'|'physicalRequest'>}>;
 previewLoad?(input:CouplingWorkspaceInput,policy:CurrentLoadPolicy|null,prepared?:CouplingWorkspacePreparation):Promise<HourlyImport>;
}
export interface CouplingSourceReaders{
 products?:Pick<ProductPort,'list'|'read'>|null;scenes?:Pick<SceneWorkflow,'list'|'read'>|null;
 weather?:WeatherResourcePort|null;wind?:WindParametersPort|null;load?:LoadConfigurationPort|null;
 agencyCatalog?:CatalogQueryWorkflow|null;agencyRules?:{read():Promise<ProxyTariffRules>}|null;
 catalog?:CatalogQueryWorkflow|null;scope?:CatalogContentScope|null;spot?:SpotPricePort|null;
 mechanism?:MechanismPricePort|null;carbon?:CarbonReferencePort|null;market?:EsgMarketPort|null;storageRevenue?:StorageRevenueReferencePort|null;
 methods?:SceneMethodsPort|null;professional?:ScenePreviewPort|null;
}
export interface CouplingPreparedSources{
 countryCode:string;projectType:ProjectType;businessMonth:string;sessionId:string;readers:CouplingSourceReaders;formal?:FormalSimulationPort|null;
 products:ProductRecord[];scenes:Partial<Record<ModelCode,SceneConfiguration[]>>;
 weatherIndex:WeatherDistribution|null;weatherReference:WeatherResourceReference|null;wind:Record<string,WindParameters>;
 weatherCoordinateReference?:import('./weatherCoordinates').WeatherCoordinateReference;
 valuations?:Record<string,import('./couplingAdapters').CouplingValuationSnapshot|null>;
 restored?:boolean;
 windCapacityPlan?:CouplingWindTierPlan;
 pvCapacityPlan?:CouplingPvTierPlan;
 storageCapacityPlan?:CouplingStorageTierPlan;
}
export type CouplingSourceSnapshot=Omit<CouplingPreparedSources,'readers'|'formal'|'restored'>;
const tariffKeys=['userCategory','userType','billingMode','voltageLevel'] as const;
type TariffDimensions=Record<typeof tariffKeys[number],string>;
/** Same dependent class choice as the existing single-model tools. */
export function couplingTariffDimensions(rows:TariffDimensions[],previous:TariffDimensions,initialization?:{newProject:boolean;projectType:ProjectType}){
 const dimensions={...previous},options={} as Record<typeof tariffKeys[number],string[]>;
  const industrialDefault=initialization?.newProject&&initialization.projectType==='COMMERCIAL_INDUSTRIAL';
 for(let i=0;i<tariffKeys.length;i++){
  const key=tariffKeys[i]!,matches=rows.filter(r=>tariffKeys.slice(0,i).every(k=>r[k]===dimensions[k]));
  options[key]=[...new Set(matches.map(r=>r[key]))];
  const preferred=key==='userCategory'&&industrialDefault&&!previous.userCategory?'工商业用电'
    :key==='billingMode'&&industrialDefault&&!previous.billingMode&&dimensions.userCategory==='工商业用电'?'两部制'
    :key==='userType'?'常规代理购电':undefined;
  if(!matches.some(r=>r[key]===dimensions[key]))dimensions[key]=(preferred?matches.find(r=>r[key]===preferred):undefined)?.[key]??matches[0]?.[key]??'';
 }
 return {dimensions,options};
}
const physicalField=(key:string,label:string,unit='',kind:CouplingParameterField['kind']='amount',options?:CouplingParameterField['options']):CouplingParameterField=>({key,label,unit,kind,...(options?{options}:{}),...(kind==='ratio'?{min:'0',max:'1'}:{})});
const choice=(key:string,label:string,options:NonNullable<CouplingParameterField['options']>)=>physicalField(key,label,'','enum',options);
const scalar=(values:Record<string,unknown>,key:string)=>typeof values[key]==='string'||typeof values[key]==='number'||typeof values[key]==='boolean'?values[key]:null;
export const couplingProductKey=(p:ProductRecord)=>JSON.stringify([p.ownership,p.ownerUserId??null,p.productId]);
export function couplingSelectedScene(s:Pick<CouplingPreparedSources,'scenes'>,model:ModelCode,values:Record<string,unknown>){
 const rows=s.scenes[model]??[];return rows.find(r=>r.configurationId===values.sceneId)??(values.sceneId==null?rows[0]:undefined);
}
export function couplingProductChoices(s:Pick<CouplingPreparedSources,'products'|'scenes'>,model:ModelCode,values:Record<string,unknown>,category:ProductCategory){
 const selected=couplingSelectedScene(s,model,values);if(!selected)return [];
 const roles=sceneDraft(selected).roles;
 const refs=Object.entries(roles).filter(([role])=>(role.startsWith('PV_INVERTER')?'PV_INVERTER':role)===category).flatMap(([,v])=>v??[]);
 return s.products.filter(p=>p.draft.category===category&&refs.some(r=>r.productId===p.productId&&r.ownership===p.ownership&&(r.ownerUserId??null)===(p.ownerUserId??null)));
}
export function couplingSelectedProduct(s:Pick<CouplingPreparedSources,'products'|'scenes'>,model:ModelCode,values:Record<string,unknown>,key:string,category:ProductCategory){
 const rows=couplingProductChoices(s,model,values,category);return rows.find(p=>couplingProductKey(p)===values[key])??(values[key]==null?rows[0]:undefined);
}
/** Owns read-only, in-memory preparation for this workspace; no write port is
 * exposed to the component and no platform record is copied into defaults. */
/** One source generation, exact country/region/year/version/month/field keys. */
export function createPreparedSourceReaders(readers:CouplingSourceReaders):CouplingSourceReaders{
 if(!readers.weather)return {...readers};const original=readers.weather,months=new Map<string,ReturnType<typeof original.month>>();
 return {...readers,weather:{...original,month:(...args:Parameters<typeof original.month>)=>{
  const key=JSON.stringify(args),old=months.get(key);if(old)return old;const value=original.month(...args).then(value=>{const freeze=(v:unknown):void=>{if(v&&typeof v==='object'&&!Object.isFrozen(v)){for(const x of Object.values(v))freeze(x);Object.freeze(v);}};freeze(value);return value;});months.set(key,value);
  void value.catch(()=>{if(months.get(key)===value)months.delete(key);});return value;
 }}};
}
export async function timedPreparation<T>(name:string,work:()=>Promise<T>):Promise<T>{
 const start=performance.now();try{return await work();}finally{try{performance.measure('coupling.prepare.'+name,{start,end:performance.now()});}catch{}}
}
function chargingCountProfile(profile:EconomicProfile,group:Record<string,unknown>,count:unknown):EconomicProfile{
 const value=copyFormal(profile);
 if(typeof group.areaPerEquipmentM2==='string')value.expense={...(value.expense as Record<string,unknown>??{}),rentAreaM2:Exact.of(group.areaPerEquipmentM2).mul(String(count)).text()};
 return value;
}
export function createCouplingWorkspacePorts(config:CouplingCatalogPorts&{weatherSeats?:((country:string)=>Promise<Readonly<Record<string,string>>>)|undefined;capacityRules?:CouplingWorkspacePorts['capacityRules']|undefined;projectSpotImporter?:ProjectSpotImportPort|undefined;recognition?:RecognitionPort|undefined;readers:(country:string)=>CouplingSourceReaders}):CouplingWorkspacePorts{
 const sessionId=crypto.randomUUID(),sources=new WeakMap<CouplingWorkspacePreparation,CouplingPreparedSources>();const assemblyMemos=new WeakMap<CouplingWorkspacePreparation,CouplingAssemblyMemo>();

 const modelReads=new WeakMap<CouplingPreparedSources,{key:string;failed?:boolean;pending:Promise<{products:ProductRecord[];scenes:Partial<Record<ModelCode,SceneConfiguration[]>>}>}>();
 const sourceScopes=new WeakMap<CouplingPreparedSources,string>();
 const billDerivations=new WeakMap<CouplingWorkspacePreparation,{load:HourlyImport;valuation:unknown;inputKey:string;outputKey:string;months:EnergyBillInput['months'];bands:BandEnergyMonth[]|undefined}>();
 const billProjectionKey=(bill:EnergyBillInput)=>JSON.stringify([bill.months,bill.tariffScope,bill.spotNodeId,bill.touPlan??null]);
 const sourceScope=(c:CouplingCommon)=>JSON.stringify([c.countryCode,c.projectType,c.businessMonth,c.provinceObjectId,c.cityObjectId,c.countyObjectId]);
 const referencesByOwner=new WeakMap<CouplingSourceReaders,Map<string,Promise<unknown>>>();
 function referenceRead<T>(readers:CouplingSourceReaders,key:string,work:()=>Promise<T>):Promise<T>{
  let entries=referencesByOwner.get(readers);if(!entries){entries=new Map();referencesByOwner.set(readers,entries);}const old=entries.get(key);if(old)return old as Promise<T>;
  const pending=work();entries.set(key,pending);void pending.catch(()=>{if(entries!.get(key)===pending)entries!.delete(key);});return pending;
 }
 const displayWeather=new WeakMap<CouplingSourceReaders,Map<string,Promise<(string|null)[]>>>();
 const weatherByOwner=new WeakMap<CouplingSourceReaders,Map<string,Promise<{reference:WeatherResourceReference;climate:Record<string,(string|null)[]>}>>>();
 function readModelDependencies(input:CouplingWorkspaceInput,s:CouplingPreparedSources){
  input={...input,common:copyFormal(input.common),models:[...input.models]};
   const key=JSON.stringify([...input.models].sort()),old=modelReads.get(s);if(old?.key===key&&!old.failed)return old.pending;
  if(s.restored&&input.models.every(m=>Object.hasOwn(s.scenes,m))){const pending=Promise.resolve({products:[...s.products],scenes:{...s.scenes}});modelReads.set(s,{key,pending});return pending;}
   let incomplete=false;
   const pending=(async()=>{const c=input.common,readers=s.readers,products:ProductRecord[]=[...s.products],scenes:Partial<Record<ModelCode,SceneConfiguration[]>>={...s.scenes};
   const categoryNames:ProductCategory[]=[...new Set(input.models.flatMap(m=>m==='PV'?['PV_MODULE','PV_INVERTER'] as ProductCategory[]:[m]))];
    const reads=await Promise.allSettled([
    ...categoryNames.map(async category=>{if(!readers.products)return;for(const source of ['PLATFORM','PERSONAL'] as const){let offset=0;
     for(;;){const page=await timedPreparation('products.'+category+'.'+source,()=>readers.products!.list({source,category,limit:100,offset}));if(page.items.length===0&&offset<page.total)throw Error('COUPLING_PRODUCT_PAGE_INVALID');
      products.push(...page.items.filter(p=>p.ownership===source&&p.draft.category===category&&(source==='PERSONAL'||p.status==='PUBLISHED')));
      offset+=page.items.length;if(offset>=page.total)break;if(offset>10000)throw Error('COUPLING_PRODUCT_PAGE_INVALID');}
    }}),
    ...input.models.map(async model=>{if(!readers.scenes)return;const rows:SceneConfiguration[]=[];
     for(const source of ['PLATFORM','PERSONAL'] as const){let offset=0;for(;;){const page=await timedPreparation('scenes.'+model+'.'+source,()=>readers.scenes!.list({source,modelCode:model,limit:100,offset}));rows.push(...page.items);offset+=page.items.length;if(offset>=page.total)break;if(!page.items.length||offset>10000)throw Error('COUPLING_SCENE_PAGE_INVALID');}}
     scenes[model]=simulationSceneChoices(rows,({RESIDENTIAL:'户用',COMMERCIAL_INDUSTRIAL:'工商业',UTILITY_SCALE:'集中式'} as const)[c.projectType]);}),
   ]);

    // A partial read may still support an explicitly configured model, but
    // cannot become a successful memo for the next preparation/retry.
    incomplete=reads.some(row=>row.status==='rejected');
    return {products,scenes};
  })();
   const memo={key,pending,failed:false};modelReads.set(s,memo);
   const forget=()=>{memo.failed=true;if(modelReads.get(s)===memo)modelReads.delete(s);};
   // prepareBasics can transfer this in-flight memo to the next source owner.
   // Mark the shared memo failed so every owner retries, not only this one.
   void pending.then(()=>{if(incomplete)forget();},forget);
   return pending;
 }
 return {...config,
  async readProjectRegions(country,month){
   const distribution=await config.readers(country).weather?.distribution(country,month,false);
   if(!distribution||distribution.countryCode!==country)throw Error('COUPLING_SOURCE_REQUIRED');
   return distribution.regions;
  },
  async readPriceChart(input,prepared,basis='DISPLAY'){const source=sources.get(prepared);if(!source||basis==='ADOPTED'&&!input.bill.projectSpot&&!input.bill.spotNodeId)return null;const value=await readCouplingValuation(input,prepared,source,basis==='ADOPTED'?'HISTORY':'CHART_SPOT');return value&&(basis!=='ADOPTED'||value.kind==='SPOT')?{timestamps:pvClassificationAxis(couplingPeriods(input.common.businessMonth).history),prices:value.dispatch,classification:value.classification}:null;},
  async loadSchedules(country,year){
   const port=config.readers(country).load;if(!port)throw Error('COUPLING_SOURCE_REQUIRED');
   const load=new LoadConfigurations(port);
   try{
    await load.open(country,year);if(load.error)throw Error('COUPLING_LOAD_CONFIGURATIONS_UNAVAILABLE');
    const items:CouplingLoadSchedules['items']=[];
    for(const row of load.platform)if(row.current.status==='PUBLISHED')items.push({key:'PLATFORM:'+row.policyId,name:row.name,current:copyFormal(row.current)});
    for(const row of load.personal){const current=parseLoadPolicy(row.current,country);if(current.status==='PUBLISHED')items.push({key:'PERSONAL:'+row.id,name:row.name,current:copyFormal(current)});}
    let defaultKey=items.find(row=>JSON.stringify(row.current)===JSON.stringify(load.current))?.key??null;
    if(load.current?.status==='PUBLISHED'&&!defaultKey){defaultKey='DEFAULT';items.push({key:defaultKey,name:load.defaultName,current:copyFormal(load.current)});}
    return {items,defaultKey};
   }finally{load.close();}
  },
  chargingCountDefaults(input,prepared,current){
   const source=sources.get(prepared),c=input.common,values=input.modelInputs.CHARGING,prior=prepared.modelInputs.CHARGING,count=values?.count;
   if(c.countryCode!=='CN'||c.projectType!=='COMMERCIAL_INDUSTRIAL'||input.models.length!==1||input.models[0]!=='CHARGING'||!prepared.readyToRun||current.profileStatus!=='PUBLISHED'||!source||sourceScopes.get(source)!==sourceScope(c)||!Number.isSafeInteger(count)||Number(count)<1||!prior)return null;
   if(['sceneId','productId','kind','ratedPowerKw','powerSide'].some(key=>values?.[key]!==prior[key]))return null;
   const selected=couplingSelectedScene(source,'CHARGING',values!),defaults=current.defaults.CHARGING?.defaults??{},group=(defaults.sceneProfiles as Record<string,Record<string,unknown>>|undefined)?.[selected?sceneDraft(selected).baseSceneId:'']??{};
   if(!selected||typeof group.areaPerEquipmentM2!=='string'||!prepared.economicProfiles.CHARGING)return null;
   return chargingCountProfile(prepared.economicProfiles.CHARGING,group,count);
  },
  async prepareBusinessReferences(input,prepared){
   const source=sources.get(prepared),c=input.common;
   if(!source||sourceScope(c)!==sourceScope({...c,countryCode:source.countryCode,projectType:source.projectType,businessMonth:source.businessMonth})||sourceScopes.get(source)!==sourceScope(c))throw Error('COUPLING_SOURCE_CHANGED');
   if(!input.models.includes('STORAGE'))return prepared;
   const income=(input.economicProfiles.STORAGE?.income??{}) as Record<string,unknown>,mode=income.storageCooperationMode,count=income.demandResponseAnnualCount;
   if(mode==null&&count===undefined)return prepared;
   const refs={...input.references},fields={...prepared.referenceFields};let changed=false;
   const field=(model:ModelCode,key:string,label:string,unit:string,kind:CouplingParameterField['kind']='amount')=>{if(!fields[model]?.some(f=>f.key===key)){fields[model]=[...(fields[model]??[]),physicalField(key,label,unit,kind)];changed=true;}};
   for(const model of ['PV','WIND'] as const)if(mode!=null&&input.models.includes(model)){
    field(model,'renewableStoragePriceCnyPerKwh','新能源供储能电价','元/kWh','signed');
    if(!Object.hasOwn(refs[model]??{},'renewableStoragePriceCnyPerKwh')){refs[model]={...refs[model],renewableStoragePriceCnyPerKwh:typeof refs[model]?.exportFlatCnyPerKwh==='string'?refs[model]!.exportFlatCnyPerKwh:null};changed=true;}
   }
   if(c.projectType==='COMMERCIAL_INDUSTRIAL'){
    field('STORAGE','peakServicePriceCnyPerKwh','需求侧响应单价','元/kWh');
    if(typeof count==='number'&&count>0&&!Object.hasOwn(refs.STORAGE??{},'peakServicePriceCnyPerKwh')){
     if(!source.readers.storageRevenue||!c.provinceObjectId)throw Error('COUPLING_REFERENCE_READ_FAILED');
     const row=await referenceRead(source.readers,JSON.stringify(['storage-business',sourceScope(c)]),()=>source.readers.storageRevenue!.read(c.provinceObjectId!,c.businessMonth,'COMMERCIAL_INDUSTRIAL'));
     refs.STORAGE={...refs.STORAGE,peakServicePriceCnyPerKwh:row.status==='AVAILABLE'?row.record?.data.peakServicePriceCnyPerKwh??null:null};changed=true;
    }
   }
   if(!changed)return prepared;
   const next={...prepared,references:refs,referenceFields:fields};sources.set(next,source);const memo=assemblyMemos.get(prepared);if(memo)assemblyMemos.set(next,memo);return next;
  },
  investmentDisplay(prepared,model,values,profile,references){const source=sources.get(prepared);return source?readCouplingInvestment(model,values,profile,references,source):{materialUnitCnyPerUnit:null,totalUnitCnyPerUnit:null,split:false};},
  resourceDisplay(input,prepared,current){const source=sources.get(prepared);return source?readCouplingResourceDisplay(input,current,source):Promise.resolve({tiltDeg:null,referenceHours:{}});},
  async readPvModuleChoices(input,prepared){
   const {countryCode,projectType,businessMonth}=input.common;
   const preparedSource=prepared?sources.get(prepared):undefined;
   const sameScope=preparedSource&&sourceScopes.get(preparedSource)===sourceScope(input.common);
   const source=sameScope?preparedSource:{
    countryCode,projectType,businessMonth,sessionId,readers:config.readers(countryCode),
    products:[],scenes:{},weatherIndex:null,weatherReference:null,wind:{},
   };
   const catalog=source.restored&&Object.hasOwn(source.scenes,'PV')?source:await readModelDependencies({...input,models:['PV']},source);
   const values={...(sameScope?prepared?.modelInputs.PV:undefined),...input.modelInputs.PV};
   const products=couplingProductChoices(catalog,'PV',values,'PV_MODULE');
   const selected=couplingSelectedProduct(catalog,'PV',values,'moduleId','PV_MODULE');
   return {products:[...new Map(products.map(product=>[couplingProductKey(product),product])).values()],selectedKey:selected?couplingProductKey(selected):''};
  },
  sizingFacts(prepared,model,values){const s=sources.get(prepared);if(!s)return {};if(model==='PV'){const module=couplingSelectedProduct(s,'PV',values,'moduleId','PV_MODULE'),inverter=couplingSelectedProduct(s,'PV',values,'inverterId','PV_INVERTER');return {ratedModuleWp:normaliseProductNumber(module?.draft.parameters.kind==='PV_MODULE'?module.draft.parameters.ratedPowerWp:null),inverterRatedPowerKw:normaliseProductNumber(inverter?.draft.parameters.kind==='PV_INVERTER'?inverter.draft.parameters.ratedPowerKw:null)};}
   if(model==='WIND'){const wind=couplingSelectedProduct(s,model,values,'productId','WIND');return {ratedWindKw:normaliseProductNumber(wind?.draft.parameters.kind==='WIND'?wind.draft.parameters.ratedPowerKw:null)};}
   const storage=model==='STORAGE'?couplingSelectedProduct(s,model,values,'productId','STORAGE'):null;const facts=storage?.draft.parameters.kind==='STORAGE'?storage.draft.parameters:null;return {storageModel:storage?.draft.model.trim()||null,ratedStorageKwh:normaliseProductNumber(facts?.ratedEnergyKwh),ratedStorageChargeKw:normaliseProductNumber(facts?.ratedChargePowerKw??facts?.pcsRatedPowerKw),ratedStorageDischargeKw:normaliseProductNumber(facts?.ratedDischargePowerKw??facts?.pcsRatedPowerKw)};},
  selectWindCapacity(prepared,selection){return savedCouplingWindTier(sources.get(prepared)?.windCapacityPlan,selection);},
  async prepareWindParameters(input,prepared,current,begin){
   const source=sources.get(prepared);if(!source)throw Error('COUPLING_SOURCE_CHANGED');
   const next={...prepared,modelInputs:{...prepared.modelInputs,WIND:{...prepared.modelInputs.WIND}},physicalFields:{...prepared.physicalFields,WIND:(prepared.physicalFields.WIND??[]).map(f=>({...f}))}};
   const owned={...source};shareCouplingValuations(source,owned);
   const tiers=await duringProjectPhase(begin,'RECOMMEND_CAPACITY',
    ()=>prepareCouplingWindCapacity({...input,load:input.load??prepared.load??null},owned,{...prepared.modelInputs.WIND,...input.modelInputs.WIND}));
   if(tiers){const field=next.physicalFields.WIND?.find(f=>f.key==='capacityTier');if(field)field.options=tiers.options;}
   sources.set(next,owned);const scope=sourceScopes.get(source);if(scope)sourceScopes.set(owned,scope);const derived=billDerivations.get(prepared);if(derived)billDerivations.set(next,derived);return next;
  },
  selectStorageCapacity(prepared,selection){return savedCouplingStorageTier(sources.get(prepared)?.storageCapacityPlan,selection);},
  async prepareCapacityRecommendations(input,prepared,current){
   const source=sources.get(prepared);
   const load=loadForCoupling(input.load,prepared.load);
   if(!source||!load||input.common.gridImportLimitKw==null)return;
   const basis={...input,load};
   const values=(model:ModelCode)=>({...prepared.modelInputs[model],...input.modelInputs[model]});
   const results=await Promise.allSettled([
    input.models.includes('STORAGE')&&!savedCouplingStorageTier(source.storageCapacityPlan,null)
     ? prepareCouplingStorageCapacity(basis,prepared,source,values('STORAGE')) : null,
    input.models.includes('PV')&&!savedCouplingPvTier(source.pvCapacityPlan,null)
     ? prepareCouplingPvCapacity(basis,current,source,values('PV')) : null,
    input.models.includes('WIND')&&!savedCouplingWindTier(source.windCapacityPlan,null)
     ? prepareCouplingWindCapacity(basis,source,values('WIND')) : null,
   ]);
   const failure=results.find(result=>result.status==='rejected');
   if(failure)throw failure.reason;
  },
  async readExportWeather(common,pinned){
   const port=createPreparedSourceReaders(config.readers(common.countryCode)).weather;
   const region=common.countyObjectId??common.cityObjectId??common.provinceObjectId;
   if(!port||(!region&&!pinned))return null;
   let reference=pinned??null;
   if(!reference){
    const index=await port.distribution(common.countryCode,common.businessMonth,false);
    if(index.countryCode!==common.countryCode)throw Error('COUPLING_SOURCE_MISMATCH');
    const source=await projectWeatherRegion(index,common,config.weatherSeats);
    const resources=index.resources.filter(row=>row.regionObjectId===source&&row.year===index.sourceYear);
    if(resources.length!==1)return null;
    const resource=resources[0]!;
    const first=await port.month(common.countryCode,resource.regionObjectId,resource.year,resource.resourceVersion,1,'ghi_w_m2');
    reference=first.reference;
    if(reference.regionObjectId!==resource.regionObjectId||reference.resourceVersion!==resource.resourceVersion
     ||reference.sourceYear!==resource.year)throw Error('COUPLING_SOURCE_MISMATCH');
   }
   if(reference.countryCode!==common.countryCode)throw Error('COUPLING_SOURCE_MISMATCH');
   const {countryCode,regionObjectId,sourceYear,resourceVersion}=reference;
   const period=futureScenePeriod(common.businessMonth);
   const series=Object.fromEntries(await Promise.all(WEATHER_EXPORT_FIELDS.map(async([key,,,field])=>{
    const mapped=await readSceneWeatherField(port,reference,field,period).catch(()=>null);
    return [key,mapped?.values.map((value,i)=>mapped.missingFlags[i]?null:String(value))??[]] as const;
   })));
   if(!Object.values(series).some(values=>values.some(value=>value!==null)))return null;
   const meta=await port.month(countryCode,regionObjectId,sourceYear,resourceVersion,1,'ghi_w_m2').catch(()=>null);
   const coordinates=meta?.reference.artifactSha256===reference.artifactSha256?meta?.resource.coordinates:undefined;
   const valid=coordinates&&coordinates.length===2&&coordinates.every(Number.isFinite)&&Math.abs(coordinates[0])<=90&&Math.abs(coordinates[1])<=180;
   return {region:meta?.resource.displayName??'',latitude:valid?coordinates[0]:null,longitude:valid?coordinates[1]:null,
    source:`平台气候资料 · ${sourceYear} 年 · ${resourceVersion}`,axis:pvClassificationAxis(period),series};
  },
  async readClimateField(input,prepared,key){
   if(input.climate?.series[key])return input.climate.series[key]!;
   const fields:Record<string,Parameters<typeof readSceneWeatherField>[2]>={ghi_w_m2:'ghi_w_m2',dhi_w_m2:'dhi_w_m2',dni_w_m2:'dni_w_m2',wind_speed_m_s:'wind_10m_m_s',temperature_c:'temp_c',rh_pct:'rh_pct',pressure_kpa:'pressure_kpa'},field=fields[key];
   const source=sources.get(prepared);if(!field||!source?.weatherReference||!source.readers.weather)return [];
   const ref=source.weatherReference,owner=source.readers;let entries=displayWeather.get(owner);if(!entries){entries=new Map();displayWeather.set(owner,entries);}
   const id=JSON.stringify([ref,input.common.businessMonth,field]);let pending=entries.get(id);if(!pending){pending=readSceneWeatherField(source.readers.weather,ref,field,futureScenePeriod(input.common.businessMonth)).then(mapped=>mapped.values.map((v,i)=>mapped.missingFlags[i]?null:String(v)));entries.set(id,pending);const own=pending;void pending.catch(()=>{if(entries!.get(id)===own)entries!.delete(id);});}return pending;
  },
  pvAreaFacts(prepared,values,current){const source=sources.get(prepared);return source?pvAreaFacts(values,current,source):null;},
  selectPvCapacity(prepared,selection,areaDisplay){return savedCouplingPvTier(sources.get(prepared)?.pvCapacityPlan,selection,areaDisplay);},
  async preparePvParameters(input,prepared,current,begin){
   // A geometry/area edit changes the recommendation, not the project's
   // adopted products, defaults, tariff, weather identity or source release.
   const source=sources.get(prepared),c=input.common;
   if(!source||source.countryCode!==c.countryCode||source.projectType!==c.projectType||source.businessMonth!==c.businessMonth||sourceScopes.has(source)&&sourceScopes.get(source)!==sourceScope(c))throw Error('COUPLING_SOURCE_CHANGED');
   const next:CouplingWorkspacePreparation={...prepared,modelInputs:{...prepared.modelInputs,PV:{...prepared.modelInputs.PV}},physicalFields:{...prepared.physicalFields,PV:(prepared.physicalFields.PV??[]).map(f=>({...f}))},inputIssues:(prepared.inputIssues??[]).filter(i=>i.model!=='PV'||!['capacityTier','availableAreaM2'].includes(i.field))};
   const owned={...source};shareCouplingValuations(source,owned);
   if(input.modelInputs.PV&&Object.hasOwn(input.modelInputs.PV,'areaUtilizationRatio'))next.modelInputs.PV!.areaUtilizationRatio=input.modelInputs.PV.areaUtilizationRatio;
   const tiers=await duringProjectPhase(begin,'RECOMMEND_CAPACITY',
    ()=>prepareCouplingPvCapacity({...input,load:input.load??prepared.load??null},current,owned,{...prepared.modelInputs.PV,...input.modelInputs.PV}));
   if(tiers){next.pvTierMissingRadiationHours=tiers.missingRadiationHours;const pv=next.modelInputs.PV!;pv.capacityTier=tiers.selected?.kind??input.modelInputs.PV?.capacityTier??null;pv.capacityKw=tiers.selected?.installedCapacityKw??null;
    const field=next.physicalFields.PV?.find(f=>f.key==='capacityTier');if(field)field.options=tiers.options;
    if(!tiers.selected)next.inputIssues!.push({model:'PV',field:'capacityTier',reason:'INVALID'});
   }
   sources.set(next,owned);const scope=sourceScopes.get(source);if(scope)sourceScopes.set(owned,scope);
   const derived=billDerivations.get(prepared);if(derived)billDerivations.set(next,derived);
   return next;
  },
  async prepareAgencyBill(input){const r=config.readers(input.common.countryCode);return prepareAgencyBasis(input.common,input.bill,r.agencyCatalog,r.scope,r.agencyRules);},
  sourceVersion(prepared){const source=sources.get(prepared);return source?couplingValuationVersion(source)+(source.weatherCoordinateReference?'|'+weatherCoordinateKey(source.weatherCoordinateReference):''):'';},
  chartBands(input,prepared){const source=sources.get(prepared),timestamps=pvClassificationAxis(couplingPeriods(input.common.businessMonth).history);const cached=source?cachedChartClassification(input.common,input.bill,adoptedCouplingValuations(source)):null;const spot=!!input.bill.projectSpot||input.common.projectType==='UTILITY_SCALE'||!!input.bill.spotNodeId;return {timestamps,classification:spot?(cached?.mode==='SPOT'?cached:null):input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,timestamps):cached};},
  exportSources(prepared){const source=sources.get(prepared);if(!source)return null;const {readers:_readers,formal:_formal,restored:_restored,valuations:_valuations,...snapshot}=source;return {...copyFormal(snapshot),valuations:exportCouplingValuations(source)};},
  retainedWeatherReference(prepared,common){
   const source=sources.get(prepared),reference=source?.weatherReference;
   // Business month/model edits do not authorize changing climate versions.
   // Retain only the same archived geographic scope, including its original level.
   if(!source||!reference||reference.countryCode!==common.countryCode||
     sourceScopes.get(source)!==sourceScope({...common,projectType:source.projectType,businessMonth:source.businessMonth}))return null;
   return {...reference};
  },
  restoreSources(prepared,snapshot,common){
   const source={...copyFormal(snapshot),readers:createPreparedSourceReaders(config.readers(snapshot.countryCode)),formal:config.formal,restored:true};
   // Restore the presentation of legacy projects from their own pinned profile,
   // without fetching or adopting any newer platform value.
   const wind=prepared.modelInputs?.WIND;
   if(wind){const parameters=source.wind[String(wind.productId??'')],row=parameters?.items.find(r=>r.parameterId===wind.profileId&&r.configuration.kind==='PROFILE');
    if(row?.configuration.kind==='PROFILE'&&wind.hubHeightM==null)prepared.modelInputs={...prepared.modelInputs,WIND:{...wind,hubHeightM:row.configuration.hubHeightM}};
    if(!prepared.physicalFields?.WIND?.some(f=>f.key==='capacityTier'))prepared.physicalFields={...prepared.physicalFields,WIND:[...(prepared.physicalFields?.WIND??[]),choice('capacityTier','风电档位推荐',savedCouplingWindTier(source.windCapacityPlan,wind.capacityTier)?.options??[])]};
    if(!prepared.physicalFields?.WIND?.some(f=>f.key==='hubHeightM')){const fields=[...(prepared.physicalFields?.WIND??[])],i=fields.findIndex(f=>f.key==='profileId');fields.splice(i<0?fields.length:i+1,0,physicalField('hubHeightM','风机安装高度','m'));prepared.physicalFields={...prepared.physicalFields,WIND:fields};}
   }
   sources.set(prepared,source);if(common&&source.countryCode===common.countryCode&&source.projectType===common.projectType&&source.businessMonth===common.businessMonth)sourceScopes.set(source,sourceScope(common));
  },
  async readBillDetails(input,prepared,kind,nodeId,projectId){
   if(kind==='SPOT'&&input.bill.projectSpot)return {spot:input.bill.projectSpot.countryCode===input.common.countryCode?projectSpotBillMatrix(input.bill.projectSpot,input.bill.months.map(m=>m.month)):null};
   const source=sources.get(prepared),readers=source?.readers??config.readers(input.common.countryCode),c=input.common;
   if(kind==='PRODUCTION') return {production:await readCouplingProductionStatistics(
    {common:c,bill:input.bill,load:input.load??prepared.load??null},readers.load,projectId,
   )};
   const target=couplingPeriods(c.businessMonth).history;
   const node=nodeId??input.bill.spotNodeId,scope=readers.scope,port=readers.spot;
   if(!node||!scope||!port)return {spot:null};
   const chain=[c.countyObjectId,c.cityObjectId,c.provinceObjectId].filter((v):v is string=>!!v),pins:Record<string,string|null>={},monthMapping:Record<string,string>={};
   // Pin summaries to the already adopted historical classification when available.
   if(source)for(const [key,value]of Object.entries(adoptedCouplingValuations(source))){
    const parts=JSON.parse(key);if(parts[0]!=='HISTORY'||parts[1]!==c.countryCode||parts[2]!==c.projectType||parts[3]!==c.businessMonth||parts[4]!==c.provinceObjectId||parts[5]!==c.cityObjectId||parts[6]!==c.countyObjectId||JSON.stringify(parts[7])!==JSON.stringify(input.bill.tariffScope)||parts[8]!==input.bill.spotNodeId)continue;
    const pinnedSource=value?.source as {kind?:string;context?:{nodeId?:string};releases?:Record<string,string>;monthMapping?:Record<string,string>}|undefined;
    if(pinnedSource?.kind==='SPOT'&&pinnedSource.context?.nodeId===node){Object.assign(monthMapping,pinnedSource.monthMapping??{});for(const month of input.bill.months){const sourceMonth=monthMapping[month.month]??month.month;pins[sourceMonth]=pinnedSource.releases?.[sourceMonth]??null;}}
    const classification=value?.confidenceClassification;
    if(classification?.nodeId===node)for(const row of classification.sourceMonths){pins[row.sourceMonth]=row.releaseId;for(const month of input.bill.months)if(month.month.slice(5)===row.sourceMonth.slice(5))monthMapping[month.month]=row.sourceMonth;}
   }
   return {spot:await readSpotBillMatrix(port,{source:'platform',countryCode:c.countryCode,scope:{...scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:chain,nodeId:node},input.bill.months.map(r=>r.month),pins,monthMapping)};
  },
  async prepareBasics(input,refresh,previous,onBillReady,begin,initialization,retainedWeather,retainedCoordinate){
   const c=copyFormal(input.common),target=couplingPeriods(c.businessMonth).history;
   const candidate=!refresh&&previous?sources.get(previous):null;
   const previousSource=candidate&&sourceScopes.get(candidate)===sourceScope(c)?candidate:null;
   const readers=previousSource?.readers??createPreparedSourceReaders(config.readers(c.countryCode));
   const data:CouplingWorkspacePreparation={regions:[],modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},
    tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false,bill:copyFormal(relabelLegacyMeasuredBill(input.bill,input.load))};
   const reuseBillSources=!!previousSource;
   if(retainedWeather&&(retainedWeather.countryCode!==c.countryCode||![c.countyObjectId,c.cityObjectId,c.provinceObjectId].includes(retainedWeather.regionObjectId)))throw Error('COUPLING_SOURCE_CHANGED');
   const s:CouplingPreparedSources={...(previousSource?{windCapacityPlan:previousSource.windCapacityPlan,pvCapacityPlan:previousSource.pvCapacityPlan,storageCapacityPlan:previousSource.storageCapacityPlan}:{}),countryCode:c.countryCode,projectType:c.projectType,businessMonth:c.businessMonth,sessionId,readers,formal:config.formal,products:previousSource?[...previousSource.products]:[],scenes:previousSource?{...previousSource.scenes}:{},...(previousSource?.restored?{restored:true}:{}),weatherIndex:null,weatherReference:retainedWeather?{...retainedWeather}:previousSource?.weatherReference?{...previousSource.weatherReference}:null,wind:{...previousSource?.wind}};
   if(!refresh&&retainedCoordinate&&!sameWeatherReference(retainedCoordinate.sequenceReference,retainedWeather??null))throw Error('WEATHER_COORDINATE_VERSION_CHANGED');
   const adoptedCoordinate=!refresh?retainedCoordinate??candidate?.weatherCoordinateReference:undefined;
   if(adoptedCoordinate&&sameWeatherReference(adoptedCoordinate.sequenceReference,s.weatherReference))s.weatherCoordinateReference=copyFormal(adoptedCoordinate);
   sourceScopes.set(s,sourceScope(c));
   if(previousSource){shareCouplingValuations(previousSource,s);const reads=modelReads.get(previousSource);if(reads)modelReads.set(s,reads);}
   void readModelDependencies(input,s);
   let interimRates:Record<string,(string|null)[]>|null=null,interimEnergy:EnergyBillInput|null=null;
   const publishBill=()=>{
    if(!onBillReady)return;
    const bill=copyFormal(data.bill!);
    for(const row of bill.months){
     const energy=interimEnergy?.months.find(r=>r.month===row.month);
     row.origins??={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))};
     if(energy){row.totalKwh=energy.totalKwh;row.bandKwh=[...energy.bandKwh];row.origins.totalKwh=energy.origins?.totalKwh??null;row.origins.bandKwh=[...energy.origins!.bandKwh];}
     if(interimRates&&!data.bill!.spotNodeId&&!data.bill!.projectSpot&&!row.agencyDerived)for(let i=0;i<5;i++){
      const rate=interimRates[row.month]?.[i];if(rate==null||row.origins.bandPrices[i]==='USER')continue;
      row.bandPrices[i]=rate;row.origins.bandPrices[i]='PLATFORM';
     }
    }
    onBillReady({bill,load:data.load,tariffOptions:copyFormal(data.tariffOptions),tariffClasses:copyFormal(data.tariffClasses??[])});
   };
   const weather=(async()=>{if(reuseBillSources){s.weatherIndex=previousSource!.weatherIndex;data.regions=copyFormal(previous!.regions);return;}if(!readers.weather)return;s.weatherIndex=await timedPreparation('weather-index',()=>readers.weather!.distribution(c.countryCode,c.businessMonth,refresh));if(s.weatherIndex.countryCode!==c.countryCode)throw Error('COUPLING_SOURCE_MISMATCH');data.regions=copyFormal(s.weatherIndex.regions);})().catch(()=>{s.weatherIndex=null;});
   const policy=
    (async()=>{
     if(input.bill.manualPolicy){data.loadPolicy=input.bill.loadPolicy?copyFormal(parseLoadPolicy(input.bill.loadPolicy,c.countryCode)):null;return;}
     if(reuseBillSources){data.loadPolicy=copyFormal(previous!.loadPolicy);return;}
     if(!readers.load)return;
     // The configured default is authoritative here; the editor's two lists
     // are for browsing and do not participate in choosing that default.
     const selected=await timedPreparation('load-policy',()=>readers.load!.default(c.countryCode));
     const current=parseLoadPolicy(selected.current,c.countryCode);
     if(current.status!=='PUBLISHED')return;
     data.loadPolicy=copyFormal(current);data.bill!.loadPolicy=copyFormal(current);publishBill();
     try{data.loadPolicy=await resolveCouplingLoadPolicy(c,current,readers.load);}catch{/* The selected schedule is still readable; generation verifies its calendars. */}
    })().catch(()=>{data.loadPolicy=null;}).then(()=>{
     data.bill!.loadPolicy=copyFormal(data.loadPolicy);publishBill();
    });
   const chain=[c.countyObjectId,c.cityObjectId,c.provinceObjectId].filter((x):x is string=>!!x);
   const endTariff=(readers.catalog&&readers.scope&&c.provinceObjectId||input.bill.touPlan||input.bill.projectSpot)?begin?.('READ_TARIFF'):undefined;
   const tou=(async()=>{if(input.bill.touPlan){try{data.bill!.touPlan=parseBillTouPlan(input.bill.touPlan,c)!;if(!refresh)return;}catch(e){if(!refresh)throw e;delete data.bill!.touPlan;}}
     if(!readers.catalog||!readers.scope||!c.provinceObjectId)return;const plan=await timedPreparation('bill-tou',()=>readBillTouPlan(readers.catalog!,readers.scope!,c));
     if(data.bill!.touPlan)plan.overrides=copyFormal(data.bill!.touPlan.overrides);data.bill!.touPlan=plan;})().then(()=>publishBill());
   const classes=(async()=>{if(reuseBillSources){if(previous!.tariffClasses)data.tariffClasses=copyFormal(previous!.tariffClasses);const old=previous!.tariffOptions;data.tariffOptions=copyFormal(old);return;}if(!readers.catalog||!readers.scope||!c.provinceObjectId||readers.scope.countryCode!==c.countryCode)return;
     const geo=await timedPreparation('price-geo',()=>readers.catalog!.geo(readers.scope!,{priceAreaObjectId:'',month:c.businessMonth,dimensions:{catalogType:'tou-plans',provinceObjectId:c.provinceObjectId!,...(c.cityObjectId?{cityObjectId:c.cityObjectId}:{}),...(c.countyObjectId?{countyObjectId:c.countyObjectId}:{})}}));
     if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)return;
     const view=await timedPreparation('price-classes',()=>readers.catalog!.latestTariffs(readers.scope!,{catalogType:'proxy-tariffs',priceAreaObjectId:geo.response.priceAreaObjectId!,latestValidMonth:true,dimensions:{priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:true}}));
     const response=view.response,area=geo.response.priceAreaObjectId,scope=readers.scope;
     if(response.projection!=='business-1'||response.countryCode!==scope.countryCode||response.priceAreaObjectId!==area||response.latestValidMonth!==true||!Array.isArray(response.items))throw Error('COUPLING_PRICE_CLASS_INVALID');
     const rows=new Map<string,TariffDimensions>();
     for(const item of response.items){
      if(item.status!=='RESOLVED'){if(item.record!==null||!['MISSING','STOPPED','UNRESOLVED','AMBIGUOUS_MATCH'].includes(item.status))throw Error('COUPLING_PRICE_CLASS_INVALID');continue;}
      const r=item.record;
      if(!r||!validateBusinessRecord(r)||r.release.status!=='PUBLISHED'||r.release.categoryCode!=='PROXY_TARIFF'||r.release.scopeType!==scope.scopeType||(r.release.ownerOemId??null)!==scope.ownerOemId||r.data.priceAreaObjectId!==area||r.data.billingPeriod!==response.simulationMonth||r.data.priceComponent!=='TOTAL_RETAIL_TOU'||r.data.taxIncluded!==true||tariffKeys.some(k=>typeof r.data[k]!=='string'||!r.data[k]))throw Error('COUPLING_PRICE_CLASS_INVALID');
      const row=Object.fromEntries(tariffKeys.map(k=>[k,r.data[k]])) as TariffDimensions;rows.set(JSON.stringify(row),row);
     }
     data.tariffClasses=[...rows.values()];const adopted=couplingTariffDimensions(data.tariffClasses,input.bill.tariffScope,
      {newProject:initialization?.newProject===true&&!input.bill.manualScope,projectType:c.projectType});data.tariffOptions=adopted.options;
     if(!input.bill.manualScope)data.bill!.tariffScope={...adopted.dimensions,taxIncluded:'true'};})().catch(()=>{}).then(()=>publishBill());
   const spot=(async()=>{if(reuseBillSources){data.spotNodes=copyFormal(previous!.spotNodes);return;}if(!readers.spot||!readers.scope||!chain.length)return;
     const nodes=await readers.spot.nodes({source:'platform',countryCode:c.countryCode,scope:{...readers.scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:chain});
     data.spotNodes=[...new Map(nodes.filter(n=>'regionObjectId' in n&&n.countryCode===c.countryCode&&chain.includes(n.regionObjectId)).map(n=>[n.nodeId,{id:n.nodeId,name:n.displayName}])).values()];})().catch(()=>{});
   const axis=pvClassificationAxis(target);
   let localClassification:ReturnType<typeof billTouClassification>|undefined;
   const classificationForBill=()=>data.bill!.touPlan?(localClassification??=billTouClassification(data.bill!.touPlan,c,axis)):null;
   const ratesReady=(facts:Parameters<typeof couplingPublishedBillPrices>[0])=>{interimRates=couplingPublishedBillPrices(facts);publishBill();};
   const history=Promise.all([tou,classes]).then(async()=>{
    const bill=data.bill!;
    if(hasAgencyPriceInput(bill)){
     try{
      const basis=!refresh&&bill.agencyConversion?.contextKey===agencyContext(c,bill)
       ?bill.agencyConversion:await prepareAgencyBasis(c,bill,readers.agencyCatalog,readers.scope,readers.agencyRules);
      data.bill=deriveAgencyBill({...bill,agencyConversion:basis}).bill;
      publishBill();
     }catch{/* Missing local pricing references leave the existing bill and valuation path available. */}
    }
    return timedPreparation('history-valuation',()=>readCouplingValuation({...input,bill:data.bill!},data,s,'HISTORY',ratesReady)).catch(()=>null);
   });
   const billTariffReady=history.then(v=>v?.kind==='SPOT'?readCouplingValuation({...input,bill:data.bill!},data,s,'BILL_TARIFF',ratesReady).catch(()=>null):v).then(v=>{if(!interimRates&&v?.tariffFacts)ratesReady(v.tariffFacts);return v;}).finally(endTariff);
   const loadReady=policy.then(async()=>{
    // Only entered bill data needs the actual billing bands before simulation.
    if(data.bill!.userEnergyEntered)await tou;
    const sample=billSimulationInput(data.bill!);
    const energyReady=sample!==null||(c.energyInputMode==='ANNUAL_ENERGY'?c.annualEnergyKwh!==null:c.monthlyReferenceEnergyKwh!==undefined?c.monthlyReferenceEnergyKwh!==null:c.monthlyEnergyKwh.length===12&&c.monthlyEnergyKwh.every(v=>v!==null));
    const measuredLoad=input.load?.origin!=='GENERATED'?input.load:null;
    if(measuredLoad){
     const conflicts=measuredBillConflicts(measuredLoad,billEnteredEnergy(data.bill!).monthlyTargets);
     if(conflicts.length)data.loadBillConflicts=conflicts;
    }
    const measured=measuredLoad?.missingIndexes.load_kw?.length?measuredLoad:null;
    if(initialization?.skipLoadSimulation||input.load&&!measured||!energyReady&&!measured||!data.loadPolicy||!readers.load)return;
    let classification=data.bill!.userEnergyEntered?classificationForBill():null;
    if(!data.bill!.touPlan&&data.bill!.userEnergyEntered){const v=await history;classification=v?.billClassification??(v?.kind==='TARIFF'?v.classification:null);}
    data.load=await duringProjectPhase(begin,measured?'COMPLETE_LOAD':'SIMULATE_LOAD',
     ()=>timedPreparation('load-preview',()=>previewCouplingLoad({...input,bill:data.bill!},data.loadPolicy!,readers.load!,classification,measured)));
    if(onBillReady&&!data.load.requiresConfirmation){
     publishBill();
     await tou;
     classification??=classificationForBill();
     interimEnergy=projectEnergyBill(data.bill!,data.load.timestamps,data.load.series.load_kw??[],'SIMULATED',classification,{},data.load.series,{},measured?new Set(measured.missingIndexes.load_kw):undefined);
     publishBill();
    }
   });
   const [valuation,billTariff]=await Promise.all([history,billTariffReady,loadReady,weather,spot]);
   const agencyPrices=Object.fromEntries(Object.entries(billTariff?.tariffFacts??{}).filter(([,v])=>v&&Object.hasOwn(v,'agencyPurchasePriceCnyPerKwh')).map(([m,v])=>[m,v!.agencyPurchasePriceCnyPerKwh??null]));
   const billClassification=data.bill!.touPlan?classificationForBill():valuation?.billClassification??(valuation?.kind==='TARIFF'?valuation.classification:null);
   const load=loadForCoupling(input.load,data.load);
   const completedHours=input.load&&input.load!==load?new Set(input.load.missingIndexes.load_kw):undefined;
   const billPrices=valuation?.kind==='SPOT'?Object.fromEntries(data.bill!.months.map(row=>[row.month,copyFormal(row.bandPrices)])):billTariff?.tariffFacts?couplingPublishedBillPrices(billTariff.tariffFacts):valuation?.billMonthlyPrices;
   const projectionKey=billProjectionKey(data.bill!),oldProjection=previousSource&&previous?billDerivations.get(previous):undefined;
   if(load&&isImmutableCouplingData(load)&&oldProjection?.load===load&&oldProjection.valuation===valuation&&(oldProjection.inputKey===projectionKey||oldProjection.outputKey===projectionKey)){
    data.bill={...data.bill!,months:copyFormal(oldProjection.months)};if(oldProjection.bands)data.energyBands=oldProjection.bands;
   }else{
    data.bill=projectEnergyBill(data.bill!,load?.timestamps??[],load?.series.load_kw??[],load?.origin==='GENERATED'?'SIMULATED':'MEASURED',billClassification,billPrices,load?.origin==='GENERATED'?load.series:undefined,agencyPrices,completedHours);
    if(load)data.energyBands=bandEnergyAnalysis(load.timestamps,load.series.load_kw??[],billClassification,load.origin==='GENERATED'?load.series:undefined);
   }
   if(load&&isImmutableCouplingData(load))billDerivations.set(data,{load,valuation,inputKey:projectionKey,outputKey:billProjectionKey(data.bill!),months:copyFormal(data.bill!.months),bands:data.energyBands});
   sources.set(data,s);return data;
  },
  async prepare(input,current,refresh,basic,begin){
   const initial=basic??await this.prepareBasics!(input,refresh,undefined,undefined,begin),baseSource=sources.get(initial),c0=input.common;
   if(!baseSource||baseSource.countryCode!==c0.countryCode||baseSource.projectType!==c0.projectType||baseSource.businessMonth!==c0.businessMonth)throw Error('COUPLING_SOURCE_CHANGED');
   const s={...baseSource,products:[] as ProductRecord[],scenes:{} as Partial<Record<ModelCode,SceneConfiguration[]>>,wind:{...baseSource.wind}};
   shareCouplingValuations(baseSource,s);sourceScopes.set(s,sourceScope(c0));
   const modelTask=readModelDependencies(input,baseSource);
   const data:CouplingWorkspacePreparation={...initial,modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},physicalReferenceKeys:{},climate:{}};
   const c=input.common,readers=s.readers,target=futureScenePeriod(c.businessMonth);
   const weatherTask=timedPreparation('weather',()=>(async()=>{
    const fields=input.models.includes('PV')?[['ghi_w_m2','ghi_w_m2'],...(input.models.includes('WIND')?[['wind_10m_m_s','wind_speed_m_s']]:[]),['temp_c','temperature_c']]:input.models.includes('WIND')?[['wind_10m_m_s','wind_speed_m_s'],['temp_c','temperature_c']]:[];
    if(fields.length&&s.weatherReference&&!readers.weather)throw Error('COUPLING_WEATHER_PINNED_UNAVAILABLE');
    if(!fields.length||!readers.weather||!s.weatherIndex&&!s.weatherReference||!c.provinceObjectId)return;
    await duringProjectPhase(begin,'READ_RESOURCE',async()=>{
    let entries=weatherByOwner.get(readers);if(!entries){entries=new Map();weatherByOwner.set(readers,entries);}
    const key=JSON.stringify([sourceScope(c),fields,s.weatherReference??s.weatherIndex?.resources.filter(row=>[c.countyObjectId,c.cityObjectId,c.provinceObjectId].includes(row.regionObjectId)).map(row=>[row.regionObjectId,row.year,row.resourceVersion])]);
    let pending=entries.get(key);if(!pending){pending=(async()=>{
     const selected=s.weatherReference??await selectProjectWeather(readers.weather!,s.weatherIndex!,c,config.weatherSeats);
     const reference='reference' in selected?selected.reference:selected,climate:Record<string,(string|null)[]>={};
     await Promise.all(fields.map(async([field,key])=>{const mapped=await readSceneWeatherField(readers.weather!,reference,field as 'ghi_w_m2'|'wind_10m_m_s'|'temp_c',target);climate[key!]=mapped.values.map((q,i)=>mapped.missingFlags[i]?null:String(q));}));
     return {reference,climate};})();entries.set(key,pending);const owned=pending;void pending.catch(()=>{if(entries!.get(key)===owned)entries!.delete(key);});}
    const loaded=await pending;s.weatherReference=loaded.reference;data.climate={...loaded.climate};
    });
   })());
   // Dependency reads may take longer than an exact resource refusal. Observe
   // rejection immediately; propagate it below after the other reads settle.
   void weatherTask.catch(()=>{});
   const generation=input.models.some(m=>m==='PV'||m==='WIND');
   const referenceTask=timedPreparation('references',()=>Promise.allSettled([
    generation&&readers.mechanism&&c.provinceObjectId?referenceRead(readers,'mechanism',()=>readers.mechanism!.read(c.provinceObjectId!)):null,
    generation&&readers.carbon&&c.provinceObjectId?referenceRead(readers,'carbon',()=>readers.carbon!.read(c.provinceObjectId!)):null,
    generation&&readers.market?referenceRead(readers,'market',()=>readers.market!.read(c.provinceObjectId??undefined)):null,
    readers.storageRevenue&&c.provinceObjectId&&input.models.includes('STORAGE')&&c.projectType!=='RESIDENTIAL'?referenceRead(readers,'storage:'+c.projectType,()=>readers.storageRevenue!.read(c.provinceObjectId!,c.businessMonth,c.projectType as 'UTILITY_SCALE'|'COMMERCIAL_INDUSTRIAL')):null]));
   const dependencies=await modelTask;s.products=dependencies.products;s.scenes=dependencies.scenes;
   const chain=[c.countyObjectId,c.cityObjectId,c.provinceObjectId].filter((x):x is string=>!!x);
   const resourceReads=await Promise.allSettled([
    weatherTask,
    ...s.products.filter(p=>p.draft.category==='WIND').map(async p=>{if(readers.wind&&chain.length)s.wind[couplingProductKey(p)]=await readers.wind.read(p.productId,chain,refresh);}),
   ]);
   if(resourceReads[0]?.status==='rejected'&&s.weatherReference)throw Error('COUPLING_WEATHER_PINNED_UNAVAILABLE');
   const loaded=await referenceTask;
   if(loaded.some(row=>row.status==='rejected'))throw Error('COUPLING_REFERENCE_READ_FAILED');
   const mechanism=loaded[0]!.status==='fulfilled'?loaded[0].value:null,carbon=loaded[1]!.status==='fulfilled'?loaded[1].value:null,market=loaded[2]!.status==='fulfilled'?loaded[2].value:null,storage=loaded[3]!.status==='fulfilled'?loaded[3].value:null;
   for(const model of input.models){
    const defaults=current.defaults[model]?.defaults??{},v:Record<string,unknown>={},fields:CouplingParameterField[]=[];
    data.economicProfiles[model]=copyFormal((defaults.economicProfiles as Partial<Record<ProjectType,EconomicProfile>>|undefined)?.[c.projectType]??{});
    if(current.financial)data.economicProfiles[model]=materializeFinancialProfile(data.economicProfiles[model]!,current.financial);
    if(model==='STORAGE'){const income=data.economicProfiles[model]!.income as Record<string,unknown>|undefined,mode=resolvedStorageMode(income?.storageCooperationMode,generation);if(income&&mode)income.storageCooperationMode=mode;
     if(income?.storageCooperationMode==='FIXED_PRICE'&&income.fixedPriceCnyPerKwh==null){const month=[...input.bill.months].sort((a,b)=>b.month.localeCompare(a.month))[0];if(month?.bandPrices[1]!=null&&month.bandPrices[3]!=null)income.fixedPriceCnyPerKwh=Exact.of(month.bandPrices[1]).sub(month.bandPrices[3]).text();}
    }
     const values=model==='PV'?withPublishedPvDefaults({...defaults,...input.modelInputs[model]},current):{...defaults,...input.modelInputs[model]},selected=couplingSelectedScene(s,model,values);
    v.sceneId=selected?.configurationId??null;fields.push(choice('sceneId','应用场景',(s.scenes[model]??[]).map(row=>({value:row.configurationId,label:sceneDraft(row).reference.name}))));
    const productField=(key:string,label:string,category:ProductCategory)=>{
     const rows=couplingProductChoices(s,model,{...values,sceneId:v.sceneId},category),p=couplingSelectedProduct(s,model,{...values,sceneId:v.sceneId},key,category);
     fields.push(choice(key,label,rows.map(r=>({value:couplingProductKey(r),label:r.draft.name+' '+r.draft.model}))));v[key]=p?couplingProductKey(p):null;return p;};
    const add=(key:string,label:string,unit='',kind:CouplingParameterField['kind']='amount',value:unknown=scalar(defaults,key))=>{fields.push(model==='PV'?pvInstallationFields.find(field=>field.key===key)??physicalField(key,label,unit,kind):physicalField(key,label,unit,kind));v[key]=value;};
    if(model==='PV'){
     const p=productField('moduleId','光伏组件','PV_MODULE');productField('inverterId','光伏逆变器','PV_INVERTER');
     const rows=current.snapshots.PV_FORMAL_DEFAULTS?.status==='PUBLISHED'?current.snapshots.PV_FORMAL_DEFAULTS.items:[],chosen=rows.find(r=>r.releaseId===values.presetId)??(rows.length===1?rows[0]:null);
     v.presetId=chosen?.releaseId??null;fields.push(choice('presetId','发电采用参数',rows.map(r=>({value:r.releaseId,label:r.configuration.name}))));
     add('capacityKw','光伏装机容量','kW','amount',null);add('availableAreaM2','可用面积','m²');add('areaUtilizationRatio','面积利用率','','ratio');
     v.capacityTier=values.capacityTier??null;fields.push(choice('capacityTier','装机容量推荐',[]));
     add('inverterQuantity','逆变器数量','台','integer',null);
     const base=chosen?pvParameters(chosen):null;
      for(const [key,label,unit,kind] of [['baselineEfficiencyRatio','基准综合效率','','ratio'],['tiltDeg','安装倾角','°','amount'],['azimuthDeg','方位角','°','signed'],['groundAlbedoRatio','地面反射比例','','ratio'],['firstYearLidRatio','首年衰减率','','ratio'],['annualDegradationRatio','年度衰减率','','ratio'],['confidenceRatio','置信系数','','ratio']] as const)add(key,label,unit,kind,key==='tiltDeg'?values.tiltDeg??base?.tiltDeg??null:base?.[key]??null);
     for(const [key,label,segment] of [['dcLengthM','直流线缆单程长度','DC'],['acLengthM','交流线缆单程长度','AC']] as const){const id=base?.[segment==='DC'?'baselineDcProfileReleaseId':'baselineAcProfileReleaseId'],line=current.snapshots.CABLE_LOSS_PROFILE?.items.find(r=>r.releaseId===id);add(key,label,'m','amount',line?cableParameters(line).oneWayLengthM:null);}
    }else if(model==='WIND'){
     const p=productField('productId','风电设备','WIND'),wp=p?s.wind[couplingProductKey(p)]:null;
     const profiles=wp?.items.filter(r=>r.configuration.kind==='PROFILE')??[],chosen=profiles.find(r=>r.parameterId===values.profileId)??profiles[0];
     v.profileId=chosen?.parameterId??null;fields.push(choice('profileId','轮毂高度工况',profiles.map((r,i)=>({value:r.parameterId,label:(r.configuration as {hubHeightM:string}).hubHeightM+' m · 工况'+(i+1)}))));
     add('hubHeightM','风机安装高度','m','amount',chosen?.configuration.kind==='PROFILE'?chosen.configuration.hubHeightM:null);
     let regional:string|null=null;for(const [key,level]of [['countyObjectId','COUNTY'],['cityObjectId','CITY'],['provinceObjectId','PROVINCE']] as const){const id=c[key];if(!id)continue;const rows=wp?.items.filter(r=>r.configuration.kind==='REGIONAL'&&r.configuration.regionObjectId===id&&r.configuration.regionLevel===level)??[];if(rows.length>1)break;const row=rows[0]?.configuration;if(row?.kind==='REGIONAL'){regional=row.calculationCoefficient;break;}}
     add('regionalCoefficient','风切变系数','','amount',regional===null?null:Exact.of(regional).text(2));
     v.capacityTier=values.capacityTier??null;fields.push(choice('capacityTier','风电档位推荐',[]));
     const fp=(defaults.formalProfiles as Record<string,Record<string,unknown>>|undefined)?.[c.projectType]??{};
     add('capacityKw','风电装机容量','kW','amount',p?.draft.parameters.kind==='WIND'?p.draft.parameters.ratedPowerKw??null:null);
     for(const [key,label] of [['generationUtilizationRatio','基准综合效率'],['annualDegradationRatio','年度衰减率'],['confidenceRatio','置信系数']] as const)add(key,label,'','ratio',fp[key]??null);
    }else if(model==='STORAGE'){
     v.chargingStrategy=resolvedStorageStrategy(defaults.chargingStrategy,generation);fields.push(choice('chargingStrategy','充电策略',[{value:'RENEWABLE_FIRST',label:'新能源电力优先'},{value:'ARBITRAGE_FIRST',label:'峰谷套利优先'},{value:'VPP_FIRST',label:'虚拟电厂优先'}]));
     const p=productField('productId','储能设备','STORAGE'),facts=p?.draft.parameters.kind==='STORAGE'?p.draft.parameters:null;
     for(const [key,label,unit,fact] of [['capacityKwh','储能容量','kWh','ratedEnergyKwh'],['chargePowerKw','单台充电功率','kW','ratedChargePowerKw'],['dischargePowerKw','单台放电功率','kW','ratedDischargePowerKw'],['cycleLife','全周期循环次数','次','simulationCycleLifeCount'],['cyclesPerPercent','等效循环次数1%','次','cyclesPerOnePercentSohLoss']] as const)add(key,label,unit,'amount',normaliseProductNumber(facts?.[fact]??(['ratedChargePowerKw','ratedDischargePowerKw'].includes(fact)?facts?.pcsRatedPowerKw:null)));
     const powerOverrides=defaults.equipmentOverrides as Record<string,{mode:string;value?:string}>|undefined;
     for(const [key,fact] of [['chargePowerKw','ratedChargePowerKw'],['dischargePowerKw','ratedDischargePowerKw']] as const)if(powerOverrides?.[fact]?.mode==='PREVIEW_OVERRIDE')v[key]=normaliseProductNumber(powerOverrides[fact]!.value);
     for(const [key,label] of [['minSoc','最低SOC'],['maxSoc','最高SOC'],['initialSoc','初始SOC'],['soh','首年SOH'],['chargeEfficiency','设备充电效率'],['dischargeEfficiency','设备放电效率'],['sohThreshold','换芯SOH阈值'],['confidenceRatio','置信系数']] as const)add(key,label,'','ratio');
     v.capacityTier=values.capacityTier??null;fields.push(choice('capacityTier','装机容量推荐',[]));
     add('minimumSpreadCnyPerKwh','有效最低套利价差','元/kWh');add('dischargeLoadReserveKw','放电负荷余量','kW');
     v.replacementMode=defaults.replacementMode??null;fields.push(choice('replacementMode','换芯方式',[{value:'SOH_THRESHOLD',label:'按SOH阈值更换'},{value:'CUMULATIVE_EFC',label:'循环寿命到期更换'}]));
     add('oneWayLengthM','交流线缆单程长度','m','amount',null);
     const lines=current.snapshots.CABLE_LOSS_PROFILE?.items.filter(r=>cableParameters(r).currentKind==='AC')??[];
     v.cableProfileId=lines.some(r=>r.releaseId===values.cableProfileId)?values.cableProfileId:lines.length===1?lines[0]!.releaseId:null;
     const line=lines.find(r=>r.releaseId===v.cableProfileId);v.oneWayLengthM=line?cableParameters(line).oneWayLengthM:null;
     fields.push(choice('cableProfileId','交流线损采用参数',lines.map(r=>({value:r.releaseId,label:r.configuration.name}))));
    }else if(model==='CHARGING'){
     const p=productField('productId','充电设备','CHARGING'),sceneKey=selected?sceneDraft(selected).baseSceneId:'',group=(defaults.sceneProfiles as Record<string,Record<string,unknown>>|undefined)?.[sceneKey]??{};
     v.kind=input.modelInputs[model]?.kind??group.kind??null;fields.push(choice('kind','设备类型',[{value:'SUPER',label:'超充'},{value:'FAST',label:'快充'},{value:'SLOW',label:'慢充'}]));
     add('count','设备台数','台','integer',group.count??1);const power=p?chargingProductPower(p):null;add('ratedPowerKw','单台总功率','kW','amount',power?.ratedPowerKw??group.ratedPowerKw??null);
     v.powerSide=power?.powerSide??group.powerSide??null;fields.push(choice('powerSide','功率侧别',[{value:'GRID',label:'网侧输入'},{value:'BATTERY',label:'电池侧输出'}]));
     const ep=(defaults.equipmentProfiles as Record<string,Record<string,unknown>>|undefined)?.[String(v.kind??'')]??{};
     data.economicProfiles[model]=chargingCountProfile(data.economicProfiles[model]!,group,values.count??v.count);
     const sceneField=fields.find(f=>f.key==='sceneId');if(sceneField&&typeof group.source==='string')sceneField.description=group.source;
     for(const [key,label] of [['equivalentEfficiency','等效充电效率'],['effectivePowerRatio','有效功率比例'],['availability','设备可用率']] as const)add(key,label,'','ratio',ep[key]??null);
     if(Object.hasOwn(input.modelInputs.CHARGING??{},'dailySessions')&&!Object.hasOwn(input.modelInputs.CHARGING??{},'dailySessionsPerPile'))add('dailySessions','日均车次','车次/日','amount',input.modelInputs.CHARGING!.dailySessions);
      else{add('dailySessionsPerPile','日均单桩充电次数','次/日/桩','amount',group.averageDailySessionsPerPile??null);const per=values.dailySessionsPerPile??v.dailySessionsPerPile,count=values.count??v.count;v.dailySessions=typeof per==='string'&&Number.isSafeInteger(count)?chargingDailySessions(per,Number(count)):null;}
      add('energyPerSessionKwh','单车平均充电量','kWh/车','amount',group.averageRequestedEnergyKwhPerSession??null);
     v.strategy=defaults.strategy??null;fields.push(choice('strategy','充电策略',[{value:'IMMEDIATE',label:'即时充电'},{value:'LOW_PRICE_FIRST',label:'低价优先'},{value:'PEAK_SHAVING',label:'削峰充电'}]));
     add('auxiliaryEnabled','启用辅助负荷','','bool');add('auxiliaryPowerKw','辅助负荷功率','kW');
     for(const key of ['weekdayDemandWeights','weekendDemandWeights','weekdayAvailability','weekendAvailability'] as const){v[key]=group[key]??null;for(let h=0;h<24;h++)add(key+'.'+h,({'weekdayDemandWeights':'工作日需求权重','weekendDemandWeights':'周末需求权重','weekdayAvailability':'工作日可充电系数','weekendAvailability':'周末可充电系数'} as const)[key]+' '+h+'时','','ratio',Array.isArray(group[key])?group[key][h]??null:null);}
    }else{
     const p=productField('productId','柴油发电机组','DIESEL'),sceneKey=selected?sceneDraft(selected).baseSceneId:'',group=(defaults.sceneProfiles as Record<string,Record<string,unknown>>|undefined)?.[sceneKey]??{},ep=p?(defaults.equipmentProfiles as Record<string,Record<string,unknown>>|undefined)?.[p.productId]:null,exact=ep?.configurationVersion===p?.configurationVersion?ep:null;
     add('count','机组台数','台','integer',1);const power=p?dieselPresetPower(p,'PRP',exact):{ratedPowerKw:null,powerBasis:'PRP'};v.powerBasis=power.powerBasis;fields.push(choice('powerBasis','额定功率口径',[{value:'PRP',label:'常用功率'},{value:'COP',label:'持续功率'},{value:'ESP',label:'备用功率'},{value:'EXPLICIT',label:'本次明确输入'}]));
     add('ratedPowerKw','单台额定功率','kW','amount',power.ratedPowerKw);
     v.strategy=defaults.strategy??null;fields.push(choice('strategy','运行策略',[{value:'EMERGENCY_BACKUP',label:'应急备用'},{value:'PEAK_SHAVING',label:'削峰运行'}]));
     for(const [key,label,unit] of dieselOperatingFields)add(key,label,unit,key==='initialOnlineUnits'?'integer':['minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio'].includes(key)?'ratio':'amount',key==='initialOnlineUnits'?group[key]??null:exact?.[key]??null);
     add('criticalLoadRatio','关键负荷比例','','ratio',group.criticalLoadRatio??null);add('peakShavingLimitKw','削峰进口功率上限','kW','amount',group.peakShavingLimitKw??null);
     add('noOutage','无停电假设（可修改）','','bool',typeof group.noOutageAssumption==='boolean'?group.noOutageAssumption:null);
     add('outageRanges','停电区间（每行：开始,结束；整点）','','text',null);
    }
    if(model==='PV'||model==='WIND'){v.consumptionMode=c.projectType==='UTILITY_SCALE'?'FULL_EXPORT':'ONSITE';fields.push(choice('consumptionMode','消纳方式',[{value:'ONSITE',label:'就地消纳+余电上网'},{value:'ONSITE_CURTAIL',label:'就地消纳+余电弃电'},{value:'FULL_EXPORT',label:'全额上网'}]));}
    if(c.projectType==='RESIDENTIAL'){v.householdVoltageV=defaults.householdVoltageV??null;fields.push(choice('householdVoltageV','户用电压等级',[{value:'110',label:'110V'},{value:'220',label:'220V'},{value:'380',label:'380V'}]));}
    const refs:Record<string,unknown>={},rf:CouplingParameterField[]=[];
    for(const [key,label] of [['cashTurnoverDays','现金周转天数'],['receivableTurnoverDays','应收账款周转天数'],['inventoryTurnoverDays','存货周转天数'],['payableTurnoverDays','应付账款周转天数'],['workingCapitalDaysPerYear','营运资本年日数基准']] as const){refs[key]=current.profile?coupledParameters(current.profile)[key]:null;rf.push(physicalField(key,label,'天'));}
    for(const [key,label] of [['cashCny','年现金支出基数'],['receivableCny','年应收账款基数'],['inventoryCny','年存货成本基数'],['payableCny','年应付账款基数']] as const){refs[key]=null;rf.push(physicalField(key,label,'元'));}
    if(model==='PV'||model==='WIND'){
     const own=mechanism?selectEffectiveMechanism(mechanism,model,c.projectType,c.businessMonth,{regionPath:chain}).record:null;
     const fallback=model==='WIND'&&own?.data.mechanismPriceCnyPerKwh==null&&mechanism?selectEffectiveMechanism(mechanism,'PV',c.projectType,c.businessMonth,{regionPath:chain}).record:null;
     refs.mechanismPriceCnyPerKwh=own?.data.mechanismPriceCnyPerKwh??fallback?.data.mechanismPriceCnyPerKwh??null;refs.eligibleRatio=own?.data.eligibleRatio??null;refs.executionYears=own?.data.executionYears??null;
     const latest=market?.records.filter(r=>r.data.referenceKind==='EXPORT_POWER'&&r.data.regionObjectId===c.provinceObjectId&&r.data.modelCode===model&&r.data.referenceMonth<=previousCompleteMonth(c.businessMonth)).map(r=>r.data.referenceMonth).sort().at(-1);
     refs.exportFlatCnyPerKwh=latest?selectEsgMarketReference(market,'EXPORT_POWER',latest,c.provinceObjectId,model).record?.data.price??null:null;
     refs.renewableStoragePriceCnyPerKwh=refs.exportFlatCnyPerKwh;rf.push(physicalField('renewableStoragePriceCnyPerKwh','新能源供储能电价','元/kWh','signed'));
     rf.push(physicalField('mechanismPriceCnyPerKwh','机制电价','元/kWh','signed'),physicalField('eligibleRatio','机制上网比例','','ratio'),physicalField('executionYears','机制执行年限','年','integer'),physicalField('exportFlatCnyPerKwh','新能源上网交易均价','元/kWh','signed'));
     const factor=latestCarbonRecord(carbon,c.businessMonth).record,price=factor?.data.priceSourceMode==='NATIONAL_CEA_MONTHLY'?latestCarbonPrice(market,c.businessMonth).record?.data.price??null:factor?.data.priceCnyPerTonne??null;
     const profile=data.economicProfiles[model]!,car=(profile.carbon??{}) as Record<string,unknown>;
     if(car.sourceMode==='PROVINCE')profile.carbon={...car,emissionFactorKgCo2PerKwh:factor?.data.emissionFactorKgCo2PerKwh??null,priceCnyPerTonne:price};
    }
    if(model==='STORAGE'&&c.projectType==='COMMERCIAL_INDUSTRIAL'){refs.peakServicePriceCnyPerKwh=storage?.record?.data.peakServicePriceCnyPerKwh??null;rf.push(physicalField('peakServicePriceCnyPerKwh','需求侧响应单价','元/kWh'));}
    if(model==='STORAGE'&&c.projectType==='UTILITY_SCALE'){
     const names:Record<string,[string,string]>={capacityPriceCnyPerKwYear:['容量基准','元/kW·年'],peakReferenceDurationHours:['净负荷高峰基准时长','h'],leasePriceCnyPerKwhYear:['容量租赁参考单价','元/kWh·年'],peakServicePriceCnyPerKwh:['调峰服务价','元/kWh'],frequencyMileagePriceCnyPerKw:['调频里程价','元/kW']};
     for(const key of storageNumericFields){refs[key]=storage?.record?.data[key]??null;rf.push(physicalField(key,names[key]![0],names[key]![1]));}
     const options:Record<string,{value:string;label:string}[]>={frequencyPerformanceMode:[{value:'NONE',label:'不另计性能系数'},{value:'SEPARATE',label:'另乘性能系数'},{value:'INCLUDED_IN_PRICE',label:'单价已含性能系数'}],leasedCapacityPaymentRule:[{value:'ELIGIBLE',label:'出租部分可计容量收益'},{value:'INELIGIBLE',label:'出租部分不计容量收益'}],peakServiceResourceRule:[{value:'DEDICATED',label:'使用专用资源'}],frequencyServiceResourceRule:[{value:'DEDICATED',label:'使用专用资源'}],peakServiceStackingRule:[{value:'ALLOWED',label:'允许纳入'},{value:'NOT_ALLOWED',label:'不允许纳入'}],frequencyServiceStackingRule:[{value:'ALLOWED',label:'允许纳入'},{value:'NOT_ALLOWED',label:'不允许纳入'}]};
     const labels={frequencyPerformanceMode:'调频性能计价',leasedCapacityPaymentRule:'出租部分容量收益规则',peakServiceResourceRule:'调峰资源规则',frequencyServiceResourceRule:'调频资源规则',peakServiceStackingRule:'调峰叠加规则',frequencyServiceStackingRule:'调频叠加规则'};
     for(const key of storageRuleFields){refs[key]=storage?.record?.data[key]??null;rf.push(choice(key,labels[key],options[key]!));}
     for(const [key,label] of [['ownCapacityPaymentPowerKw','自营容量计费功率'],['leasedCapacityPaymentPowerKw','出租部分容量计费功率']] as const){refs[key]=null;rf.push(physicalField(key,label,'kW'));}
     refs.leasedEligibility=null;rf.push(choice('leasedEligibility','项目明确出租容量收益资格',options.leasedCapacityPaymentRule!));
     for(const [key,label] of [['lease','容量租赁'],['peak','调峰服务'],['frequency','调频服务']] as const){
      refs[key+'Enabled']=false;rf.push(physicalField(key+'Enabled','启用'+label,'','bool'));
      for(const [suffix,name,unit,kind] of [['EnergyKwh','占用电量','kWh','amount'],['PowerKw','占用功率','kW','amount'],['FromYear','起始运行年','年','integer'],['ToYearExclusive','截止运行年（不含）','年','integer'],['Price','单价',key==='lease'?'元/kWh·年':key==='peak'?'元/kWh':'元/kW','amount']] as const){refs[key+suffix]=null;rf.push(physicalField(key+suffix,label+name,unit,kind));}
      if(key!=='lease'){refs[key+'Quantity']=null;refs[key+'Include']=false;refs[key+'Performance']=null;rf.push(physicalField(key+'Quantity',label+(key==='peak'?'年度服务电量':'年度里程量'),key==='peak'?'kWh':'kW'),physicalField(key+'Include',label+'明确计入收益','','bool'),physicalField(key+'Performance',label+'性能系数'));}
     }
    }
    data.modelInputs[model]=v;data.physicalFields[model]=fields;data.references[model]=refs;data.referenceFields[model]=rf;data.physicalReferenceKeys[model]=model==='STORAGE'?['lease','peak','frequency'].flatMap(key=>['Enabled','EnergyKwh','PowerKw','FromYear','ToYearExclusive'].map(suffix=>key+suffix)):[];
   }
   if(input.models.includes('PV')&&data.modelInputs.PV?.tiltDeg==null){try{const resource=await readCouplingResourceDisplay({...input,modelInputs:{...input.modelInputs,PV:{...data.modelInputs.PV,...input.modelInputs.PV}}},current,s);data.modelInputs.PV!.tiltDeg=resource.tiltDeg;}catch{/* An unavailable published source remains missing. */}}
   const load=loadForCoupling(input.load,data.load);
   if(input.models.includes('PV')&&load&&c.transformerCapacityKva!==null&&c.gridImportLimitKw!==null){
    try{const tiers=await duringProjectPhase(begin,'RECOMMEND_CAPACITY',()=>timedPreparation('capacity-tiers',()=>prepareCouplingPvCapacity({...input,load},current,s,{...data.modelInputs.PV,...input.modelInputs.PV})));
     if(tiers){data.pvTierMissingRadiationHours=tiers.missingRadiationHours;const pv=data.modelInputs.PV!;pv.capacityTier=tiers.selected?.kind??input.modelInputs.PV?.capacityTier??null;pv.capacityKw=tiers.selected?.installedCapacityKw??null;
      data.physicalFields.PV!.find(f=>f.key==='capacityTier')!.options=tiers.options;
      if(!tiers.selected)data.inputIssues=[{model:'PV',field:'capacityTier',reason:'INVALID'}];}
    }catch(error){data.inputIssues=error instanceof CouplingInputError?[...error.issues]:[{model:'PV',field:'capacityTier',reason:'SOURCE'}];}
   }
   if(input.models.includes('WIND')&&load){
    try{const tiers=await duringProjectPhase(begin,'RECOMMEND_CAPACITY',()=>timedPreparation('wind-capacity-tiers',()=>prepareCouplingWindCapacity({...input,load},s,{...data.modelInputs.WIND,...input.modelInputs.WIND})));
     if(tiers){data.physicalFields.WIND!.find(f=>f.key==='capacityTier')!.options=tiers.options;if(input.modelInputs.WIND?.capacityKw==null&&tiers.selected){data.modelInputs.WIND!.capacityTier=tiers.selected.kind;data.modelInputs.WIND!.capacityKw=tiers.selected.capacityKw;}}
    }catch{/* Recommendation failure does not invalidate explicitly entered capacity. */}
   }
   if(input.models.includes('STORAGE')&&load&&c.gridImportLimitKw!==null){
    try{const tiers=await duringProjectPhase(begin,'RECOMMEND_CAPACITY',()=>timedPreparation('storage-capacity-tiers',()=>prepareCouplingStorageCapacity({...input,load},data,s,{...data.modelInputs.STORAGE,...input.modelInputs.STORAGE})));
     if(tiers){data.physicalFields.STORAGE!.find(f=>f.key==='capacityTier')!.options=tiers.options;if(input.modelInputs.STORAGE?.capacityKwh==null&&tiers.selected){data.modelInputs.STORAGE!.capacityTier=String(tiers.selected.tierIndex);data.modelInputs.STORAGE!.capacityKwh=tiers.selected.capacityKwh;}}
    }catch{/* A missing recommendation never invalidates a manually supplied capacity. */}
   }

   if(data.modelInputs.PV){const values={...data.modelInputs.PV,...input.modelInputs.PV},inverter=couplingSelectedProduct(s,'PV',values,'inverterId','PV_INVERTER');data.modelInputs.PV.inverterQuantity=roundedInverterQuantity(data.modelInputs.PV.capacityKw??values.capacityKw,inverter?.draft.parameters.kind==='PV_INVERTER'?inverter.draft.parameters.ratedPowerKw:null);}
   const derived=billDerivations.get(initial);if(derived)billDerivations.set(data,derived);
   const modelRead=modelReads.get(baseSource);if(modelRead)modelReads.set(s,modelRead);sources.set(data,s);data.readyToRun=!!current.profile&&!!c.provinceObjectId&&input.models.length>0;
   return data;
  },
  async assemble(input,prepared,current,begin){const source=sources.get(prepared);if(!source||source.countryCode!==input.common.countryCode||source.projectType!==input.common.projectType||source.businessMonth!==input.common.businessMonth)throw Error('COUPLING_SOURCE_CHANGED');let memo=assemblyMemos.get(prepared);if(!memo){memo={};assemblyMemos.set(prepared,memo);}let financial=input.financial??current.financial;if(financial&&config.financial?.rebind)financial=await config.financial.rebind(financial);if(config.financial&&!financial&&!source.restored)throw Error('FINANCIAL_CAPABILITY_REQUIRED');const adopted=financial?{...input,economicProfiles:Object.fromEntries(Object.entries(input.economicProfiles).map(([m,p])=>[m,materializeFinancialProfile(p!,financial)]))}:input;const out=await assembleCouplingWorkspace(adopted,prepared,current,source,memo,begin);return {...out,financeOptions:{...out.financeOptions,...(financial?{financial}:{})}};},
  async previewLoad(input,policy,prepared){const port=config.readers(input.common.countryCode).load;if(!port||!policy)throw Error('COUPLING_SOURCE_REQUIRED');const source=prepared?sources.get(prepared):null,valuation=source?await readCouplingValuation(input,prepared!,source,'HISTORY'):null;const classification=input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,pvClassificationAxis(couplingPeriods(input.common.businessMonth).history)):valuation?.billClassification??(valuation?.kind==='TARIFF'?valuation.classification:null);return previewCouplingLoad(input,policy,port,classification);}
 };
}
export async function readCouplingProductionStatistics(
  {common,bill,load}: import('./projectLibrary').ProjectLibrarySources,
  port: LoadConfigurationPort | null | undefined, projectId?: string,
) {
 if(!load||!port?.statistics)return null;
 const target=couplingPeriods(common.businessMonth).history;
 const policy=bill.loadPolicy?await resolveCouplingLoadPolicy(common,bill.loadPolicy,port):null;
 const result=await port.statistics({
  ...(projectId?{projectId}:{}),billTotals:Object.fromEntries(bill.months.map(row=>[row.month,row.totalKwh])),
  current:policy,countryCode:common.countryCode,historyWindowStart:target.start,historyWindowEndExclusive:target.endExclusive,
  statistics:{timestamps:load.timestamps,loadKw:load.series.load_kw??[]},
 });
 if(result.methodVersion!=='SCHEDULE_DAY_STATISTICS_V1'||result.historyWindowStart!==target.start||result.historyWindowEndExclusive!==target.endExclusive||result.months.length!==12)throw Error('LOAD_RESPONSE_INVALID');
 return result;
}

/** Keep the selected policy and its business-window calendars together in the project snapshot. */
async function resolveCouplingLoadPolicy(common:Pick<CouplingWorkspaceInput['common'],'countryCode'|'businessMonth'>,policy:CurrentLoadPolicy,port:LoadConfigurationPort):Promise<CurrentLoadPolicy>{
 const raw=copyFormal(policy),target=couplingPeriods(common.businessMonth).history;
 if(raw.countryCode!==common.countryCode||raw.status!=='PUBLISHED')throw Error('COUPLING_SOURCE_MISMATCH');
 const load=new LoadConfigurations(port);load.country=common.countryCode;load.current=raw;
 try{
  const years=[Number(target.start.slice(0,4)),Number(target.endExclusive.slice(0,4))-(target.endExclusive.endsWith('-01-01')?1:0)];
  for(const year of new Set(years))await load.ensureCalendar(year);
  if(load.error||!load.current)throw Error('COUPLING_LOAD_SOURCE_REQUIRED');
  return copyFormal(load.current);
 }finally{load.close();}
}
async function previewCouplingLoad(input:CouplingWorkspaceInput,policy:CurrentLoadPolicy,port:LoadConfigurationPort,classification:import('./pvGenerationClassification').PvBandClassification|null=null,measured:HourlyImport|null=null):Promise<HourlyImport>{
 const target=couplingPeriods(input.common.businessMonth).history,c=input.common,current=await resolveCouplingLoadPolicy(c,policy,port);
 const axis=pvClassificationAxis(target);
 const monthly=c.energyInputMode==='MONTHLY_ENERGY'?c.monthlyEnergyKwh:input.bill.months.map(r=>r.totalKwh);
 const monthNames=[...new Set(axis.map(t=>t.slice(0,7)))];
 const base={countryCode:c.countryCode,current:copyFormal(current),year:Number(target.start.slice(0,4)),historyWindowStart:target.start,historyWindowEndExclusive:target.endExclusive};
 const sample=billSimulationInput(input.bill);
 const usableClassification=classification?.sourceReferences.length&&classification.minuteCounts.every(row=>row.reduce((sum,n)=>sum+n,0)===60)?classification:null;
 if(measured){
  if(measured.timestamps.length!==8760||axis.some((time,i)=>time!==measured.timestamps[i]))throw Error('COUPLING_HISTORY_PERIOD_INVALID');
  const observedLoadKw=measured.series.load_kw!;
  const {monthlyTargets}=billEnteredEnergy(input.bill);
  // A known annual total or a ticket can set the simulation scale. Otherwise
  // extrapolate the best-covered measured month without changing any measured hour.
  const monthCoverage=monthNames.map(month=>{
   const indexes=axis.flatMap((time,i)=>time.startsWith(month)?[i]:[]);
   const values=indexes.flatMap(i=>observedLoadKw[i]!=null?[observedLoadKw[i]!]:[]);
   const total=values.reduce((n,v)=>n.add(v),Exact.of('0'));
   return {month,coverage:values.length/indexes.length,energy:values.length?total.mul(String(indexes.length)).div(String(values.length)).text(9):'0'};
  });
  const reference=monthCoverage.filter(row=>Exact.of(row.energy).compare('0')>0).sort((a,b)=>b.coverage-a.coverage)[0];
  const annual=c.energyInputMode==='ANNUAL_ENERGY'?c.annualEnergyKwh:null;
  const anchor=sample??(reference?{billingMonth:reference.month,energy:reference.energy}:null);
  const fixed=Object.fromEntries(Object.entries(monthlyTargets).filter(([month])=>monthCoverage.find(row=>row.month===month)?.coverage===0));
  const reserved=Object.values(fixed).reduce((sum,v)=>sum.add(v),Exact.of('0'));
  const useAnnual=annual!==null&&Exact.of(annual).compare(reserved)>0;
  if(!useAnnual&&!anchor){
   if(!observedLoadKw.some(value=>value!==null))throw Error('COUPLING_LOAD_BILL_SOURCE_REQUIRED');
   return completeMeterLoad(measured,{origin:'GENERATED',timestamps:axis,series:{load_kw:axis.map(()=>'0')},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760},undefined,monthlyTargets);
  }
  const request=useAnnual?{inputMode:'ANNUAL_ENERGY' as const,energy:annual,billingMonth:null}
   :{inputMode:'MONTHLY_ENERGY' as const,energy:anchor!.energy,billingMonth:anchor!.billingMonth};
  const preview=await port.preview({...base,...request,observedLoadKw,...(Object.keys(fixed).length?{enteredEnergy:{monthlyTargets:fixed,bandTargets:{}}}:{})});
  if(preview.algorithmVersion!=='5.0.0'||preview.hours.length!==8760||preview.hours.some((r,i)=>r[0]!==axis[i]))throw Error('COUPLING_LOAD_INPUT_INVALID');
  return completeMeterLoad(measured,{origin:'GENERATED',timestamps:axis,series:{load_kw:preview.hours.map(h=>h[1])},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760},useAnnual?annual:undefined,monthlyTargets);
 }
 let preview;
 if(sample){
  const {monthlyTargets,bandTargets,...request}=sample;
  const applicableBands=usableClassification?bandTargets:{};
  preview=await port.preview({...base,...request,enteredEnergy:{monthlyTargets,bandTargets:applicableBands,...(usableClassification?{classification:copyFormal(usableClassification)}:{})}});
  const months=new Set([...Object.keys(monthlyTargets),...Object.keys(bandTargets)]);
  for(const month of months){
   const rows=preview.hours.filter(r=>r[0].startsWith(month)),total=monthlyTargets[month];
   if(!rows.length||total!==undefined&&rows.reduce((n,r)=>n.add(r[1]),Exact.of('0')).compare(total)!==0)throw Error('COUPLING_LOAD_BILL_MISMATCH');
   for(const [band,amount] of Object.entries(applicableBands[month]??{})){
    if(rows.reduce((n,r)=>n.add(r[5][band]??'0'),Exact.of('0')).compare(amount)!==0)throw Error('COUPLING_LOAD_BILL_MISMATCH');
   }
  }
 }else if(input.bill.userEnergyEntered){
  const energy=billAnnualTotal(input.bill);if(energy===null)throw Error('COUPLING_LOAD_BILL_SOURCE_REQUIRED');
  const {monthlyTargets,bandTargets}=billEnteredEnergy(input.bill);
  preview=await port.preview({...base,inputMode:'ANNUAL_ENERGY',energy,billingMonth:null,enteredEnergy:{monthlyTargets,bandTargets:usableClassification?bandTargets:{},...(usableClassification?{classification:copyFormal(usableClassification)}:{})}});
  // Independently close both axes against the very same returned band facts.
  for(const month of input.bill.months){const rows=preview.hours.filter(r=>r[0].startsWith(month.month));if(!rows.length||Exact.of(rows.reduce((n,r)=>n.add(r[1]),Exact.of('0')).text()).sub(monthlyTargets[month.month]!).compare('0')!==0)throw Error('COUPLING_LOAD_BILL_MISMATCH');
   if(usableClassification)for(const [band,amount] of Object.entries(bandTargets[month.month]??{})){const sum=rows.reduce((n,r)=>n.add(r[5][band]??'0'),Exact.of('0'));if(sum.sub(amount).compare('0')!==0)throw Error('COUPLING_LOAD_BILL_MISMATCH');}}
 }
 else if(c.energyInputMode==='ANNUAL_ENERGY')preview=await port.preview({countryCode:c.countryCode,current:copyFormal(current),year:Number(target.start.slice(0,4)),inputMode:'ANNUAL_ENERGY',energy:c.annualEnergyKwh??'',billingMonth:null,historyWindowStart:target.start,historyWindowEndExclusive:target.endExclusive});
 else if(c.monthlyReferenceEnergyKwh!==undefined)preview=await port.preview({countryCode:c.countryCode,current:copyFormal(current),year:Number(target.start.slice(0,4)),inputMode:'MONTHLY_ENERGY',energy:c.monthlyReferenceEnergyKwh??'',billingMonth:target.start.slice(0,7),historyWindowStart:target.start,historyWindowEndExclusive:target.endExclusive});
 else{const rows=await Promise.all(monthNames.map((month,i)=>port.preview({countryCode:c.countryCode,current:copyFormal(current),year:Number(target.start.slice(0,4)),inputMode:'MONTHLY_ENERGY',energy:monthly[i]??'',billingMonth:month,historyWindowStart:target.start,historyWindowEndExclusive:target.endExclusive})));
  preview={algorithmVersion:'5.0.0',hours:rows.flatMap((r,i)=>r.hours.filter(h=>h[0].startsWith(monthNames[i]!))),monthlyTargets:rows.flatMap((r,i)=>r.monthlyTargets.filter(m=>m.period===monthNames[i]))};}
 if(preview.algorithmVersion!=='5.0.0'||preview.hours.length!==8760||preview.hours.some((r,i)=>r[0]!==axis[i]))throw Error('COUPLING_LOAD_INPUT_INVALID');
 return {origin:'GENERATED',timestamps:axis,series:{load_kw:preview.hours.map(h=>h[1]),...usableClassification&&input.bill.userEnergyEntered?Object.fromEntries(billBands.map(b=>['bill_'+b,preview.hours.map(h=>h[5][b]??'0')])):{}},missingIndexes:{load_kw:[]},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760};
}
/** Request-scoped preparation only. This is not another platform data source. */
export class CouplingCatalog{
 value:CouplingCatalogValue|null=null;busy=false;error='';
 private generation=0;private alive=true;
 private readOwner:{key:string;pending:Promise<CouplingCatalogValue|null>}|null=null;
 constructor(private readonly ports:CouplingCatalogPorts){}
 read(scope:CouplingCatalogScope,refresh=false):Promise<CouplingCatalogValue|null>{
  const models=[...new Set(scope.models)].sort(),key=JSON.stringify([scope.countryCode,scope.projectType,models,scope.contextKey]);
  if(!refresh&&this.readOwner?.key===key)return this.readOwner.pending;
  const ticket=++this.generation;this.value=null;this.busy=true;this.error='';
  const pending=this.prepare({...scope,models},refresh,ticket);
  const owner={key,pending};this.readOwner=owner;
  void pending.finally(()=>{if(this.readOwner===owner&&this.alive)this.busy=false;});
  return pending;
 }
 private async prepare(scope:CouplingCatalogScope,refresh:boolean,ticket:number):Promise<CouplingCatalogValue|null>{
  const categories:PresetCategory[]=this.ports.suites?[]:['COUPLED_SIMULATION_PROFILE'];
  if(scope.models.includes('PV'))categories.push('PV_FORMAL_DEFAULTS');
  if(scope.models.some(m=>m==='PV'||m==='STORAGE'))categories.push('CABLE_LOSS_PROFILE');
  const value:CouplingCatalogValue={countryCode:scope.countryCode,projectType:scope.projectType,profile:null,profileStatus:'UNAVAILABLE',snapshots:{},defaults:{},unavailable:[]};
  const tasks:Promise<void>[]=[];
  if(this.ports.financial)tasks.push((async()=>{try{const r=await timedPreparation('financial-rule',()=>this.ports.financial!.current(scope.countryCode,refresh));value.financial=adoptFinancialRule(r.snapshot,r.runtimeIdentity);}catch{value.unavailable.push('COUPLED_SIMULATION_PROFILE');}})());
  for(const category of categories)tasks.push((async()=>{
   try{
    const target={countryCode:scope.countryCode,projectType:scope.projectType,category};
    if(!this.ports.formal)throw Error();const row=parsePresetSnapshot(await timedPreparation('defaults.'+category,()=>this.ports.formal!.current(target,refresh)),target);
    value.snapshots[category]=row;
    if(category==='COUPLED_SIMULATION_PROFILE'){
     value.profileStatus=row.status==='PUBLISHED'?(row.items.length===1?'PUBLISHED':'AMBIGUOUS'):row.status;
     value.profile=row.status==='PUBLISHED'&&row.items.length===1?row.items[0]!:null;
    }
   }catch{value.unavailable.push(category);}
  })());
  for(const model of scope.models)tasks.push((async()=>{
   const port=this.ports.defaults[model];if(!port)return;
   try{value.defaults[model]=parseSimulationPreviewDefaults(await timedPreparation('defaults.'+model,()=>port.read(refresh)),model);}
   catch{value.defaults[model]=null;value.unavailable.push(model);}
  })());
  await Promise.all(tasks);
  if(this.ports.suites){
   value.sourceDefaults=copyFormal(value.defaults);value.suite=null;
   try{
    const current=await parseCoupledSuiteCurrent(await timedPreparation('suite',()=>this.ports.suites!.current(scope.countryCode,scope.projectType,refresh)),scope);
    value.profileStatus=current.status;value.suite=current.suite;value.profile=current.suite?.profile??null;
    for(const model of scope.models){
     value.defaults[model]=current.suite?resolveCoupledDefaults(current.suite,model):null;
     if(!current.suite||current.suite.payload.models[model].availability!=='AVAILABLE')continue;
     // Original source body is still the original formal admission evidence.
     // Suite differences become explicit inputs; they never forge that body.
     const matches=async(source:SimulationPreviewDefaults|null|undefined)=>{
      if(!source)return false;const scoped=copyFormal(source);
      for(const field of ['economicProfiles','formalProfiles']){
       const profiles=scoped.defaults[field];if(profiles&&typeof profiles==='object')scoped.defaults[field]=Object.hasOwn(profiles,scope.projectType)?{[scope.projectType]:(profiles as Record<string,unknown>)[scope.projectType]}:{};
      }
      return await sha256Data(scoped as unknown as Record<string,unknown>)===current.suite!.payload.models[model].owner.sha256;
     };
     if(!await matches(value.sourceDefaults[model])&&!refresh&&this.ports.defaults[model]){
      value.sourceDefaults[model]=parseSimulationPreviewDefaults(await this.ports.defaults[model]!.read(true),model);
     }
     if(!await matches(value.sourceDefaults[model]))throw Error('COUPLING_SOURCE_CHANGED');
    }
   }catch{
    value.profileStatus='UNAVAILABLE';value.profile=null;value.suite=null;
    for(const model of scope.models)value.defaults[model]=null;
    if(!value.unavailable.includes('COUPLED_SIMULATION_PROFILE'))value.unavailable.push('COUPLED_SIMULATION_PROFILE');
   }
  }
  if(!this.alive||ticket!==this.generation)return null;
  this.value=copyFormal(value);this.error=value.unavailable.length?'部分资料还没有读取到，请检查网络并更新数据。':'';
  return copyFormal(value);
 }
 invalidate(){this.generation++;this.value=null;this.readOwner=null;this.busy=false;this.error='';}
 dispose(){this.alive=false;this.invalidate();}
}
