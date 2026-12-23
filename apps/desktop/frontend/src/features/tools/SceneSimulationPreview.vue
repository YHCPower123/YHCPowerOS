<script setup lang="ts">
import {computed,onBeforeUnmount,reactive,ref,shallowRef,watch} from 'vue';
import type {WeatherDistribution,WeatherResourcePort,WeatherResourceReference} from '../../application/weatherResourceWorkflow';
import {readSceneCountyIndex,readSceneCountySelection,previewScenePv,scenePvTierLimitsFromArea,rotatePvAzimuth,futureScenePeriod,mapSceneLoadToPeriod,type ScenePvLimits,type SceneTransformer} from '../../application/scenePreviewWorkflow';
import {parsePvAdvancedInputs,type PvAdvancedInputs} from '../../application/workingDraft';
import type {PublishedSceneMethods} from '../../infrastructure/sceneMethodsBridge';
import type {ProductRecord} from '../../application/productCatalog';
import {productSnapshot} from '../../application/sceneProductMatching';
import {LoadConfigurations,rollingLoadWindow,type LoadConfigurationPort} from '../../application/loadConfigurations';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../application/energyUnit';
import {percentToRatio,ratioToPercent} from './previewUnits';
import type {ScenePreviewPort,ScenePvResult,ScenePvTier} from '../../infrastructure/scenePreviewBridge';
import {parseSimulationPreviewDefaults,type SimulationPreviewDefaults,type SimulationPreviewDefaultsPort} from '../../application/simulationPreviewDefaults';

const props=defineProps<{countryCode:string;sceneId:string;workingContextKey:string;businessMonth:string;
 weatherPort:WeatherResourcePort|null;savedAdvanced:PvAdvancedInputs|null;savedWeather:WeatherResourceReference|null;
 methods:PublishedSceneMethods|null;cableChoices:ProductRecord[];saveBusy:boolean;loadPort?:LoadConfigurationPort|null;
 selectedPanel?:ProductRecord|null;selectedInverter?:ProductRecord|null;professionalPort?:ScenePreviewPort|null;
 pvLimits?:ScenePvLimits|null;transformer?:SceneTransformer|null;defaultPort?:SimulationPreviewDefaultsPort|null}>();
const modelDefaults=shallowRef<SimulationPreviewDefaults|null>(null),defaultBusy=ref(false),defaultNotice=ref('');const defaultTouched=new Set<string>();let defaultEpoch=0;
const emit=defineEmits<{save:[value:{contextKey:string;advanced:PvAdvancedInputs;weatherReference:WeatherResourceReference|null}];countryChange:[country:string]} >();
const numericFields=[['tiltDeg','倾角','°'],['azimuthDeg','方位角','°'],['groundAlbedo','地面反射率','%'],
 ['modulesPerString','每串组件数','块'],['dcLengthM','直流线缆单程长度','m'],['acLengthM','交流线缆单程长度','m'],['powerFactor','交流功率因数','']] as const;
type NumericField=typeof numericFields[number][0];
function empty():PvAdvancedInputs{return {countryCode:props.countryCode,sceneId:props.sceneId,installationMode:'CUSTOM',
 tiltDeg:null,azimuthDeg:'0',groundAlbedo:'0.2',modulesPerString:null,dcLengthM:null,acLengthM:null,powerFactor:null,
 dcCable:null,acCable:null,sceneMethods:null};}
const draft=ref<PvAdvancedInputs>(empty()),dirty=ref(false),index=ref<WeatherDistribution|null>(null);
const albedoInput=ref('20'),albedoInvalid=ref(false);
watch(()=>draft.value,value=>{albedoInput.value=ratioToPercent(value.groundAlbedo??'');albedoInvalid.value=false;},{flush:'sync'});
function fieldValue(field:NumericField){return field==='groundAlbedo'?albedoInput.value:draft.value[field]??'';}
const province=ref(''),city=ref(''),county=ref(''),pinned=ref<WeatherResourceReference|null>(null);
const loading=ref(false),countyLoading=ref(false),locationError=ref(''),saveError=ref('');
const referenceNotice=ref('');
let indexEpoch=0,countyEpoch=0;
let tiltEdited=false;
const provinces=computed(()=>index.value?.regions.filter(row=>row.level==='PROVINCE')??[]);
const cities=computed(()=>index.value?.regions.filter(row=>row.level==='CITY'&&row.parentRegionObjectId===province.value)??[]);
const counties=computed(()=>index.value?.regions.filter(row=>row.level==='COUNTY'&&
 (city.value?row.parentRegionObjectId===city.value:row.parentRegionObjectId===province.value))??[]);
