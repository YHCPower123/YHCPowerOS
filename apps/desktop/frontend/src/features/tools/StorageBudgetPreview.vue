<script setup lang="ts">
import {computed,onBeforeUnmount,reactive,ref,shallowRef,watch} from 'vue';
import type {SceneWorkflow} from '../../application/sceneWorkflow';
import {sceneDraft,type SceneConfiguration,type SceneQuery} from '../../application/sceneLibrary';
import type {ProductPort} from '../../application/productWorkflow';
import type {ProductRecord} from '../../application/productCatalog';
import {LoadConfigurations,rollingLoadWindow,type LoadConfigurationPort} from '../../application/loadConfigurations';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../application/energyUnit';
import {percentToRatio,ratioToPercent} from './previewUnits';
import {parseSimulationPreviewDefaults,type SimulationPreviewDefaults,type SimulationPreviewDefaultsPort} from '../../application/simulationPreviewDefaults';
import type {CatalogContentScope} from '../../application/catalogTypes';
import {validateBusinessRecord} from '../../application/catalogBusiness';
import type {CatalogQueryWorkflow,GeoNavigationRegion} from '../../application/catalogQueryWorkflow';
import type {SpotPricePort,SpotContext} from '../../application/spotPriceLibrary';
import {StorageThresholdWorkflow,storageThresholdReferenceFromLatest,parseStorageThresholdValue,quantizeStorageThresholdAmount4,type StorageThresholdContext,type StorageThresholdValue} from '../../application/sceneSizingWorkflow';
import type {StorageThresholdSettingsPort} from '../../infrastructure/storageThresholdSettingsBridge';
import {assembleSceneStorageEstimateParameters,previewSceneStorageEstimate,selectSceneStorageEstimateTariffs,futureScenePeriod,
 type SceneStorageEstimateSelection,type SceneStorageEstimatePhysics,type SceneStorageSourceSelection} from '../../application/scenePreviewWorkflow';
import type {ScenePreviewPort,SceneStorageEstimateResult} from '../../infrastructure/scenePreviewBridge';

const props=defineProps<{countryCode:string;businessMonth:string;workingContextKey:string;catalogRevision?:number|undefined;
 sceneWorkflow:SceneWorkflow|null;productPort:ProductPort|null;loadPort:LoadConfigurationPort|null;
 catalogWorkflow:CatalogQueryWorkflow|null;catalogScope:CatalogContentScope|null;spotPort:SpotPricePort|null;
 professionalPort:ScenePreviewPort|null;thresholdPortFactory:((context:StorageThresholdContext)=>StorageThresholdSettingsPort)|null;defaultPort?:SimulationPreviewDefaultsPort|null;projectThreshold?:StorageThresholdValue|null}>();
const modelDefaults=shallowRef<SimulationPreviewDefaults|null>(null);const defaultTouched=new Set<string>();let modelEpoch=0,thresholdPersonal=false;
const emit=defineEmits<{countryChange:[country:string]}>();
const source=ref<SceneQuery['source']>('PLATFORM'),primaryClass=ref<NonNullable<SceneQuery['primaryClass']>>('工商业');
const scenes=shallowRef<SceneConfiguration[]>([]),sceneId=ref(''),products=shallowRef<ProductRecord[]>([]),productId=ref('');
const sceneBusy=ref(false),sceneError=ref('');let sceneEpoch=0,productEpoch=0,sceneBinding='',preferredProduct='';
const productKey=(row:ProductRecord)=>JSON.stringify([row.ownership,row.ownerUserId??null,row.productId]);
const selectedProduct=computed(()=>products.value.find(row=>productKey(row)===productId.value)??null);
const facts=computed(()=>selectedProduct.value?.draft.parameters.kind==='STORAGE'?selectedProduct.value.draft.parameters:null);
const regions=shallowRef<readonly GeoNavigationRegion[]>([]),province=ref(''),city=ref(''),county=ref(''),locationError=ref('');let locationEpoch=0;
const provinces=computed(()=>regions.value.filter(row=>row.level==='PROVINCE'));
const cities=computed(()=>regions.value.filter(row=>row.parentRegionObjectId===province.value&&row.level==='CITY'));
const counties=computed(()=>regions.value.filter(row=>row.parentRegionObjectId===(city.value||province.value)&&['COUNTY','DISTRICT'].includes(row.level)));
const dimensions=reactive({userCategory:'工商业用电',userType:'常规代理购电',billingMode:'两部制',voltageLevel:'1-10千伏',priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:true});
const classLabels=[['userCategory','用电分类'],['userType','用户类型'],['billingMode','计价方式'],['voltageLevel','电压等级']] as const;
type ClassKey=typeof classLabels[number][0];
type PriceClass=Record<ClassKey,string>;
const classRows=shallowRef<PriceClass[]>([]),classNotice=ref('');let classEpoch=0;
const classificationFields=computed(()=>classLabels.map(([key,label],index)=>({key,label,choices:[...new Set(classRows.value.filter(row=>classLabels.slice(0,index).every(([prior])=>!dimensions[prior]||row[prior]===dimensions[prior])).map(row=>row[key]))].map(value=>[value,value] as const)})));
function reconcileClasses(){for(const field of classificationFields.value)if(dimensions[field.key]&&!field.choices.some(([value])=>value===dimensions[field.key]))dimensions[field.key]='';}
function chooseClass(key:ClassKey,value:string){dimensions[key]=value;reconcileClasses();}
const loadWorkflow=shallowRef<LoadConfigurations|null>(null),energy=ref(''),energyUnit=ref<EnergyUnit>(readEnergyUnit()),loadError=ref('');let loadEpoch=0;
const loadWindow=computed(()=>rollingLoadWindow(new Date(Number(props.businessMonth.slice(0,4)),Number(props.businessMonth.slice(5))-1,1)));
const sourcePeriod=computed(()=>({start:loadWindow.value.historyWindowStart,endExclusive:loadWindow.value.historyWindowEndExclusive}));
const period=computed(()=>futureScenePeriod(props.businessMonth));
const loadChoices=computed(()=>[...(loadWorkflow.value?.platform??[]).map(row=>({key:'PLATFORM:'+row.policyId,id:row.policyId,name:row.name,source:'PLATFORM' as const})),
 ...(loadWorkflow.value?.personal??[]).map(row=>({key:'PERSONAL:'+row.id,id:row.id,name:row.name,source:'PERSONAL' as const}))]);
