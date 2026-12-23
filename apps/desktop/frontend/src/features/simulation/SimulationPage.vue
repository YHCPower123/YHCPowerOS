<script setup lang="ts">
import { ref,computed,shallowRef,watch,onBeforeUnmount } from "vue";
import PvFormalSimulation from './PvFormalSimulation.vue';
import type {FormalSimulationPort,ProjectType} from '../../application/simulationPresets';
import type {WeatherResourcePort,WeatherResourceReference} from '../../application/weatherResourceWorkflow';
import type {ProjectProducts} from '../../application/sceneProductMatching';
import type {PvAdvancedInputs,SelectedPriceValue} from '../../application/workingDraft';
import type {ResidentialOverrides} from '../../application/residentialTariff';
import type {MeterLoadPort} from '../../application/meterLoadWorkflow';
import {pvClassificationAxis,pvSavedTouClassification,readPvHistoricalSpotClassification,pvHistoricalSpotDisplay,type PvHistoricalSpotClassification} from '../../application/pvGenerationClassification';
import {futureScenePeriod} from '../../application/scenePreviewWorkflow';
import type {SpotPricePort,SpotContext} from '../../application/spotPriceLibrary';

const props=withDefaults(defineProps<{ draftSaved: boolean;economicProvinceObjectId?:string;economicCityObjectId?:string;economicCountyObjectId?:string;economicPriceAreaObjectId?:string; scopeLabel?: string;formalPort?:FormalSimulationPort|null;weatherPort?:WeatherResourcePort|null;meterPort?:MeterLoadPort|null;contextKey?:string;projectId?:string|null;countryCode?:string;projectType?:ProjectType|null;products?:ProjectProducts|null;advanced?:PvAdvancedInputs|null;weatherReference?:WeatherResourceReference|null;businessMonth?:string;touSelection?:SelectedPriceValue|null;residentialSelection?:SelectedPriceValue|null;residentialOverrides?:ResidentialOverrides|undefined;spotPort?:SpotPricePort|null;spotContext?:SpotContext|null }>(), { scopeLabel: "未放入项目的草稿" });
const pricingMode=ref<'TOU'|'SPOT'|'RESIDENTIAL'>('TOU'),spotNodeId=ref(''),nodes=shallowRef<{id:string;name:string}[]>([]),confidenceClassification=shallowRef<PvHistoricalSpotClassification|null>(null),sourceMessage=ref('');let nodeEpoch=0,spotEpoch=0;
let nodeFacts:Awaited<ReturnType<SpotPricePort['nodes']>>=[];
watch(()=>props.projectType,t=>{pricingMode.value=t==='RESIDENTIAL'?'RESIDENTIAL':t==='UTILITY_SCALE'?'SPOT':'TOU';},{immediate:true});
const classification=computed(()=>{
 if(pricingMode.value==='RESIDENTIAL')return null;
 if(pricingMode.value==='SPOT')return pvHistoricalSpotDisplay(confidenceClassification.value);
 if(!props.projectId||!props.countryCode||!props.businessMonth||!props.touSelection)return null;
 try{return pvSavedTouClassification(props.countryCode,pvClassificationAxis(futureScenePeriod(props.businessMonth)),props.touSelection);}catch{return null;}
});
async function readNodes(){
 const ticket=++nodeEpoch;spotEpoch++;nodes.value=[];nodeFacts=[];spotNodeId.value='';confidenceClassification.value=null;sourceMessage.value='';
 const port=props.spotPort,context=props.spotContext;
 if(!props.projectId||!port||!context||context.countryCode!==props.countryCode||!context.regionObjectIds?.length)return;
 try{const rows=await port.nodes(context);if(ticket!==nodeEpoch)return;const found=new Map<string,{id:string;name:string}>();
  for(const row of rows){if(row.countryCode!==context.countryCode||!row.nodeId)throw Error('SPOT_SCOPE_INVALID');const region='regionObjectId' in row?row.regionObjectId:row.countyObjectId;if(context.regionObjectIds.includes(region))found.set(row.nodeId,{id:row.nodeId,name:row.displayName});}nodeFacts=rows;nodes.value=[...found.values()];
 }catch{if(ticket===nodeEpoch)sourceMessage.value='实时电价节点暂时无法读取，仍可进行发电量测算。';}
}
async function readSpot(){
 const ticket=++spotEpoch;confidenceClassification.value=null;sourceMessage.value='';
 const port=props.spotPort,context=props.spotContext,facts=nodeFacts;
 if(!port||!context||context.countryCode!==props.countryCode||!spotNodeId.value||!props.businessMonth||!nodes.value.some(row=>row.id===spotNodeId.value))return;
 sourceMessage.value='正在读取历史实时电价…';
 try{const value=await readPvHistoricalSpotClassification({nodes:async()=>facts,month:(...args)=>port.month(...args)},{...context,nodeId:spotNodeId.value},props.businessMonth,pvClassificationAxis(futureScenePeriod(props.businessMonth)));if(ticket===spotEpoch){confidenceClassification.value=value;sourceMessage.value=value?'':'暂无完整的历史实时电价月份，置信出力未计算。';}}
 catch{if(ticket===spotEpoch)sourceMessage.value='历史实时电价已变化或暂时无法读取，请重新读取资料；置信出力未计算。';}
}
watch(()=>[props.projectId,props.countryCode,props.businessMonth,props.contextKey,props.spotPort,props.spotContext],()=>{void readNodes();},{immediate:true});
watch(spotNodeId,()=>{void readSpot();});
onBeforeUnmount(()=>{nodeEpoch++;spotEpoch++;});