const fieldErrors=computed(()=>Object.fromEntries(numericFields.map(([field])=>{
 if(field==='groundAlbedo'&&albedoInvalid.value)return [field,'请填写0～100的地面反射率百分数。'];
 const candidate=empty();candidate[field]=draft.value[field];
 try{parsePvAdvancedInputs(candidate,props.countryCode);return [field,''];}
 catch{return [field,'请检查此项的数值与范围。'];}
})) as Record<NumericField,string>);
const invalid=computed(()=>Object.values(fieldErrors.value).some(Boolean));
const cables=computed(()=>props.cableChoices.filter(row=>row.draft.category==='MATERIAL'&&row.draft.subcategory==='CABLE'));
const loadWorkflow=shallowRef<LoadConfigurations|null>(null),energy=ref(''),energyUnit=ref<EnergyUnit>(readEnergyUnit()),loadError=ref('');
const loadChoices=computed(()=>[...(loadWorkflow.value?.platform??[]).map(row=>({key:'PLATFORM:'+row.policyId,id:row.policyId,name:row.name,source:'PLATFORM' as const})),
 ...(loadWorkflow.value?.personal??[]).map(row=>({key:'PERSONAL:'+row.id,id:row.id,name:row.name,source:'PERSONAL' as const}))]);
const loadChoice=computed(()=>loadWorkflow.value?.selectedId?loadWorkflow.value.source+':'+loadWorkflow.value.selectedId:'');
const loadWindow=computed(()=>rollingLoadWindow(new Date(Number(props.businessMonth.slice(0,4)),Number(props.businessMonth.slice(5))-1,1)));
const targetPeriod=computed(()=>futureScenePeriod(props.businessMonth));
const availableArea=ref(''),transformerCapacity=ref(''),transformerRatio=ref('');
// Roof is an independent UI choice, never an implicit tilt or area rule.
const roof=ref('FLAT'),utilizationPercent=ref('80'),projectionFactor=ref('1'),efficiencyPercent=ref('');
const touched=reactive({utilization:false,projection:false,efficiency:false});
function utilizationRatio(value=utilizationPercent.value):string{
 if(!/^\d+(?:\.\d{1,22})?$/.test(value))throw Error('PV_UTILIZATION_INVALID');
 const [whole,fraction='']=value.split('.'),scale=10n**24n;
 const n=BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
 if(n<=0n||n>100n*scale)throw Error('PV_UTILIZATION_INVALID');
 const ratio=n/100n,tail=(ratio%scale).toString().padStart(24,'0').replace(/0+$/,'');
 return (ratio/scale).toString()+(tail?'.'+tail:'');
}
watch(()=>[props.methods,props.workingContextKey,props.countryCode,props.sceneId] as const,()=>{
 const parameters=props.methods?.configuration.methods.find(row=>row.methodId==='PV_AREA')?.parameters;
 const u=parameters?.areaUtilizationRatio;
 if(!touched.utilization&&u){const [w,f='']=u.split('.'),scale=10n**24n;
  const n=(BigInt(w!)*scale+BigInt(f.padEnd(24,'0')))*100n,tail=(n%scale).toString().padStart(24,'0').replace(/0+$/,'');
  utilizationPercent.value=(n/scale).toString()+(tail?'.'+tail:'');
 }else if(!touched.utilization)utilizationPercent.value='80';
 if(!touched.projection)projectionFactor.value=parameters?.projectionFactor??'1';
 const efficiency=props.methods?.configuration.pvTier?.totalEfficiencyRatio;
 if(!touched.efficiency&&efficiency){const [w,f='']=efficiency.split('.'),scale=10n**24n;
  const n=(BigInt(w!)*scale+BigInt(f.padEnd(24,'0')))*100n,tail=(n%scale).toString().padStart(24,'0').replace(/0+$/,'');
  efficiencyPercent.value=(n/scale).toString()+(tail?'.'+tail:'');
 }else if(props.methods&&!efficiency)efficiencyPercent.value='';
 applyModelDefaults();
},{immediate:true});
const previewResult=shallowRef<ScenePvResult|null>(null),previewBusy=ref(false),previewError=ref('');let previewEpoch=0;
function invalidatePreview(){++previewEpoch;previewResult.value=null;previewBusy.value=false;previewError.value='';}
watch(()=>[props.workingContextKey,props.countryCode,props.pvLimits,props.transformer] as const,()=>{
 availableArea.value=props.pvLimits?.availableAreaM2??'1000';transformerCapacity.value=props.transformer?.ratedCapacityKva??'630';
 transformerRatio.value=ratioToPercent(props.transformer?.safetyRatio??'0.9');
 applyModelDefaults();
},{immediate:true});
watch(()=>[draft.value,pinned.value,props.selectedPanel,props.selectedInverter,props.methods,props.professionalPort,
 props.weatherPort,props.workingContextKey,props.countryCode,props.sceneId,props.businessMonth,props.pvLimits,props.transformer,
 roof.value,utilizationPercent.value,projectionFactor.value,efficiencyPercent.value,availableArea.value,transformerCapacity.value,transformerRatio.value,loadWorkflow.value?.result] as const,invalidatePreview,{deep:true,flush:'sync'});
