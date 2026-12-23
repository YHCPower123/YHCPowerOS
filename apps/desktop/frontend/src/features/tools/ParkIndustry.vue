<script setup lang="ts">
import {factorCaption} from './plantPark'
import {computed} from 'vue'
import type {Frame} from './energyLab'
import {describe} from './parkMetrics'
import {columns,volume,measureLine,display,PurchasedCarbon} from './plantPark'
import ParkChart from './ParkChart.vue'
import ParkBranches from './ParkBranches.vue'
const props=defineProps<{id:number;frames:Frame[]}>()
const last=computed(()=>props.frames.at(-1)!.metering!)
const values=computed(()=>last.value.amounts)
const primary=computed(()=>props.id===10?6:props.id===12?9:PurchasedCarbon)
const second=computed(()=>props.id===10?7:props.id===12?8:0)
const ratio=(n:number,d:number)=>values.value[d]!>0?values.value[n]!/values.value[d]!:null
const summary=computed(()=>props.id===10?
 {label:'单位供气电耗',value:ratio(7,6),unit:'kWh/Nm³',hint:'压缩空气与空压机用电'}:
 props.id===12?{label:'单位工艺用电排放',value:ratio(9,8),unit:'kgCO₂/kWh',hint:'工艺用电对应的购电排放'}:
 {label:'工艺用碳占比',value:ratio(9,PurchasedCarbon)==null?null:ratio(9,PurchasedCarbon)!*100,unit:'%',hint:'购电排放估算 · '+factorCaption(last.value)})
const tiles=computed(()=>[primary.value,second.value].map(k=>({
 k,meta:columns[k]!,line:measureLine(props.frames,k),stats:describe(measureLine(props.frames,k).values)
})))
const accumulated=computed(()=>props.id===13?[PurchasedCarbon,9]:[primary.value])
</script>
<template>
 <section class="energy-sector" :data-industry="id">
  <div class="summary">
   <div v-for="item in tiles" :key="item.k" :style="{color:item.meta.color}">
    <span>{{item.meta.name}} · 区间累计</span>
    <strong>{{display(values[item.k],4)}} <small>{{volume(item.k)}}</small></strong>
   </div>
   <div><span>{{summary.label}}</span><strong>{{display(summary.value,4)}} <small>{{summary.unit}}</small></strong></div>
   <p>{{summary.hint}}</p>
  </div>
  <article v-for="item in tiles" :key="item.k">
   <header><b>{{item.meta.name}}趋势</b><span :style="{color:item.meta.color}">{{display(last.rates[item.k])}} {{item.meta.unit}}</span></header>
   <ParkChart :frames="frames" :lines="[item.line]" :unit="item.meta.unit"/>
   <footer>峰值 {{display(item.stats.peak)}}　均值 {{display(item.stats.average)}}　谷值 {{display(item.stats.low)}} {{item.meta.unit}}</footer>
  </article>
  <article><ParkBranches :frames="frames" :metric="primary"/></article>
  <article>
   <header><b>区间累计 · {{volume(primary)}}</b>
   <span v-for="k in accumulated" :key="k" :style="{color:columns[k]!.color}">{{columns[k]!.name}} {{display(values[k],4)}}</span></header>
   <ParkChart :frames="frames" :lines="accumulated.map(k=>measureLine(frames,k,true))" :unit="volume(primary)"/>
  </article>
 </section>
</template>
<style scoped>
.energy-sector{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;font-size:clamp(13px,1cqw,19px)}
article,.summary{background:linear-gradient(120deg,#0e2941,#0d1d31);padding:16px;border:1px solid #244761;border-radius:10px;min-width:0}
article{display:flex;flex-direction:column;gap:12px;min-height:225px}
.summary{display:flex;flex-wrap:wrap;align-items:center;gap:18px 4cqw;grid-column:1/-1}
.summary strong{display:block;font-size:1.6em;margin-top:6px}
.summary small,.summary span,footer,p{color:#a9c5d7;font-size:.9em}
.summary small{font-size:.55em}
header{display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap}
p{margin:0 0 0 auto}
@container(max-width:800px){.energy-sector{grid-template-columns:minmax(0,1fr)}}
</style>
