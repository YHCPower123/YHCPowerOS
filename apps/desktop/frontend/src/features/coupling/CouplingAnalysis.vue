<script setup lang="ts">
import type {ChartBandSource} from '../../application/chartTime';
import {computed,ref,watch} from 'vue';
import WorkspacePanel from './WorkspacePanel.vue';
import ModelBadges from './ModelBadges.vue';
import AnalysisMonthlyChart from './AnalysisMonthlyChart.vue';
import AnalysisTimelineChart from './AnalysisTimelineChart.vue';
import {analysisBandLabels,analysisStatistics,analysisTimeline} from '../../application/couplingAnalysisProjection';
import {energyDisplayValue,modelLabel} from '../../application/couplingProjection';
import type {CoupledResult,ModelCode} from '../../application/couplingTypes';
import type {mergeMeterAnalysis} from '../../application/projectMeterTotals';
const props=withDefaults(defineProps<{spotPrices?:{label?:string;timestamps:readonly string[];prices:readonly(string|null)[]}|null|undefined;bandSource?:ChartBandSource|null;models:readonly ModelCode[];actual:CoupledResult|null;baselines:Partial<Record<ModelCode,{physical:CoupledResult}>>;calculating?:boolean;loading?:boolean|undefined;aggregate?:ReturnType<typeof mergeMeterAnalysis>;aggregateStatus?:string}>(),{calculating:false});
const view=ref<'COUPLED'|ModelCode>('COUPLED');
const emit=defineEmits<{reportSelect:[scope:'ACTUAL'|ModelCode]}>();
watch(view,v=>emit('reportSelect',v==='COUPLED'?'ACTUAL':v),{immediate:true});
watch(()=>props.models,models=>{if(view.value!=='COUPLED'&&!models.includes(view.value))view.value='COUPLED';},{deep:true});
const models=computed(()=>view.value==='COUPLED'?props.models:[view.value]);
const source=computed(()=>{
 const result=view.value==='COUPLED'?props.actual:props.baselines[view.value]?.physical;
 return result&&result.models.length===models.value.length&&models.value.every(m=>result.models.some(r=>r.modelCode===m))?result:null;
});
const bandMode=computed(()=>props.aggregate?.bandMode??source.value?.projection.firstYearStatistics?.classification.mode);
const bands=computed(()=>analysisBandLabels(bandMode.value));
const statistics=computed(()=>props.aggregate?.statistics??(source.value?models.value.map(model=>analysisStatistics(source.value!,model)):[]));
const tablePeriods=ref<Partial<Record<ModelCode,'FIRST_YEAR'|'OPERATING'>>>({});
const tables=computed(()=>statistics.value.map(stat=>{
 const firstYear=tablePeriods.value[stat.model]==='FIRST_YEAR';
 return {model:stat.model,firstYear,operatingYears:Math.max(0,...stat.years.map(y=>y.year)),hasData:firstYear?stat.months.length>0:stat.years.length>0,
  measures:stat.years[0]?.measures??stat.months[0]?.measures??[],
  columns:firstYear?Array.from({length:12},(_,index)=>({key:String(index+1),label:`${index+1}月`,measures:stat.months.find(m=>Number(m.month.slice(5,7))===index+1)?.measures??[]})):stat.years.map(year=>({key:String(year.year),label:`第${year.year}年`,measures:year.measures}))};
}));
const coupledSource=computed(()=>props.actual&&props.actual.models.length===props.models.length&&props.models.every(m=>props.actual!.models.some(r=>r.modelCode===m))?props.actual:null);
const timeline=computed(()=>props.aggregate?.timeline??(coupledSource.value?analysisTimeline(coupledSource.value,props.models):null));
const modelTimelines=computed(()=>Object.fromEntries(coupledSource.value?props.models.map(m=>[m,analysisTimeline(coupledSource.value!,props.models,m)]):[]));
const waiting=computed(()=>props.loading?'加载中…':props.aggregateStatus??(props.calculating?'正在生成本次运行结果…':view.value==='COUPLED'?'本次耦合运行结果尚未生成。':'该模型独立运行结果尚未生成。'));
const display=(value:string|null|undefined)=>energyDisplayValue(value??null,'待补');
</script>
<template>
 <div class="coupling-analysis">
  <nav class="analysis-navigation" data-analysis-navigation aria-label="运行结果视图"><div class="view-buttons">
   <button type="button" data-analysis-view="COUPLED" :aria-pressed="view==='COUPLED'" @click="view='COUPLED'">{{aggregateStatus===undefined?'耦合运行':'计量点合计'}}</button>
   <button v-for="model in aggregateStatus===undefined?props.models:[]" :key="model" type="button" :data-analysis-view="model" :aria-pressed="view===model" @click="view=model">{{modelLabel(model)}}运行</button>
  </div></nav>
  <slot name="meter-bar"/>
  <WorkspacePanel preview-section="first-year-monthly" title="首年月运营情况统计" unit="kWh" :busy="!source&&(loading||calculating)">
   <p v-if="!source&&!aggregate" class="empty" role="status">{{waiting}}</p>
   <section v-for="stat in statistics" :key="stat.model" :data-monthly-model="stat.model" class="model-chart">
    <h3><ModelBadges :models="[stat.model]"/></h3><AnalysisMonthlyChart :band-mode="bandMode" v-if="stat.months.length" :months="stat.months" :label="modelLabel(stat.model)"/><p v-else class="empty">首年月度统计尚未生成。</p>
   </section>
  </WorkspacePanel>
  <div data-analysis-timeline><AnalysisTimelineChart :spot-prices="spotPrices" :band-source="bandSource" v-if="timeline" :data="timeline" :models="aggregate?[]:props.models" :model-data="modelTimelines"/><WorkspacePanel v-else preview-section="first-year-timeline" title="运行时序图（首年）" :busy="loading||calculating"><p class="empty" role="status">{{waiting}}</p></WorkspacePanel></div>
  <WorkspacePanel preview-section="lifecycle-operation" title="运营期内运行情况" unit="kWh" :busy="!source&&(loading||calculating)" data-analysis-annual>
   <p v-if="!source&&!aggregate" class="empty" role="status">{{waiting}}</p>
   <section v-for="stat in tables" :key="stat.model" class="annual-model" :data-annual-model="stat.model">
    <div class="annual-header"><h3><ModelBadges :models="[stat.model]"/></h3><div class="view-buttons" role="group" :aria-label="`${modelLabel(stat.model)}统计期间`">
     <button type="button" data-analysis-period="FIRST_YEAR" :aria-pressed="stat.firstYear" @click="tablePeriods[stat.model]='FIRST_YEAR'">首年</button>
     <button type="button" data-analysis-period="OPERATING" :aria-pressed="!stat.firstYear" @click="tablePeriods[stat.model]='OPERATING'">{{stat.operatingYears?`${stat.operatingYears}年`:'运营期'}}</button>
    </div></div>
    <div v-if="stat.hasData" class="annual-scroll" tabindex="0" :aria-label="`${modelLabel(stat.model)}${stat.firstYear?'首年月度':'运营期'}统计表`"><table>
     <caption>{{modelLabel(stat.model)}}{{stat.firstYear?'首年月度运行情况':'运营期内运行情况'}}（kWh）</caption><thead><tr><th scope="col">电量</th><th v-for="column in stat.columns" :key="column.key" scope="col">{{column.label}}</th></tr></thead>
     <tbody><template v-for="(measure,index) in stat.measures" :key="measure.key">
      <tr class="total-row"><th scope="row">总{{measure.label}}</th><td v-for="column in stat.columns" :key="column.key">{{display(column.measures[index]?.total)}}</td></tr>
      <tr v-for="(band,b) in bands" :key="band.key"><th scope="row"><i :style="{background:band.color}"/>{{band.label}}{{measure.bandLabel??measure.label}}</th><td v-for="column in stat.columns" :key="column.key">{{display(column.measures[index]?.bands[b])}}</td></tr>
      <tr v-for="chargeSource in measure.sources??[]" :key="chargeSource.key" :data-charge-source="chargeSource.key"><th scope="row"><i :style="{background:chargeSource.color}"/>{{chargeSource.label}}</th><td v-for="column in stat.columns" :key="column.key">{{display(column.measures[index]?.sources?.find(s=>s.key===chargeSource.key)?.value)}}</td></tr>
     </template></tbody>
    </table></div><p v-else class="empty">{{stat.firstYear?'首年月度统计尚未生成。':'运营期统计尚未生成。'}}</p>
   </section>
  </WorkspacePanel>
 </div>