async function generatePv(){
 if(previewBusy.value)return;previewResult.value=null;previewError.value='';
 const load=loadWorkflow.value?.result,professional=props.professionalPort,weather=props.weatherPort;
 if(!load){previewError.value='请先生成负荷预览。';return;}
 if(!props.selectedPanel){previewError.value='请选择光伏组件。';return;}
 if(!props.methods?.configuration.pvTier){previewError.value='请先更新并选择光伏测算参数。';return;}
 if(!pinned.value){previewError.value='请选择模拟区县。';return;}
 if(!professional||!weather||!props.methods){previewError.value='当前条件暂时无法计算，请核对所选配置后重试。';return;}
 if(albedoInvalid.value){previewError.value='请修正地面反射率的百分数输入。';return;}
 let safety:string;
 try{safety=percentToRatio(transformerRatio.value);if(!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(safety)||!/[1-9]/.test(safety))throw Error();}
 catch{previewError.value='变压器可用比例请填写大于0、不超过100的百分数。';return;}
 let limits:ReturnType<typeof scenePvTierLimitsFromArea>,totalEfficiencyRatio:string;
 let areaCoefficients:{areaUtilizationRatio:string;projectionFactor:string};
 try{totalEfficiencyRatio=utilizationRatio(efficiencyPercent.value);}
 catch{previewError.value='请填写大于0、不超过100%的光伏档位测算总效率。';return;}
 try{areaCoefficients={areaUtilizationRatio:utilizationRatio(),projectionFactor:projectionFactor.value};
  limits=scenePvTierLimitsFromArea(props.selectedPanel,availableArea.value,areaCoefficients);}
 catch{previewError.value='请核对可用面积、面积利用率、投影系数与组件尺寸、额定功率。';return;}
 const ticket=++previewEpoch;previewBusy.value=true;
 try{const mappedLoad=mapSceneLoadToPeriod(load,{start:loadWindow.value.historyWindowStart,endExclusive:loadWindow.value.historyWindowEndExclusive},targetPeriod.value);
 const result=await previewScenePv({countryCode:props.countryCode,load:mappedLoad,period:targetPeriod.value,panel:props.selectedPanel,
  advanced:{countryCode:props.countryCode,sceneId:props.sceneId,tiltDeg:draft.value.tiltDeg,azimuthDeg:draft.value.azimuthDeg===null?null:rotatePvAzimuth(draft.value.azimuthDeg),groundAlbedo:draft.value.groundAlbedo},
  methods:props.methods,weather:pinned.value,limits,areaCoefficients,totalEfficiencyRatio,
  transformer:{ratedCapacityKva:transformerCapacity.value||null,safetyRatio:safety,
   importLimitKw:props.transformer?.importLimitKw??null,exportLimitKw:props.transformer?.exportLimitKw??null,
   monthlyDemandLimitKw:{...props.transformer?.monthlyDemandLimitKw??{}}}},weather,professional);
  if(ticket===previewEpoch)previewResult.value=result;
 }catch{if(ticket===previewEpoch)previewError.value='模拟未完成，请核对可用面积、变压器参数、高级配置和资源后重试。';}
 finally{if(ticket===previewEpoch)previewBusy.value=false;}
}
const pvLabels:Record<ScenePvTier['kind'],string>={CONSUMPTION_90:'90%消纳',CONSUMPTION_80:'80%消纳',CONSUMPTION_70:'70%消纳',
 CONSUMPTION_60:'60%消纳',CONSUMPTION_50:'50%消纳',TRANSFORMER:'变压器容量',AREA:'可用面积'};
