<script setup lang="ts">
import {computed,onUnmounted,ref,shallowRef,watch} from 'vue';
import {Exact} from '../../application/economicDecimal';import {invoke} from '@tauri-apps/api/core';
import {createSimulationPreviewDefaultsPort} from '../../infrastructure/simulationPreviewDefaultsBridge';
import type {SimulationPreviewDefaults,SimulationPreviewDefaultsPort} from '../../application/simulationPreviewDefaults';
import QuantityStepper from '../../components/QuantityStepper.vue';
import ModelEconomicsPanel from './ModelEconomicsPanel.vue';
import type {EconomicPrices} from '../../application/modelEconomicSettlement';
import {capacityMaterial,residentialPricesFromSelection,type EconomicSnapshot} from '../../application/modelEconomicWorkflow';
const economicSnapshot=shallowRef<EconomicSnapshot|null>(null);
const economicDefaults=shallowRef<SimulationPreviewDefaults|null>(null),economicReading=ref(false),economicStatus=ref('');
let economicEpoch=0;
import type {WeatherResourcePort,WeatherResourceReference} from '../../application/weatherResourceWorkflow';
import type {ProjectProducts} from '../../application/sceneProductMatching';
import type {ResidentialOverrides} from '../../application/residentialTariff';
import type {PvAdvancedInputs,SelectedPriceValue} from '../../application/workingDraft';
import type {ProductRecord} from '../../application/productCatalog';
import type {MeterLoadPort} from '../../application/meterLoadWorkflow';
import type {PreviewResult} from '../../application/loadConfigurations';
import type {PvBandClassification,PvHistoricalSpotClassification} from '../../application/pvGenerationClassification';
import {futureScenePeriod} from '../../application/scenePreviewWorkflow';
import {FormalPvSession,readFormalProjectLoad,savedPvAzimuthToSouth,pvModuleQuantity,adjustPvCapacity,type FormalPvOverrides,type FormalPvResult,type FormalPvSelection} from '../../application/formalPvWorkflow';
import {publishedPvGeometry} from '../../application/pvReferenceGeometry';
import {copyFormal,pvParameters,cableParameters,selectPreset,selectPresetForKey,displayDecimal,percentToRatio,ratioToPercent,formalMessage,presetProjectTypes,type PresetRelease,type FormalSimulationPort,type ProjectType} from '../../application/simulationPresets';
const props=withDefaults(defineProps<{economicResidentialMode?:boolean|undefined;economicResidentialSelection?:SelectedPriceValue|null|undefined;economicResidentialOverrides?:ResidentialOverrides|undefined;economicDefaultsPort?:SimulationPreviewDefaultsPort;economicProvinceObjectId?:string;economicCityObjectId?:string;economicCountyObjectId?:string;economicPriceAreaObjectId?:string;economicPriceContextKey?:string;economicReadPrices?:()=>Promise<Record<number,EconomicPrices>>;port?:FormalSimulationPort|null;weatherPort?:WeatherResourcePort|null;meterPort?:MeterLoadPort|null;contextKey?:string;scope?:'PROJECT'|'TOOL';projectId?:string|null;countryCode?:string;projectType?:ProjectType|null;products?:ProjectProducts|null;advanced?:PvAdvancedInputs|null;weatherReference?:WeatherResourceReference|null;businessMonth?:string;classification?:PvBandClassification|null;confidenceClassification?:PvHistoricalSpotClassification|null;toolLoad?:PreviewResult|null;toolExplicitZeroLoad?:boolean}>(),{economicResidentialMode:undefined,port:null,weatherPort:null,meterPort:null,contextKey:'LOCAL',scope:'PROJECT',projectId:null,countryCode:'',projectType:null,products:null,advanced:null,weatherReference:null,businessMonth:'',classification:null,confidenceClassification:null,toolLoad:null,toolExplicitZeroLoad:false});
const emit=defineEmits<{'project-type-change':[type:ProjectType];'defaults-read':[record:SimulationPreviewDefaults|null]}>();
const opened=ref(false),type=ref<ProjectType|''>(props.projectType??''),rows=ref<PresetRelease[]>([]),selectedId=ref(''),pins=ref<Partial<Record<'DC'|'AC',PresetRelease>>>({});
type ConsumptionMode='ONSITE'|'FULL_EXPORT';
// A TOOL input only: full export uses the existing explicit-zero-load assembly.
// Do not replace the original load or introduce a separate settlement rule.
const requestedConsumption=ref<ConsumptionMode|null>(null);
const consumptionMode=computed(()=>props.scope==='TOOL'?requestedConsumption.value??(type.value==='UTILITY_SCALE'?'FULL_EXPORT':'ONSITE'):undefined);
function chooseConsumption(mode:ConsumptionMode){if(props.scope!=='TOOL')return;requestedConsumption.value=mode;schedule();}
const residentialMode=computed(()=>props.economicResidentialMode??type.value==='RESIDENTIAL');
const residentPriceReader=async()=>residentialPricesFromSelection(props.economicResidentialSelection,props.economicResidentialOverrides,props.countryCode,props.businessMonth);
const economicReader=computed(()=>props.economicReadPrices??(residentialMode.value?residentPriceReader:undefined));
const economicsPriceKey=computed(()=>props.economicResidentialSelection||props.economicResidentialOverrides?JSON.stringify([props.economicPriceContextKey??'',props.economicResidentialSelection,props.economicResidentialOverrides]):props.economicPriceContextKey);
const emptyInputs=()=>({capacity:'',quantity:'1',efficiency:'',years:'',lid:'',annual:'',confidence:'',dcLength:'',acLength:'',tilt:'',azimuth:'',albedo:''});
const inputs=ref(emptyInputs()),edited=ref<Record<string,boolean>>({}),message=ref(''),reading=ref(false),busy=ref(false),result=ref<FormalPvResult|null>(null),stale=ref(false),hour=ref(0);
const selected=computed(()=>selectedId.value?selectPreset(rows.value,selectedId.value):null);
const execution13=computed(()=>selected.value?.configuration.contractVersion==='1.2.0');
const lifetime=computed(()=>['1.1.0','1.2.0'].includes(selected.value?.configuration.contractVersion??''));
const viewYear=ref(1),yearResult=computed(()=>result.value?.projection?.years.find(row=>row.year===viewYear.value));
const checkedLatest=ref(false),readFailed=ref(false),hasAvailable=ref(false);
const regionalTilt=computed(()=>!props.advanced?.installationMode||props.advanced.installationMode==='CUSTOM');
const referenceAngle=ref<string|null>(null);
const panel=computed(()=>{const choices=props.products?.products.filter(row=>row.role==='PV_MODULE')??[];return choices.length===1?choices[0]!.product:null;});
const componentMessage=ref('');
const modulePower=computed(()=>{const p=panel.value?.draft.parameters;return p?.kind==='PV_MODULE'?String(p.ratedPowerWp??''):'';});
const moduleQuantity=computed(()=>{try{return pvModuleQuantity(inputs.value.capacity,modulePower.value);}catch{return null;}});
function stepModule(direction:'UP'|'DOWN'){
 try{const capacity=adjustPvCapacity(inputs.value.capacity,modulePower.value,direction);inputs.value.capacity=capacity;edited.value.capacity=true;componentMessage.value='';schedule();}
 catch{componentMessage.value='该组件功率无法按四位小数精确调整装机容量，请手动调整。';}
}
const inverter=computed(()=>{const choices=props.products?.products.filter(row=>row.role.startsWith('PV_INVERTER'))??[];return choices.length===1?choices[0]!.product:null;});
let timer:ReturnType<typeof setTimeout>|null=null,epoch=0,readEpoch=0,session:FormalPvSession|null=null,load:PreviewResult|null=null,loadRead=false,preferredKey:string|null=null;
function invalidate(keepResult=false){epoch++;if(!keepResult)result.value=null;stale.value=keepResult&&result.value!==null;busy.value=false;if(timer){clearTimeout(timer);timer=null;}if(session)void session.cancel().catch(()=>{message.value='上一项测算正在退出，请稍后重试。';});}
function reset(){economicEpoch++;economicDefaults.value=null;economicReading.value=false;economicStatus.value='';economicSnapshot.value=null;requestedConsumption.value=null;readEpoch++;invalidate();session=null;opened.value=false;rows.value=[];selectedId.value='';preferredKey=null;pins.value={};inputs.value=emptyInputs();edited.value={};referenceAngle.value=null;componentMessage.value='';type.value=props.projectType??'';load=null;loadRead=false;message.value='';reading.value=false;checkedLatest.value=false;readFailed.value=false;hasAvailable.value=false;}
function fill(){const row=selected.value;if(!row)return;const p=pvParameters(row),saved=props.advanced;
  const source:Partial<typeof inputs.value>={...(p.operatingYears===undefined?{}:{years:String(p.operatingYears)}),efficiency:ratioToPercent(p.baselineEfficiencyRatio),tilt:saved?.tiltDeg??(saved?.installationMode==='FLAT'?'0':regionalTilt.value?(p.tiltStrategy==='RESOURCE_REFERENCE'?referenceAngle.value??'':p.tiltDeg??''):''),azimuth:saved?.azimuthDeg==null?p.azimuthDeg:savedPvAzimuthToSouth(saved.azimuthDeg),albedo:ratioToPercent(saved?.groundAlbedo??p.groundAlbedoRatio),
 dcLength:saved?.dcLengthM??(pins.value.DC?cableParameters(pins.value.DC).oneWayLengthM:''),acLength:saved?.acLengthM??(pins.value.AC?cableParameters(pins.value.AC).oneWayLengthM:''),
 lid:p.firstYearLidRatio==null?'':ratioToPercent(p.firstYearLidRatio),annual:p.annualDegradationRatio==null?'':ratioToPercent(p.annualDegradationRatio),confidence:p.confidenceRatio==null?'':ratioToPercent(p.confidenceRatio)};
 for(const [key,value] of Object.entries(source))if(!edited.value[key])inputs.value[key as keyof typeof inputs.value]=value===''?'':displayDecimal(value,4);
}
function selection():FormalPvSelection{
 const row=selected.value;if(props.scope==='PROJECT'&&!props.projectId||!type.value||!row||!props.weatherReference||!panel.value||!inverter.value||!session)throw Error('PV_FORMAL_PROJECT_SELECTION_REQUIRED');
 const overrides:FormalPvOverrides={};
 for(const [key,name] of [['efficiency','baselineEfficiencyRatio'],['dcLength','dcLengthM'],['acLength','acLengthM'],['tilt','tiltDeg'],['azimuth','azimuthDeg'],['albedo','groundAlbedoRatio']] as const){
  if(!edited.value[key])continue;const value=inputs.value[key];
  if(key==='efficiency'||key==='albedo')overrides[name]=percentToRatio(value);
  else{if(!new RegExp('^'+(key==='azimuth'?'-?':'')+'(?:0|[1-9]\\d*)(?:\\.\\d{1,4})?$').test(value))throw Error('FORMAL_NUMBER_INVALID');overrides[name]=value;}
 }
 if(!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(inputs.value.capacity)||Number(inputs.value.capacity)<=0
  ||!(lifetime.value&&inputs.value.quantity==='')&&(!/^\d+$/.test(inputs.value.quantity)||!Number.isSafeInteger(Number(inputs.value.quantity))||Number(inputs.value.quantity)<1))throw Error('FORMAL_NUMBER_INVALID');
 const context={scope:props.scope,countryCode:props.countryCode,projectType:type.value,sessionId:props.contextKey,...(props.scope==='PROJECT'?{projectId:props.projectId!}:{})};
 const value:FormalPvSelection={requestId:crypto.randomUUID(),context,defaults:copyFormal(row),cableProfiles:copyFormal(pins.value),overrides,period:futureScenePeriod(props.businessMonth),weather:copyFormal(props.weatherReference),advanced:props.scope==='PROJECT'&&props.advanced?copyFormal(props.advanced):null,load:props.scope==='PROJECT'?load:props.toolLoad,installedCapacityKw:inputs.value.capacity,inverterQuantity:lifetime.value&&inputs.value.quantity===''?null:Number(inputs.value.quantity),module:copyFormal(panel.value) as ProductRecord,inverter:copyFormal(inverter.value) as ProductRecord};
 if(lifetime.value){
  if(!/^[1-9]\d*$/.test(inputs.value.years)||!Number.isSafeInteger(Number(inputs.value.years)))throw Error('PV_FORMAL_OPERATING_YEARS_REQUIRED');
  const coefficient=(key:'lid'|'annual'|'confidence')=>{if(!edited.value[key])return null;const ratio=percentToRatio(inputs.value[key]);if(key!=='confidence'&&Number(ratio)>=1)throw Error('FORMAL_PERCENT_INVALID');return ratio;};
  value.executionContractVersion=execution13.value?'1.5.0':'1.2.0';
  if(execution13.value&&props.scope==='TOOL'&&(props.toolExplicitZeroLoad||consumptionMode.value==='FULL_EXPORT'))value.explicitZeroLoad=true;
  value.projection={operatingYears:Number(inputs.value.years),firstYearLidRatio:coefficient('lid'),annualDegradationRatio:coefficient('annual'),confidenceRatio:coefficient('confidence'),classification:copyFormal(props.classification),confidenceClassification:copyFormal(props.confidenceClassification)};
 }
 return value;
}
function schedule(){invalidate(true);if(!opened.value||reading.value||!selected.value){result.value=null;stale.value=false;return;}
 if(consumptionMode.value==='FULL_EXPORT'&&!execution13.value){result.value=null;stale.value=false;message.value='当前光伏参数不支持没有负荷的测算，请更新默认参数。';return;}
 const ticket=epoch;message.value='正在更新测算…';timer=setTimeout(async()=>{timer=null;if(ticket!==epoch||!session)return;let input:FormalPvSelection;
  try{input=selection();}catch(error){result.value=null;stale.value=false;message.value=inputs.value.capacity?formalMessage(error):'请填写光伏装机容量。';return;}
  busy.value=true;
  try{const value=await session.run(input);if(ticket===epoch){result.value=value;economicSnapshot.value=value?{result:value,capacity:input.installedCapacityKw,residential:residentialMode.value,classification:copyFormal(input.projection?.classification??null),materials:[capacityMaterial(input.module,input.installedCapacityKw),{product:copyFormal(input.inverter),count:input.inverterQuantity===null?null:String(input.inverterQuantity)}]}:null;stale.value=false;hour.value=0;viewYear.value=1;message.value='';}}
  catch(error){if(ticket===epoch){result.value=null;stale.value=false;message.value=formalMessage(error);}}finally{if(ticket===epoch)busy.value=false;}
 },250);
}
async function bindDefault(){const row=selected.value;if(!row||!props.port||!type.value)return;const p=pvParameters(row),next:Partial<Record<'DC'|'AC',PresetRelease>>={};
 const port=props.port,scope={countryCode:props.countryCode,category:'CABLE_LOSS_PROFILE' as const,projectType:type.value};
 for(const segment of p.includedCableSegments){const id=p[segment==='DC'?'baselineDcProfileReleaseId':'baselineAcProfileReleaseId'];if(!id)throw Error('PV_FORMAL_LINE_BASELINE_REQUIRED');next[segment]=await port.history(scope,id);}
 return next;
}
async function read(refresh=false){const ticket=++readEpoch;invalidate();reading.value=true;message.value='';checkedLatest.value=false;readFailed.value=false;
 if(!props.port||!props.weatherPort||props.scope==='PROJECT'&&!props.projectId||!type.value){reading.value=false;message.value='请选择应用类型并检查桌面目录连接。';return;}
 try{
  const scope={countryCode:props.countryCode,category:'PV_FORMAL_DEFAULTS' as const,projectType:type.value},response=await props.port.current(scope,refresh);if(ticket!==readEpoch)return;
  rows.value=response.items;hasAvailable.value=rows.value.length>0;checkedLatest.value=refresh;const next=selectPresetForKey(rows.value,preferredKey);selectedId.value=next?.releaseId??'';if(next)preferredKey=next.presetKey;
  const dependencies=await bindDefault();if(ticket!==readEpoch)return;pins.value=dependencies??{};
  if(!loadRead){const value=props.scope==='PROJECT'&&props.meterPort&&props.projectId?await readFormalProjectLoad(props.meterPort,props.projectId,futureScenePeriod(props.businessMonth)):null;if(ticket!==readEpoch)return;load=value;loadRead=true;}
  if(!edited.value.tilt&&regionalTilt.value&&props.advanced?.tiltDeg==null&&props.weatherReference){
   const ref=copyFormal(props.weatherReference),month=await props.weatherPort.month(ref.countryCode,ref.regionObjectId,ref.sourceYear,ref.resourceVersion,1,'ghi_w_m2');
   if(ticket!==readEpoch)return;
   referenceAngle.value=month?.reference&&month.year===ref.sourceYear&&month.month===1&&month.field==='ghi_w_m2'&&month.unit==='W/m2'
    &&month.reference.countryCode===ref.countryCode&&month.reference.regionObjectId===ref.regionObjectId&&month.reference.sourceYear===ref.sourceYear&&month.reference.resourceVersion===ref.resourceVersion&&month.reference.artifactSha256===ref.artifactSha256
    ?publishedPvGeometry(month.resource as any,ref,execution13.value)?.tiltDeg??null:null;
  }
  if(!session)session=new FormalPvSession(props.port,props.weatherPort);fill();if(!rows.value.length)message.value='暂无适用的光伏默认参数。';else if(!selected.value)message.value='请选择光伏默认参数。';
 }catch(error){if(ticket===readEpoch){pins.value={};selectedId.value='';readFailed.value=true;checkedLatest.value=false;message.value=formalMessage(error);}}
 finally{if(ticket===readEpoch){reading.value=false;schedule();}}
}
async function readEconomics(){
 if(economicReading.value||!type.value)return;
 const ticket=++economicEpoch;economicReading.value=true;economicStatus.value='正在读取默认的收支参数…';
 try{
  const port=props.economicDefaultsPort??createSimulationPreviewDefaultsPort(invoke,props.countryCode,'PV');
  const data=await port.read(true);if(ticket!==economicEpoch)return;
  economicDefaults.value=data;
  emit('defaults-read',data);
  economicStatus.value=data?`默认的收支参数已更新，您填写的数值不变。`:'暂无默认的收支参数，请手动填写。';
 }catch{if(ticket===economicEpoch)economicStatus.value='默认的收支参数没有更新成功；请检查网络和登录状态后重试。';}
 finally{if(ticket===economicEpoch)economicReading.value=false;}
}
async function refreshDefaults(){await Promise.all([read(true),readEconomics()]);}
async function enter(){if(props.scope==='PROJECT'&&!props.projectId)return;opened.value=true;if(!type.value){message.value='请选择应用类型。';return;}if(!economicDefaults.value)void readEconomics();await read();}
function edit(key:keyof typeof inputs.value,event:Event){inputs.value[key]=(event.target as HTMLInputElement).value;edited.value[key]=true;componentMessage.value='';schedule();}
function changeType(){if(type.value)emit('project-type-change',type.value);economicEpoch++;economicReading.value=false;economicStatus.value='';preferredKey=null;selectedId.value='';rows.value=[];pins.value={};hasAvailable.value=false;readFailed.value=false;checkedLatest.value=false;if(!economicDefaults.value)void readEconomics();void read();}
async function changeDefault(){preferredKey=selected.value?.presetKey??null;const ticket=++readEpoch;invalidate();reading.value=true;pins.value={};try{const dependencies=await bindDefault();if(ticket!==readEpoch)return;pins.value=dependencies??{};fill();}catch(error){if(ticket===readEpoch){selectedId.value='';pins.value={};readFailed.value=true;checkedLatest.value=false;message.value=formalMessage(error);}}finally{if(ticket===readEpoch){reading.value=false;schedule();}}}
watch(()=>[props.contextKey,props.scope,props.projectId,props.countryCode,props.port,props.weatherPort,props.meterPort,props.businessMonth,props.projectType,JSON.stringify(props.products),JSON.stringify(props.advanced),JSON.stringify(props.weatherReference)],reset);
watch(()=>[props.classification,props.confidenceClassification,props.toolLoad,props.toolExplicitZeroLoad,props.economicResidentialMode],schedule);
const disconnect=()=>reset();window.addEventListener('yhcpower:loopback-changing',disconnect);window.addEventListener('yhcpower:loopback-expired',disconnect);
onUnmounted(()=>{economicEpoch++;readEpoch++;invalidate();window.removeEventListener('yhcpower:loopback-changing',disconnect);window.removeEventListener('yhcpower:loopback-expired',disconnect);});
</script>
<template>
 <section class="info-panel formal-pv" aria-label="光伏首年测算"><div class="expert-panel-heading"><h2>光伏</h2><button type="button" class="primary-action" data-enter-pv :disabled="scope==='PROJECT'&&!projectId" @click="enter">模拟测算</button></div>
  <p v-if="scope==='PROJECT'&&!projectId">请先打开项目，再进行光伏测算。</p>
  <template v-if="opened"><div class="expert-panel-heading"><span>{{ panel?.draft.name??'请在项目中选择光伏组件' }} · {{ inverter?.draft.name??'请选择逆变器' }}</span><button type="button" data-refresh-pv :disabled="reading||economicReading" @click="refreshDefaults">更新默认参数</button></div>
   <p v-if="selected">{{ checkedLatest?'工况参数已更新，您填写的数值不变。':'正在使用已下载的参数' }}</p><button v-if="readFailed&&hasAvailable" type="button" data-use-local-pv :disabled="reading" @click="read(false)">使用已下载的参数</button>
   <p v-if="selected">线损按电缆长度计算。<span v-if="pins.DC">直流：{{ pins.DC.configuration.name }}；</span><span v-if="pins.AC">交流：{{ pins.AC.configuration.name }}</span></p>
   <div class="formal-fields"><label>应用类型<select v-model="type" @change="changeType"><option disabled value="">请选择</option><option v-for="[value,label] in presetProjectTypes" :key="value" :value="value">{{ label }}</option></select></label>
    <label>默认参数<select v-model="selectedId" :disabled="reading" @change="changeDefault"><option disabled value="">请选择</option><option v-for="row in rows" :key="row.releaseId" :value="row.releaseId">{{ row.configuration.name }}</option></select></label>
    <label>光伏装机容量<span><input aria-label="光伏装机容量" inputmode="decimal" :value="inputs.capacity" @input="edit('capacity',$event)"> kW</span></label>
    <label>基准综合效率<span><input aria-label="基准综合效率" inputmode="decimal" :value="inputs.efficiency" @input="edit('efficiency',$event)"> %</span></label>
    <div v-if="execution13&&moduleQuantity" data-pv-module-quantity class="module-quantity"><span>组件数量 {{moduleQuantity.display}} 块</span><QuantityStepper increase-label="增加组件数量" decrease-label="减少组件数量" :can-decrease="moduleQuantity.canDecrease" @step="stepModule"/></div>
    <label v-if="lifetime">运营年限<span><input aria-label="运营年限" inputmode="numeric" :value="inputs.years" @input="edit('years',$event)"> 年</span></label>
   </div>
   <details><summary>更多参数</summary><div class="formal-fields">
    <label>逆变器数量<span><input aria-label="逆变器数量" inputmode="numeric" :value="inputs.quantity" @input="edit('quantity',$event)"> 台</span></label>
    <template v-if="lifetime"><label>首年衰减<span><input aria-label="首年衰减" inputmode="decimal" :value="inputs.lid" @input="edit('lid',$event)"> %</span></label><label>后续年度衰减<span><input aria-label="后续年度衰减" inputmode="decimal" :value="inputs.annual" @input="edit('annual',$event)"> %</span></label><label>置信水平<span><input aria-label="置信水平" inputmode="decimal" :value="inputs.confidence" @input="edit('confidence',$event)"> %</span></label></template>
    <label v-if="pins.DC">直流单程长度<span><input aria-label="直流单程长度" inputmode="decimal" :value="inputs.dcLength" @input="edit('dcLength',$event)"> m</span></label>
    <label v-if="pins.AC">交流单程长度<span><input aria-label="交流单程长度" inputmode="decimal" :value="inputs.acLength" @input="edit('acLength',$event)"> m</span></label>
   </div></details>
   <details><summary>安装参数</summary><div class="formal-fields"><label>倾角<span><input aria-label="安装倾角" inputmode="decimal" :placeholder="regionalTilt?'按地区资源':'请输入安装倾角'" :value="inputs.tilt" @input="edit('tilt',$event)"> °</span></label><label>方位角（正南为0）<span><input aria-label="安装方位角" inputmode="decimal" :value="inputs.azimuth" @input="edit('azimuth',$event)"> °</span></label><label>地面反射率<span><input aria-label="地面反射率" inputmode="decimal" :value="inputs.albedo" @input="edit('albedo',$event)"> %</span></label></div></details>
   <p v-if="execution13&&moduleQuantity&&!moduleQuantity.integer" role="status">当前安装容量需微调</p>
  <p v-if="componentMessage" role="status">{{componentMessage}}</p>
  <p v-if="message" role="status">{{ message }}</p><button v-if="busy" type="button" @click="invalidate();message='已取消本次测算。'">取消</button>
   <section v-if="result" data-pv-result :aria-busy="stale" :aria-label="stale?'上次光伏测算结果，正在更新':'本次光伏测算结果'"><h3>{{stale?'上次测算':'本次测算'}}</h3><p v-if="stale" data-pv-stale role="status">正在更新测算，以下为上次结果，非当前参数结果。</p><p v-if="result.geometryComparison">未计入逆变器限制输出造成的损失</p><p v-if="result.referenceAssessment==='REFERENCE_ESTIMATE'" role="status">所选逆变器的选型与项目工况不符，建议更换逆变器；线损为估算值。</p><dl><div><dt>首年发电量</dt><dd>{{ displayDecimal(result.annualGenerationKwh,2) }} kWh</dd></div><div><dt>基准综合效率</dt><dd>{{ displayDecimal(result.baselineEfficiencyPercent,2) }} %</dd></div><div><dt>{{ result.geometryComparison?'计入线损后的效率':'计入线损后的综合效率' }}</dt><dd>{{ displayDecimal(result.correctedEfficiencyPercent,2) }} %</dd></div>
    <template v-if="result.projection"><div><dt>运营期总发电量</dt><dd>{{ displayDecimal(result.projection.operatingGenerationKwh,2) }} kWh</dd></div><div><dt>年均发电量</dt><dd>{{ displayDecimal(result.projection.averageAnnualGenerationKwh,2) }} kWh</dd></div><div v-if="result.projection.firstYearGenerationHours!==undefined"><dt>首年等效发电小时数</dt><dd>{{ displayDecimal(result.projection.firstYearGenerationHours,4) }} h</dd></div><div><dt>运营期年均等效发电小时数</dt><dd>{{ displayDecimal(result.projection.averageAnnualGenerationHours,4) }} h</dd></div><div><dt>全年置信出力</dt><dd><span data-pv-confidence>{{ displayDecimal(result.projection.annualConfidencePercent,2) }}</span><span v-if="result.projection.annualConfidencePercent!==null"> %</span></dd></div><div><dt>顶峰能力</dt><dd><span data-pv-peak>{{ displayDecimal(result.projection.peakCapacityKw,4) }}</span><span v-if="result.projection.peakCapacityKw!==null"> kW</span></dd></div></template>
    <template v-if="result.geometryComparison"><div><dt>实际倾角 / 参考倾角</dt><dd>{{displayDecimal(result.geometryComparison.actualTiltDeg,4)}}° / {{displayDecimal(result.geometryComparison.referenceTiltDeg,4)}}<span v-if="result.geometryComparison.referenceTiltDeg!==null">°</span></dd></div><div><dt>与参考倾角的年辐照比</dt><dd>{{displayDecimal(result.geometryComparison.poaRatio,4)}}</dd></div><div><dt>相当于参考倾角的效率</dt><dd>{{displayDecimal(result.geometryComparison.equivalentEfficiencyPercent,2)}}<span v-if="result.geometryComparison.equivalentEfficiencyPercent!==null"> %</span></dd></div></template>
   </dl>
    <details v-if="result.geometryComparison"><summary>效率与倾角说明</summary><p>基准综合效率已包含常见损耗，首年衰减和线损不会重复扣减。发电量已按实际倾角计算，“相当于参考倾角的效率”只用来比较。</p><p v-if="result.geometryComparison.referenceYear!==null">参考条件：{{result.geometryComparison.referenceYear}}年，北向为0°的方位角{{displayDecimal(result.geometryComparison.referenceAzimuthDeg,4)}}°，地面反射率{{displayDecimal(ratioToPercent(result.geometryComparison.referenceGroundAlbedoRatio!),2)}}%。{{result.geometryComparison.referenceConditionsMatched?'朝向和反射率与参考条件相同。':'当前朝向或反射率与参考条件不同，只比较倾角。'}}参考倾角不一定是本项目的最佳倾角。</p><p v-else>暂无可用的参考倾角比较资料。</p></details>
    <p v-if="result.irradianceCorrection" data-pv-irradiance-correction role="status">辐照修正系数：
     <template v-if="result.irradianceCorrection.status==='AVAILABLE'">{{ displayDecimal(Exact.of(result.irradianceCorrection.ratio!).mul('100').text(32),2) }} %；<template v-if="result.irradianceCorrection.methodVersion==='PV_IRRADIANCE_MANUAL_V1'&&result.irradianceCorrection.manual">人工指定 · {{result.irradianceCorrection.manual.reason}}</template><template v-else-if="result.irradianceCorrection.methodVersion==='PV_IRRADIANCE_PUBLIC_REFERENCE_V1'&&result.irradianceCorrection.reference">{{result.irradianceCorrection.reference.level==='COUNTY'?'区县参考':result.irradianceCorrection.reference.level==='CITY'?(Number(result.irradianceCorrection.reference.upliftRatio)>0?'市级推算':'市级参考'):'省级参考'}}（非实测）：{{result.irradianceCorrection.reference.regionName}}，参考 {{result.irradianceCorrection.reference.hours}} 小时<span v-if="result.irradianceCorrection.reference.level==='CITY'&&Number(result.irradianceCorrection.reference.upliftRatio)>0">，{{result.irradianceCorrection.reference.resourceClass}}类资源，上浮 {{Number((Number(result.irradianceCorrection.reference.upliftRatio)*100).toFixed(8))}} %，推算目标 {{result.irradianceCorrection.reference.targetHours}} 小时</span>。来源：<span v-for="source in result.irradianceCorrection.reference.sourceRefs" :key="source.locator">{{source.title}} </span>。</template><template v-else-if="result.irradianceCorrection.methodVersion==='PV_IRRADIANCE_CITY_ESTIMATE_V1'&&result.irradianceCorrection.estimate">市级推算（非本区县实测）：{{result.irradianceCorrection.estimate.sourceCityName}}，{{result.irradianceCorrection.estimate.sourceYear}} 年 {{result.irradianceCorrection.estimate.sourceSampleCount}} 个城市数据的中位数 {{result.irradianceCorrection.estimate.sourceMedianHours}} 小时，上浮 {{Number((Number(result.irradianceCorrection.estimate.upliftRatio)*100).toFixed(8))}} %，推算目标 {{result.irradianceCorrection.estimate.targetHours}} 小时。</template><template v-else>实测 · 采用 {{result.irradianceCorrection.sampleCount}} 个样本{{result.irradianceCorrection.sampleCount===1?'（单样本）':''}}。</template>已用于逐时辐照，不重复扣减基准综合效率。<span v-if="Number(result.irradianceCorrection.ratio)>1">系数超过 100%，请留意。</span></template>
     <template v-else>暂无当地对比数据，按原始辐照计算。</template>
    </p>
    <template v-if="result.projection">
     <div class="formal-table-scroll"><table data-pv-years><caption>运营期年度电量（kWh）与比例（%）</caption><thead><tr><th scope="col">运营年份</th><th scope="col">发电量</th><th scope="col">消纳电量</th><th scope="col">消纳率</th><th scope="col">置信出力</th></tr></thead><tbody><tr v-for="year in result.projection.years" :key="year.year"><th scope="row">第{{year.year}}年</th><td>{{displayDecimal(year.generationKwh,2)}}</td><td>{{displayDecimal(year.selfConsumedKwh,2)}}</td><td>{{displayDecimal(year.selfConsumptionPercent,2)}}<span v-if="year.selfConsumptionPercent!=null"> %</span></td><td>{{displayDecimal(year.annualConfidencePercent,2)}}<span v-if="year.annualConfidencePercent!=null"> %</span></td></tr></tbody></table></div>
     <label>查看月度结果<select v-model.number="viewYear" aria-label="查看月度结果"><option v-for="year in result.projection.years" :key="year.year" :value="year.year">第{{year.year}}年</option></select></label>
     <div class="formal-table-scroll"><table data-pv-monthly><caption>第{{viewYear}}年月度发电量（kWh）与比例（%）</caption><thead><tr><th scope="col">月份</th><th scope="col">发电量</th><template v-if="!residentialMode"><th v-for="band in result.projection.classificationMode==='SPOT'?['最高价档','高价档','中间价档','低价档','最低价档']:['尖','峰','平','谷','深谷']" :key="band" scope="col">{{band}}</th></template><th scope="col">消纳率</th><th scope="col">置信出力</th></tr></thead><tbody><tr v-for="(month,index) in yearResult?.monthly??[]" :key="month.period"><th scope="row">{{month.period}}</th><td>{{displayDecimal(month.generationKwh,2)}}</td><template v-if="!residentialMode"><td v-for="(energy,band) in month.bandGenerationKwh" :key="band">{{displayDecimal(energy,2)}}</td></template><td>{{displayDecimal(month.selfConsumptionPercent,2)}}<span v-if="month.selfConsumptionPercent!=null"> %</span></td><td>{{displayDecimal(month.confidencePercent===undefined?result.projection.monthly[index]?.confidencePercent:month.confidencePercent,2)}}<span v-if="(month.confidencePercent===undefined?result.projection.monthly[index]?.confidencePercent:month.confidencePercent)!=null"> %</span></td></tr></tbody></table></div>
     <p v-if="result.projection.years.some(year=>year.selfConsumedKwh==null)" data-pv-load-warning>负荷资料不完整，暂时算不出消纳情况；发电量不受影响。</p>
     <p v-if="!residentialMode&&result.projection.monthly.some(month=>!month.complete)" data-pv-band-warning>分时电价不完整，暂时算不出各档电量；总发电量不受影响。</p>
    </template>
    <label>查看逐时发电量<input v-model.number="hour" type="range" aria-label="查看逐时发电量" min="0" :max="result.generationKwh.length-1" step="1"></label><p>{{ result.timestamps[hour] }} · {{ displayDecimal(result.generationKwh[hour],2) }} kWh</p>
    <p v-if="result.quality.issues.some(issue=>issue.code==='MISSING_RADIATION_ZEROED')" data-pv-radiation-warning role="status">辐照缺失 {{result.quality.issues.find(issue=>issue.code==='MISSING_RADIATION_ZEROED')?.count}} 小时，这些时段按 0 计算，发电量可能偏低。</p>
    <p v-if="result.quality.issues.length" role="status">部分气候数据不完整或异常，结果仅供参考。</p>
   </section>
  </template>
  <p v-if="opened&&economicStatus" data-pv-economic-status role="status">{{economicStatus}}</p>
  <ModelEconomicsPanel v-if="opened&&type" model="PV" :consumption-mode="consumptionMode" @consumption-mode-change="chooseConsumption" :country-code="countryCode" :project-type="type" :context-key="contextKey" :business-month="businessMonth" :snapshot="result?economicSnapshot:null" :stale="stale||busy||reading||!result" :defaults="economicDefaults" managed-refresh :defaults-refreshing="economicReading" @refresh-defaults="readEconomics" :province-object-id="economicProvinceObjectId" :city-object-id="economicCityObjectId" :county-object-id="economicCountyObjectId" :price-area-object-id="economicPriceAreaObjectId" :read-prices="economicReader" :price-context-key="economicsPriceKey" />
 </section>
</template>
<style scoped>
.formal-pv{margin:1.25rem 0}.formal-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:1rem;margin:1rem 0}label{display:grid;gap:.5rem}label>span{display:flex;gap:.5rem;align-items:center}input,select,button{font:inherit;color:var(--yhc-text,#17394f);border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem;padding:.65rem;background:var(--yhc-surface,#fff);min-width:0}input{width:100%}button,summary{cursor:pointer}button:disabled{opacity:.6;cursor:default}details,p{margin-top:1rem}p,dt{line-height:1.6;color:var(--yhc-text-muted,#526d80)}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1rem}dd{margin:.5rem 0;font-size:var(--desktop-font-metric)}
.module-quantity{display:flex;align-items:center;gap:.5rem}.module-quantity button{min-width:2.25rem;min-height:2.25rem}.module-quantity button:disabled{cursor:not-allowed}
.formal-table-scroll{overflow-x:auto;margin:1rem 0}table{width:100%;border-collapse:collapse;text-align:center;font:inherit}caption{text-align:left;line-height:1.6;margin:.5rem 0}th,td{padding:.65rem;border:1px solid var(--yhc-line,#dce6ee);white-space:nowrap}thead th{background:var(--yhc-table-header,#edf5fa)}
</style>