const loadChoice=computed(()=>loadWorkflow.value?.selectedId?loadWorkflow.value.source+':'+loadWorkflow.value.selectedId:'');
const transformerCapacity=ref(''),safetyRatio=ref(''),reserve=ref('50');
// Preview presets from the approved budget package; never manufacturer facts.
const physics=reactive<SceneStorageEstimatePhysics>({minSoc:'0',maxSoc:'100',initialSoc:'0',soh:'100',chargeEfficiency:'95',dischargeEfficiency:'95'});
const physicsFields=[['minSoc','最低SOC'],['maxSoc','最高SOC'],['initialSoc','初始SOC'],['soh','SOH'],['chargeEfficiency','充电效率'],['dischargeEfficiency','放电效率']] as const;
const overrides=reactive({ratedEnergyKwh:'',ratedChargePowerKw:'',ratedDischargePowerKw:''});
type EquipmentKey=keyof typeof overrides;
const equipmentEdited=reactive({ratedEnergyKwh:false,ratedChargePowerKw:false,ratedDischargePowerKw:false});let equipmentBinding='';
function pcsPreset(key:EquipmentKey){return !equipmentEdited[key]&&key!=='ratedEnergyKwh'&&facts.value?.[key]==null&&facts.value?.pcsRatedPowerKw!=null;}
function defaultEquipment(key:EquipmentKey){return facts.value?.[key]??(key!=='ratedEnergyKwh'?facts.value?.pcsRatedPowerKw:null)??'';}
function equipmentValue(key:EquipmentKey){return equipmentEdited[key]?overrides[key]:defaultEquipment(key);}
function equipmentOverride(key:EquipmentKey){return equipmentEdited[key]?overrides[key]:pcsPreset(key)?defaultEquipment(key):null;}
function editEquipment(key:EquipmentKey,value:string){defaultTouched.add('equipmentOverrides.'+key);equipmentEdited[key]=true;overrides[key]=value;}
function applyEquipmentDefaults(){
 const values=modelDefaults.value?.defaults.equipmentOverrides as Record<EquipmentKey,{mode:string;value?:string|null}>|null|undefined;
 for(const key of Object.keys(overrides) as EquipmentKey[]){if(defaultTouched.has('equipmentOverrides.'+key))continue;const value=values?.[key];equipmentEdited[key]=value?.mode==='PREVIEW_OVERRIDE';overrides[key]=value?.value??'';}
}
function resetEquipment(){for(const key of Object.keys(overrides) as EquipmentKey[]){overrides[key]='';equipmentEdited[key]=false;defaultTouched.delete('equipmentOverrides.'+key);}equipmentBinding='';applyEquipmentDefaults();}
watch(()=>[props.countryCode,props.workingContextKey] as const,resetEquipment,{flush:'sync'});
watch(selectedProduct,record=>{if(!record)return;const binding=JSON.stringify([productKey(record),record.configurationVersion]);if(equipmentBinding&&equipmentBinding!==binding)resetEquipment();equipmentBinding=binding;},{flush:'sync'});
const overrideFields=[['ratedEnergyKwh','单台容量','kWh'],['ratedChargePowerKw','单台充电功率','kW'],['ratedDischargePowerKw','单台放电功率','kW']] as const;
const priceKind=ref<'TARIFF'|'SPOT'>('TARIFF'),nodes=shallowRef<{nodeId:string;regionObjectId:string;displayName:string;releaseIds:Record<string,string>}[]>([]),nodeId=ref(''),priceError=ref('');let nodesEpoch=0;
const realtimeScope=computed<CatalogContentScope|null>(()=>{const scope=props.catalogScope;
 return scope&&scope.countryCode===props.countryCode?{...scope,featureCodes:['REALTIME_TARIFF']}:null;});