function pvStatus(row:ScenePvTier){
 if(row.status==='SUCCESS'&&row.kind==='TRANSFORMER')return '按变压器可用容量计算'+(row.fitsAvailableArea===false?'；不能在当前面积落地':'');
 if(row.status==='SUCCESS'&&row.kind==='AREA')return '按可用面积计算';
 if(row.kind==='TRANSFORMER'&&row.fitsAvailableArea===false)return '不能在当前面积落地';
 if(row.kind.startsWith('CONSUMPTION_')&&row.status==='SUCCESS'&&row.fitsAvailableArea===false)return '可用面积不足';
 return row.status==='AREA_LIMIT_REACHED'?'已达面积上限':row.status==='SIMULATION_LIMIT_REACHED'?'达到本次模拟上限，真正最大容量未确定':row.status==='SUCCESS'?'已计算':row.status==='NO_MODULE_FITS'?'不配置':row.status==='TARGET_NOT_REACHABLE'?'未达目标':'无法计算';
}
function percentage(value:string|null){return value===null?'-':new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(Number(value)*100)+'%';}
let loadEpoch=0;
watch(()=>[props.loadPort,props.countryCode,props.workingContextKey,props.businessMonth] as const,async()=>{
 const ticket=++loadEpoch;loadWorkflow.value?.close();loadWorkflow.value=null;energy.value=convertEnergy('100','万kWh',energyUnit.value);loadError.value='';
 if(!props.loadPort)return;
 const workflow=reactive(new LoadConfigurations(props.loadPort));loadWorkflow.value=workflow;
 await workflow.open(props.countryCode,Number(props.businessMonth.slice(0,4)));if(ticket!==loadEpoch)workflow.close();
},{immediate:true});
function chooseLoad(key:string){const chosen=loadChoices.value.find(row=>row.key===key);loadWorkflow.value?.select(chosen?.source??'PLATFORM',chosen?.id??'');loadError.value='';}
watch(energyUnit,(unit,previous)=>{saveEnergyUnit(unit);try{energy.value=convertEnergy(energy.value,previous,unit);}catch{loadError.value='请输入有效的电量数值。';}},{flush:'sync'});
watch(()=>{try{return convertEnergy(energy.value,energyUnit.value,'kWh');}catch{return 'INVALID:'+energy.value;}},()=>{loadWorkflow.value?.changed();loadError.value='';});
async function generateLoad(){
 const workflow=loadWorkflow.value;if(!workflow||workflow.busy)return;
 try{loadError.value='';await workflow.generate({year:Number(props.businessMonth.slice(0,4)),inputMode:'ANNUAL_ENERGY',
  energy:convertEnergy(energy.value,energyUnit.value,'kWh'),billingMonth:null,historyWindowStart:loadWindow.value.historyWindowStart,historyWindowEndExclusive:loadWindow.value.historyWindowEndExclusive});}
 catch{loadError.value='请输入有效的电量数值。';}
}

function edit(field:NumericField,value:string){defaultTouched.add(field);if(field==='tiltDeg'){tiltEdited=true;referenceNotice.value='';}
 if(field==='groundAlbedo'){albedoInput.value=value;albedoInvalid.value=false;
  try{draft.value.groundAlbedo=value===''?null:percentToRatio(value);}catch{albedoInvalid.value=true;draft.value.groundAlbedo=null;}}
 else draft.value[field]=value===''?null:value;dirty.value=true;saveError.value='';}
