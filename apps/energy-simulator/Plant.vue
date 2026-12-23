<script setup>
import {computed,ref,watch} from 'vue'
import {fmt,bjt,download,api} from './io.js'
import Trend from './Trend.vue'
import {roles,origin} from './profile.js'
const props=defineProps({site:Object,history:Array,now:Number})
const live=computed(()=>props.history.filter(x=>x.run===props.site.run))
const last=computed(()=>live.value.at(-1))
const time=t=>t?.replace('T',' ')||'—'
const aligned=computed(()=>props.site.clock==='calendar')
const stale=computed(()=>aligned.value&&props.site.state==='running'&&(!last.value||Math.floor(props.now/900)!==Math.floor(last.value.at/900)))
const palette=['#007b66','#3767be','#bf6800','#8b4caa','#2495a5','#c74450']
const picked=ref(-1)
const series=computed(()=>props.site.meters.flatMap((m,j)=>{
 if(picked.value!==-1&&picked.value!==j)return []
 const a=[{label:m.label,color:palette[j%6],values:live.value.map(x=>x.kw[j])}]
 if(m.role==='mixedPV')a.push({label:m.label+' 光伏参考',color:'#da870d',values:live.value.map(x=>x.solarReference[j])})
 return a
}))
function csv(){
 download('计量点-'+props.site.id+'.csv',[['工厂编号','序号','落盘时间','播报整刻','曲线时间','计量点','用途','有功功率 kW','来源','光伏参考估算 kW'],
 ...props.history.flatMap(x=>props.site.meters.map((m,i)=>[props.site.id,x.seq,bjt(x.at),x.broadcastAt,x.interval,"'"+m.label,roles[m.role],x.kw[i],origin[x.quality[i]],x.solarReference[i]]))])
}
const serial=ref(''),lease=ref(null),message=ref(''),working=ref(false)
const periods=[1,2,3,5,15,30,60,120,180,300,900,1800]
const periodText=p=>p<60?p+' 秒':(p/60)+' 分钟'
const requested=ref(1)
async function access(op){
 if(working.value)return
 const id=props.site.id
 working.value=true
 message.value=''
 try{
  const state=await api('/'+id+'/receiver',op==='read'?undefined:op==='period'?{period:requested.value}:{receiver:op==='grant'?serial.value.trim():null})
  if(props.site.id!==id)return
  if(op==='period'){
   const verified=await api('/'+id+'/receiver')
   if(id!==props.site.id)return
   lease.value=verified
   if(verified.period!==state.period)throw new Error('间隔已变更，请重新查看')
   requested.value=verified.period
   message.value='当前每 '+periodText(state.period)+' 传输一次'
   return
  }
  lease.value=state
  requested.value=state.period||1
  if(op!=='read'){
   serial.value=''
   message.value=state.expires?'已允许接收。桌面将在下一次连接时读取已播数据。':'已解除，桌面不再接收新读数。'
   lease.value=await api('/'+id+'/receiver')
  }
 }catch(e){message.value=e.message}
 finally{working.value=false}
}
watch(()=>props.site.id,()=>{serial.value='';lease.value=null;message.value=''})
</script>
<template>
<div class="ribbon">
<div><small>所属园区</small><b>{{site.park}}</b></div>
<div><small>{{aligned?'北京时间 · 同期整刻':'播报时间'}}</small><b>{{aligned?time(last?.broadcastAt):bjt(last?.at)}}</b></div>
<div><small>原曲线时间</small><b>{{time(last?.interval)}}</b></div>
<div><small>最近写入 · {{site.meters.length}} 个计量点</small><b>{{bjt(last?.at)}}</b></div>
</div>
<p v-if="stale" class="notice">当前整刻无新记录，仅保留上次读数。源年缺少 2 月 29 日时不补播。</p>
<p v-if="!last" class="notice">暂无已播报的数据。启动后同厂各表按同一时刻写入。</p>
<details v-if="aligned" class="box" :key="site.id" @toggle="($event.target.open && access('read'))">
 <summary style="cursor:pointer;font-weight:bold">连接桌面采集</summary>
 <div class="tools" v-if="lease?.period">
  <label>传输间隔　<select aria-label="传输间隔" v-model.number="requested" :disabled="working">
    <option v-for="p in periods" :key="p" :value="p">{{periodText(p)}}</option>
  </select></label>
  <button data-send-period :disabled="working||requested===lease.period" @click="access('period')">保存间隔</button>
  <span>当前每 {{periodText(lease.period)}} 传输一次</span>
 </div>
 <p v-if="lease?.period">同厂各表同步传输。每 15 分钟保持原曲线平均功率，秒级波动在 ±30% 内。按北京时间整段发送，桌面可分别设置保存周期。</p>
 <p>仅允许指定电脑读取本厂最近 24 小时已播报的电表数据和新读数。有效期 24 小时，不提供年度曲线、管理或控制权限。</p>
 <div v-if="lease?.expires" class="tools">已关联 · 尾号 {{lease.suffix}}　有效至 {{bjt(lease.expires)}}
 <button :disabled="working" @click="access('remove')">解除关联</button></div>
 <div v-else-if="lease" class="tools">
 <input aria-label="本机接收编号" autocomplete="off" placeholder="粘贴桌面「设备接入」的本机接收编号" maxlength="64" v-model.trim="serial" style="flex:1;min-width:260px"/>
 <button :disabled="working||!(/^[0-9a-f]{64}$/.test(serial))" @click="access('grant')">允许本厂只读接收 24 小时</button></div>
 <p role="status">{{working?'正在核对关联…':message}}</p>
