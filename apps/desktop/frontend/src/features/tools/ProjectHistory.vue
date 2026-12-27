<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import ParkChart from './ParkChart.vue'
import {readingText} from './energyDisplay'
import type {Frame} from './energyLab'
import type {Series} from './parkMetrics'
import {duration,periods} from './plantStream'
import {dayStart,pricesOf,readDay,revenueOf,type Day} from './operations'
import type {Enterprise} from './campusDirectory'
import type {Listing} from './projectState'
/** The last seven days of one project: amounts, curves and saving periods, or what they earned. */
const props=defineProps<{sites:Listing[];orgs:Enterprise[];revenue?:boolean}>()
const emit=defineEmits<{query:[];changed:[];prices:[]}>()
const plan=ref(props.sites.find(s=>s.streamPlan!=null)?.plan??props.sites[0]?.plan)
const site=computed(()=>props.sites.find(s=>s.plan===plan.value)),org=computed(()=>props.orgs.find(o=>o.id===site.value?.enterprise))
type Row={start:number;day:Day|null}
const rows=shallowRef<Row[]>([]),chosen=ref(0),reading=ref(false)
let turn=0
async function load(){
 const key=++turn,s=site.value
 rows.value=[];chosen.value=0
 if(!s||s.streamPlan==null){reading.value=false;return}
 reading.value=true
 const now=Date.now()/1000,list:Row[]=[]
 for(let i=0;i<7;i++){
  const date=new Date(dayStart(now)*1000);date.setDate(date.getDate()-i)
  const start=date.getTime()/1000
  let day:Day|null=null
  try{day=await readDay(s,i?start+86399:now,arg=>invoke('energy_collector_control',{op:'point_history',arg}))}catch{/* This day stays empty. */}
  if(key!==turn)return
  list.push({start,day});rows.value=[...list]
 }
 reading.value=false
}
watch(()=>[site.value?.plan,site.value?.streamPlan].join(),()=>void load(),{immediate:true})
onBeforeUnmount(()=>{turn++})
const prices=computed(()=>org.value?pricesOf(org.value):{}),priced=computed(()=>Object.values(prices.value).some(Boolean))
const shown=computed(()=>rows.value[chosen.value]?.day)
const label=(at:number)=>new Date(at*1000).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short'})
const colors={pv:'#c98500',battery:'#3987e5',ev:'#d55181',grid:'#9db4c6'}
const frames=computed(()=>(shown.value?.curve??[]) as unknown as Frame[])
const lines=computed<Series[]>(()=>([['pv','光伏发电'],['battery','储能放电（充电为负）'],['ev','充电桩'],['grid','电网购电']] as const).map(([key,name])=>({name,color:colors[key],values:(shown.value?.curve??[]).map(t=>t[key])})))
const money=computed(()=>rows.value.map(r=>r.day?revenueOf(r.day.total,prices.value):null))
const sum=computed(()=>{const known=money.value.flatMap(m=>m?.total==null?[]:[m.total]);return known.length?known.reduce((a,b)=>a+b,0):null})
const saving=ref(false),note=ref('')
async function keep(i:number,event:Event){
 const s=site.value,select=event.target as HTMLSelectElement,next=Number(select.value)
 if(!s||saving.value||!periods.includes(next))return
 const widths=s.labels.map((_,j)=>j===i?next:s.widths?.[j]??60)
 saving.value=true;note.value=''
 try{await invoke('energy_collector_control',{op:'plant_policy',arg:{plan:s.plan,widths}});note.value=`${s.labels[i]} 改为每 ${duration(next)} 保存一次。`;emit('changed')}
 catch{select.value=String(s.widths?.[i]??60);note.value='没有保存成功，请重试。'}
 finally{saving.value=false}
}
</script>
<template>
 <div class="page" :data-project-history="revenue?'revenue':'history'">
  <section class="panel">
   <div class="head"><h2>{{revenue?'最近 7 天收益估算':'最近 7 天'}} <small v-if="revenue&&sum!=null">合计 {{readingText(sum)}} 元{{org?.sample?' · 示例电价':''}}</small></h2>
    <div class="row"><select v-if="sites.length>1" v-model="plan" aria-label="选择项目"><option v-for="s in sites" :key="s.plan" :value="s.plan">{{s.name}}</option></select>
     <button v-if="revenue&&!org?.sample" type="button" class="act" @click="emit('prices')">装机和电价</button>
     <button v-if="!revenue" type="button" class="act main" data-history @click="emit('query')">按设备和点位查询</button></div></div>
   <p v-if="!site||site.streamPlan==null">还没有可以汇总的读数。接入设备并开始采集后，这里按天显示。</p>
   <p v-else-if="revenue&&!priced">填写电价后显示收益。</p>
   <div v-else class="scroll"><table>
    <thead><tr v-if="revenue"><th>日期</th><th class="n">光伏</th><th class="n">储能</th><th class="n">充电服务</th><th class="n">合计（元）</th></tr>
     <tr v-else><th>日期</th><th class="n">电网购电</th><th class="n">光伏发电</th><th class="n">储能充电</th><th class="n">储能放电</th><th class="n">充电桩（kWh）</th></tr></thead>
    <tbody><tr v-for="(r,i) in rows" :key="r.start" :class="{on:i===chosen}" :data-day="i">
     <td><button type="button" class="name" @click="chosen=i">{{label(r.start)}}</button></td>
     <td v-if="!r.day" :colspan="revenue?4:5">没有记录</td>
     <template v-else-if="revenue"><td v-for="k in (['pv','storage','charging','total'] as const)" :key="k" class="n">{{readingText(money[i]?.[k])}}</td></template>
     <template v-else><td v-for="k in (['grid','pv','charge','discharge','ev'] as const)" :key="k" class="n">{{readingText(r.day.total[k])}}</td></template></tr></tbody></table></div>
   <p v-if="reading" role="status">正在读取…</p>
   <p v-if="revenue">按电量和您填写的电价估算，不含设备折旧和运维费用。停止采集的时段没有计入。</p>
  </section>
  <section v-if="frames.length>1" class="panel"><h2>{{label(rows[chosen]!.start)}} <small>每 15 分钟平均 · kW</small></h2>
   <div class="legend"><span v-for="l in lines" :key="l.name"><i :style="{background:l.color}" aria-hidden="true"/>{{l.name}}</span></div>
   <ParkChart class="chart" :frames="frames" :lines="lines" unit="kW"/></section>
  <section v-if="!revenue&&site?.widths" class="panel"><h2>保存周期 <small>只影响之后的读数</small></h2>
   <div class="row"><label v-for="(text,i) in site.labels" :key="text">{{text}} <select data-width :aria-label="text+'保存周期'" :disabled="saving" :value="site.widths[i]" @change="keep(i,$event)"><option v-for="n in periods" :key="n" :value="n">{{duration(n)}}</option></select></label></div>
   <p v-if="note" role="status">{{note}}</p></section>
 </div>
</template>
<style scoped src="./projectPages.css"></style>
<style scoped>
.legend{display:flex;flex-wrap:wrap;gap:.3em 1.4em;margin:.2em 0 .7em;font-size:.93em;color:#c9dcea}.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:.5em;vertical-align:middle}
.chart{height:clamp(180px,20cqw,340px)}tr.on{background:#12304a}.panel>p{margin-top:.7em}
</style>