function installationChanged(){
 defaultTouched.add('installationMode');defaultTouched.add('tiltDeg');
 tiltEdited=true;
 referenceNotice.value='';
 dirty.value=true;saveError.value='';
 const values=props.methods?.configuration.pvGeneration;
 if(draft.value.installationMode==='FLAT')draft.value.tiltDeg='0';
 if(draft.value.installationMode==='BALANCED')draft.value.tiltDeg=values?.balancedTiltDeg??null;
 if(draft.value.installationMode==='ROOF')draft.value.tiltDeg=values?.roofTiltDeg??null;
 if(props.methods)draft.value.sceneMethods=JSON.parse(JSON.stringify(props.methods));
}
function cableChanged(field:'dcCable'|'acCable',id:string){
 const selected=cables.value.find(row=>row.productId===id);
 try{draft.value[field]=selected?productSnapshot('MATERIAL',selected):null;dirty.value=true;saveError.value='';}
 catch{saveError.value='所选线缆暂时不可用，请重新选择。';}
}
function clearCounty(){++countyEpoch;county.value='';pinned.value=null;countyLoading.value=false;locationError.value='';referenceNotice.value='';dirty.value=true;if(!tiltEdited&&draft.value.installationMode==='CUSTOM')draft.value.tiltDeg=null;}
function provinceChanged(){city.value='';clearCounty();}
function cityChanged(){clearCounty();}
async function countyChanged(){
 const ticket=++countyEpoch;pinned.value=null;dirty.value=true;locationError.value='';countyLoading.value=false;
 referenceNotice.value='';
 if(!tiltEdited&&draft.value.installationMode==='CUSTOM')draft.value.tiltDeg=null;
 if(!county.value||!index.value||!props.weatherPort)return;
 const selected=county.value,port=props.weatherPort,actual=index.value;
 countyLoading.value=true;
 try{const selection=await readSceneCountySelection(port,actual,selected);
  if(ticket===countyEpoch){pinned.value=selection.reference;
   if(!tiltEdited&&draft.value.installationMode==='CUSTOM'){
    draft.value.tiltDeg=selection.referenceTiltDeg;
    if(selection.referenceTiltDeg===null)referenceNotice.value='该地区暂无可用参考倾角，请手动填写。';
   }}}
 catch{if(ticket===countyEpoch)locationError.value='无法读取所选区县，请重新选择或重试。';}
 finally{if(ticket===countyEpoch)countyLoading.value=false;}
}
function showSavedLocation(){
 if(!pinned.value||!index.value)return;
 const chosen=index.value.regions.find(row=>row.regionObjectId===pinned.value!.regionObjectId&&row.level==='COUNTY');
 if(!chosen)return;
 county.value=chosen.regionObjectId;
 const parent=index.value.regions.find(row=>row.regionObjectId===chosen.parentRegionObjectId);
 if(parent?.level==='CITY'){city.value=parent.regionObjectId;province.value=parent.parentRegionObjectId??'';}
 else if(parent?.level==='PROVINCE'){province.value=parent.regionObjectId;city.value='';}
}
async function readIndex(){
 const ticket=++indexEpoch;++countyEpoch;index.value=null;loading.value=false;countyLoading.value=false;locationError.value='';
 if(!props.weatherPort)return;
 const port=props.weatherPort,countryCode=props.countryCode,month=props.businessMonth;loading.value=true;
 try{const value=await readSceneCountyIndex(port,countryCode,month);
  if(ticket===indexEpoch){index.value=value;showSavedLocation();}}
 catch{if(ticket===indexEpoch)locationError.value='暂时无法读取地区，请重试。';}
 finally{if(ticket===indexEpoch)loading.value=false;}
}
function reset(){
 defaultTouched.clear();
 tiltEdited=false;
 referenceNotice.value='';
 dirty.value=false;saveError.value='';province.value='';city.value='';county.value='';draft.value=empty();pinned.value=null;
 if(props.savedAdvanced?.countryCode===props.countryCode&&props.savedAdvanced.sceneId===props.sceneId){
  tiltEdited=true;
  try{draft.value=parsePvAdvancedInputs(JSON.parse(JSON.stringify(props.savedAdvanced)),props.countryCode);
   if(draft.value.azimuthDeg!==null)draft.value.azimuthDeg=rotatePvAzimuth(draft.value.azimuthDeg);
  }catch{saveError.value='暂时无法读取已保存配置。';}
 }
 if(props.savedWeather?.countryCode===props.countryCode&&props.savedWeather.sourceYear===2024)
  pinned.value=JSON.parse(JSON.stringify(props.savedWeather));
 applyModelDefaults();void readIndex();
}
function applyModelDefaults(){
 const record=modelDefaults.value;if(!record)return;
 const saved=props.savedAdvanced?.countryCode===props.countryCode&&props.savedAdvanced.sceneId===props.sceneId;
 const simple={roof,availableAreaM2:availableArea,ratedCapacityKva:transformerCapacity,safetyRatio:transformerRatio,areaUtilizationRatio:utilizationPercent,projectionFactor,totalEfficiencyRatio:efficiencyPercent};
 let advanced={...draft.value};
 for(const [key,value] of Object.entries(record.defaults)){
  if(defaultTouched.has(key)||saved&&(key==='installationMode'||numericFields.some(([field])=>field===key))||key==='availableAreaM2'&&props.pvLimits?.availableAreaM2!=null||['ratedCapacityKva','safetyRatio'].includes(key)&&props.transformer!=null)continue;
  if(key in simple)simple[key as keyof typeof simple].value=value===null?'':['safetyRatio','areaUtilizationRatio','totalEfficiencyRatio'].includes(key)?ratioToPercent(value as string):value as string;
  else if(key==='installationMode')advanced.installationMode=(value??'') as PvAdvancedInputs['installationMode'];
  else if(numericFields.some(([field])=>field===key))advanced[key as NumericField]=value as string|null;
  if(key==='tiltDeg')tiltEdited=true;
 }
 if(!saved&&Object.hasOwn(record.defaults,'installationMode')&&!Object.hasOwn(record.defaults,'tiltDeg')&&!defaultTouched.has('tiltDeg')){
  const config=props.methods?.configuration.pvGeneration;
  if(advanced.installationMode==='FLAT'){advanced.tiltDeg='0';tiltEdited=true;}
  else if(advanced.installationMode==='BALANCED'){advanced.tiltDeg=config?.balancedTiltDeg??null;tiltEdited=true;}
  else if(advanced.installationMode==='ROOF'){advanced.tiltDeg=config?.roofTiltDeg??null;tiltEdited=true;}
 }
 draft.value=advanced;
}
function resetRemovedDefaults(previous:SimulationPreviewDefaults|null,next:SimulationPreviewDefaults|null){
 if(!previous)return;
 const saved=props.savedAdvanced?.countryCode===props.countryCode&&props.savedAdvanced.sceneId===props.sceneId,original=empty(),advanced={...draft.value};
 const simple={roof:['FLAT',roof],availableAreaM2:[props.pvLimits?.availableAreaM2??'1000',availableArea],ratedCapacityKva:[props.transformer?.ratedCapacityKva??'630',transformerCapacity],safetyRatio:[ratioToPercent(props.transformer?.safetyRatio??'0.9'),transformerRatio],areaUtilizationRatio:[ratioToPercent(props.methods?.configuration.methods.find(row=>row.methodId==='PV_AREA')?.parameters.areaUtilizationRatio??'0.8'),utilizationPercent],projectionFactor:[props.methods?.configuration.methods.find(row=>row.methodId==='PV_AREA')?.parameters.projectionFactor??'1',projectionFactor],totalEfficiencyRatio:[ratioToPercent(props.methods?.configuration.pvTier?.totalEfficiencyRatio??''),efficiencyPercent]} as const;
 for(const key of Object.keys(previous.defaults))if(!Object.hasOwn(next?.defaults??{},key)&&!defaultTouched.has(key)){
  if(key in simple){const [value,target]=simple[key as keyof typeof simple];target.value=value;}
  else if(!saved&&key==='installationMode')advanced.installationMode=original.installationMode;
  else if(!saved&&numericFields.some(([field])=>field===key))advanced[key as NumericField]=original[key as NumericField];
  if(!saved&&key==='tiltDeg')tiltEdited=false;
  if(!saved&&key==='installationMode'&&!Object.hasOwn(next?.defaults??{},'tiltDeg')&&!defaultTouched.has('tiltDeg')){advanced.tiltDeg=null;tiltEdited=false;}
 }
 draft.value=advanced;
}
function markDefaultTouched(event:Event){const input=event.target;if(!(input instanceof HTMLInputElement||input instanceof HTMLSelectElement))return;
 const key=Object.entries({roof:'data-pv-roof',availableAreaM2:'data-scene-area',ratedCapacityKva:'data-scene-transformer',safetyRatio:'data-scene-transformer-ratio',areaUtilizationRatio:'data-pv-utilization-percent',projectionFactor:'data-pv-projection-factor',totalEfficiencyRatio:'data-pv-tier-efficiency'}).find(([,attribute])=>input.hasAttribute(attribute))?.[0];if(key)defaultTouched.add(key);
}
async function readModelDefaults(refresh=false){
 if(defaultBusy.value&&refresh)return;const ticket=++defaultEpoch,port=props.defaultPort,owner=props.workingContextKey;defaultNotice.value='';if(!port)return;
 defaultBusy.value=true;
 try{const value=parseSimulationPreviewDefaults(await port.read(refresh),'PV');if(ticket!==defaultEpoch||port!==props.defaultPort||owner!==props.workingContextKey)return;
  resetRemovedDefaults(modelDefaults.value,value);modelDefaults.value=value;applyModelDefaults();if(refresh)defaultNotice.value=value?'默认设置已更新。':'暂无可更新的默认设置。';
 }catch{if(ticket===defaultEpoch)defaultNotice.value='默认设置暂时无法读取，请重试；仍可手动填写测算参数。';}
 finally{if(ticket===defaultEpoch)defaultBusy.value=false;}
}
function save(){
 saveError.value='';if(props.saveBusy||countyLoading.value)return;
 if(invalid.value){saveError.value='请先修正标出的输入项。';return;}
 try{const stored=JSON.parse(JSON.stringify(draft.value)) as PvAdvancedInputs;
  if(stored.azimuthDeg!==null)stored.azimuthDeg=rotatePvAzimuth(stored.azimuthDeg);
  const advanced=parsePvAdvancedInputs(stored,props.countryCode);
  emit('save',{contextKey:props.workingContextKey,advanced,weatherReference:pinned.value?{...pinned.value}:null});}
 catch{saveError.value='请检查所选配置后再保存。';}
}
watch(()=>[props.countryCode,props.workingContextKey],reset,{immediate:true});
watch(()=>props.sceneId,()=>{
 draft.value.sceneId=props.sceneId;draft.value.sceneMethods=null;
 if(!dirty.value&&props.savedAdvanced?.countryCode===props.countryCode&&props.savedAdvanced.sceneId===props.sceneId){
  tiltEdited=true;
  try{draft.value=parsePvAdvancedInputs(JSON.parse(JSON.stringify(props.savedAdvanced)),props.countryCode);
   if(draft.value.azimuthDeg!==null)draft.value.azimuthDeg=rotatePvAzimuth(draft.value.azimuthDeg);
  }catch{saveError.value='暂时无法读取已保存配置。';}
 }
});
watch(()=>[props.weatherPort,props.businessMonth],()=>{void readIndex();});
watch(()=>[props.savedAdvanced,props.savedWeather],()=>{if(!dirty.value)reset();});
watch(()=>[props.defaultPort,props.countryCode,props.workingContextKey] as const,()=>{++defaultEpoch;modelDefaults.value=null;defaultBusy.value=false;void readModelDefaults(false);});
void readModelDefaults(false);
onBeforeUnmount(()=>{++defaultEpoch;++indexEpoch;++countyEpoch;++loadEpoch;++previewEpoch;loadWorkflow.value?.close();});
</script>

