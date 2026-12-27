<script setup lang="ts">
import {computed,inject,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import HelpTip from '../../components/HelpTip.vue'
import type {DeviceTypeId} from '../../application/deviceTemplates'
import ParkChart from './ParkChart.vue'
import {readBook} from './deviceAccess'
import {energyKey,type Frame} from './energyLab'
import {readingText,countText} from './energyDisplay'
import {activeReading,localPoints} from './enterpriseSettings'
import type {Enterprise} from './campusDirectory'
import type {Station} from './plantReceiver'
import type {Series} from './parkMetrics'
import {attention,dayStart,expectedToday,ownDevices,plantOf,pricesOf,readDay,revenueOf,sampleDevices,stateNames,typeName,views,type Day,type OpsDevice} from './operations'

const props=defineProps<{org:Enterprise;site:Station;live:boolean;now:number;frozen?:number|undefined}>()
const emit=defineEmits<{configure:[];setup:[]}>()
const lab=inject(energyKey)
const view=ref<DeviceTypeId|null>(null)
const own=computed(()=>{
 if(props.org.sample)return []
 // Read again after the settings were saved: the book has no watcher of its own.
 void props.org.id
 try{return localPoints(readBook(),props.org.id)}catch{return []}
})
const devices=computed<OpsDevice[]>(()=>props.org.sample?sampleDevices(props.org,props.site):
 ownDevices(own.value,(d,p)=>lab?.pointFeed.value?activeReading(lab.pointFeed.value,own.value,d,p):undefined,props.now))
const present=computed(()=>views.filter(v=>devices.value.some(d=>d.type===v.id)))
const issues=computed(()=>attention(devices.value))
const waiting=computed(()=>devices.value.filter(d=>d.state==='waiting'||d.state==='unset'))
const shown=computed(()=>devices.value.filter(d=>d.type===view.value))
watch(present,list=>{if(view.value&&!list.some(v=>v.id===view.value))view.value=null})

const day=shallowRef<Day|null>(null),reading=ref(false)
let timer:ReturnType<typeof setInterval>|undefined,turn=0
/** A stopped project stays at the day and time of its last reading. */
const time=()=>props.frozen??Date.now()/1000
const word=computed(()=>props.frozen&&dayStart(props.frozen)!==dayStart(Date.now()/1000)?'当日':'今日')
async function refresh(){
 const key=++turn
 reading.value=true
 try{
  const next=await readDay(props.site,time(),arg=>invoke('energy_collector_control',{op:'point_history',arg}))
  if(key===turn)day.value=next
 }catch{if(key===turn&&day.value&&day.value.start!==dayStart(time()))day.value=null}
 finally{if(key===turn)reading.value=false}
}
watch(()=>[props.org.id,props.site.streamPlan].join(),()=>{day.value=null;view.value=null;void refresh()})
watch(()=>props.frozen,()=>void refresh())
onMounted(()=>{void refresh();timer=setInterval(()=>void refresh(),300_000)})
onBeforeUnmount(()=>{turn++;clearInterval(timer)})

const plant=computed(()=>plantOf(props.org)),prices=computed(()=>pricesOf(props.org))
const sum=(type:DeviceTypeId)=>{const list=devices.value.filter(d=>d.type===type&&d.power!=null);return list.length?list.reduce((s,d)=>s+d.power!,0):null}
const soc=computed(()=>{
 const list=devices.value.filter(d=>d.type==='STORAGE'&&d.soc!=null),all=list.reduce((s,d)=>s+(d.capacity??1),0)
 return list.length?list.reduce((s,d)=>s+d.soc!*(d.capacity??1),0)/all:null
})
const guns=computed(()=>devices.value.flatMap(d=>d.guns??[]))
const count=(state:string)=>guns.value.filter(g=>g.state===state).length
const hours=computed(()=>day.value&&plant.value.pvKw?day.value.total.pv/plant.value.pvKw:null)
const expected=computed(()=>expectedToday(plant.value,props.now))
const reached=computed(()=>day.value&&expected.value?day.value.total.pv/expected.value*100:null)
const revenue=computed(()=>day.value?revenueOf(day.value.total,prices.value):null)
const partial=computed(()=>!!day.value&&day.value.covered<(props.now-day.value.start)*.9)
// Without devices the page keeps its usual parts, with empty values.
const has=(type:DeviceTypeId)=>devices.value.length?present.value.some(v=>v.id===type):['PV','STORAGE','CHARGER'].includes(type)
const flow=(p:number|null)=>p==null?'':p>.05?'放电':p<-.05?'充电':'待机'

const colors={pv:'#c98500',battery:'#3987e5',ev:'#d55181',grid:'#9db4c6'}
const frames=computed(()=>(day.value?.curve??[]) as unknown as Frame[])
const lines=computed<Series[]>(()=>([['pv','光伏发电'],['battery','储能放电（充电为负）'],['ev','充电桩'],['grid','电网购电']] as const)
 .map(([key,name])=>({name,color:colors[key],values:(day.value?.curve??[]).map(t=>t[key])})))
const main=(d:OpsDevice)=>d.type==='STORAGE'&&d.power!=null?Math.abs(d.power):d.power
function today(d:OpsDevice){
 const m=d.meter!=null?day.value?.meters[d.meter]:undefined,s=d.share??1
 if(!m)return []
 if(d.type==='PV')return [{name:word.value+'发电',value:m.pv*s,unit:'kWh'},{name:word.value+'等效小时',value:d.capacity?m.pv*s/d.capacity:null,unit:'小时'}]
 if(d.type==='STORAGE')return [{name:word.value+'充电',value:m.charge,unit:'kWh'},{name:word.value+'放电',value:m.discharge,unit:'kWh'}]
 if(d.type==='CHARGER')return [{name:word.value+'充电量',value:m.ev,unit:'kWh'},{name:'平均每枪',value:d.guns?.length?m.ev/d.guns.length:null,unit:'kWh'}]
 return d.type==='METER'?[{name:word.value+'购电',value:m.grid,unit:'kWh'}]:[]
}
const unitOf=(type:DeviceTypeId)=>type==='WATER'?'m³/h':type==='GAS'?'Nm³/h':type==='HEAT'?'kW热':'kW'
</script>
<template>
 <div class="ops" data-operations>
  <nav class="systems" aria-label="设备分类">
   <button type="button" data-ops-view="all" :aria-pressed="view===null" @click="view=null">运维总览</button>
   <button v-for="v in present" :key="v.id" type="button" :data-ops-view="v.id" :aria-pressed="view===v.id" @click="view=v.id">{{v.name}}</button>
  </nav>

  <section v-if="!devices.length" class="panel start">
   <h2>先接入设备</h2>
   <p>光伏、储能、充电桩和电表只需接入一次，运维模式和能碳模式共用同一份数据。</p>
   <button type="button" class="main" data-ops-first @click="emit('configure')">接入设备</button>
  </section>

  <template v-if="view===null">
   <div class="tiles">
    <article :class="{bad:issues.length}"><span>需要处理</span><strong data-issues>{{issues.length}} <small>项</small></strong>
     <p>{{devices.length}} 台设备，{{devices.filter(d=>d.state==='run').length}} 台在运行</p></article>
    <article v-if="has('PV')"><span>光伏发电</span><strong>{{readingText(sum('PV'))}} <small>kW</small></strong>
     <p>{{word}} {{readingText(day?.total.pv)}} kWh<template v-if="hours!=null"> · 等效 {{readingText(hours)}} 小时</template></p></article>
    <article v-if="has('STORAGE')"><span>储能{{flow(sum('STORAGE'))&&' · '+flow(sum('STORAGE'))}}</span><strong>{{readingText(soc)}} <small>% 剩余电量</small></strong>
     <p>{{word}}充 {{readingText(day?.total.charge)}} · 放 {{readingText(day?.total.discharge)}} kWh</p></article>
    <article v-if="has('CHARGER')"><span>充电桩</span><strong>{{guns.length?count('充电中'):readingText(sum('CHARGER'))}} <small>{{guns.length?'把枪在充电，共 '+guns.length+' 把':'kW'}}</small></strong>
     <p>{{word}}充电 {{readingText(day?.total.ev)}} kWh</p></article>
    <article><span>{{word}}收益估算 <HelpTip label="怎么算">光伏发电量 × 平均电价（按全部自用估算），加上储能放电收入减去充电电费，再加充电服务费。只用已填写的电价，不含设备折旧和运维费用。</HelpTip></span>
     <strong>{{revenue?.total==null?'—':readingText(revenue.total)}} <small>元</small></strong>
     <p v-if="revenue?.total!=null">光伏 {{readingText(revenue.pv)}} · 储能 {{readingText(revenue.storage)}} · 充电 {{readingText(revenue.charging)}}<template v-if="org.sample"> · 示例电价</template></p>
     <p v-else>{{Object.values(prices).some(Boolean)?'等待读数':'填写电价后显示'}}<button v-if="!org.sample&&!Object.values(prices).some(Boolean)" type="button" class="link" data-ops-setup @click="emit('setup')">去填写</button></p></article>
   </div>
   <div class="split">
    <section class="panel" aria-label="需要处理的设备">
     <h2>需要处理 <small v-if="org.sample&&issues.length">示例告警</small></h2>
     <ul v-if="issues.length" class="issues">
      <li v-for="i in issues" :key="i.id" :class="i.state"><i aria-hidden="true">{{i.state==='fault'?'×':'!'}}</i>
       <div><b>{{i.device}}：{{i.text}}</b><p>{{i.advice}}</p></div><button type="button" @click="view=i.type">查看设备</button></li>
     </ul>
     <p v-else class="calm">{{waiting.length===devices.length?'还没有收到读数，暂时无法判断设备是否正常。':'目前没有需要处理的设备。'}}</p>
     <p v-if="waiting.length" class="calm" data-waiting>{{waiting.length}} 台设备还没有读数。{{waiting.some(d=>d.state==='unset')?'其中有设备还没填地址。':''}}<button type="button" class="link" @click="emit('configure')">去检查</button></p>
    </section>
    <section class="panel" aria-label="今日功率">
     <h2>{{word}}功率 <small>每 15 分钟平均 · kW{{partial?' · 有一段时间没有记录':''}}</small></h2>
     <div class="legend"><span v-for="l in lines" :key="l.name"><i :style="{background:l.color}" aria-hidden="true"/>{{l.name}} {{readingText(l.values.at(-1))}}</span></div>
     <ParkChart v-if="frames.length>1" class="chart" :frames="frames" :lines="lines" unit="kW"/>
     <p v-else class="calm">{{reading?'正在读取记录…':word+'还没有记录。'}}</p>
    </section>
   </div>
   <section v-if="has('PV')&&plant.pvYearKwh" class="panel compare" data-compare>
    <h2>和测算比 <small>{{plant.from?.name??(org.sample?'示例测算':'自己填写的年发电量')}}</small>
     <HelpTip label="怎么比">把测算的全年发电量平均到每天，再按日出到日落的时间折算到现在。阴雨天偏低、晴天偏高都正常，要连续多天看。</HelpTip></h2>
    <div><span>{{word}}实际</span><b>{{readingText(day?.total.pv)}} kWh</b></div>
    <div><span>到现在应发</span><b>{{expected==null?'日出后开始比较':readingText(expected)+' kWh'}}</b></div>
    <div><span>达到测算</span><b>{{reached==null?'—':countText(reached)+'%'}}</b></div>
   </section>
  </template>

  <template v-else>
   <div class="grid">
    <article v-for="d in shown" :key="d.id" class="panel device" :class="d.state" :data-device="d.id">
     <header><h2>{{d.name}}</h2><span class="state"><i aria-hidden="true"/>{{stateNames[d.state]}}</span></header>
     <strong>{{readingText(main(d))}} <small>{{unitOf(d.type)}}{{d.type==='STORAGE'?' '+flow(d.power):''}}</small></strong>
     <p v-if="d.note" class="note">{{d.note}}</p>
     <p v-if="d.state==='unset'" class="note">还没有填写读数地址，填好后才能采集。</p>
     <dl><div v-for="v in [...today(d),...d.values]" :key="v.name"><dt>{{v.name}}</dt><dd>{{readingText(v.value)}} {{v.unit}}</dd></div></dl>
     <ul v-if="d.guns?.length" class="guns"><li v-for="g in d.guns" :key="g.name" :data-state="g.state">{{g.name}}<span>{{g.state}}</span></li></ul>
    </article>
   </div>
   <p class="calm">{{typeName(view)}}共 {{shown.length}} 台。这里只读取设备数据，不会远程控制设备。</p>
  </template>
 </div>
</template>
<style scoped src="./parkBoard.css"></style>
<style scoped>
.ops{display:flex;flex-direction:column;gap:var(--g)}
.panel,.tiles article{background:#0b223a;border:1px solid #224764;border-radius:9px;padding:clamp(12px,1.1cqw,22px);min-width:0}
.ops h2{font-size:clamp(15px,1.1cqw,21px);font-weight:600;display:flex;align-items:center;gap:.6em;flex-wrap:wrap}
.ops h2 small{font-weight:400}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:var(--g)}
.tiles span{color:#bfd6e6;min-height:26px;display:flex;align-items:center;gap:.4em}
.tiles strong{margin:.25em 0}
.tiles .bad{border-color:#a8574c;background:#2f2129}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:var(--g)}
.issues{list-style:none;margin:.8em 0 0;padding:0;display:grid;gap:.7em}
.issues li{display:flex;gap:.8em;align-items:center;padding:.8em;border-radius:7px;background:#33291f;border-left:3px solid #fab219}
.issues li.fault{background:#351f28;border-color:#e66767}
.issues li>div{flex:1;min-width:0}
.issues i{font:700 1em/1.7 sans-serif;width:1.7em;height:1.7em;text-align:center;border-radius:50%;background:#fab219;color:#1a1a19;flex:none}
.issues .fault i{background:#e66767}
.ops .issues button,.ops .main{border:1px solid #4d7694;padding:.45em .9em;white-space:nowrap}
.ops .main{background:#14618f;margin-top:1em}
.calm{margin-top:.9em!important}
.ops .link{color:#9ccdff;text-decoration:underline;margin-left:.6em}
.legend{display:flex;flex-wrap:wrap;gap:.3em 1.4em;margin:.7em 0;font-size:.9em;color:#c9dcea}
.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:.5em;vertical-align:middle}
.chart{height:clamp(170px,17cqw,330px)}
.compare{display:flex;flex-wrap:wrap;align-items:center;gap:.6em 2.4em}
.compare div{display:flex;gap:.8em;align-items:baseline}.compare span{color:#bfd6e6}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr));gap:var(--g)}
.device header{display:flex;justify-content:space-between;align-items:center;gap:.8em}
.state{display:flex;align-items:center;gap:.45em;white-space:nowrap;font-size:.92em}
.state i{width:9px;height:9px;border-radius:50%;background:#8ea6b8}
.run .state i{background:#0ca30c}.warn .state i{background:#fab219}.fault .state i{background:#e66767}
.device.warn{border-color:#8d6d2a}.device.fault{border-color:#a8574c}
.device strong{margin:.35em 0}
.ops .note{color:#ffdf9f;margin-bottom:.5em}
.device dl{margin:0;display:grid;gap:.35em}.device dl div{display:flex;justify-content:space-between;gap:1em;font-size:.93em}
.device dt{color:#a9c3d6}.device dd{margin:0;text-align:right}
.guns{list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:.45em;margin:.9em 0 0;padding:0;font-size:.9em}
.guns li{display:flex;justify-content:space-between;padding:.4em .6em;background:#12304a;border-radius:5px;border-left:3px solid #6d8698}
.guns li[data-state=充电中]{border-color:#3987e5}.guns li[data-state=离线]{border-color:#e66767;background:#351f28}
.start{display:flex;align-items:center;flex-wrap:wrap;gap:.4em 1.2em}.start p{flex:1}.ops .start .main{margin:0}
@container(max-width:900px){.split{grid-template-columns:1fr}}
</style>
