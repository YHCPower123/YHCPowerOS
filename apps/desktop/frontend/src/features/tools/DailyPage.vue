<script setup lang="ts">
import {computed,ref,toRef} from 'vue'
import DayChart,{type Line} from './DayChart.vue'
import {countText,readingText} from './energyDisplay'
import {useDays} from './energyDays'
import {dayOf,factorOf,type Company} from './energyScope'
import type {Kind} from './energyMenu'
/** Day by day: energy, earnings or emissions of the projects shown. */
const props=defineProps<{about:'usage'|'income'|'carbon';companies:Company[];load:boolean;kinds:Kind[]}>()
const emit=defineEmits<{prices:[];export:[]}>()
const count=ref(7),view=ref<'table'|'chart'>('table'),{rows,reading}=useDays(toRef(props,'companies'),count)
const sample=computed(()=>props.companies.some(c=>c.org.sample)),streams=computed(()=>props.companies.some(c=>c.site.streamPlan!=null)),priced=computed(()=>props.companies.some(c=>Object.values(c.prices).some(Boolean)))
const days=computed(()=>rows.value.map(r=>({start:r.start,sum:dayOf(props.companies.filter(c=>c.site.streamPlan!=null).map(company=>({company,day:r.days.get(company.plan)})))})))
type Sum=NonNullable<ReturnType<typeof dayOf>>
type Column={name:string;unit:string;color:string;chart?:boolean;of:(d:Sum)=>number|null}
const has=(k:Kind)=>props.kinds.includes(k)
const columns=computed<Column[]>(()=>props.about==='income'?[...(has('pv')?[{name:'光伏',unit:'元',color:'#c77f00',chart:true,of:(d:Sum)=>d.revenue.pv}]:[]),...(has('bat')?[{name:'储能',unit:'元',color:'#2a78d6',chart:true,of:(d:Sum)=>d.revenue.storage}]:[]),...(has('ev')?[{name:'充电服务',unit:'元',color:'#d14a7c',chart:true,of:(d:Sum)=>d.revenue.charging}]:[]),{name:'合计',unit:'元',color:'#0d64b8',of:d=>d.revenue.total}]:
 props.about==='carbon'?[{name:'电网购电',unit:'kWh',color:'#7d94a8',of:d=>d.total.grid},{name:'购电排放',unit:'吨 CO₂',color:'#7d94a8',chart:true,of:d=>d.kg==null?null:d.kg/1000},...(has('pv')?[{name:'光伏减排',unit:'吨 CO₂',color:'#c77f00',of:(d:Sum)=>d.saved==null?null:d.saved/1000}]:[])]:
 [...(props.load?[{name:'工厂用电',unit:'kWh',color:'#16263a',of:(d:Sum)=>d.load}]:[]),{name:'电网购电',unit:'kWh',color:'#7d94a8',chart:props.load,of:d=>d.total.grid},...(has('pv')?[{name:'光伏发电',unit:'kWh',color:'#c77f00',chart:true,of:(d:Sum)=>d.total.pv}]:[]),
  ...(has('bat')?[{name:'储能充电',unit:'kWh',color:'#2a78d6',of:(d:Sum)=>d.total.charge},{name:'储能放电',unit:'kWh',color:'#2a78d6',chart:true,of:(d:Sum)=>d.total.discharge}]:[]),...(has('ev')?[{name:'充电桩',unit:'kWh',color:'#d14a7c',chart:!props.load,of:(d:Sum)=>d.total.ev}]:[]),...(props.companies.some(c=>!c.hasLoad)&&has('pv')?[{name:'上网',unit:'kWh',color:'#7d94a8',of:(d:Sum)=>d.out}]:[])])
const sumOf=(c:Column)=>{const known=days.value.flatMap(d=>{const v=d.sum&&c.of(d.sum);return v==null?[]:[v]});return known.length?known.reduce((a,b)=>a+b,0):null}
const cards=computed(()=>columns.value.map(c=>({name:c.name,unit:c.unit,today:days.value[0]?.sum?c.of(days.value[0].sum):null,all:sumOf(c)})))
const title=computed(()=>({usage:props.load?'每日用能':'每日电量',income:'每日收益',carbon:'每日碳排放'}[props.about]))
const ordered=computed(()=>[...days.value].reverse()),lines=computed<Line[]>(()=>columns.value.filter(c=>c.chart).map(c=>({name:c.name,color:c.color,values:ordered.value.map(d=>d.sum?c.of(d.sum):null)})))
const label=(at:number)=>new Date(at*1000).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short'}),show=(v:number|null,unit:string)=>unit==='kWh'&&v!=null&&Math.abs(v)>=100?countText(v):readingText(v)
const factors=computed(()=>[...new Set(props.companies.filter(c=>c.hasLoad).map(c=>factorOf(c.org,Date.now()/1000)))])
</script>
<template>
 <div class="col" :data-daily="about">
  <p v-if="!streams" class="card note">还没有可以汇总的读数。接入设备并开始采集后，这里按天显示。</p>
  <section v-else-if="about==='income'&&!priced" class="card"><p class="note">填写电价后显示收益。</p><button v-if="companies.length===1" type="button" class="btn main first" data-prices @click="emit('prices')">装机和电价</button></section>
  <template v-else>
   <div class="g g4"><article v-for="c in cards" :key="c.name" class="card kv"><span>今日{{c.name}}</span><strong>{{show(c.today,c.unit)}} <em>{{c.unit}}</em></strong><p>{{count}} 天合计 {{show(c.all,c.unit)}}</p></article></div>
   <section class="card"><div class="hd"><h2>{{title}}</h2><small>{{reading?'正在读取…':about==='income'?'按电量和电价估算'+(sample?'，示例电价':''):about==='carbon'&&factors.length===1&&factors[0]!=null?`购电排放因子 ${factors[0]} kg/kWh${sample?'，示例':''}`:''}}</small>
     <div class="r"><button v-for="n in [7,30]" :key="n" type="button" class="btn" data-web-allow :data-days="n" :aria-pressed="count===n" @click="count=n">{{n}} 天</button><i class="gap"/><button type="button" class="btn" data-web-allow data-view="table" :aria-pressed="view==='table'" @click="view='table'">列表</button><button type="button" class="btn" data-web-allow data-view="chart" :aria-pressed="view==='chart'" @click="view='chart'">图表</button><i class="gap"/><button type="button" class="btn" data-to-export @click="emit('export')">导出</button></div></div>
    <template v-if="view==='chart'"><div class="lg"><span v-for="l in lines" :key="l.name"><i :style="{background:l.color}"/>{{l.name}}</span></div><DayChart type="bar" :lines="lines" :at="ordered.map(d=>d.start)" :unit="columns.find(c=>c.chart)?.unit??''" :label="title"/></template>
    <div v-else class="sc"><table class="grid-table"><thead><tr><th>日期</th><th v-for="c in columns" :key="c.name" class="n">{{c.name}}（{{c.unit}}）</th></tr></thead>
     <tbody><tr v-for="(d,i) in days" :key="d.start" :data-day="i"><td>{{label(d.start)}}</td><td v-if="!d.sum" :colspan="columns.length">没有记录</td><template v-else><td v-for="c in columns" :key="c.name" class="n">{{show(c.of(d.sum),c.unit)}}</td></template></tr></tbody></table></div>
    <p v-if="about==='carbon'&&factors.includes(null)" class="note first">有项目还没有选择购电排放因子，在它的「能碳管理 → 核算设置」里选择后显示排放。</p><p v-else class="note first">停止采集的时段没有计入。</p></section>
  </template>
 </div>
</template>
<style scoped>.first{margin-top:12px}</style>