<template>
 <section class="preview-inputs" aria-label="场景模拟输入" @input="markDefaultTouched" @change="markDefaultTouched">
  <div v-if="defaultPort"><button data-preview-default-refresh type="button" :disabled="defaultBusy" :aria-busy="defaultBusy" @click="readModelDefaults(true)">{{defaultBusy?'更新中…':'更新默认设置'}}</button><p v-if="defaultNotice" data-preview-default-notice role="status">{{defaultNotice}}</p></div>
  <fieldset class="location" data-pv-input-row="location"><legend>模拟地区</legend>
   <label>国家/地区<select data-preview-country :value="countryCode" @change="emit('countryChange',($event.target as HTMLSelectElement).value)"><option value="CN">中国</option><option value="VN">越南</option></select></label>
   <label>省级区域<select data-preview-province v-model="province" :disabled="loading||!weatherPort" @change="provinceChanged">
    <option value="">请选择省级区域</option><option v-for="row in provinces" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <label>市<select data-preview-city v-model="city" :disabled="loading||!province||!cities.length" @change="cityChanged">
    <option value="">请选择市</option><option v-for="row in cities" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <label>区县<select data-preview-county v-model="county" :disabled="loading||!province||!counties.length" @change="countyChanged">
    <option value="">请选择区县</option><option v-for="row in counties" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <p v-if="loading||countyLoading" role="status">正在读取地区…</p>
   <p v-if="locationError" role="alert">{{locationError}} <button type="button" @click="readIndex">重试</button></p>
   <p v-else-if="referenceNotice" role="status">{{referenceNotice}}</p>
  </fieldset>
  <fieldset class="location" data-pv-input-row="load"><legend>用电量与负荷</legend>
   <label>负荷配置<select data-scene-load-choice :value="loadChoice" :disabled="loadWorkflow?.busy" @change="chooseLoad(($event.target as HTMLSelectElement).value)">
    <option value="">请选择负荷配置</option><option v-for="row in loadChoices" :key="row.key" :value="row.key">{{row.name}}</option></select></label>
   <label>截至上月12个月用电量<span class="unit-input"><input data-scene-energy v-model="energy" inputmode="decimal" /><select data-scene-energy-unit v-model="energyUnit" aria-label="电量单位"><option value="kWh">kWh</option><option value="万kWh">万kWh</option></select></span></label>
   <label>模拟期间<output>{{targetPeriod.start}} 至 {{targetPeriod.endExclusive}}（不含）</output></label>
   <button type="button" data-scene-load-preview :disabled="loadWorkflow?.busy||!loadWorkflow?.current||!energy" @click="generateLoad">{{loadWorkflow?.busy?'正在读取与计算…':'生成负荷预览'}}</button>
   <p v-if="loadError||loadWorkflow?.error" role="alert">{{loadError||loadWorkflow?.error}}</p>
   <p v-if="loadWorkflow?.result" data-scene-load-result role="status">负荷预览已生成：{{loadWorkflow.result.hours.length}}小时。</p>
  </fieldset>
  <fieldset class="location" data-pv-input-row="scene"><legend>场景与设备</legend>
   <slot name="scene"><label>应用场景<output>{{sceneId}}</output></label></slot>
   <label>变压器额定容量<span class="unit-input"><input data-scene-transformer v-model="transformerCapacity" inputmode="decimal" /><span data-preview-unit>kVA</span></span></label>
   <slot name="equipment"><label>光伏组件<output>{{selectedPanel?.draft.name||'请选择组件'}}</output></label><label>逆变器<output>{{selectedInverter?.draft.name||'请选择逆变器'}}</output></label></slot>
  </fieldset>
  <fieldset class="location" data-pv-input-row="area"><legend>屋顶与可用面积</legend>
   <label>屋顶类型<select data-pv-roof v-model="roof"><option value="">请选择屋顶类型</option><option value="FLAT">平屋顶</option><option value="SLOPED">斜屋顶</option><option value="COLOR_STEEL">彩钢瓦屋顶</option></select></label>
   <label>可用面积<span class="unit-input"><input data-scene-area v-model="availableArea" inputmode="decimal" /><span data-preview-unit>m²</span></span></label>
   <label>面积利用率<span class="unit-input"><input data-pv-utilization-percent v-model="utilizationPercent" @input="touched.utilization=true" inputmode="decimal" /><span data-preview-unit>%</span></span></label>
   <label>光伏档位测算总效率<span class="unit-input"><input data-pv-tier-efficiency v-model="efficiencyPercent" @input="touched.efficiency=true" inputmode="decimal" /><span data-preview-unit>%</span></span></label>
   <button v-if="professionalPort" type="button" data-scene-pv-preview :disabled="previewBusy||countyLoading||loadWorkflow?.busy" @click="generatePv">{{previewBusy?'正在计算…':'档位模拟'}}</button>
  </fieldset>
  <details open><summary>高级配置</summary>
   <div class="advanced-fields">
    <label>投影系数<input data-pv-projection-factor v-model="projectionFactor" @input="touched.projection=true" inputmode="decimal" /></label>
    <label>变压器可用比例<span class="unit-input"><input data-scene-transformer-ratio v-model="transformerRatio" inputmode="decimal" /><span data-preview-unit>%</span></span></label>
    <label>安装方式<select data-pv-installation v-model="draft.installationMode" @change="installationChanged">
     <option value="CUSTOM">自定义</option><option value="FLAT">水平安装</option><option value="BALANCED">均衡安装</option><option value="ROOF">屋顶安装</option></select></label>
    <label v-for="[field,label,unit] in numericFields" :key="field">{{label}}
     <span class="unit-input"><input :data-pv-field="field" :value="fieldValue(field)" :inputmode="field==='modulesPerString'?'numeric':'decimal'"
      :aria-invalid="!!fieldErrors[field]" :aria-describedby="fieldErrors[field]?'pv-field-error-'+field:undefined"
      @input="edit(field,($event.target as HTMLInputElement).value)" /><span v-if="unit" data-preview-unit>{{unit}}</span></span>
     <span v-if="fieldErrors[field]" :id="'pv-field-error-'+field" class="field-error">{{fieldErrors[field]}}</span></label>
    <label v-for="[field,label] in ([['dcCable','直流线缆'],['acCable','交流线缆']] as const)" :key="field">{{label}}
     <select :data-pv-cable="field" :value="draft[field]?.product.productId??''" @change="cableChanged(field,($event.target as HTMLSelectElement).value)">
      <option value="">请选择线缆</option>
      <option v-if="draft[field]&&!cables.some(row=>row.productId===draft[field]!.product.productId)" :value="draft[field]!.product.productId">{{draft[field]!.product.draft.name}}</option>
      <option v-for="row in cables" :key="row.productId" :value="row.productId">{{row.draft.name}}</option></select></label>
   </div>
   <p v-if="saveError" role="alert">{{saveError}}</p>
   <div class="actions"><small data-preview-save-note>面积等填写只用于这次预览</small><button type="button" data-preview-save :disabled="saveBusy||countyLoading" @click="save">{{saveBusy?'正在保存…':'保存安装、线缆及地区'}}</button></div>
  </details>
  <p v-if="previewError" data-scene-preview-error role="alert">{{previewError}}</p>
  <div v-if="previewResult" data-scene-pv-result class="table-wrap"><table><thead><tr><th>容量建议</th><th>建议容量（kW）</th><th>组件数量（块）</th><th>实际装机（kW）</th><th>实际消纳率</th><th>所需面积（m²）</th><th>结果</th></tr></thead>
   <tbody><tr v-for="row in previewResult.tiers" :key="row.kind"><th scope="row">{{pvLabels[row.kind]}}</th><td>{{row.capacityKw??'-'}}</td><td>{{row.moduleCount===0?'不配置':row.moduleCount??'-'}}</td><td>{{row.installedCapacityKw??'-'}}</td><td>{{percentage(row.actualConsumptionRatio)}}</td><td>{{row.requiredAreaM2??'-'}}</td><td>{{pvStatus(row)}}</td></tr></tbody>
  </table></div>
 </section>
