<script setup lang="ts">
import {computed,reactive,ref,toRef} from 'vue'
import DayChart,{type Line} from './DayChart.vue'
import HelpTip from '../../components/HelpTip.vue'
import {countText} from './energyDisplay'
import {dayStart} from './operations'
import {useDays} from './energyDays'
import {checksOf,useSolar} from './solarOutlook'
import {dayBeside,guess,leastDays,missOf,monthLength,plannedDay,quarter,today,weathers,type Guess,type Weather} from './pvForecast'
import type {Company} from './energyScope'
/** 发电量预测: today, the next seven days and this month, from the last weeks and from the plan. */
const props=defineProps<{companies:Company[];one:boolean}>()
const emit=defineEmits<{analysis:[];plant:[];company:[plan:number]}>()
const wanted=ref(31),{rows,reading}=useDays(toRef(props,'companies'),wanted),solar=useSolar(toRef(props,'companies'),rows)
const now=computed(()=>{void rows.value;return Date.now()/1000}),start=computed(()=>dayStart(now.value)),chosen=reactive<Record<number,Weather>>({})
const real=computed(()=>solar.value.filter(s=>s.past.length>=leastDays+1)),plans=computed(()=>solar.value.flatMap(s=>s.plan??[]))
/** Without readings only the plan is left. Both are never mixed in one sum. */
const way=computed(()=>real.value.length?'real':reading.value&&props.companies.some(c=>c.site.streamPlan!=null)?'wait':plans.value.length?'plan':'none'),left=computed(()=>way.value==='real'?solar.value.filter(s=>!real.value.includes(s)).map(s=>s.company.name):[])
const todays=computed(()=>real.value.map(s=>({solar:s,today:today(s.past,rows.value[0]?.days.get(s.company.plan),now.value,s.latitude,chosen[start.value])!})))
const sum=(list:number[])=>list.reduce((a,b)=>a+b,0),plannedOn=(at:number)=>{const of=way.value==='real'?real.value:solar.value.filter(s=>s.plan);return of.length&&of.every(s=>s.plan)?sum(of.map(s=>plannedDay(s.plan!,at))):null}
type Row={start:number;kwh:number;low:number|null;high:number|null;plan:number|null}
const ahead=computed<Row[]>(()=>Array.from({length:7},(_,i)=>{
 const at=dayBeside(start.value,i+1),plan=plannedOn(at)
 if(way.value!=='real')return {start:at,kwh:plan??0,low:null,high:null,plan}
 const all=real.value.map(s=>guess(s.past,at,s.latitude,chosen[at])).filter((g):g is Guess=>!!g)
 return {start:at,kwh:sum(all.map(g=>g.kwh)),low:sum(all.map(g=>g.low)),high:sum(all.map(g=>g.high)),plan}
}))
const made=computed(()=>sum(todays.value.map(t=>t.today.made))),whole=computed(()=>way.value==='real'?sum(todays.value.map(t=>t.today.kwh)):plannedOn(start.value)??0)
const month=computed(()=>{
 const first=new Date(start.value*1000);first.setDate(1);first.setHours(0,0,0,0)
 const length=monthLength(start.value),begin=first.getTime()/1000,plan=plannedOn(start.value)
 if(way.value!=='real')return {kwh:(plan??0)*length,plan:null,missing:0}
 let kwh=whole.value,missing=0
 for(let i=0;i<length;i++){
  const at=dayBeside(begin,i)
  if(at===start.value)continue
  for(const s of real.value){
   if(at>start.value){kwh+=guess(s.past,at,s.latitude,chosen[at])?.kwh??0;continue}
   // A day with gaps counts with what was recorded, one without records with the average.
   const day=rows.value.find(r=>r.start===at)?.days.get(s.company.plan)
   if(day)kwh+=day.total.pv;else{missing++;kwh+=guess(s.past,start.value,s.latitude)?.kwh??0}
  }
 }
 return {kwh,plan:plan==null?null:plan*length,missing}
})
const curve=computed<Line[]>(()=>{const add=(pick:(t:typeof todays.value[number]['today'],i:number)=>number|null)=>Array.from({length:96},(_,i)=>todays.value.reduce<number|null>((s,t)=>{const v=pick(t.today,i);return s==null||v==null?null:s+v},0))
 return [{name:'预测',color:'#7d94a8',values:add((t,i)=>t.guess.slots[i]!)},{name:'实际',color:'#c77f00',values:add((t,i)=>start.value+i*quarter>now.value?null:t.slots[i]!)}]})