const spread=ref(''),spreadPercent=ref(''),thresholdNotice=ref('');let thresholdEpoch=0,thresholdKey='';let thresholdWorkflow:StorageThresholdWorkflow|null=null;
const defaultRefreshBusy=ref(false),defaultRefreshNotice=ref('');
let thresholdAction:'INITIAL'|'RATIO'|'AMOUNT'='INITIAL',ratioEdited=false,thresholdResolvedKey='';
let thresholdLocationKey='',amountEdited=false;
let amountReference:{peakPrice:string;valleyPrice:string}|null=null;
const thresholdScale=10n**24n;
function thresholdNumber(value:string,signed=false):bigint{
 if(value.length>160||!(signed?/^-?\d+(?:\.\d{1,24})?$/:/^\d+(?:\.\d{1,24})?$/).test(value))throw Error('INVALID');
 const negative=value.startsWith('-'),[whole,tail='']=(negative?value.slice(1):value).split('.');return (BigInt(whole!)*thresholdScale+BigInt(tail.padEnd(24,'0')))*(negative?-1n:1n);
}
function thresholdText(value:bigint,places=24){const unit=10n**BigInt(places),tail=(value%unit).toString().padStart(places,'0').replace(/0+$/,'');return (value/unit).toString()+(tail?'.'+tail:'');}
function positiveDifference():bigint|null{try{if(!amountReference)return null;const value=thresholdNumber(amountReference.peakPrice,true)-thresholdNumber(amountReference.valleyPrice,true);return value>0n?value:null;}catch{return null;}}
function updateAmountPercent(){
 if(thresholdAction!=='AMOUNT'||ratioEdited&&spreadPercent.value==='')return;
 try{const difference=positiveDifference();spreadPercent.value=difference===null?'':thresholdText((thresholdNumber(spread.value)*10000n+difference/2n)/difference,2);}catch{spreadPercent.value='';}
}
function canStep(value:string,direction:number,amount=false){try{return thresholdNumber(value)+BigInt(direction)*(amount?thresholdScale/100n:thresholdScale)>=0n;}catch{return false;}}
function stepAmount(direction:number){if(!canStep(spread.value,direction,true)||!commitSpread())return;changeSpread(thresholdText(thresholdNumber(spread.value)+BigInt(direction)*thresholdScale/100n));commitSpread();}
function stepPercent(direction:number){if(positiveDifference()===null||!canStep(spreadPercent.value,direction))return;changePercent(thresholdText(thresholdNumber(spreadPercent.value)+BigInt(direction)*thresholdScale));}
const result=shallowRef<SceneStorageEstimateResult|null>(null),busy=ref(false),error=ref('');let previewEpoch=0;
// Temporary LOCAL acceptance build only; ordinary builds expose no engineering details.
const diagnosticsEnabled=import.meta.env.VITE_STORAGE_DIAGNOSTIC==='1';
const diagnosticStages={PRICE_SELECTION:'选择电价引用',INPUT_ASSEMBLY:'组装价格与未来测算输入',LOCAL_EXECUTION:'计算'} as const;
type DiagnosticStage=keyof typeof diagnosticStages;
const diagnostic=shallowRef<{stage:DiagnosticStage;code:string}|null>(null);
const diagnosticCodes=new Set([
 'CATALOG_QUERY_RESPONSE_MISMATCH','CATALOG_QUERY_RECORD_MISMATCH','CATALOG_QUERY_STALE_RESPONSE',
 'SCENE_PREVIEW_STORAGE_PRICE_REQUIRED','SCENE_PREVIEW_TARIFF_SELECTION_INVALID','SCENE_PREVIEW_TARIFF_CATALOG_CHANGED',
 'SCENE_PREVIEW_TIME_AXIS_MISMATCH','SCENE_PREVIEW_PERIOD_INVALID','SCENE_PREVIEW_STORAGE_INPUT_INVALID',
 'SCENE_PREVIEW_STORAGE_EQUIPMENT_REQUIRED','SCENE_PREVIEW_INPUT_INVALID','SCENE_PREVIEW_RESPONSE_INVALID',
 'STORAGE_ESTIMATE_INPUT_INVALID','STORAGE_ESTIMATE_RESPONSE_INVALID','STORAGE_RUNTIME_IDENTITY_INVALID',
 'STORAGE_RUNTIME_MISSING','STORAGE_RUNTIME_PYTHON_UNAVAILABLE','STORAGE_RUNTIME_TASK_FAILED',
]);
function diagnosticCode(reason:unknown):string{
 try{
  const value=typeof reason==='string'?reason:reason instanceof Error?Object.getOwnPropertyDescriptor(reason,'message')?.value:undefined;
  return typeof value==='string'&&diagnosticCodes.has(value)?value:'UNCLASSIFIED';
 }catch{return 'UNCLASSIFIED';}
}
function applyModelDefaults(){
 const record=modelDefaults.value;if(!record)return;const values=record.defaults;
 const initial={ratedCapacityKva:'',safetyRatio:'',dischargeLoadReserveKw:'50',minSoc:'0',maxSoc:'100',initialSoc:'0',soh:'100',chargeEfficiency:'95',dischargeEfficiency:'95'};
 for(const [key,fallback] of Object.entries(initial))if(!defaultTouched.has(key)){
  const value=Object.hasOwn(values,key)?values[key]:undefined,percentage=key==='safetyRatio'||key in physics;
  const display=value===undefined?fallback:value===null?'':percentage?ratioToPercent(value as string):value as string;
  if(key in physics)physics[key as keyof typeof physics]=display;else({ratedCapacityKva:transformerCapacity,safetyRatio,dischargeLoadReserveKw:reserve}[key as 'ratedCapacityKva'|'safetyRatio'|'dischargeLoadReserveKw']).value=display;
 }
 if(!thresholdPersonal&&!ratioEdited&&record.threshold)spreadPercent.value=ratioToPercent(record.threshold.defaultRatio);
 if(!thresholdPersonal&&!defaultTouched.has('minimumSpreadMode')){
  if(values.minimumSpreadMode==='EXPLICIT_AMOUNT'){thresholdAction='AMOUNT';spread.value=quantizeStorageThresholdAmount4(values.minimumSpreadCnyPerKwh as string|null??null)??'';}
  else{thresholdAction='INITIAL';spread.value='';}
 }
 updateAmountPercent();
 applyEquipmentDefaults();
}
function markDefaultTouched(event:Event){const input=event.target;if(!(input instanceof HTMLInputElement))return;
 const key=input.dataset.budgetPhysics??(['transformer','safety','reserve'] as const).find(name=>input.hasAttribute('data-budget-'+name));
 if(key)defaultTouched.add(({transformer:'ratedCapacityKva',safety:'safetyRatio',reserve:'dischargeLoadReserveKw'} as Record<string,string>)[key]??key);
}
async function readModelDefaults(refresh=false){
 const ticket=++modelEpoch,port=props.defaultPort,owner=props.workingContextKey;defaultRefreshNotice.value='';if(!port)return false;
 try{const record=parseSimulationPreviewDefaults(await port.read(refresh),'STORAGE');if(ticket!==modelEpoch||port!==props.defaultPort||owner!==props.workingContextKey)return false;
  modelDefaults.value=record;applyModelDefaults();await readThresholdDefaults();return true;
 }catch{if(ticket===modelEpoch)defaultRefreshNotice.value='默认设置暂时无法读取，请重试；仍可手动填写测算参数。';return false;}
}
watch(()=>[props.catalogWorkflow,props.catalogScope,props.countryCode,props.businessMonth,props.catalogRevision,province.value,city.value,county.value] as const,async()=>{
 const ticket=++classEpoch;classRows.value=[];classNotice.value='';const catalog=props.catalogWorkflow,scope=props.catalogScope;
 if(!catalog||!scope||!province.value||props.countryCode!=='CN'||scope.countryCode!==props.countryCode)return;
 classNotice.value='正在读取电价分类…';
 try{const geo=await catalog.geo(scope,{priceAreaObjectId:'',month:props.businessMonth,dimensions:{provinceObjectId:province.value,catalogType:'tou-plans',...(city.value?{cityObjectId:city.value}:{}),...(county.value?{countyObjectId:county.value}:{})}});
  if(ticket!==classEpoch)return;if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)throw Error();
  const area=geo.response.priceAreaObjectId,view=await catalog.latestTariffs(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:area,latestValidMonth:true,dimensions:{priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:true}});
  if(ticket!==classEpoch)return;const response=view.response;
  if(response.projection!=='business-1'||response.countryCode!==scope.countryCode||response.priceAreaObjectId!==area||response.latestValidMonth!==true||!Array.isArray(response.items))throw Error();
  const rows=new Map<string,PriceClass>();for(const item of response.items){
   if(item.status!=='RESOLVED'){if(item.record!==null||!['MISSING','STOPPED','UNRESOLVED'].includes(item.status))throw Error();continue;}
   const record=item.record;if(!record||!validateBusinessRecord(record)||record.release.status!=='PUBLISHED'||record.release.categoryCode!=='PROXY_TARIFF'
    ||record.release.scopeType!==scope.scopeType||(record.release.ownerOemId??null)!==scope.ownerOemId||record.data.priceAreaObjectId!==area||record.data.billingPeriod!==response.simulationMonth
    ||record.data.priceComponent!=='TOTAL_RETAIL_TOU'||record.data.taxIncluded!==true||classLabels.some(([key])=>typeof record.data[key]!=='string'||!record.data[key]))throw Error();
   const row=Object.fromEntries(classLabels.map(([key])=>[key,record.data[key]])) as PriceClass;rows.set(JSON.stringify(row),row);
  }
  classRows.value=[...rows.values()];if(classRows.value.length)reconcileClasses();classNotice.value=classRows.value.length?'':'此地区暂无可选代理购电价分类。';
 }catch{if(ticket===classEpoch)classNotice.value='电价分类暂时无法读取，请检查连接后重试。';}
},{deep:true,immediate:true});
const attempted=ref(false);
const inputErrors=computed(()=>{
 const errors:Record<string,string>={},scale=10n**24n;
 const read=(key:string,label:string,value:string,positive=false,percentage=false):bigint|null=>{
  try{const raw=percentage?percentToRatio(value):value;if(!/^\d+(?:\.\d{1,24})?$/.test(raw)||raw.length>160)throw Error();
   const [w,f='']=raw.split('.'),n=BigInt(w!)*scale+BigInt(f.padEnd(24,'0'));
   if(positive&&n<=0n||percentage&&n>scale)throw Error();return n;
  }catch{errors[key]=percentage?`${label}请填写${positive?'大于0、不超过100':'0～100'}的百分数。`:`请填写有效的${label}${positive?'（大于0）':''}。`;return null;}
 };
 read('transformer','变压器容量',transformerCapacity.value,true);read('safety','变压器可用比例',safetyRatio.value,true,true);
 read('spread','最低价差',spread.value);read('reserve','放电负荷余量',reserve.value);
 const p=Object.fromEntries(physicsFields.map(([key,label])=>[key,read(key,label,physics[key],['soh','chargeEfficiency','dischargeEfficiency'].includes(key),true)]));
 if(p.minSoc!==null&&p.maxSoc!==null&&p.maxSoc!<=p.minSoc!)errors.maxSoc='最高SOC必须大于最低SOC。';
 if(p.initialSoc!==null&&p.minSoc!==null&&p.maxSoc!==null&&(p.initialSoc!<p.minSoc!||p.initialSoc!>p.maxSoc!))errors.initialSoc='初始SOC须在最低与最高SOC之间。';
 for(const [key,label] of overrideFields)read(key,label,equipmentValue(key),true);
 return errors;
});
function fieldError(key:string){return attempted.value?inputErrors.value[key]:undefined;}
function invalidate(){++previewEpoch;result.value=null;busy.value=false;error.value='';diagnostic.value=null;}
function ratioPercent(value:string){const [whole,fraction='']=value.split('.');const scale=10n**BigInt(fraction.length),n=BigInt(whole!+fraction)*100n;
 const tail=(n%scale).toString().padStart(fraction.length,'0').replace(/0+$/,'');return (n/scale).toString()+(tail?'.'+tail:'');}