</template>

<style scoped>
.unit-input{display:flex;align-items:center;gap:.5rem;min-width:0}.unit-input input{flex:1;width:0}.unit-input select,[data-preview-unit]{flex:none;white-space:nowrap}
.table-wrap{overflow:auto}table{border-collapse:collapse;width:100%}th,td{border:1px solid var(--approved-line);padding:.75rem;text-align:center;white-space:nowrap}thead th{background:var(--approved-paper)}[data-scene-pv-preview]{background:var(--approved-blue);color:var(--approved-paper)}
.actions{align-items:center;gap:1rem;flex-wrap:wrap}[data-preview-save-note]{font-size:var(--desktop-font-small);opacity:.75}
.preview-inputs{display:grid;gap:1.25rem;color:var(--approved-ink)}fieldset{border:1px solid var(--approved-line);border-radius:.6rem;padding:1rem;margin:0}legend,summary{font-weight:600}summary{cursor:pointer;padding:.5rem 0}.location,.advanced-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:1rem}.location p{grid-column:1/-1}label{display:grid;align-content:start;gap:.5rem}button,input,select{font:inherit;color:inherit;min-width:0;border:1px solid var(--approved-line);border-radius:.6rem;padding:.75rem 1rem;background:var(--approved-paper)}button{cursor:pointer}button:disabled,select:disabled{cursor:default;opacity:.6}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--approved-blue);outline-offset:2px}input[aria-invalid=true]{border-width:2px}.field-error{font-size:var(--desktop-font-caption)}.actions{display:flex;justify-content:flex-end}[data-preview-save]{background:var(--approved-blue);color:var(--approved-paper)}p{margin:0}
/* Slot-owned equipment selectors must also shrink inside their grid track. */
.location :deep(label),.advanced-fields label{min-width:0}
.location :deep(input),.location :deep(select),.advanced-fields input,.advanced-fields select{min-width:0;max-width:100%;box-sizing:border-box}
</style>