const at=computed(()=>Array.from({length:96},(_,i)=>start.value+i*quarter)),miss=computed(()=>missOf(checksOf(real.value,10)))
const label=(s:number)=>new Date(s*1000).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short'}),sample=computed(()=>props.companies.some(c=>c.org.sample))
const shares=computed(()=>real.value.map((s,i)=>({company:s.company,today:todays.value[i]!.today.kwh,next:guess(s.past,ahead.value[0]!.start,s.latitude,chosen[ahead.value[0]!.start])!.kwh,week:sum(ahead.value.map(d=>guess(s.past,d.start,s.latitude,chosen[d.start])!.kwh))})))
const thisYear=computed(()=>Array.from({length:12},(_,m)=>new Date(new Date(start.value*1000).getFullYear(),m,1).getTime()/1000)),yearly=computed(()=>thisYear.value.map(m=>(plannedOn(m)??0)*monthLength(m)))
</script>
<template>
 <div class="col" data-forecast :data-way="way">
  <section v-if="way==='none'" class="card"><p class="note">填写光伏装机和年发电量，或者接入设备并采集 {{leastDays+1}} 天以上，就能预测发电量。</p><button v-if="one&&!sample" type="button" class="btn main first" data-to-plant @click="emit('plant')">装机和电价</button></section>
  <p v-else-if="way==='wait'" class="card note" role="status">正在读取最近的发电记录…</p>
  <template v-else>
   <div class="g g4"><article class="card kv"><span>今日预计发电</span><strong data-today>{{countText(whole)}} <em>kWh</em></strong><p>{{way==='real'?`已发 ${countText(made)} kWh`:'按测算'}}</p></article>
    <article class="card kv"><span>明日预计发电</span><strong>{{countText(ahead[0]!.kwh)}} <em>kWh</em></strong><p>{{ahead[0]!.low==null?'按测算':`${countText(ahead[0]!.low)} 到 ${countText(ahead[0]!.high)}`}}</p></article>
    <article class="card kv"><span>未来 7 天</span><strong>{{countText(sum(ahead.map(d=>d.kwh)))}} <em>kWh</em></strong><p>日均 {{countText(sum(ahead.map(d=>d.kwh))/7)}} kWh</p></article>
    <article class="card kv"><span>本月预计</span><strong>{{countText(month.kwh)}} <em>kWh</em></strong><p v-if="month.plan">测算 {{countText(month.plan)}} kWh，预计完成 {{Math.round(month.kwh/month.plan*100)}}%</p><p v-else-if="month.missing">{{month.missing}} 天没有记录，按平均估</p></article></div>
   <section v-if="way==='real'" class="card"><div class="hd"><h2>今天</h2><div class="lg keys"><span v-for="l in curve" :key="l.name"><i class="l" :style="{background:l.color}"/>{{l.name}}</span></div><div class="r"><select v-model="chosen[start]" aria-label="今天的天气" data-weather="0"><option :value="undefined">按平均</option><option v-for="[id,text] in weathers.slice(1)" :key="id" :value="id">{{text}}</option></select></div></div>
    <DayChart type="line" :lines="curve" :at="at" unit="kW" :now="now" label="今天的发电功率，预测和实际"/></section>
   <section class="card"><div class="hd"><h2>未来 7 天</h2><HelpTip v-if="way==='real'">按最近一个月的实际发电和季节变化推算，没有接入天气预报。知道哪天晴或下雨，可以在表里选，预测会跟着变。“晴天”和“阴雨”取自本站最近发电最多和最少的那些天。</HelpTip><HelpTip v-else>还没有发电读数，按装机和电价里的测算年发电量分到每天。接入设备采集几天后，会改按实际发电推算。</HelpTip>
     <small>{{reading?`正在读取最近 ${wanted} 天…`:miss==null?'':`最近的预测和实际平均相差 ${(miss*100).toFixed(0)}%`}}</small><div class="r"><button v-if="way==='real'" type="button" class="btn" data-web-allow data-to-analysis @click="emit('analysis')">看预测准不准</button></div></div>
    <div class="sc"><table class="grid-table"><thead><tr><th>日期</th><th v-if="way==='real'">天气</th><th class="n">预计发电（kWh）</th><th v-if="way==='real'" class="n">可能范围（kWh）</th><th v-if="way==='real'&&ahead[0]!.plan!=null" class="n">测算（kWh）</th></tr></thead>
     <tbody><tr v-for="(d,i) in ahead" :key="d.start" :data-ahead="i"><td>{{label(d.start)}}</td><td v-if="way==='real'"><select v-model="chosen[d.start]" :aria-label="label(d.start)+'的天气'" :data-weather="i+1"><option :value="undefined">按平均</option><option v-for="[id,text] in weathers.slice(1)" :key="id" :value="id">{{text}}</option></select></td>
      <td class="n"><b>{{countText(d.kwh)}}</b></td><td v-if="way==='real'" class="n">{{countText(d.low)}} 到 {{countText(d.high)}}</td><td v-if="way==='real'&&d.plan!=null" class="n">{{countText(d.plan)}}</td></tr></tbody></table></div>
    <p v-if="left.length" class="note first">没有计入：{{left.join('、')}}（记录不到 {{leastDays+1}} 天）</p></section>
   <section v-if="way==='plan'" class="card"><div class="hd"><h2>全年各月</h2><small>{{plans.every(p=>p.exact)?'测算项目里的各月发电量':'由年发电量按季节分到各月'}}</small></div><DayChart type="bar" months :lines="[{name:'测算发电',color:'#c77f00',values:yearly}]" :at="thisYear" unit="kWh" label="全年各月测算发电量"/></section>
   <section v-if="!one&&shares.length>1" class="card"><div class="hd"><h2>各电站</h2></div><div class="sc"><table class="grid-table"><thead><tr><th>项目</th><th class="n">今日预计（kWh）</th><th class="n">明日预计（kWh）</th><th class="n">未来 7 天（kWh）</th></tr></thead>
    <tbody><tr v-for="s in shares" :key="s.company.plan"><td><button type="button" class="link" data-web-allow @click="emit('company',s.company.plan)">{{s.company.name}}</button></td><td class="n">{{countText(s.today)}}</td><td class="n">{{countText(s.next)}}</td><td class="n">{{countText(s.week)}}</td></tr></tbody></table></div></section>
  </template>
 </div>
</template>
<style scoped>.first{margin-top:12px}.keys{margin:0}select{height:32px;border:1px solid #c9dbee;border-radius:6px;background:#fff;color:inherit;font:inherit;font-size:13px;padding:0 6px}</style>
