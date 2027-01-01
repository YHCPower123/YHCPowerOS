<script setup lang="ts">
import {computed,ref,toRef} from 'vue'
import DayChart,{type Line} from './DayChart.vue'
import HelpTip from '../../components/HelpTip.vue'
import {countText,readingText} from './energyDisplay'
import {dayStart,stateNames} from './operations'
import {daysBack,useRange} from './energyDays'
import {checksOf,useSolar} from './solarOutlook'
import {missOf,quarter} from './pvForecast'
import {compareInverters,judge,spanOf,spans,sumSpan,type SpanId,type SpanSum} from './runCompare'
import type {Company} from './energyScope'
/** 运行分析: inverters or stations side by side, two stretches of time, and forecast against reality. */
const props=defineProps<{companies:Company[];one:boolean;start?:View|undefined}>()
const emit=defineEmits<{device:[id:string];company:[plan:number];export:[]}>()
type View='units'|'time'|'forecast'
const view=ref<View>(props.start??'units'),count=ref(7),span=ref<SpanId>('week'),today=ref(dayStart(Date.now()/1000)),first=ref(''),second=ref('')
const solar=computed(()=>props.companies.filter(c=>c.kinds.includes('pv'))),streams=computed(()=>solar.value.some(c=>c.site.streamPlan!=null))
const at=(day:string)=>{const t=day?new Date(day+'T00:00:00').getTime()/1000:NaN;return Number.isFinite(t)?t:null}
const both=computed(()=>spanOf(span.value,today.value,[at(first.value),at(second.value)]))
// The days that are over; today would pull every mean down.
const starts=computed(()=>view.value==='time'?both.value?[...both.value[0].starts,...both.value[1].starts]:[]:daysBack((view.value==='units'?count.value:40)+1).slice(1))
const {rows,reading}=useRange(solar,starts)
const inverters=computed(()=>props.one&&solar.value[0]?compareInverters(solar.value[0].devices,rows.value.map(r=>r.days.get(solar.value[0]!.plan))):[])
const stations=computed(()=>props.one?[]:solar.value.map(company=>{
 const days=rows.value.flatMap(r=>r.days.get(company.plan)??[]),kwh=days.length?days.reduce((s,d)=>s+d.total.pv,0):null,size=company.plant.pvKw??null
 return {company,kwh,size,days:days.length,hours:kwh!=null&&size?kwh/size/days.length:null}
}).sort((a,b)=>(b.hours??-1)-(a.hours??-1)))
const best=computed(()=>Math.max(1e-9,...inverters.value.map(r=>r.hours??0),...stations.value.map(r=>r.hours??0))),lost=computed(()=>inverters.value.reduce((s,r)=>s+(r.lost??0),0))
const sums=computed(()=>both.value&&both.value.map(s=>sumSpan(s,rows.value,solar.value))),size=computed(()=>solar.value.every(c=>c.plant.pvKw)?solar.value.reduce((s,c)=>s+c.plant.pvKw!,0):null)
type Measure={name:string;unit:string;values:[number|null,number|null]}
const measures=computed<Measure[]>(()=>{
 const [a,b]=sums.value??[]
 if(!a||!b)return []
 const row=(name:string,unit:string,of:(s:SpanSum)=>number|null,show=true):Measure[]=>show?[{name,unit,values:[a.days?of(a):null,b.days?of(b):null]}]:[],any=(k:'out'|'discharge'|'ev')=>a[k]+b[k]>0,factory=solar.value.some(c=>c.hasLoad)
 return [...row('发电量','kWh',s=>s.pv),...row('日均发电','kWh',s=>s.pv/s.days,a.asked>1),...row('日均等效小时','小时',s=>s.pv/s.days/size.value!,!!size.value),...row('最大发电功率','kW',s=>s.peak),...row('工厂用电','kWh',s=>s.load,factory),...row('电网购电','kWh',s=>s.buy,factory),...row('上网电量','kWh',s=>s.out,any('out')),
  ...row('储能放电','kWh',s=>s.discharge,any('discharge')),...row('充电桩用电','kWh',s=>s.ev,any('ev')),...row('收益估算','元',s=>s.money,a.money!=null||b.money!=null)]
})
const change=(m:Measure)=>{const [a,b]=m.values;if(a==null||b==null||!b)return '—';const p=(a/b-1)*100;return (p>0?'+':'')+p.toFixed(1)+'%'}
const ticks=computed(()=>Array.from({length:96},(_,i)=>today.value+i*quarter)),lines=computed<Line[]>(()=>sums.value?[{name:sums.value[1]!.name,color:'#7d94a8',values:sums.value[1]!.slots},{name:sums.value[0]!.name,color:'#c77f00',values:sums.value[0]!.slots}]:[])
const outlook=useSolar(solar,rows),judged=computed(()=>checksOf(outlook.value,count.value)),ordered=computed(()=>[...judged.value].reverse()),miss=computed(()=>missOf(judged.value))
const label=(s:number)=>new Date(s*1000).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'short'}),latest=computed(()=>{const d=new Date(today.value*1000-43200000),pad=(n:number)=>String(n).padStart(2,'0');return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')})
const views=computed<[View,string][]>(()=>[['units',props.one?'逆变器对比':'电站对比'],['time','时段对比'],['forecast','预测和实际']]),sample=computed(()=>props.companies.some(c=>c.org.sample))
</script>
<template>
 <div class="col" data-analysis>
  <div class="filters"><button v-for="[id,text] in views" :key="id" type="button" class="btn" data-web-allow :data-analysis-view="id" :aria-pressed="view===id" @click="view=id">{{text}}</button>
   <div class="r"><template v-if="view==='time'"><select v-model="span" aria-label="对比哪两段时间" data-span><option v-for="[id,text] in spans" :key="id" :value="id">{{text}}</option></select><template v-if="span==='two'"><input v-model="first" type="date" :max="latest" aria-label="第一天" data-first-day><input v-model="second" type="date" :max="latest" aria-label="第二天" data-second-day></template></template>
    <template v-else><button v-for="n in [7,30]" :key="n" type="button" class="btn" data-web-allow :data-days="n" :aria-pressed="count===n" @click="count=n">最近 {{n}} 天</button></template>
    <button v-if="streams" type="button" class="btn" data-to-export @click="emit('export')">导出数据</button></div></div>
  <p v-if="!streams" class="card note">还没有发电记录。接入设备并采集后，这里可以对比逆变器、时段和预测。</p>
  <template v-else-if="view==='units'">
   <section v-if="one" class="card"><div class="hd"><h2>逆变器对比</h2><HelpTip>等效小时是发电量除以装机，大小不同的逆变器也能比。“和其他逆变器比”低于 10% 标为偏低，低于 20% 标为明显偏低；朝向不同的本来就有差别。</HelpTip><small>{{reading?'正在读取…':`最近 ${count} 天，不含今天${sample?'，示例读数':''}`}}</small><div v-if="lost>=1" class="r"><span class="lost" data-lost>偏低的逆变器约少发 {{countText(lost)}} kWh</span></div></div>
    <p v-if="!inverters.length" class="note">还没有逆变器的发电记录。</p>
    <div v-else class="sc"><table class="grid-table"><thead><tr><th>逆变器</th><th>现在</th><th class="n">装机（kWp）</th><th class="n">发电量（kWh）</th><th>等效小时</th><th class="n">和其他逆变器比</th><th>判断</th></tr></thead>
     <tbody><tr v-for="r in inverters" :key="r.device.id" :data-inverter="r.device.id"><td><button type="button" class="link" data-web-allow @click="emit('device',r.device.id)">{{r.device.name}}</button></td><td><span class="pill" :class="r.device.state">{{stateNames[r.device.state]}}</span></td><td class="n">{{readingText(r.device.capacity)}}</td><td class="n">{{countText(r.kwh)}}</td>
      <td><span class="meter"><i :class="{low:(r.off??0)<-.1}" :style="{width:(r.hours??0)/best*100+'%'}"/></span>{{readingText(r.hours)}}</td><td class="n">{{r.off==null?'—':(r.off>0?'+':'')+(r.off*100).toFixed(1)+'%'}}</td><td :class="{odd:(r.off??0)<-.1}">{{judge(r.off)||(r.device.state==='offline'?'没有数据':'—')}}</td></tr></tbody></table></div></section>
   <section v-else class="card"><div class="hd"><h2>电站对比</h2><HelpTip>日均等效小时是每天的发电量除以装机，大小不同的电站也能比。</HelpTip><small>{{reading?'正在读取…':`最近 ${count} 天，不含今天`}}</small></div>
    <div class="sc"><table class="grid-table"><thead><tr><th>项目</th><th class="n">装机（kWp）</th><th class="n">发电量（kWh）</th><th>日均等效小时</th><th class="n">有记录的天数</th></tr></thead>
     <tbody><tr v-for="r in stations" :key="r.company.plan"><td><button type="button" class="link" data-web-allow @click="emit('company',r.company.plan)">{{r.company.name}}</button></td><td class="n">{{readingText(r.size)}}</td><td class="n">{{countText(r.kwh)}}</td><td><span class="meter"><i :style="{width:(r.hours??0)/best*100+'%'}"/></span>{{readingText(r.hours)}}</td><td class="n">{{r.days}}</td></tr></tbody></table></div></section>
  </template>
  <template v-else-if="view==='time'">
   <p v-if="!sums" class="card note">{{span==='two'?'请选两个不同的日期。':'今天是 1 号，本月还没有完整的一天，请换一种对比。'}}</p>
   <div v-else class="g g2"><section class="card"><div class="hd"><h2>{{sums[0]!.name}}和{{sums[1]!.name}}</h2><small v-if="reading">正在读取…</small></div>
     <div class="sc"><table class="grid-table"><thead><tr><th></th><th class="n">{{sums[0]!.name}}</th><th class="n">{{sums[1]!.name}}</th><th class="n">变化</th></tr></thead><tbody><tr v-for="m in measures" :key="m.name" :data-measure="m.name"><td>{{m.name}}（{{m.unit}}）</td><td v-for="(v,i) in m.values" :key="i" class="n">{{m.unit==='kWh'?countText(v):readingText(v)}}</td><td class="n">{{change(m)}}</td></tr></tbody></table></div>
     <p v-if="!reading&&sums.some(s=>s.days<s.asked)" class="note first">{{sums.filter(s=>s.days<s.asked).map(s=>`${s.name}只有 ${s.days} 天有记录`).join('，')}}，合计不能直接比，请看日均。</p></section>
    <section class="card"><div class="hd"><h2>{{sums[0]!.asked>1?'平均每天的发电功率':'发电功率'}}</h2></div><div class="lg"><span v-for="l in lines" :key="l.name"><i class="l" :style="{background:l.color}"/>{{l.name}}</span></div><DayChart type="line" :lines="lines" :at="ticks" unit="kW" label="两段时间的发电功率"/></section></div>
  </template>
  <section v-else class="card"><div class="hd"><h2>预测和实际</h2><HelpTip>每一天的预测只用那天以前的记录推算，再和当天实际发电比。差得多的日子多半是天气特别好或特别差；连续几天都比预测低，就该去看有没有故障、遮挡或积灰。</HelpTip><small>{{reading?'正在读取…':miss==null?'':`平均相差 ${(miss*100).toFixed(0)}%`}}</small></div>
   <p v-if="!judged.length" class="note">{{reading?'正在读取最近的发电记录…':'完整的发电记录还不够，再采集几天就能比较。'}}</p>
   <template v-else><div class="lg"><span><i style="background:#c77f00"/>实际</span><span><i class="l" style="background:#16263a"/>预测</span></div><DayChart type="bar" :lines="[{name:'实际',color:'#c77f00',values:ordered.map(d=>d.real)}]" :over="{name:'预测',color:'#16263a',values:ordered.map(d=>d.guess)}" :at="ordered.map(d=>d.start)" unit="kWh" label="每天的实际发电量和预测"/>
    <div class="sc first"><table class="grid-table"><thead><tr><th>日期</th><th class="n">预测（kWh）</th><th class="n">实际（kWh）</th><th class="n">相差</th></tr></thead><tbody><tr v-for="d in judged" :key="d.start"><td>{{label(d.start)}}</td><td class="n">{{countText(d.guess)}}</td><td class="n">{{countText(d.real)}}</td><td class="n">{{d.guess?(d.real>d.guess?'+':'')+((d.real/d.guess-1)*100).toFixed(1)+'%':'—'}}</td></tr></tbody></table></div></template></section>
 </div>
</template>
<style scoped>.first{margin-top:12px}.lost{color:#8a5200;background:#fff1d6;border-radius:6px;padding:3px 10px;font-size:13px}
select,input{height:34px;box-sizing:border-box;border:1px solid #c9dbee;border-radius:6px;background:#fff;color:inherit;font:inherit;padding:0 8px}
.meter{display:inline-block;width:120px;height:8px;border-radius:4px;background:#eef2f7;margin-right:10px;vertical-align:1px}.meter i{display:block;height:100%;border-radius:4px;background:#c77f00}.meter i.low{background:#d23c3c}td.odd{color:#a13c00;font-weight:600}</style>