const scales = ["每小时负荷", "日用电量", "月用电量"] as const;
const selectedScale = ref<(typeof scales)[number]>("每小时负荷");
</script>

<template>
  <section class="simulation-page" aria-label="模拟假设">
    <section class="info-panel simulation-overview-card">
      <div class="expert-panel-heading"><div><h1>模拟假设</h1></div><span class="expert-state-tag">{{ draftSaved ? '资料已保存' : '尚未保存' }}</span></div>
      <div v-if="projectId" class="expert-panel-heading"><label>分档方式<select v-model="pricingMode" aria-label="分档方式"><option value="RESIDENTIAL">居民阶梯电价</option><option value="TOU">项目已选分时时段</option><option value="SPOT">实时电价五档</option></select></label><label>实时电价节点<select v-model="spotNodeId" aria-label="实时电价节点"><option value="">请选择节点</option><option v-for="row in nodes" :key="row.id" :value="row.id">{{row.name}}</option></select></label></div><p v-if="sourceMessage" role="status">{{sourceMessage}}</p><p v-if="confidenceClassification">历史实时电价：{{confidenceClassification.sourceStartMonth}} — {{confidenceClassification.sourceEndMonth}}</p>
      <PvFormalSimulation :economic-residential-mode="pricingMode==='RESIDENTIAL'" :economic-residential-selection="residentialSelection" :economic-residential-overrides="residentialOverrides" :economic-province-object-id="economicProvinceObjectId??''" :economic-city-object-id="economicCityObjectId??''" :economic-county-object-id="economicCountyObjectId??''" :economic-price-area-object-id="economicPriceAreaObjectId??''" :port="formalPort??null" :weather-port="weatherPort??null" :meter-port="meterPort??null" :context-key="contextKey??'LOCAL'" :project-id="projectId??null" :country-code="countryCode??''" :project-type="projectType??null" :products="products??null" :advanced="advanced??null" :weather-reference="weatherReference??null" :business-month="businessMonth??''" :classification="classification" :confidence-classification="confidenceClassification" />
    </section>
    <section class="info-panel energy-analysis-panel" aria-labelledby="energy-analysis-title">
      <div class="expert-panel-heading"><div><h2 id="energy-analysis-title">电量分析</h2></div><button type="button" class="primary-action" disabled>电费单录入</button></div>
      <div class="approved-tab-strip" role="tablist" aria-label="电量分析尺度">
        <button v-for="scale in scales" :key="scale" type="button" role="tab" :aria-selected="selectedScale === scale" @click="selectedScale = scale">{{ scale }}</button>
      </div>
      <div class="expert-empty-state" role="status"><b>{{ selectedScale }}</b><span>暂无电量数据。</span></div>
    </section>
    <section class="info-panel simulation-overview-card"><div class="expert-panel-heading"><div><h2>资源与气象</h2></div></div><div class="expert-empty-state" role="status">资源数据暂不可用。</div></section>
  </section>
</template>