watch(()=>[props.sceneWorkflow,props.productPort,props.countryCode,props.workingContextKey,props.catalogRevision,source.value,primaryClass.value] as const,async()=>{
 const binding=JSON.stringify([props.countryCode,props.workingContextKey,source.value,primaryClass.value]),previous=sceneBinding===binding?sceneId.value:'';
 preferredProduct=sceneBinding===binding?productId.value:'';sceneBinding=binding;
 const ticket=++sceneEpoch;++productEpoch;scenes.value=[];sceneId.value='';products.value=[];productId.value='';sceneError.value='';sceneBusy.value=false;
 if(!props.sceneWorkflow)return;sceneBusy.value=true;
 try{const rows:SceneConfiguration[]=[];let total:number|null=null;
  while(true){const page=await props.sceneWorkflow.list({source:source.value,modelCode:'STORAGE',primaryClass:primaryClass.value,limit:50,offset:rows.length});if(ticket!==sceneEpoch)return;
   if(page.total>1000||total!==null&&total!==page.total||!page.items.length&&rows.length<page.total)throw Error('SCENE_RECORD_INVALID');total=page.total;rows.push(...page.items);if(rows.length>=total)break;}
  if(ticket===sceneEpoch){scenes.value=rows;sceneId.value=rows.some(row=>row.configurationId===previous)?previous:rows[0]?.configurationId??'';}
 }catch{if(ticket===sceneEpoch)sceneError.value='储能场景暂时无法读取，请重试。';}finally{if(ticket===sceneEpoch)sceneBusy.value=false;}
},{immediate:true});
watch(sceneId,async()=>{
 const ticket=++productEpoch,previous=productId.value||preferredProduct;products.value=[];productId.value='';sceneError.value='';
 const id=sceneId.value,scenePort=props.sceneWorkflow,port=props.productPort;if(!id||!scenePort||!port)return;sceneBusy.value=true;
 preferredProduct='';
 try{const row=await scenePort.read(source.value,id);if(ticket!==productEpoch)return;const draft=sceneDraft(row);
  if(draft.reference.modelCode!=='STORAGE'||draft.reference.primaryClass!==primaryClass.value)throw Error('SCENE_RECORD_INVALID');
  const refs=draft.roles.STORAGE??[],rows:ProductRecord[]=[];
  for(const ref of refs){const actual=await port.read(ref.ownership,ref.productId);if(ticket!==productEpoch)return;
   if(actual.productId!==ref.productId||actual.ownership!==ref.ownership||(actual.ownerUserId??null)!==ref.ownerUserId||actual.ownership==='PLATFORM'&&actual.status!=='PUBLISHED'||actual.draft.category!=='STORAGE'||actual.draft.parameters.kind!=='STORAGE')throw Error('PRODUCT_REFERENCE_MISMATCH');rows.push(actual);}
  products.value=rows;productId.value=rows.some(row=>productKey(row)===previous)?previous:rows[0]?productKey(rows[0]):'';
 }catch{if(ticket===productEpoch)sceneError.value='所选场景的储能产品暂时无法读取，请重试。';}finally{if(ticket===productEpoch)sceneBusy.value=false;}
});
watch(()=>[props.catalogWorkflow,props.catalogScope,props.countryCode,props.workingContextKey,props.businessMonth] as const,async()=>{
 const ticket=++locationEpoch;regions.value=[];province.value='';city.value='';county.value='';locationError.value='';
 const port=props.catalogWorkflow,scope=props.catalogScope;if(!port||!scope||scope.countryCode!==props.countryCode)return;
 try{const view=await port.navigation(scope,props.businessMonth);if(ticket===locationEpoch)regions.value=view.response.regions;}
 catch{if(ticket===locationEpoch)locationError.value='地区暂时无法读取，请更新数据后重试。';}
},{immediate:true});
watch(province,()=>{city.value='';county.value='';},{flush:'sync'});watch(city,()=>{county.value='';},{flush:'sync'});
watch(()=>[props.loadPort,props.countryCode,props.workingContextKey,props.businessMonth] as const,async()=>{
 const ticket=++loadEpoch;loadWorkflow.value?.close();loadWorkflow.value=null;loadError.value='';if(!props.loadPort)return;
 const workflow=reactive(new LoadConfigurations(props.loadPort));loadWorkflow.value=workflow;await workflow.open(props.countryCode,Number(props.businessMonth.slice(0,4)));if(ticket!==loadEpoch)workflow.close();
},{immediate:true});
watch(energyUnit,(unit,previous)=>{saveEnergyUnit(unit);try{energy.value=convertEnergy(energy.value,previous,unit);}catch{loadError.value='请输入有效的电量数值。';}},{flush:'sync'});
watch(()=>{try{return convertEnergy(energy.value,energyUnit.value,'kWh');}catch{return 'INVALID:'+energy.value;}},()=>{loadWorkflow.value?.changed();loadError.value='';},{flush:'post'});
function chooseLoad(key:string){const selected=loadChoices.value.find(row=>row.key===key);loadWorkflow.value?.select(selected?.source??'PLATFORM',selected?.id??'');}
async function generateLoad(){const workflow=loadWorkflow.value;if(!workflow||workflow.busy)return;
 try{loadError.value='';await workflow.generate({year:Number(props.businessMonth.slice(0,4)),inputMode:'ANNUAL_ENERGY',energy:convertEnergy(energy.value,energyUnit.value,'kWh'),billingMonth:null,historyWindowStart:sourcePeriod.value.start,historyWindowEndExclusive:sourcePeriod.value.endExclusive});}
 catch{loadError.value='请核对年用电量后重试。';}
}
watch(()=>[props.spotPort,props.catalogScope,props.countryCode,province.value,city.value,county.value] as const,async()=>{
 const ticket=++nodesEpoch;nodes.value=[];nodeId.value='';priceError.value='';const port=props.spotPort,scope=realtimeScope.value;
 if(!port||!scope||scope.countryCode!==props.countryCode||!province.value)return;
 const chain=[county.value,city.value,province.value].filter(Boolean);
 try{const rows=await port.nodes({source:'platform',countryCode:props.countryCode,scope,regionObjectIds:chain});if(ticket!==nodesEpoch)return;
  const mapped=new Map<string,{nodeId:string;regionObjectId:string;displayName:string;releaseIds:Record<string,string>}>();
  for(const row of rows){
   if(!('billingPeriod' in row)||!row.releaseId||!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.billingPeriod)||row.countryCode!==props.countryCode||!chain.includes(row.regionObjectId))throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
   const prior=mapped.get(row.nodeId);
   if(prior&&(prior.regionObjectId!==row.regionObjectId||Object.hasOwn(prior.releaseIds,row.billingPeriod)))throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
   const node=prior??{nodeId:row.nodeId,regionObjectId:row.regionObjectId,displayName:row.displayName,releaseIds:{}};
   node.releaseIds[row.billingPeriod]=row.releaseId;mapped.set(row.nodeId,node);
  }
  nodes.value=[...mapped.values()];
 }catch{if(ticket===nodesEpoch)priceError.value='实时电价节点暂时无法读取，请重试。';}
},{immediate:true});
async function readThresholdDefaults(refresh=false){
 const ticket=++thresholdEpoch;thresholdNotice.value='';const catalog=props.catalogWorkflow,scope=props.catalogScope;
 defaultRefreshNotice.value='';
 const binding=JSON.stringify([props.countryCode,province.value,city.value,county.value,dimensions,scope]);
 const locationKey=JSON.stringify([props.workingContextKey,props.countryCode,province.value,city.value,county.value,scope]);
 if(binding!==thresholdKey){const sameLocation=locationKey===thresholdLocationKey;thresholdKey=binding;thresholdLocationKey=locationKey;thresholdWorkflow=null;thresholdResolvedKey='';
  // A new classification invalidates automatic price references, not a user's
  // explicit amount (including an explicit clear) in this same preview area.
  amountReference=null;
  if(!sameLocation){const keepAmount=thresholdAction==='AMOUNT'&&defaultTouched.has('minimumSpreadMode');thresholdPersonal=false;
   if(!keepAmount){amountEdited=false;thresholdAction='INITIAL';ratioEdited=false;spread.value='';spreadPercent.value='';applyModelDefaults();}else updateAmountPercent();}
  else if(thresholdAction!=='AMOUNT')spread.value='';
 }
 if(!catalog||!scope||!province.value||scope.countryCode!==props.countryCode)return;
 if(classRows.value.length&&!classRows.value.some(row=>classLabels.every(([key])=>row[key]===dimensions[key]))){thresholdNotice.value='请选择当前地区的电价分类。';return;}
 try{const geo=await catalog.geo(scope,{priceAreaObjectId:'',month:props.businessMonth,dimensions:{provinceObjectId:province.value,catalogType:'tou-plans',...(city.value?{cityObjectId:city.value}:{}),...(county.value?{countyObjectId:county.value}:{})}});if(ticket!==thresholdEpoch)return;
  if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)throw Error('STORAGE_THRESHOLD_REFERENCE_REQUIRED');
  const context:StorageThresholdContext={countryCode:props.countryCode,provinceObjectId:province.value,priceAreaObjectId:geo.response.priceAreaObjectId,scopeType:scope.scopeType,ownerOemId:scope.ownerOemId,dimensions:{...dimensions}};
  const resolved=JSON.stringify(context);if(thresholdResolvedKey&&thresholdResolvedKey!==resolved){thresholdWorkflow=null;amountReference=null;if(!(thresholdAction==='AMOUNT'&&defaultTouched.has('minimumSpreadMode'))){amountEdited=false;thresholdAction='INITIAL';ratioEdited=false;spread.value='';spreadPercent.value='';}else updateAmountPercent();}thresholdResolvedKey=resolved;
  if(!props.thresholdPortFactory)throw Error('STORAGE_THRESHOLD_UNAVAILABLE');const settings=props.thresholdPortFactory(context);
  // The new composed consumer reads the installed model snapshot only. The
  // legacy scalar port may fetch on an empty cache even when refresh is false.
  const [defaults,saved,view]=await Promise.allSettled([props.defaultPort?Promise.resolve(modelDefaults.value?.threshold??null):refresh?settings.defaults(true):settings.defaults(),settings.read(),catalog.latestTariffs(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:context.priceAreaObjectId,latestValidMonth:true,dimensions:{...dimensions}})]);
  if(ticket!==thresholdEpoch)return;if(defaults.status!=='fulfilled'||saved.status!=='fulfilled')throw Error('STORAGE_THRESHOLD_UNAVAILABLE');
  let project:StorageThresholdValue|null=null;
  if(props.projectThreshold){try{project=parseStorageThresholdValue(props.projectThreshold,context);}catch(reason){if(!(reason instanceof Error)||reason.message!=='STORAGE_THRESHOLD_CONTEXT_MISMATCH')throw reason;}}
  const exact=project??(saved.value===null?null:parseStorageThresholdValue(saved.value.value,context));
  thresholdPersonal=exact!==null;
  if(defaults.value===null){
   thresholdWorkflow=null;amountReference=null;
   if(exact){
    if(!ratioEdited)spreadPercent.value=ratioPercent(exact.ratio);
    if(!defaultTouched.has('minimumSpreadMode')){thresholdAction='INITIAL';spread.value=exact.amount??'';}
   }
   updateAmountPercent();thresholdNotice.value='默认设置尚未安装，可手动填写有效最低套利价差，或点击“更新默认设置”。';
   return true;
  }
  let reference:Awaited<ReturnType<typeof storageThresholdReferenceFromLatest>>=null;
  if(view.status==='fulfilled'){try{reference=await storageThresholdReferenceFromLatest(context,view.value);}catch{/* Keep the actual ratio; never invent a price reference. */}}
  if(ticket!==thresholdEpoch)return;
  amountReference=reference;
  const observed=defaults.value;
  if(!thresholdWorkflow||thresholdAction==='INITIAL')thresholdWorkflow=new StorageThresholdWorkflow(context,observed,reference,exact,'HALF_UP_4');
  else thresholdWorkflow.observe(observed,reference);
  if(thresholdPersonal&&thresholdAction==='AMOUNT'&&!defaultTouched.has('minimumSpreadMode')){thresholdAction='INITIAL';spread.value=thresholdWorkflow.snapshot().amount??'';}
  // An explicit clear is input state, not a replacement numeric default.
  if(ratioEdited&&reference&&spreadPercent.value!=='')thresholdWorkflow.changePercent(spreadPercent.value);
  if(thresholdAction==='AMOUNT'&&spread.value!=='')thresholdWorkflow.changeAmount(spread.value);
  const value=thresholdWorkflow.snapshot();if(!ratioEdited)spreadPercent.value=ratioPercent(value.ratio);
  if(thresholdAction==='INITIAL'||thresholdAction==='RATIO'&&reference&&spreadPercent.value!=='')spread.value=value.amount??'';
  updateAmountPercent();
  if(!reference&&thresholdAction!=='AMOUNT')thresholdNotice.value='暂无可用价差参考，最低价差金额未自动填入。';
  return true;
 }catch{if(ticket===thresholdEpoch){amountReference=null;updateAmountPercent();thresholdNotice.value='价差默认值暂时无法读取，可手动填写有效最低套利价差。';}return false;}
}
watch(()=>[props.catalogWorkflow,props.catalogScope,props.thresholdPortFactory,props.projectThreshold,props.countryCode,props.businessMonth,props.catalogRevision,province.value,city.value,county.value,{...dimensions}] as const,()=>readThresholdDefaults(),{deep:true,immediate:true});
watch(()=>[props.defaultPort,props.countryCode,props.workingContextKey] as const,()=>{++modelEpoch;modelDefaults.value=null;defaultTouched.clear();thresholdPersonal=false;amountReference=null;thresholdAction='INITIAL';amountEdited=false;ratioEdited=false;spread.value='';spreadPercent.value='';void readModelDefaults(false);});
void readModelDefaults(false);
async function refreshDefault(){
 if(props.defaultPort){
  if(defaultRefreshBusy.value)return;defaultRefreshBusy.value=true;const port=props.defaultPort,owner=props.workingContextKey;
  try{const updated=await readModelDefaults(true);if(port!==props.defaultPort||owner!==props.workingContextKey)return;
   if(updated){await readThresholdDefaults();if(port===props.defaultPort&&owner===props.workingContextKey)defaultRefreshNotice.value='默认设置已更新。';}
  }finally{defaultRefreshBusy.value=false;}return;
 }
 if(defaultRefreshBusy.value||!thresholdWorkflow||!props.thresholdPortFactory)return;
 defaultRefreshBusy.value=true;const ticket=thresholdEpoch+1,factory=props.thresholdPortFactory,owner=props.workingContextKey;
 try{const updated=await readThresholdDefaults(true);
  if(ticket===thresholdEpoch&&factory===props.thresholdPortFactory&&owner===props.workingContextKey)
   defaultRefreshNotice.value=updated?'默认比例已更新。':'默认比例未更新，请检查连接后重试。';
 }finally{defaultRefreshBusy.value=false;}
}
function commitSpread(){
 if(!amountEdited||spread.value==='')return true;
 try{
  if(!/^\d+(?:\.\d{1,24})?$/.test(spread.value)||spread.value.length>160)throw Error('INVALID');
  const amount=quantizeStorageThresholdAmount4(spread.value)!;thresholdWorkflow?.changeAmount(amount);
  spread.value=amount;amountEdited=false;updateAmountPercent();thresholdNotice.value='';return true;
 }catch{thresholdNotice.value='请填写有效的最低价差。';return false;}
}
function changeSpread(value:string){defaultTouched.add('minimumSpreadMode');amountEdited=true;ratioEdited=false;thresholdAction='AMOUNT';spread.value=value;updateAmountPercent();thresholdNotice.value='';}
function changePercent(value:string){if(thresholdAction==='AMOUNT'&&positiveDifference()===null){spreadPercent.value='';ratioEdited=value==='';thresholdNotice.value='暂无可用价差参考，可直接填写有效最低套利价差。';return;}defaultTouched.add('minimumSpreadMode');amountEdited=false;thresholdAction='RATIO';ratioEdited=true;spreadPercent.value=value;spread.value='';try{if(!thresholdWorkflow)throw Error('UNAVAILABLE');thresholdWorkflow.changePercent(value);spread.value=thresholdWorkflow.snapshot().amount??'';thresholdNotice.value='';}catch{thresholdNotice.value='暂无可用价差参考，最低价差金额未自动填入。';}}
watch(()=>[props.countryCode,props.businessMonth,props.workingContextKey,props.professionalPort,props.catalogScope,props.catalogWorkflow,props.spotPort,
 sceneId.value,selectedProduct.value,province.value,city.value,county.value,dimensions,physics,overrides,equipmentEdited,transformerCapacity.value,safetyRatio.value,reserve.value,spread.value,priceKind.value,nodeId.value,loadWorkflow.value?.result] as const,invalidate,{deep:true,flush:'sync'});