</details>
<section class="kpis"><div v-for="(m,i) in site.meters" :key="m.label">
<span><i :style="{background:palette[i%6]}"></i> {{m.label}} · {{roles[m.role]}}</span>
<div><strong>{{fmt(last?.kw[i])}}</strong> kW</div>
<small>{{origin[last?.quality[i]]||'未播报'}} · {{m.role==='mixedPV'?'不计入负荷':m.role==='solar'?'发电侧':'电表有功功率'}}</small>
<template v-if="m.role==='mixedPV'"><p>光伏参考 {{fmt(last?.solarReference[i])}} kW · 估算</p><small>高压接入待核实。按广州日照时段和夜间基线估算，夜间归零。</small></template>
</div></section>
<section class="box">
<div class="sectionbar"><h2>同期曲线对比</h2><div class="tools"><select aria-label="查看计量点" v-model="picked"><option :value="-1">全部计量点</option><option v-for="(m,i) in site.meters" :value="i">{{m.label}}</option></select><button :disabled="!history.length" @click="csv">导出读数 CSV ↓</button></div></div>
<Trend v-if="live.length" :series="series" :labels="live.map(x=>time(x.broadcastAt||x.interval))" unit="kW" />
<p v-if="last?.load==null">全厂负荷暂不合计。只有确定互不重叠的独立表或明确的总分表才能汇总。</p>
<p v-else>本段全厂负荷 {{fmt(last.load)}} kW · {{site.meters.some(m=>m.role==='main')?'仅读取总表':'已确认独立的计量点合计'}}</p>
<p>{{aligned?'跟随服务器北京时间，每 15 分钟取源年相同月、日、时、分。停机后不补写。':site.config.seconds+' 秒 / 段 · 每段 15 分钟'}} 保留各表购电原值，桌面分项用能为估算。</p>
</section>
<section class="box"><div class="sectionbar"><h2>计量点与数据来源</h2><small>每表 {{site.n.toLocaleString()}} 段 · {{time(site.start)}} 起</small></div>
<div class="tablewrap"><table><thead><tr><th>计量点</th><th>口径</th><th>原值</th><th>补值</th><th>曲线峰值 kW</th><th>已播积分 kWh</th></tr></thead>
<tbody><tr v-for="(m,i) in site.meters"><td>{{m.label}}</td><td>{{roles[m.role]}}</td><td>{{m.raw}}</td><td>{{m.filled}}</td><td>{{fmt(m.peak)}}</td><td>{{fmt(last?.integral[i])}}</td></tr></tbody></table></div>
<p>已播积分按每刻功率 × 0.25 小时估算。叠加表不计。最近 384 条可导出，累计值仅计已播出的区间。</p></section>
</template>
