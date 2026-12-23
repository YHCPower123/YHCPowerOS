<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import {productApi,type ProductRecord,type SceneEntry} from '../../api/products';
import {listLoadConfigurations,previewLoadPolicy,rollingLoadWindow,type ConfigurationCatalog,type LoadPreviewRequest,type LoadPreviewResult} from '../../api/loadPolicy';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../api/energyUnit';
import {percentToRatio} from './previewUnits';
import {scenePreviewApi,futureScenePeriod,mapSceneLoadToPeriod,type SceneLocationOptions,type ScenePvPreviewInputs,type ScenePvResult,type ScenePvTier} from '../../api/scenePreview';
import type {PublishedMethods} from '../../api/sceneMethods';
import {fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type SimulationPreviewDefaults} from '../../api/systemSettings';

const props=defineProps<{country:'CN'|'VN';entry:SceneEntry;methods:PublishedMethods|null;businessMonth:string;
 limits?:ScenePvPreviewInputs['limits']|null;matchedRoles?:Record<string,string[]>}>();
const emit=defineEmits<{countryChange:[country:'CN'|'VN']}>();
const modelDefaults=shallowRef<SimulationPreviewDefaults|null>(null),defaultBusy=ref(false),defaultNotice=ref(''),defaultError=ref(false);
const defaultTouched=new Set<string>();let defaultEpoch=0;
const options=shallowRef<Record<'PV_MODULE'|'PV_INVERTER'|'MATERIAL',ProductRecord[]>>({PV_MODULE:[],PV_INVERTER:[],MATERIAL:[]});
const locations=shallowRef<SceneLocationOptions|null>(null),loads=shallowRef<ConfigurationCatalog|null>(null);
const ids=ref({panel:'',inverter:'',dcCable:'',acCable:'',province:'',city:'',county:'',load:''});
const fields=[['tiltDeg','安装倾角','°'],['azimuthDeg','安装方位角','°'],['groundAlbedo','地面反射率','%'],
 ['modulesPerString','每串组件数量','块'],['dcLengthM','直流线缆单程长度','m'],['acLengthM','交流线缆单程长度','m'],['powerFactor','交流功率因数','']] as const;