async function calculate(){
 if(busy.value)return;result.value=null;error.value='';diagnostic.value=null;const load=loadWorkflow.value?.result,record=selectedProduct.value,catalog=props.catalogWorkflow,scope=props.catalogScope,professional=props.professionalPort;
 if(!load){error.value='请先生成负荷预览。';return;}if(!record){error.value='请选择场景和储能产品。';return;}
 if(!professional||!catalog||!scope||!province.value||scope.countryCode!==props.countryCode){error.value='请选择地区，并连接电价数据后重试。';return;}
 if(priceKind.value==='TARIFF'&&classRows.value.length&&!classRows.value.some(row=>classLabels.every(([key])=>row[key]===dimensions[key]))){error.value='请选择当前地区的电价分类。';return;}
 attempted.value=true;if(Object.keys(inputErrors.value).length){error.value='请修正标出的参数后再测算。';return;}
 if(!commitSpread()){error.value='请填写有效的最低价差。';return;}
 const selection:SceneStorageEstimateSelection={countryCode:props.countryCode,load:JSON.parse(JSON.stringify(load)),period:{...period.value},future:{asOfBusinessMonth:props.businessMonth,sourcePeriod:{...sourcePeriod.value}},record:JSON.parse(JSON.stringify(record)),
  transformer:{ratedCapacityKva:transformerCapacity.value||null,safetyRatio:percentToRatio(safetyRatio.value)||null,importLimitKw:null,exportLimitKw:null,monthlyDemandLimitKw:{}},physics:Object.fromEntries(Object.entries(physics).map(([key,value])=>[key,percentToRatio(value)])) as unknown as SceneStorageEstimatePhysics,
  equipmentOverrides:{ratedEnergyKwh:equipmentOverride('ratedEnergyKwh'),ratedChargePowerKw:equipmentOverride('ratedChargePowerKw'),ratedDischargePowerKw:equipmentOverride('ratedDischargePowerKw')},minimumSpread:spread.value,dischargeLoadReserveKw:reserve.value};
 try{assembleSceneStorageEstimateParameters(selection);}
 catch{error.value='请核对变压器、设备及测算参数的数值与范围。';return;}
 const ticket=++previewEpoch;busy.value=true;let stage:DiagnosticStage='PRICE_SELECTION';
 try{let choice:SceneStorageSourceSelection['prices'];
  if(priceKind.value==='TARIFF'){
   choice={kind:'TARIFF',selection:await selectSceneStorageEstimateTariffs(catalog,selection.future!.sourcePeriod,{scope,provinceObjectId:province.value,cityObjectId:city.value||null,countyObjectId:county.value||null,dimensions:{...dimensions}},selection.future!.asOfBusinessMonth)};
  }else{
   const node=nodes.value.find(row=>row.nodeId===nodeId.value),spot=props.spotPort,spotScope=realtimeScope.value;if(!node||!spot||!spotScope)throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');
   const context:SpotContext={source:'platform',countryCode:props.countryCode,scope:spotScope,regionObjectIds:[node.regionObjectId],nodeId:node.nodeId},releaseIds:Record<string,string>={};
   // Pin the existing monthly navigation identities; the Workflow reads each
   // exact release once. Native month reads require an expected release ID.
   for(const month of loadWindow.value.periods){const release=node.releaseIds[month];if(!release)throw Error('SCENE_PREVIEW_STORAGE_PRICE_REQUIRED');releaseIds[month]=release;}
   choice={kind:'SPOT',context,releaseIds};
  }
  if(ticket!==previewEpoch)return;stage='INPUT_ASSEMBLY';
  const port:ScenePreviewPort=diagnosticsEnabled&&professional.storageEstimate?{...professional,storageEstimate:request=>{
   stage='LOCAL_EXECUTION';return professional.storageEstimate!(request);
  }}:professional;
  const computed=await previewSceneStorageEstimate(selection,choice,port,{catalog,spot:props.spotPort});if(ticket===previewEpoch)result.value=computed;
 }catch(reason){if(ticket===previewEpoch){
  error.value='测算未完成，请核对所选期间的电价覆盖、负荷及参数后重试。';
  if(diagnosticsEnabled)diagnostic.value={stage,code:diagnosticCode(reason)};
 }}
 finally{if(ticket===previewEpoch)busy.value=false;}
}
function exact(value:{numerator:string;denominator:string}|null){return value?value.numerator+(value.denominator==='1'?'':' / '+value.denominator):'-';}
onBeforeUnmount(()=>{++modelEpoch;++sceneEpoch;++productEpoch;++locationEpoch;++loadEpoch;++nodesEpoch;++thresholdEpoch;++classEpoch;++previewEpoch;loadWorkflow.value?.close();});
</script>