</template>
<style scoped>
.analysis-navigation{display:flex;justify-content:flex-end;margin-top:1rem;min-width:0}.view-buttons{display:flex;flex-wrap:wrap;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.65rem .65rem 0 0;overflow:hidden}.view-buttons button{border:0;border-radius:0;min-height:2.75rem;padding:.55rem .85rem;font:inherit;color:var(--yhc-text,#17394f);background:transparent;cursor:pointer}.view-buttons button[aria-pressed=true]{background:var(--yhc-surface,#fff);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}button:focus-visible,.annual-scroll:focus-visible{outline:2px solid var(--yhc-blue-action,#176197);outline-offset:2px}.model-chart+.model-chart,.annual-model+.annual-model{margin-top:1.25rem;border-top:1px solid var(--yhc-line,#dce6ee);padding-top:1rem}h3{margin:0 0 .7rem;font-size:var(--desktop-font-body);font-weight:500}.empty{color:var(--yhc-text-muted,#526d80);margin:.5rem 0;line-height:1.6}.annual-header{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:.7rem}.annual-header h3{margin:0}.annual-scroll{overflow:auto;max-width:100%;scrollbar-width:thin}table{border-collapse:collapse;min-width:100%;font-size:var(--desktop-font-caption);font-variant-numeric:tabular-nums}caption{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}th,td{border:1px solid var(--yhc-line,#dce6ee);padding:.5rem .6rem;text-align:center;white-space:nowrap;min-width:6.2rem}th{background:var(--yhc-surface-tint,#e8f2fa);font-weight:600}th:first-child{position:sticky;left:0;z-index:1;min-width:8rem}td{color:var(--yhc-text-muted,#526d80);font-weight:400}.total-row td{background:var(--yhc-surface-soft,#f6f9fb)}th i{display:inline-block;width:.5rem;height:.5rem;margin-right:.35rem;border-radius:.1rem}
</style>