type AdvancedField=typeof fields[number][0];
function emptyAdvanced():Record<AdvancedField,string>{return {tiltDeg:'',azimuthDeg:'0',groundAlbedo:'20',modulesPerString:'',dcLengthM:'',acLengthM:'',powerFactor:''};}
const advanced=ref(emptyAdvanced()),installation=ref(''),energy=ref(''),unit=ref<EnergyUnit>(readEnergyUnit());
const tiltEdited=ref(false);let countyEpoch=0;
const referenceNotice=ref('');
const area=ref(''),transformer=ref(''),safety=ref(''),roof=ref(''),utilizationPercent=ref(''),projectionFactor=ref(''),efficiencyPercent=ref('');
const touched={utilization:false,projection:false,efficiency:false};
function utilizationRatio(value=utilizationPercent.value):string{
 if(!/^\d+(?:\.\d{1,22})?$/.test(value))throw Error('PV_UTILIZATION_INVALID');
 const [whole,fraction='']=value.split('.'),scale=10n**24n;
 const n=BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
 if(n<=0n||n>100n*scale)throw Error('PV_UTILIZATION_INVALID');
 const ratio=n/100n,tail=(ratio%scale).toString().padStart(24,'0').replace(/0+$/,'');
 return (ratio/scale).toString()+(tail?'.'+tail:'');
}
function readAreaParameters(){
 const parameters=props.methods?.configuration.methods.find(row=>row.methodId==='PV_AREA')?.parameters;
 const u=parameters?.areaUtilizationRatio;
 if(!touched.utilization&&u){const [w,f='']=u.split('.');const digits=f.padEnd(24,'0');
  const n=(BigInt(w!)*10n**24n+BigInt(digits))*100n,tail=(n%(10n**24n)).toString().padStart(24,'0').replace(/0+$/,'');
  utilizationPercent.value=(n/(10n**24n)).toString()+(tail?'.'+tail:'');
 }else if(!touched.utilization)utilizationPercent.value='80';
 if(!touched.projection)projectionFactor.value=parameters?.projectionFactor??'1';
 const efficiency=props.methods?.configuration.pvTier?.totalEfficiencyRatio;
 if(!touched.efficiency&&efficiency){const [w,f='']=efficiency.split('.'),scale=10n**24n;
  const n=(BigInt(w!)*scale+BigInt(f.padEnd(24,'0')))*100n,tail=(n%scale).toString().padStart(24,'0').replace(/0+$/,'');
  efficiencyPercent.value=(n/scale).toString()+(tail?'.'+tail:'');
 }else if(props.methods&&!efficiency)efficiencyPercent.value='';
 applyModelDefaults();
}
watch(()=>props.methods,readAreaParameters,{immediate:true});
const loading=ref(false),readError=ref(''),busy=ref(false),error=ref('');
const result=shallowRef<ScenePvResult|null>(null);let readEpoch=0,previewEpoch=0,controller:AbortController|null=null;
const association=computed(()=>props.matchedRoles?{roles:props.matchedRoles}:props.entry.current?.association??props.entry.reference);
function orderedProducts(category:'PV_MODULE'|'PV_INVERTER',references:string[]){return references.map(id=>options.value[category].find(row=>row.productId===id&&row.status==='PUBLISHED')).filter((row):row is ProductRecord=>!!row);}
const panels=computed(()=>orderedProducts('PV_MODULE',association.value.roles.PV_MODULE??[]));
const inverterIds=computed(()=>Object.entries(association.value.roles).filter(([role])=>role.startsWith('PV_INVERTER')).flatMap(([,values])=>values));
const inverters=computed(()=>orderedProducts('PV_INVERTER',inverterIds.value));
watch(()=>[panels.value,inverters.value],()=>{
 if(!panels.value.some(row=>row.productId===ids.value.panel))ids.value.panel=panels.value[0]?.productId??'';
 if(!inverters.value.some(row=>row.productId===ids.value.inverter))ids.value.inverter=inverters.value[0]?.productId??'';
},{immediate:true});
const cables=computed(()=>options.value.MATERIAL.filter(row=>row.draft.subcategory==='CABLE'));
const provinces=computed(()=>locations.value?.regions.filter(r=>r.level==='PROVINCE')??[]);
const cities=computed(()=>locations.value?.regions.filter(r=>r.level==='CITY'&&r.parentRegionObjectId===ids.value.province)??[]);
const counties=computed(()=>locations.value?.regions.filter(r=>r.level==='COUNTY'&&r.parentRegionObjectId===(ids.value.city||ids.value.province))??[]);
const publishedLoads=computed(()=>loads.value?.items.filter(row=>row.current.status==='PUBLISHED')??[]);
const window=computed(()=>rollingLoadWindow(new Date(Number(props.businessMonth.slice(0,4)),Number(props.businessMonth.slice(5))-1,1)));
function invalidate(){++previewEpoch;controller?.abort();controller=null;busy.value=false;error.value='';result.value=null;}
watch(()=>[ids.value,advanced.value,energy.value,unit.value,roof.value,utilizationPercent.value,projectionFactor.value,efficiencyPercent.value,area.value,transformer.value,safety.value,installation.value,
 props.methods,props.limits,props.entry,props.matchedRoles,props.businessMonth,props.country] as const,invalidate,{deep:true,flush:'sync'});