<template>
 <section class="storage-budget" aria-label="储能档位测算" @input="markDefaultTouched">
  <div class="fields"><label>国家／地区<select :value="countryCode" @change="emit('countryChange',($event.target as HTMLSelectElement).value)"><option value="CN">中国</option><option value="VN">越南</option></select></label>
   <label>省级区域<select data-budget-province v-model="province"><option value="">请选择省级区域</option><option v-for="row in provinces" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <label>市<select data-budget-city v-model="city" :disabled="!province"><option value="">全部市</option><option v-for="row in cities" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <label>区县<select data-budget-county v-model="county" :disabled="!province"><option value="">全部区县</option><option v-for="row in counties" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label></div>
  <p v-if="locationError" role="alert">{{locationError}}</p>
  <div class="fields"><label>负荷配置<select :value="loadChoice" @change="chooseLoad(($event.target as HTMLSelectElement).value)"><option value="">请选择配置</option><option v-for="row in loadChoices" :key="row.key" :value="row.key">{{row.name}}</option></select></label>
   <label>年用电量<span class="unit-input"><input data-budget-energy v-model="energy" inputmode="decimal" /><select data-budget-energy-unit v-model="energyUnit" aria-label="电量单位"><option>万kWh</option><option>kWh</option></select></span></label>
   <div class="period"><span>测算期间</span><span>{{period.start}} 至 {{period.endExclusive}}（不含）</span></div>
   <button data-budget-load type="button" :disabled="!loadWorkflow?.current||loadWorkflow.busy" @click="generateLoad">{{loadWorkflow?.busy?'正在生成…':'生成负荷预览'}}</button></div>
  <p v-if="loadError||loadWorkflow?.error" role="alert">{{loadError||loadWorkflow?.error}}</p><p v-if="loadWorkflow?.result" data-budget-load-result role="status">已生成 {{loadWorkflow.result.hours.length}} 小时负荷预览</p>
  <div class="fields"><label>应用分类<select v-model="primaryClass"><option>户用</option><option>工商业</option><option>集中式</option></select></label>
   <label>场景来源<select v-model="source"><option value="PLATFORM">平台场景</option><option value="PERSONAL">我的场景</option></select></label>
   <label>应用场景<select data-budget-scene v-model="sceneId" :disabled="sceneBusy"><option value="">请选择场景</option><option v-for="row in scenes" :key="row.configurationId" :value="row.configurationId">{{sceneDraft(row).reference.name}}</option></select></label>
   <label>储能产品<select data-budget-product v-model="productId" :disabled="sceneBusy"><option value="">请选择产品</option><option v-for="row in products" :key="productKey(row)" :value="productKey(row)">{{row.draft.name}} {{row.draft.model}}</option></select></label></div>
  <p v-if="sceneError" role="alert">{{sceneError}}</p><p v-if="sceneBusy" role="status">正在读取场景与产品…</p>
  <section v-if="facts" data-budget-facts class="facts" aria-label="产品额定参数"><h3>产品额定参数</h3><span>单台容量：{{facts.ratedEnergyKwh??'-'}} kWh</span><span>充电功率：{{facts.ratedChargePowerKw??'-'}} kW</span><span>放电功率：{{facts.ratedDischargePowerKw??'-'}} kW</span></section>
  <div class="fields"><label>变压器容量<span class="unit-input"><input data-budget-transformer v-model="transformerCapacity" inputmode="decimal" :aria-invalid="!!fieldError('transformer')" :aria-describedby="fieldError('transformer')?'budget-transformer-error':undefined" /><span data-preview-unit>kVA</span></span><span v-if="fieldError('transformer')" id="budget-transformer-error" class="field-error">{{fieldError('transformer')}}</span></label>
   <label>变压器可用比例<span class="unit-input"><input data-budget-safety v-model="safetyRatio" inputmode="decimal" :aria-invalid="!!fieldError('safety')" :aria-describedby="fieldError('safety')?'budget-safety-error':undefined" /><span data-preview-unit>%</span></span><span v-if="fieldError('safety')" id="budget-safety-error" class="field-error">{{fieldError('safety')}}</span></label>
   <label>电价方式<select v-model="priceKind"><option value="TARIFF" :disabled="countryCode!=='CN'">代理购电价</option><option value="SPOT">实时电价</option></select></label>
   <label v-if="priceKind==='SPOT'">实时电价节点<select v-model="nodeId"><option value="">请选择节点</option><option v-for="row in nodes" :key="row.nodeId" :value="row.nodeId">{{row.displayName}}</option></select></label></div>
  <div v-if="priceKind==='TARIFF'" class="classifications"><fieldset v-for="field in classificationFields" :key="field.key"><legend>{{field.label}}</legend><div class="actions"><button v-for="[key,label] in field.choices" :key="key" type="button" :aria-pressed="dimensions[field.key]===key" @click="chooseClass(field.key,key)">{{label}}</button></div></fieldset><p v-if="classNotice" role="status">{{classNotice}}</p></div>
  <p v-if="priceError" role="alert">{{priceError}}</p>
  <div class="fields threshold-row" data-budget-threshold-row><label>有效最低套利价差<span class="unit-input"><span class="step-input"><input data-budget-spread :value="spread" inputmode="decimal" :aria-invalid="!!fieldError('spread')" :aria-describedby="fieldError('spread')?'budget-spread-error':undefined" @input="changeSpread(($event.target as HTMLInputElement).value)" @blur="commitSpread" /><span class="step-buttons"><button data-budget-spread-up type="button" aria-label="增加有效最低套利价差0.01元/kWh" :disabled="!canStep(spread,1,true)" @click="stepAmount(1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 6 4-4 4 4" /></svg></button><button data-budget-spread-down type="button" aria-label="减少有效最低套利价差0.01元/kWh" :disabled="!canStep(spread,-1,true)" @click="stepAmount(-1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 2 4 4 4-4" /></svg></button></span></span><span data-preview-unit>元/kWh</span></span><span v-if="fieldError('spread')" id="budget-spread-error" class="field-error">{{fieldError('spread')}}</span></label>
   <label>最低价差比例<span class="unit-input"><span class="step-input"><input :value="spreadPercent" inputmode="decimal" @input="changePercent(($event.target as HTMLInputElement).value)" /><span class="step-buttons"><button data-budget-percent-up type="button" aria-label="增加最低价差比例1个百分点" :disabled="positiveDifference()===null||!canStep(spreadPercent,1)" @click="stepPercent(1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 6 4-4 4 4" /></svg></button><button data-budget-percent-down type="button" aria-label="减少最低价差比例1个百分点" :disabled="positiveDifference()===null||!canStep(spreadPercent,-1)" @click="stepPercent(-1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 2 4 4 4-4" /></svg></button></span></span><span data-preview-unit>%</span></span></label>
   <button data-budget-default-refresh type="button" :disabled="defaultRefreshBusy||(!defaultPort&&(!thresholdWorkflow||!thresholdPortFactory))" :aria-busy="defaultRefreshBusy" @click="refreshDefault">{{defaultRefreshBusy?'更新中…':defaultPort?'更新默认设置':'更新默认比例'}}</button></div><p v-if="thresholdNotice" role="status">{{thresholdNotice}}</p>
  <p v-if="defaultRefreshNotice" data-budget-default-refresh-notice role="status">{{defaultRefreshNotice}}</p>
  <details open><summary>本次测算参数</summary><div class="fields"><label v-for="[key,label] in physicsFields" :key="key">{{label}}<span class="unit-input"><input :data-budget-physics="key" v-model="physics[key]" inputmode="decimal" :aria-invalid="!!fieldError(key)" :aria-describedby="fieldError(key)?'budget-error-'+key:undefined" /><span data-preview-unit>%</span></span><span v-if="fieldError(key)" :id="'budget-error-'+key" class="field-error">{{fieldError(key)}}</span></label>
   <label>放电负荷余量<span class="unit-input"><input data-budget-reserve v-model="reserve" inputmode="decimal" :aria-invalid="!!fieldError('reserve')" :aria-describedby="fieldError('reserve')?'budget-reserve-error':undefined" /><span data-preview-unit>kW</span></span><span v-if="fieldError('reserve')" id="budget-reserve-error" class="field-error">{{fieldError('reserve')}}</span></label></div>
   <fieldset><legend>本次设备参数覆盖</legend><div class="fields"><label v-for="[key,label,unit] in overrideFields" :key="key">{{label}}<small v-if="pcsPreset(key)">本次测算预设（PCS）</small><span class="unit-input"><input :data-budget-override="key" :value="equipmentValue(key)" @input="editEquipment(key,($event.target as HTMLInputElement).value)" inputmode="decimal" :aria-invalid="!!fieldError(key)" :aria-describedby="fieldError(key)?'budget-error-'+key:undefined" /><span data-preview-unit>{{unit}}</span></span><span v-if="fieldError(key)" :id="'budget-error-'+key" class="field-error">{{fieldError(key)}}</span></label></div></fieldset></details>
  <div class="actions"><button type="button" data-budget-calculate :disabled="busy" @click="calculate">{{busy?'正在测算…':'储能档位测算'}}</button></div><p v-if="error" data-budget-error role="alert">{{error}}</p>
  <details v-if="diagnosticsEnabled&&diagnostic" data-budget-diagnostic><summary>诊断信息</summary><dl><dt>阶段</dt><dd data-budget-diagnostic-stage>{{diagnosticStages[diagnostic.stage]}}</dd><dt>错误码</dt><dd data-budget-diagnostic-code>{{diagnostic.code}}</dd></dl></details>
  <div v-if="result" data-budget-result class="table-wrap"><table><caption>储能容量建议</caption><thead><tr><th>日均循环目标</th><th>建议容量（kWh）</th><th>等效台数</th><th>状态</th></tr></thead><tbody><tr v-for="row in result.tiers" :key="row.tierIndex" data-budget-result-row><td :title="exact(row.cycleTargetExact)">{{row.cycleTarget}}</td><td :title="exact(row.capacityExact)">{{row.capacityKwh??'-'}}</td><td :title="exact(row.countExact)">{{row.equivalentCount??'-'}}</td><td>{{row.status==='REACHABLE'?'可达':row.status==='UNREACHABLE'?'当前条件不可达':'无有效档位'}}</td></tr></tbody></table></div>
 </section>
