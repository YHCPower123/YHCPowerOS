<script setup lang="ts">
import {calendarMonths,calendarMonthLabel} from '../../application/couplingPeriods';
import {computed,ref} from 'vue';
import {Exact} from '../../application/economicDecimal';
import {analysisBandLabels} from '../../application/couplingAnalysisProjection';
import type {AnalysisMonth} from '../../application/couplingAnalysisProjection';
import {monthlyAnalysisGeometry} from '../../../../../../packages/ui-components/src/proposal-preview/monthlyAnalysisChart';
import {energyDisplayValue} from '../../application/couplingProjection';
const props=defineProps<{months:AnalysisMonth[];label:string;bandMode?:string|undefined}>();
const analysisBands=computed(()=>analysisBandLabels(props.bandMode));
const orderedMonths=computed(()=>calendarMonths(props.months));
const active=ref<number|null>(null),display=(value:string|null)=>energyDisplayValue(value,'待补');
const tooltip=computed(()=>active.value===null?null:orderedMonths.value[active.value]);
const sourceLegend=computed(()=>Array.from(new Map(orderedMonths.value.flatMap(m=>m.measures.flatMap(v=>v.sources??[])).map(s=>[s.key,s])).values()));
const gridCharging=computed(()=>orderedMonths.value.some(m=>m.measures.some(v=>v.bandLabel==='市电充电量')));
const geometry=computed(()=>monthlyAnalysisGeometry({months:orderedMonths.value,bands:analysisBands.value}));
const metricKind=computed(()=>geometry.value.metricKind);
const metricTick=(value:number)=>metricKind.value==='CONSUMPTION'?`${Math.round(value*100)}%`:`${Number(value.toFixed(2))}次`;
const cycleDisplay=(value:string|null)=>value===null?'待补':Number(value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function ratio(generation:string|null|undefined,consumption:string|null|undefined){
 if(generation==null||consumption==null)return '待补';
 try{const base=Exact.of(generation);if(base.compare('0')<=0)return '-';const [whole,tail='']=Exact.of(consumption).div(base).mul('100').text(2).split('.');return `${whole}.${tail.padEnd(2,'0')}%`;}catch{return '待补';}
}
const consumptionTooltip=computed(()=>tooltip.value?.metric?.kind==='CONSUMPTION');
const tooltipSources=computed(()=>Array.from(new Map((tooltip.value?.measures??[]).flatMap(m=>m.sources??[]).map(s=>[s.key,s])).values()));
</script>
<template>
 <div class="monthly-chart" @mouseleave="active=null" @keydown.esc="active=null">
  <div class="measure-legend"><span v-for="(measure,i) in orderedMonths[0]?.measures??[]" :key="measure.key"><b class="column-key">{{i+1}}</b>{{measure.label}}</span><span v-if="metricKind"><i class="metric-key" :style="{background:geometry.metricColor}"/>{{geometry.metricLabel}}</span></div>
  <svg :viewBox="`0 0 ${geometry.width} ${geometry.height}`" role="img" :aria-label="`${label}首年月运营情况，按月份查看发电或充放电量${metricKind?'及'+geometry.metricLabel:''}`">
   <g v-for="tick in [0,1,2,3,4]" :key="tick" class="axis"><line :x1="geometry.left" :x2="geometry.width-geometry.right" :y1="geometry.y(geometry.maximum*tick/4)" :y2="geometry.y(geometry.maximum*tick/4)"/><text :x="geometry.left-8" :y="geometry.y(geometry.maximum*tick/4)+4" text-anchor="end">{{Math.round(geometry.maximum*tick/4).toLocaleString('en-US')}}</text></g>
   <g v-if="metricKind" data-metric-axis class="metric-axis"><text v-for="tick in [0,1,2,3,4]" :key="tick" :x="geometry.width-geometry.right+8" :y="geometry.metricY(geometry.metricMaximum*tick/4)+4">{{metricTick(geometry.metricMaximum*tick/4)}}</text></g>
   <g v-for="(month,index) in orderedMonths" :key="month.month" :data-chart-month="month.month" tabindex="0" role="group" :aria-label="`${month.month}，${month.measures.map(m=>m.label+' '+display(m.total)+' kWh').join('，')}${month.metric?'，'+geometry.metricLabel+' '+(month.metric.kind==='CONSUMPTION'?ratio('1',month.metric.value):cycleDisplay(month.metric.value)+' 次'):''}`" @mouseenter="active=index" @focus="active=index" @blur="active=null">
    <rect :x="geometry.left+index*geometry.groupWidth" :y="geometry.top" :width="geometry.groupWidth" :height="geometry.plotHeight" class="month-target"/>
    <g v-for="(measure,column) in month.measures" :key="measure.key" :data-chart-column="measure.key">
     <rect v-for="(bar,b) in geometry.bars(measure)" :key="b" :data-chart-source="bar.key" :x="geometry.x(index,column,month.measures.length)" :y="geometry.y(bar.start+bar.value)" :width="geometry.barWidth" :height="Math.max(0,bar.value/geometry.maximum*geometry.plotHeight)" :fill="bar.color" :opacity="column===0?1:.68"/>
     <text :x="geometry.x(index,column,month.measures.length)+geometry.barWidth/2" :y="geometry.height-geometry.bottom+15" text-anchor="middle" class="column-number">{{column+1}}</text>
    </g>
    <text :x="geometry.center(index)" :y="geometry.height-10" text-anchor="middle" class="month-label">{{calendarMonthLabel(month.month)}}</text>
   </g>
   <g v-if="metricKind" class="metric-overlay"><path v-if="geometry.metricPath" data-metric-line :d="geometry.metricPath" :stroke="geometry.metricColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle v-for="point in geometry.metricPoints" :key="point.index" data-metric-point :cx="point.x" :cy="point.y" r="3" :fill="geometry.metricColor" stroke="white" stroke-width="1"/></g>
  </svg>
  <div class="band-legend"><span v-for="band in analysisBands" :key="band.key" data-band-legend><i :style="{background:band.color}"/>{{band.label}}</span><span v-for="source in sourceLegend" :key="source.key" :data-source-legend="source.key"><i :style="{background:source.color}"/>{{source.label}}</span><small v-if="gridCharging">五档充电量仅含市电</small></div>
  <div v-if="tooltip" class="chart-tooltip" role="tooltip" :style="{left:`${Math.min(75,Math.max(25,((active??0)+.5)/Math.max(orderedMonths.length,1)*100))}%`}">
   <strong>{{calendarMonthLabel(tooltip.month)}}</strong>
   <table><thead><tr><th aria-label="分时档位"/><th v-for="measure in tooltip.measures" :key="measure.key" scope="col">{{measure.label}}</th><th v-if="consumptionTooltip" scope="col">消纳率</th></tr></thead>
    <tbody><tr data-tooltip-total class="tooltip-total"><th scope="row" aria-label="合计"/><td v-for="measure in tooltip.measures" :key="measure.key">{{display(measure.total)}} <small>kWh</small></td><td v-if="consumptionTooltip">{{ratio(tooltip.measures[0]?.total,tooltip.measures[1]?.total)}}</td></tr>
     <tr v-for="(band,i) in analysisBands" :key="band.key" :data-tooltip-band="band.key"><th scope="row"><i :style="{background:band.color}"/>{{band.label}}</th><td v-for="measure in tooltip.measures" :key="measure.key">{{display(measure.bands[i]??null)}}</td><td v-if="consumptionTooltip">{{ratio(tooltip.measures[0]?.bands[i],tooltip.measures[1]?.bands[i])}}</td></tr>
     <tr v-for="source in tooltipSources" :key="source.key" :data-tooltip-source="source.key"><th scope="row"><i :style="{background:source.color}"/>{{source.label}}</th><td v-for="measure in tooltip.measures" :key="measure.key">{{measure.sources?.some(s=>s.key===source.key)?display(measure.sources.find(s=>s.key===source.key)!.value):'-'}}</td><td v-if="consumptionTooltip">-</td></tr>
    </tbody>
   </table>
   <small v-if="gridCharging" class="tooltip-scope">五档充电量仅含市电</small>
   <div v-if="tooltip.metric?.kind==='CYCLES'" class="tooltip-metric">充放次数 <b>{{cycleDisplay(tooltip.metric.value)}}</b> 次</div>
  </div>
 </div>
</template>
<style scoped>
.monthly-chart{position:relative;min-width:0;font-size:var(--desktop-font-caption);color:var(--yhc-text-muted,#526d80)}svg{display:block;width:100%;height:auto;overflow:visible}.axis line{stroke:var(--yhc-line,#dce6ee);stroke-width:1}.axis text,.month-label,.column-number,.metric-axis text{fill:var(--yhc-text-muted,#526d80);font:400 11px sans-serif}.month-label{font-size:12px;font-weight:700}.metric-axis text{fill:#a34270}.metric-overlay{pointer-events:none}.month-target{fill:transparent}.monthly-chart g[tabindex]:focus{outline:none}.monthly-chart g[tabindex]:focus .month-target{fill:#17619709;stroke:var(--yhc-blue-action,#176197);stroke-width:1}.measure-legend,.band-legend{display:flex;justify-content:center;align-items:center;gap:.75rem 1rem;flex-wrap:wrap}.measure-legend{margin-bottom:.5rem}.measure-legend span,.band-legend span{display:inline-flex;align-items:center;gap:.35rem}.column-key{font-weight:500;border:1px solid var(--yhc-line,#dce6ee);border-radius:.25rem;min-width:1.2em;text-align:center}.metric-key{width:1.2rem;height:2px;position:relative}.metric-key:after{content:'';position:absolute;width:.4rem;height:.4rem;border-radius:50%;background:inherit;left:40%;top:-2px}.band-legend i{width:.7rem;height:.7rem;border-radius:.15rem}.chart-tooltip{position:absolute;top:12%;transform:translateX(-50%);padding:.65rem .8rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);box-shadow:0 .3rem 1rem #17394f20;pointer-events:none;z-index:2;max-width:95%;box-sizing:border-box}.chart-tooltip>strong{display:block;text-align:center;margin-bottom:.3rem}.chart-tooltip table{border-collapse:collapse;width:100%;font:inherit;font-variant-numeric:tabular-nums;white-space:nowrap}.chart-tooltip th,.chart-tooltip td{border:0;padding:.18rem .55rem;text-align:right;font-weight:400;background:transparent}.chart-tooltip th[scope=col]{text-align:center}.chart-tooltip th[scope=row]{text-align:left;padding-left:0}.chart-tooltip th i{display:inline-block;width:.5rem;height:.5rem;margin-right:.35rem;border-radius:.1rem}.chart-tooltip .tooltip-total td{font-weight:600;padding-bottom:.3rem}.chart-tooltip small{font:inherit;font-weight:400}.tooltip-metric{text-align:center;border-top:1px solid var(--yhc-line,#dce6ee);margin-top:.3rem;padding-top:.35rem}.chart-tooltip b{font-weight:600}@media(max-width:45rem){.month-label{font-size:11px}.chart-tooltip{left:2%!important;transform:none}.chart-tooltip th,.chart-tooltip td{padding:.18rem .3rem}}
</style>