watch(()=>ids.value.province,()=>{ids.value.city='';ids.value.county='';});
watch(()=>ids.value.city,()=>{ids.value.county='';});
watch(()=>ids.value.county,async selected=>{
 const ticket=++countyEpoch;
 referenceNotice.value='';
 if(!tiltEdited.value&&installation.value==='CUSTOM')advanced.value.tiltDeg='';
 const resource=locations.value?.resources.find(row=>row.regionObjectId===selected&&row.level==='COUNTY'&&row.year===2024);
 if(!resource)return;
 try{const selection=await scenePreviewApi(props.country).countyReference(selected,resource.resourceVersion);
  if(ticket===countyEpoch&&!tiltEdited.value&&installation.value==='CUSTOM'){
   advanced.value.tiltDeg=selection.referenceTiltDeg??'';
   if(selection.referenceTiltDeg===null)referenceNotice.value='该地区暂无可用参考倾角，请手动填写。';
  }
 }catch{if(ticket===countyEpoch)error.value='无法读取所选区县的参考倾角，请重新选择或重试。';}
});
watch(unit,(value,prior)=>{saveEnergyUnit(value);try{energy.value=convertEnergy(energy.value,prior,value);}catch{error.value='请输入有效的电量。';}},{flush:'sync'});
const generatedLoad=shallowRef<LoadPreviewResult|null>(null);let loadEpoch=0;
let pendingLoad:{epoch:number;signature:string;promise:Promise<LoadPreviewResult>}|null=null;
function loadRequest():LoadPreviewRequest|null{
 const policy=publishedLoads.value.find(row=>row.policyId===ids.value.load);
 if(!policy?.current.policySnapshot||!policy.current.defaultParameters)return null;
 const {policyId:_,policyVersion:__,...policyValues}=policy.current.policySnapshot;
 try{return {draft:{policy:policyValues,defaultParameters:JSON.parse(JSON.stringify(policy.current.defaultParameters))},
  year:Number(props.businessMonth.slice(0,4)),inputMode:'ANNUAL_ENERGY',energy:convertEnergy(energy.value,unit.value,'kWh'),billingMonth:null,
  historyWindowStart:window.value.historyWindowStart,historyWindowEndExclusive:window.value.historyWindowEndExclusive};}catch{return null;}
}
const loadSignature=computed(()=>JSON.stringify([props.country,loadRequest()]));
watch(loadSignature,()=>{++loadEpoch;generatedLoad.value=null;pendingLoad=null;});
function setInstallation(){
 defaultTouched.add('installationMode');defaultTouched.add('tiltDeg');
 tiltEdited.value=true;
 referenceNotice.value='';
 const configured=props.methods?.configuration.pvGeneration;
 advanced.value.tiltDeg=installation.value==='FLAT'?'0':installation.value==='BALANCED'?configured?.balancedTiltDeg??'':
  installation.value==='ROOF'?configured?.roofTiltDeg??'':'';
}
function ratioPercent(value:string){const scale=10n**24n,[whole,tail='']=value.split('.');const amount=(BigInt(whole!)*scale+BigInt(tail.padEnd(24,'0')))*100n,part=(amount%scale).toString().padStart(24,'0').replace(/0+$/,'');return (amount/scale).toString()+(part?'.'+part:'');}
function applyModelDefaults(){
 const values=modelDefaults.value?.defaults;if(!values)return;
 const simple={roof,availableAreaM2:area,ratedCapacityKva:transformer,safetyRatio:safety,areaUtilizationRatio:utilizationPercent,projectionFactor,totalEfficiencyRatio:efficiencyPercent,installationMode:installation};
 const percentages=['safetyRatio','areaUtilizationRatio','totalEfficiencyRatio','groundAlbedo'];
 for(const [key,value] of Object.entries(values)){
  if(defaultTouched.has(key)||key==='availableAreaM2'&&props.limits?.availableAreaM2!=null)continue;
  const display=value===null?'':percentages.includes(key)?ratioPercent(value as string):value as string;
  if(key in simple)simple[key as keyof typeof simple].value=display;
  else if(fields.some(([field])=>field===key))advanced.value[key as AdvancedField]=display;
  if(key==='tiltDeg')tiltEdited.value=true;
 }
 if(Object.hasOwn(values,'installationMode')&&!Object.hasOwn(values,'tiltDeg')&&!defaultTouched.has('tiltDeg')){
  const config=props.methods?.configuration.pvGeneration;
  if(installation.value==='FLAT'){advanced.value.tiltDeg='0';tiltEdited.value=true;}
  else if(installation.value==='BALANCED'){advanced.value.tiltDeg=config?.balancedTiltDeg??'';tiltEdited.value=true;}
  else if(installation.value==='ROOF'){advanced.value.tiltDeg=config?.roofTiltDeg??'';tiltEdited.value=true;}
 }
}
function resetRemovedDefaults(previous:SimulationPreviewDefaults|null,next:SimulationPreviewDefaults){
 if(!previous)return;
 const original=emptyAdvanced(),simple={roof:['FLAT',roof],availableAreaM2:[props.limits?.availableAreaM2??'1000',area],ratedCapacityKva:['630',transformer],safetyRatio:['90',safety],installationMode:['CUSTOM',installation]} as const;
 for(const key of Object.keys(previous.defaults))if(!Object.hasOwn(next.defaults,key)&&!defaultTouched.has(key)){
  if(key in simple){const [value,target]=simple[key as keyof typeof simple];target.value=value;}
  else if(key in original)advanced.value[key as AdvancedField]=original[key as AdvancedField];
  if(key==='tiltDeg'){tiltEdited.value=false;}
  if(key==='installationMode'&&!Object.hasOwn(next.defaults,'tiltDeg')&&!defaultTouched.has('tiltDeg')){advanced.value.tiltDeg='';tiltEdited.value=false;}
 }
}
function markDefaultTouched(event:Event){
 const input=event.target;if(!(input instanceof HTMLInputElement||input instanceof HTMLSelectElement))return;
 const key=input.dataset.preview??Object.entries({roof:'data-pv-roof',availableAreaM2:'data-preview-area',ratedCapacityKva:'data-preview-transformer',safetyRatio:'data-preview-safety',areaUtilizationRatio:'data-pv-utilization-percent',projectionFactor:'data-pv-projection-factor',totalEfficiencyRatio:'data-pv-tier-efficiency'}).find(([,attribute])=>input.hasAttribute(attribute))?.[0];
 if(key)defaultTouched.add(key);
}
async function readModelDefaults(){
 if(defaultBusy.value)return;const ticket=++defaultEpoch;defaultBusy.value=true;defaultError.value=false;defaultNotice.value='正在读取默认设置…';
 try{const value=await fetchSimulationPreviewDefaults('PV');if(ticket===defaultEpoch){resetRemovedDefaults(modelDefaults.value,value);modelDefaults.value=value;readAreaParameters();defaultNotice.value='';}}
 catch{if(ticket===defaultEpoch){defaultError.value=true;defaultNotice.value='默认设置暂时无法读取，请重试；仍可手动填写测算参数。';}}
 finally{if(ticket===defaultEpoch)defaultBusy.value=false;}
}
async function saveModelDefaults(){
 if(defaultBusy.value)return;if(!modelDefaults.value){defaultError.value=true;defaultNotice.value='请先读取默认设置后再保存。';return;}
 const ticket=++defaultEpoch;defaultBusy.value=true;defaultError.value=false;defaultNotice.value='正在保存默认设置…';
 try{
  const decimal=(value:string,percentage=false)=>value===''?null:percentage?percentToRatio(value):value;
  const defaults:Record<string,unknown>={roof:roof.value||null,availableAreaM2:decimal(area.value),ratedCapacityKva:decimal(transformer.value),safetyRatio:decimal(safety.value,true),areaUtilizationRatio:decimal(utilizationPercent.value,true),projectionFactor:decimal(projectionFactor.value),totalEfficiencyRatio:decimal(efficiencyPercent.value,true),installationMode:installation.value||null,
   ...Object.fromEntries(fields.filter(([key])=>key!=='tiltDeg'||defaultTouched.has(key)||Object.hasOwn(modelDefaults.value!.defaults,key)).map(([key])=>[key,decimal(advanced.value[key],key==='groundAlbedo')]))};
  const value=await saveSimulationPreviewDefaults(modelDefaults.value,defaults);
  if(ticket===defaultEpoch){modelDefaults.value=value;defaultNotice.value='默认设置已保存。';}
 }catch(reason){if(ticket===defaultEpoch){defaultError.value=true;defaultNotice.value=reason instanceof Error?reason.message:'默认设置未保存，请重新读取后重试。';}}
 finally{if(ticket===defaultEpoch)defaultBusy.value=false;}
}
async function read(){
 ++countyEpoch;tiltEdited.value=false;
 referenceNotice.value='';
 const ticket=++readEpoch;invalidate();ids.value={panel:'',inverter:'',dcCable:'',acCable:'',province:'',city:'',county:'',load:''};
 defaultTouched.clear();advanced.value=emptyAdvanced();installation.value='CUSTOM';energy.value=convertEnergy('100','万kWh',unit.value);roof.value='FLAT';
 touched.utilization=false;touched.projection=false;touched.efficiency=false;readAreaParameters();area.value=props.limits?.availableAreaM2??'1000';transformer.value='630';safety.value='90';
 applyModelDefaults();options.value={PV_MODULE:[],PV_INVERTER:[],MATERIAL:[]};locations.value=null;loads.value=null;readError.value='';loading.value=true;
 const country=props.country,month=props.businessMonth;
 try{const api=scenePreviewApi(country);const [panel,inverter,cable,configuration,regions]=await Promise.all([api.products('PV_MODULE'),api.products('PV_INVERTER'),api.products('MATERIAL'),
  listLoadConfigurations(country),scenePreviewApi(country).locations(month)]);
  if(ticket!==readEpoch)return;options.value={PV_MODULE:panel,PV_INVERTER:inverter,MATERIAL:cable};loads.value=configuration;locations.value=regions;
 }catch{if(ticket===readEpoch)readError.value='暂时无法读取产品、负荷或地区，请检查连接和权限后重试。';}
 finally{if(ticket===readEpoch)loading.value=false;}
}
watch(()=>[props.country,props.businessMonth] as const,read,{immediate:true});
void readModelDefaults();
async function generate(){
 if(busy.value||loading.value)return;invalidate();
 const method=props.methods,policy=publishedLoads.value.find(row=>row.policyId===ids.value.load);
 const county=counties.value.find(row=>row.regionObjectId===ids.value.county);
 const resource=locations.value?.resources.find(row=>row.regionObjectId===county?.regionObjectId&&row.level==='COUNTY'&&row.year===2024);
 const selected=[panels.value.find(p=>p.productId===ids.value.panel)];
 const decimal=(value:string)=>/^\d{1,30}(?:\.\d{1,24})?$/.test(value);
 if(!method||method.countryCode!==props.country||method.sceneId!==props.entry.reference.sceneId||!method.configuration.pvTier
  ||!policy||!policy.current.policySnapshot||!policy.current.defaultParameters||!resource||selected.some(p=>!p)
  ||[energy.value,area.value,transformer.value,safety.value,advanced.value.tiltDeg,advanced.value.azimuthDeg,advanced.value.groundAlbedo].some(value=>!decimal(value))){
  error.value='请选择产品、负荷配置和模拟区县，并填写完整的电量、面积、变压器及高级输入。';return;
 }
 let areaCoefficients:NonNullable<ScenePvPreviewInputs['areaCoefficients']>,totalEfficiencyRatio:string;
 let groundAlbedo:string,safetyRatio:string;
 try{groundAlbedo=percentToRatio(advanced.value.groundAlbedo);safetyRatio=percentToRatio(safety.value);
  if(!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(groundAlbedo)||!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(safetyRatio)||!/[1-9]/.test(safetyRatio))throw Error();}
 catch{error.value='请核对地面反射率与变压器可用比例的百分数范围。';return;}
 try{totalEfficiencyRatio=utilizationRatio(efficiencyPercent.value);}
 catch{error.value='请填写大于0、不超过100%的光伏档位测算总效率。';return;}
 try{areaCoefficients={areaUtilizationRatio:utilizationRatio(),projectionFactor:projectionFactor.value};
  if(!decimal(projectionFactor.value)||!/[1-9]/.test(projectionFactor.value))throw Error('PV_PROJECTION_INVALID');}
 catch{error.value='请填写有效的面积利用率和投影系数。';return;}
 let azimuthDeg:string;
 try{azimuthDeg=rotateAzimuth(advanced.value.azimuthDeg);}
 catch{error.value='请填写0至360°之间的安装方位角。';return;}
 const limits={availableAreaM2:area.value};
 const pinned={country:props.country,scene:props.entry.reference.sceneId,method:JSON.parse(JSON.stringify(method)) as PublishedMethods,
  products:selected.map(p=>({productId:p!.productId,configurationVersion:p!.configurationVersion})),
  region:resource.regionObjectId,version:resource.resourceVersion,
  advanced:{tiltDeg:advanced.value.tiltDeg,azimuthDeg,groundAlbedo},limits,areaCoefficients,totalEfficiencyRatio,
  transformer:{ratedCapacityKva:transformer.value,safetyRatio,importLimitKw:null,exportLimitKw:null,monthlyDemandLimitKw:{}},
  sourcePeriod:{start:window.value.historyWindowStart,endExclusive:window.value.historyWindowEndExclusive},period:futureScenePeriod(props.businessMonth)};
 const request=loadRequest();if(!request){error.value='请检查负荷配置和电量。';return;}
 const ticket=++previewEpoch;controller=new AbortController();const signal=controller.signal;busy.value=true;
 try{if(!generatedLoad.value){const loadTicket=loadEpoch,signature=loadSignature.value;
   if(!pendingLoad||pendingLoad.epoch!==loadTicket||pendingLoad.signature!==signature){
    const owner={epoch:loadTicket,signature,promise:previewLoadPolicy(pinned.country,request)};
    pendingLoad=owner;
    owner.promise=owner.promise.finally(()=>{if(pendingLoad===owner)pendingLoad=null;});
   }
   const value=await pendingLoad.promise;
   if(loadTicket!==loadEpoch||signature!==loadSignature.value)return;generatedLoad.value=value;
  }
  if(ticket!==previewEpoch)return;
  const load=mapSceneLoadToPeriod(generatedLoad.value!,pinned.sourcePeriod,pinned.period);
  const current=await Promise.all(pinned.products.map(p=>productApi(pinned.country).details(p.productId)));
  if(ticket!==previewEpoch)return;
  if(current.some((value,i)=>!value.current||value.current.status!=='PUBLISHED'||value.current.productId!==pinned.products[i]!.productId
   ||value.current.configurationVersion!==pinned.products[i]!.configurationVersion))throw Error('所选产品已更新，请重新读取后选择。');
  const weather=await scenePreviewApi(pinned.country).county(pinned.region,pinned.version,signal);if(ticket!==previewEpoch)return;
  const value=await scenePreviewApi(pinned.country).pv(pinned.scene,{period:pinned.period,loadPreview:load,
   selection:{panel:pinned.products[0]!,methodConfigurationVersion:pinned.method.configurationVersion},
   advanced:pinned.advanced,weather,transformer:pinned.transformer,limits:pinned.limits,areaCoefficients:pinned.areaCoefficients,totalEfficiencyRatio:pinned.totalEfficiencyRatio},signal);
  if(ticket===previewEpoch)result.value=value;
 }catch(cause){if(ticket===previewEpoch)error.value=cause instanceof Error&&cause.message.startsWith('所选产品')?cause.message:'模拟未完成，请核对所选配置、输入和地区资源后重试。';}
 finally{if(ticket===previewEpoch){busy.value=false;controller=null;}}
}
// Exact decimal rotation: south-zero UI to the unchanged north-zero runtime.
function rotateAzimuth(value:string):string{
 const scale=10n**24n,[whole,fraction='']=value.split('.');
 const angle=BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
 if(angle<0n||angle>360n*scale)throw Error('PV_AZIMUTH_INVALID');
 const n=(angle+180n*scale)%(360n*scale),tail=(n%scale).toString().padStart(24,'0').replace(/0+$/,'');
 return (n/scale).toString()+(tail?'.'+tail:'');
}
const labels:Record<ScenePvTier['kind'],string>={CONSUMPTION_90:'90%消纳',CONSUMPTION_80:'80%消纳',CONSUMPTION_70:'70%消纳',
 CONSUMPTION_60:'60%消纳',CONSUMPTION_50:'50%消纳',TRANSFORMER:'变压器容量',AREA:'可用面积'};