</template>

<style scoped>
.fields.threshold-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto}.step-input{position:relative;display:flex;flex:1;min-width:0}.step-input input{width:100%;padding-right:2.5rem}.step-buttons{position:absolute;right:1px;top:1px;bottom:1px;width:2rem;display:grid;grid-template-rows:1fr 1fr}.step-buttons button{padding:0;border:0;border-left:1px solid var(--approved-line);border-radius:0;background:transparent;display:grid;place-items:center;min-height:1.4rem}.step-buttons button:hover:not(:disabled){background:var(--approved-paper)}.step-buttons svg{width:.8rem;height:.6rem;fill:none;stroke:currentColor;stroke-width:1.5}.step-buttons button:focus-visible{z-index:1}@media(max-width:760px){.fields.threshold-row{grid-template-columns:minmax(0,1fr)}.threshold-row>[data-budget-default-refresh]{justify-self:end}}
.unit-input{display:flex;align-items:center;gap:.5rem;min-width:0}.unit-input input{flex:1;width:0}.unit-input select,[data-preview-unit]{flex:none;white-space:nowrap}.field-error{font-size:var(--desktop-font-caption)}
.storage-budget{display:grid;gap:1.25rem;color:var(--approved-ink)}.fields{display:flex;flex-wrap:wrap;align-items:end;gap:1rem}.fields>label,.period{display:grid;gap:.5rem;flex:1 1 12rem;min-width:0}.period{align-self:center;flex-basis:18rem}.actions{display:flex;flex-wrap:wrap;gap:.75rem}.facts{display:flex;flex-wrap:wrap;gap:1rem;padding:1rem;background:var(--approved-paper);border:1px solid var(--approved-line);border-radius:.6rem}.facts h3{flex-basis:100%;margin:0;font-size:var(--desktop-font-subheading)}fieldset{border:0;padding:0;margin:0;min-width:0}legend{margin-bottom:.5rem}.classifications,details{display:grid;gap:1rem}summary{cursor:pointer;margin-bottom:1rem}p{margin:0}button,select,input{font:inherit;color:inherit;border:1px solid var(--approved-line);border-radius:.6rem;padding:.75rem 1rem;background:white;min-width:0}button{cursor:pointer}button[aria-pressed=true],[data-budget-calculate]{background:var(--approved-blue);color:white}button:disabled{cursor:default;opacity:.6}button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--approved-blue);outline-offset:2px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}caption{text-align:left;font-weight:600;margin-bottom:.75rem}th,td{padding:.75rem;text-align:center;border:1px solid var(--approved-line);white-space:nowrap}th{background:var(--approved-paper)}
</style>