function status(row:ScenePvTier){
 if(row.status==='SUCCESS'&&row.kind==='TRANSFORMER')return '按变压器可用容量计算'+(row.fitsAvailableArea===false?'；不能在当前面积落地':'');
 if(row.status==='SUCCESS'&&row.kind==='AREA')return '按可用面积计算';
 if(row.kind==='TRANSFORMER'&&row.fitsAvailableArea===false)return '不能在当前面积落地';
 if(row.kind.startsWith('CONSUMPTION_')&&row.status==='SUCCESS'&&row.fitsAvailableArea===false)return '可用面积不足';
 return row.status==='AREA_LIMIT_REACHED'?'已达面积上限':row.status==='SIMULATION_LIMIT_REACHED'?'达到本次模拟上限，真正最大容量未确定':row.status==='SUCCESS'?'已计算':row.status==='NO_MODULE_FITS'?'不配置':row.status==='TARGET_NOT_REACHABLE'?'未达目标':'无法计算';
}
function percent(value:string|null){return value===null?'-':new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(Number(value)*100)+'%';}
onBeforeUnmount(()=>{++defaultEpoch;++readEpoch;++loadEpoch;++countyEpoch;generatedLoad.value=null;pendingLoad=null;invalidate();});
</script>

<template>
 <section class="scene-preview" aria-label="光伏模拟预览" @input="markDefaultTouched" @change="markDefaultTouched">
  <h3>光伏档位</h3>
  <p v-if="loading" role="status">正在读取可选配置…</p>
  <div v-if="readError" role="alert">{{readError}}<button type="button" @click="read">重新读取</button></div>
  <form novalidate @submit.prevent="generate"><fieldset :disabled="loading||!!readError">
   <div class="fields" data-pv-input-row="location">
    <label>国家/地区<select data-preview-country :value="country" @change="emit('countryChange',($event.target as HTMLSelectElement).value as 'CN'|'VN')"><option value="CN">中国</option><option value="VN">越南</option></select></label>
    <label>省级区域<select v-model="ids.province" data-preview-province><option value="">请选择省级区域</option><option v-for="r in provinces" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
    <label>市<select v-model="ids.city" data-preview-city :disabled="!ids.province"><option value="">请选择市</option><option v-for="r in cities" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
    <label>区县<select v-model="ids.county" data-preview-county :disabled="!ids.province"><option value="">请选择区县</option><option v-for="r in counties" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
   </div>
   <div class="fields" data-pv-input-row="load">
    <label>负荷配置<select v-model="ids.load" data-preview-load><option value="">请选择负荷配置</option><option v-for="p in publishedLoads" :key="p.policyId" :value="p.policyId">{{p.name}}</option></select></label>
    <label>年度用电量<div class="energy"><input v-model="energy" data-preview-energy inputmode="decimal" /><select v-model="unit" data-preview-unit aria-label="电量单位"><option>万kWh</option><option>kWh</option></select></div></label>
    <label>模拟期间<output>{{futureScenePeriod(businessMonth).start}} 至 {{futureScenePeriod(businessMonth).endExclusive}}（不含）</output></label>
   </div>
   <div class="fields" data-pv-input-row="scene">
    <slot name="scene"><label>应用场景<output>{{entry.reference.name}}</output></label></slot>
    <label>变压器容量<span class="unit-input"><input v-model="transformer" data-preview-transformer inputmode="decimal" /><span data-preview-unit>kVA</span></span></label>
    <label>光伏组件<select v-model="ids.panel" data-preview-panel><option value="">请选择组件</option><option v-for="p in panels" :key="p.productId" :value="p.productId">{{p.draft.name}} {{p.draft.model}}</option></select></label>
    <label>逆变器<select v-model="ids.inverter" data-preview-inverter><option value="">请选择逆变器</option><option v-for="p in inverters" :key="p.productId" :value="p.productId">{{p.draft.name}} {{p.draft.model}}</option></select></label>
   </div>
   <div class="fields" data-pv-input-row="area">
    <label>屋顶类型<select data-pv-roof v-model="roof"><option value="">请选择屋顶类型</option><option value="FLAT">平屋顶</option><option value="SLOPED">斜屋顶</option><option value="COLOR_STEEL">彩钢瓦屋顶</option></select></label>
    <label>可用面积<span class="unit-input"><input v-model="area" data-preview-area inputmode="decimal" /><span data-preview-unit>m²</span></span></label>
    <label>面积利用率<span class="unit-input"><input data-pv-utilization-percent v-model="utilizationPercent" @input="touched.utilization=true" inputmode="decimal" /><span data-preview-unit>%</span></span></label>
    <label>光伏档位测算总效率<span class="unit-input"><input data-pv-tier-efficiency v-model="efficiencyPercent" @input="touched.efficiency=true" inputmode="decimal" /><span data-preview-unit>%</span></span></label>
    <button type="submit" data-preview-generate :disabled="busy">{{busy?'正在模拟…':'档位模拟'}}</button>
   </div>
   <details><summary>高级输入</summary><div class="fields">
    <label>投影系数<input data-pv-projection-factor v-model="projectionFactor" @input="touched.projection=true" inputmode="decimal" /></label>
    <label>变压器安全比例<span class="unit-input"><input v-model="safety" data-preview-safety inputmode="decimal" /><span data-preview-unit>%</span></span></label>
    <label>安装方式<select v-model="installation" @change="setInstallation"><option value="CUSTOM">自定义</option><option value="FLAT">平铺</option><option value="BALANCED">均衡安装</option><option value="ROOF">屋顶安装</option></select></label>
    <label v-for="[field,label,unit] in fields" :key="field">{{label}}<span class="unit-input"><input v-model="advanced[field]" @input="field==='tiltDeg'&&(tiltEdited=true,referenceNotice='')" :data-preview="field" :[('data-preview-'+field)]="''" inputmode="decimal" /><span v-if="unit" data-preview-unit>{{unit}}</span></span></label>
    <label v-for="[field,label] in [['dcCable','直流线缆'],['acCable','交流线缆']] as const" :key="field">{{label}}<select v-model="ids[field]" :[('data-preview-'+field)]="''"><option value="">请选择线缆</option><option v-for="p in cables" :key="p.productId" :value="p.productId">{{p.draft.name}} {{p.draft.model}}</option></select></label>
   </div></details>
  </fieldset></form>
  <div class="default-actions"><button data-preview-default-save type="button" :disabled="defaultBusy||!modelDefaults" :aria-busy="defaultBusy" @click="saveModelDefaults">{{defaultBusy?'正在处理…':'保存为默认设置'}}</button><button data-preview-default-read type="button" :disabled="defaultBusy" @click="readModelDefaults">重新读取默认设置</button></div>
  <p v-if="error" role="alert">{{error}}</p>
  <p v-else-if="referenceNotice" role="status">{{referenceNotice}}</p>
  <p v-if="defaultNotice" data-preview-default-notice :role="defaultError?'alert':'status'">{{defaultNotice}}</p>
  <div v-if="result" class="table-scroll"><table><caption>光伏容量建议</caption><thead><tr><th scope="col">档位</th><th scope="col">容量（kWp）</th><th scope="col">组件（块）</th><th scope="col">实装容量（kWp）</th><th scope="col">实际消纳率</th><th scope="col">所需面积（m²）</th><th scope="col">结果</th></tr></thead>
   <tbody><tr v-for="row in result.tiers" :key="row.kind" data-preview-tier><th scope="row">{{labels[row.kind]}}</th><td>{{row.capacityKw??'-'}}</td><td>{{row.moduleCount??'-'}}</td><td>{{row.installedCapacityKw??'-'}}</td><td>{{percent(row.actualConsumptionRatio)}}</td><td>{{row.requiredAreaM2??'-'}}</td><td>{{status(row)}}</td></tr></tbody>
  </table></div>
 </section>
</template>

<style scoped>
.unit-input{display:flex;align-items:center;gap:.5rem;min-width:0}.unit-input input{flex:1;width:0}.unit-input select,[data-preview-unit]{flex:none;white-space:nowrap}
.scene-preview{color:var(--yhc-text);padding-top:1rem}h3,caption{font-size:1.05rem}p{color:var(--yhc-text-muted)}fieldset{border:0;padding:0;margin:0}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1rem;margin:1rem 0}label{display:grid;gap:.4rem}.energy{display:flex;gap:.4rem}.energy input{min-width:0;width:100%}input,select,button{font:inherit;min-height:var(--yhc-control-height);padding:.5rem .8rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:var(--yhc-text)}button{cursor:pointer;background:var(--yhc-blue-action);color:var(--yhc-surface);margin:1rem 0}button:disabled{opacity:.55;cursor:default}input:focus-visible,select:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}summary{cursor:pointer;padding:.8rem 0}[role=alert]{color:var(--yhc-danger)}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse}caption{text-align:left;font-weight:600;margin-bottom:.75rem}td,th{border:1px solid var(--yhc-line);padding:.7rem;white-space:nowrap;text-align:center}thead{background:var(--yhc-table-head)}tbody th{background:var(--yhc-paper)}
.fields{grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))}
.fields label{min-width:0}
.fields input,.fields select{min-width:0;max-width:100%;box-sizing:border-box}
</style>
