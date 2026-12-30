<script setup lang="ts">
import {computed,inject,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import HelpTip from '../../components/HelpTip.vue'
import type {DeviceTypeId} from '../../application/deviceTemplates'
import DeviceParts from './DeviceParts.vue'
import DeviceDetail from './DeviceDetail.vue'
import LoadBalance from './LoadBalance.vue'
import LoadChart from './LoadChart.vue'
import PowerLines from './PowerLines.vue'
import ListViewSwitch from './ListViewSwitch.vue'
import PowerGauge from './PowerGauge.vue'
import {listView} from './listView'
import {readBook} from './deviceAccess'
import {energyKey} from './energyLab'
import {readingText,countText} from './energyDisplay'
import {activeReading,localPoints} from './enterpriseSettings'
import type {Enterprise} from './campusDirectory'
import type {Station} from './plantReceiver'
import {timeOf} from './parkMetrics'
import {attention,dayStart,expectedToday,hasLoad,loadOf,meterRows,ownDevices,peakLoad,plantOf,pricesOf,readDay,revenueOf,sampleDevices,socOf,stateNames,sumRows,typeName,usedOf,views,type Day,type OpsDevice,type State} from './operations'

const props=defineProps<{org:Enterprise;site:Station;live:boolean;now:number;frozen?:number|undefined}>()
const emit=defineEmits<{configure:[];setup:[];history:[meter:number|undefined,device:string]}>()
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
// The factory load comes first: sun, storage, chargers and grid only make sense beside it.
const meters=computed(()=>hasLoad(props.org)?meterRows(props.site):[]),power=computed(()=>sumRows(meters.value)),load=computed(()=>loadOf(power.value))
const peak=computed(()=>day.value?peakLoad(day.value.curve):null),used=computed(()=>day.value?usedOf(day.value.total):null)
const solar=computed(()=>{const t=day.value?.total;return t&&t.pv+t.grid>0?t.pv/(t.pv+t.grid)*100:null})
const loadPage=ref(false)
const workshops=computed(()=>props.site.labels.map((name,i)=>({name,now:meters.value[i]?loadOf(meters.value[i]!):null,used:day.value?usedOf(day.value.meters[i]!):null,grid:day.value?.meters[i]?.grid??null,peak:day.value?peakLoad(day.value.curves[i]??[]):null})))
const clock=(at:number)=>timeOf(at).slice(0,5)
const ofType=computed(()=>devices.value.filter(d=>d.type===view.value))
// Only states that occur are offered; a choice whose last device changed falls back to all.
const stateFilter=ref<State|null>(null)
const choices=computed(()=>(Object.keys(stateNames) as State[]).map(id=>({id,name:stateNames[id],count:ofType.value.filter(d=>d.state===id).length})).filter(c=>c.count))
const chosen=computed(()=>choices.value.some(c=>c.id===stateFilter.value)?stateFilter.value:null)
const shown=computed(()=>ofType.value.filter(d=>!chosen.value||d.state===chosen.value))
// Storage may also be listed by battery cluster, over all cabinets.
const byCluster=ref(false),clusters=computed(()=>shown.value.flatMap(d=>d.type==='STORAGE'?(d.parts??[]).map(part=>({part,device:d.name,id:d.id})):[]))
const opened=ref<string|null>(null),device=computed(()=>devices.value.find(d=>d.id===opened.value))
function go(type:DeviceTypeId|null,id:string|null=null){view.value=type;opened.value=id;loadPage.value=false;stateFilter.value=null}
watch(present,list=>{if(view.value&&!list.some(v=>v.id===view.value))go(null)})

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
watch(()=>[props.org.id,props.site.streamPlan].join(),()=>{day.value=null;go(null);void refresh()})
watch(()=>props.frozen,()=>void refresh())
onMounted(()=>{void refresh();timer=setInterval(()=>void refresh(),300_000)})
onBeforeUnmount(()=>{turn++;clearInterval(timer)})

const plant=computed(()=>plantOf(props.org)),prices=computed(()=>pricesOf(props.org))
const sum=(type:DeviceTypeId)=>{const list=devices.value.filter(d=>d.type===type&&d.power!=null);return list.length?list.reduce((s,d)=>s+d.power!,0):null}
const soc=computed(()=>socOf(devices.value))
const guns=computed(()=>devices.value.flatMap(d=>d.guns??[]))
const count=(state:string)=>guns.value.filter(g=>g.state===state).length
const hours=computed(()=>day.value&&plant.value.pvKw?day.value.total.pv/plant.value.pvKw:null)
const expected=computed(()=>expectedToday(plant.value,props.now))
const reached=computed(()=>day.value&&expected.value?day.value.total.pv/expected.value*100:null)
const revenue=computed(()=>day.value?revenueOf(day.value.total,prices.value):null)
const kinds=computed(()=>([['PV','pv'],['STORAGE','battery'],['CHARGER','ev']] as const).flatMap(([type,key])=>has(type)?[key]:[]))
const partial=computed(()=>!!day.value&&day.value.covered<(props.now-day.value.start)*.9)
// Without devices the page keeps its usual parts, with empty values.
const has=(type:DeviceTypeId)=>devices.value.length?present.value.some(v=>v.id===type):['PV','STORAGE','CHARGER'].includes(type)
const flow=(p:number|null)=>p==null?'':p>.05?'放电':p<-.05?'充电':'待机'

const main=(d:OpsDevice)=>d.type==='STORAGE'&&d.power!=null?Math.abs(d.power):d.power
function today(d:OpsDevice){
 const m=d.meter!=null&&d.state!=='offline'?day.value?.meters[d.meter]:undefined,s=d.share??1
 if(!m)return []
 if(d.type==='PV')return [{name:word.value+'发电',value:m.pv*s,unit:'kWh'},{name:word.value+'等效小时',value:d.capacity?m.pv*s/d.capacity:null,unit:'小时'}]
 if(d.type==='STORAGE')return [{name:word.value+'充电',value:m.charge*s,unit:'kWh'},{name:word.value+'放电',value:m.discharge*s,unit:'kWh'}]
 if(d.type==='CHARGER')return [{name:word.value+'充电量',value:m.ev*s,unit:'kWh'},{name:'平均每枪',value:d.guns?.length?m.ev*s/d.guns.length:null,unit:'kWh'}]
 return d.type==='METER'?[{name:word.value+'购电',value:m.grid,unit:'kWh'}]:[]
}
/** Columns of the table: every value that a device of this kind shows on its card. */
const columns=computed(()=>[...new Set(ofType.value.flatMap(d=>[...today(d),...d.values].map(v=>v.name)))])
function cell(d:OpsDevice,name:string){const v=[...today(d),...d.values].find(v=>v.name===name);return v?readingText(v.value)+' '+v.unit:'—'}
const unitOf=(type:DeviceTypeId)=>type==='WATER'?'m³/h':type==='GAS'?'Nm³/h':type==='HEAT'?'kW热':'kW'
</script>
<template>
 <div class="ops" data-operations>
  <nav class="systems" aria-label="设备分类">
   <button type="button" data-ops-view="all" :aria-pressed="view===null&&!loadPage" @click="go(null)">运维总览</button>
   <button v-if="meters.length" type="button" data-ops-view="LOAD" :aria-pressed="loadPage" @click="go(null);loadPage=true">工厂用电</button>
   <button v-for="v in present" :key="v.id" type="button" :data-ops-view="v.id" :aria-pressed="view===v.id" @click="go(v.id)">{{v.name}}</button>
  </nav>

  <section v-if="!devices.length" class="panel start">
   <h2>先接入设备</h2>
   <p>光伏、储能、充电桩和电表只需接入一次，运维模式和能碳模式共用同一份数据。</p>
   <button type="button" class="main" data-ops-first @click="emit('configure')">接入设备</button>
  </section>

  <template v-if="loadPage">
   <div class="tiles">
    <article><span>工厂用电{{org.sample?' · 示例负荷':''}}</span><strong>{{readingText(load)}} <small>kW</small></strong><p>{{word}} {{readingText(used)}} kWh</p></article>
    <article><span>{{word}}最大负荷</span><strong>{{readingText(peak?.kw)}} <small>kW</small></strong><p>{{peak?clock(peak.at)+' 起 15 分钟平均':'还没有记录'}}</p></article>
    <article><span>光伏占比</span><strong>{{readingText(solar)}} <small>%</small></strong><p>{{word}}光伏 {{readingText(day?.total.pv)}} kWh</p></article>
    <article><span>电网购电</span><strong>{{readingText(power.grid)}} <small>kW</small></strong><p>{{word}} {{readingText(day?.total.grid)}} kWh</p></article>
   </div>
   <section class="panel"><h2>{{word}}负荷和供电 <small>每 15 分钟平均 · kW{{partial?' · 有一段时间没有记录':''}}</small> <HelpTip label="怎么看">深色线是工厂用电，色块是各来源供的电。色块高出这条线的部分，用于储能充电和充电桩。</HelpTip></h2><LoadChart v-if="(day?.curve.length??0)>1" :curve="day!.curve"/><p v-else class="calm">{{reading?'正在读取记录…':word+'还没有记录。'}}</p></section>
   <section v-if="workshops.length>1" class="panel scroll" data-workshops><h2>各计量点用电</h2><table><thead><tr><th>计量点</th><th class="n">当前负荷（kW）</th><th class="n">{{word}}用电（kWh）</th><th class="n">占全厂</th><th class="n">最大负荷（kW）</th><th class="n">出现时间</th><th class="n">电网购电（kWh）</th></tr></thead>
    <tbody><tr v-for="w in workshops" :key="w.name"><td>{{w.name}}</td><td class="n">{{readingText(w.now)}}</td><td class="n">{{readingText(w.used)}}</td><td class="n">{{used&&w.used!=null?countText(w.used/used*100)+'%':'—'}}</td><td class="n">{{readingText(w.peak?.kw)}}</td><td class="n">{{w.peak?clock(w.peak.at):'—'}}</td><td class="n">{{readingText(w.grid)}}</td></tr></tbody></table></section>
  </template>
  <template v-else-if="view===null">
   <div class="tiles">
    <article :class="{bad:issues.length}"><span>需要处理</span><strong data-issues>{{issues.length}} <small>项</small></strong>
     <p>{{devices.length}} 台设备，{{devices.filter(d=>d.state==='run').length}} 台在运行</p></article>
    <article v-if="meters.length" class="lead" data-load-now><span>工厂用电{{org.sample?' · 示例负荷':''}}</span><strong>{{readingText(load)}} <small>kW</small></strong>
     <p>{{word}} {{readingText(used)}} kWh<template v-if="peak"> · 最大 {{readingText(peak.kw)}} kW（{{clock(peak.at)}}）</template></p></article>
    <article v-if="has('PV')"><span>光伏发电</span><strong>{{readingText(sum('PV'))}} <small>kW</small></strong>
     <p>{{word}} {{readingText(day?.total.pv)}} kWh<template v-if="hours!=null"> · 等效 {{readingText(hours)}} 小时</template></p></article>
    <article v-if="has('STORAGE')"><span>储能{{flow(sum('STORAGE'))&&' · '+flow(sum('STORAGE'))}}</span><strong>{{readingText(soc)}} <small>% 剩余电量</small></strong>
     <p>{{word}}充 {{readingText(day?.total.charge)}} · 放 {{readingText(day?.total.discharge)}} kWh</p></article>
    <article v-if="has('CHARGER')"><span>充电桩</span><strong>{{guns.length?count('充电中'):readingText(sum('CHARGER'))}} <small>{{guns.length?'把枪在充电，共 '+guns.length+' 把':'kW'}}</small></strong>
     <p>{{word}}充电 {{readingText(day?.total.ev)}} kWh</p></article>
    <article><span>{{word}}收益估算 <HelpTip label="怎么算">光伏发电量 × 平均电价（按全部自用估算），加上储能放电收入减去充电电费，再加充电服务费。只用已填写的电价，不含设备折旧和运维费用。</HelpTip></span>
     <strong>{{revenue?.total==null?'—':readingText(revenue.total)}} <small>元</small></strong>
     <p v-if="revenue?.total!=null">{{([['PV','光伏',revenue.pv],['STORAGE','储能',revenue.storage],['CHARGER','充电',revenue.charging]] as const).filter(r=>has(r[0])).map(r=>r[1]+' '+readingText(r[2])).join(' · ')}}<template v-if="org.sample"> · 示例电价</template></p>
     <p v-else>{{Object.values(prices).some(Boolean)?'等待读数':'填写电价后显示'}}<button v-if="!org.sample&&!Object.values(prices).some(Boolean)" type="button" class="link" data-ops-setup @click="emit('setup')">去填写</button></p></article>
   </div>
   <div v-if="meters.length" class="split">
    <section class="panel" aria-label="此刻的用电和来源"><h2>{{frozen===undefined?'此刻':'停止前'}}的用电和来源 <HelpTip label="怎么算">工厂用电 ＝ 电网购电 ＋ 光伏 ＋ 储能放电 − 储能充电 − 充电桩。各来源按比例分到各处用电，用来看大致去向。</HelpTip></h2><LoadBalance :row="power"/></section>
    <section class="panel" aria-label="当日负荷和供电"><h2>{{word}}负荷和供电 <small>每 15 分钟平均 · kW{{partial?' · 有一段时间没有记录':''}}</small></h2>
     <LoadChart v-if="(day?.curve.length??0)>1" :curve="day!.curve"/><p v-else class="calm">{{reading?'正在读取记录…':word+'还没有记录。'}}</p></section>
   </div>
   <p v-else-if="devices.length&&hasLoad(org)" class="panel calm">接入进线总表并开始采集后，这里显示工厂用电，以及光伏、储能和电网各供了多少。</p>
   <section v-else-if="kinds.length" class="panel" data-power-lines><h2>{{word}}功率 <small>每 15 分钟平均 · kW{{partial?' · 有一段时间没有记录':''}}</small></h2>
    <PowerLines v-if="(day?.curve.length??0)>1" :curve="day!.curve" :only="kinds"/><p v-else class="calm">{{reading?'正在读取记录…':word+'还没有记录。'}}</p></section>
    <section class="panel" aria-label="需要处理的设备">
     <h2>需要处理 <small v-if="org.sample&&issues.length">示例告警</small></h2>
     <ul v-if="issues.length" class="issues">
      <li v-for="i in issues" :key="i.id" :class="i.state"><i aria-hidden="true">{{i.state==='fault'?'×':'!'}}</i>
       <div><b>{{i.device}}：{{i.text}}</b><p>{{i.advice}}</p></div><button type="button" :data-issue-device="i.id" @click="go(i.type,i.id)">怎么处理</button></li>
     </ul>
     <p v-else class="calm">{{waiting.length===devices.length?'还没有收到读数，暂时无法判断设备是否正常。':'目前没有需要处理的设备。'}}</p>
     <p v-if="waiting.length" class="calm" data-waiting>{{waiting.length}} 台设备还没有读数。{{waiting.some(d=>d.state==='unset')?'其中有设备还没填地址。':''}}<button type="button" class="link" @click="emit('configure')">去检查</button></p>
    </section>
   <section v-if="has('PV')&&plant.pvYearKwh" class="panel compare" data-compare>
    <h2>和测算比 <small>{{plant.from?.name??(org.sample?'示例测算':'自己填写的年发电量')}}</small>
     <HelpTip label="怎么比">把测算的全年发电量平均到每天，再按日出到日落的时间折算到现在。阴雨天偏低、晴天偏高都正常，要连续多天看。</HelpTip></h2>
    <div><span>{{word}}实际</span><b>{{readingText(day?.total.pv)}} kWh</b></div>
    <div><span>到现在应发</span><b>{{expected==null?'日出后开始比较':readingText(expected)+' kWh'}}</b></div>
    <div><span>达到测算</span><b>{{reached==null?'—':countText(reached)+'%'}}</b></div>
   </section>
  </template>

  <DeviceDetail v-else-if="device" :device="device" :devices="devices" :day="day" :today="today(device)" :word="word" :reading="reading" :sample="org.sample" :off="frozen!==undefined"
   @back="opened=null" @show="opened=$event" @history="emit('history',device.meter,device.id)"/>
  <template v-else>
   <div class="bar"><div role="group" aria-label="按状态筛选"><button type="button" data-state-filter="all" :aria-pressed="!chosen" @click="stateFilter=null">全部 {{ofType.length}}</button>
     <button v-for="c in choices" :key="c.id" type="button" :class="c.id" :data-state-filter="c.id" :aria-pressed="chosen===c.id" @click="stateFilter=c.id"><i aria-hidden="true"/>{{c.name}} {{c.count}}</button></div>
    <div class="levels"><div v-if="clusters.length" class="level-switch" role="group" aria-label="查看到哪一级"><button type="button" data-level="device" :aria-pressed="!byCluster" @click="byCluster=false">按储能柜</button><button type="button" data-level="cluster" :aria-pressed="byCluster" @click="byCluster=true">按电池簇</button></div><ListViewSwitch v-if="!byCluster||!clusters.length"/></div></div>
   <section v-if="byCluster&&clusters.length" class="panel" data-clusters><h2>各电池簇 <small>{{clusters.length}} 个{{org.sample?' · 示例读数':''}}</small></h2><DeviceParts :rows="clusters" @open="opened=$event"/></section>
   <div v-else-if="listView==='cards'" class="grid">
    <article v-for="d in shown" :key="d.id" class="panel device" :class="d.state" :data-device="d.id">
     <header><h2><button type="button" class="open" :data-open-device="d.id" @click="opened=d.id">{{d.name}}</button></h2><span class="state"><i aria-hidden="true"/>{{stateNames[d.state]}}</span></header>
     <PowerGauge v-if="d.type==='PV'&&d.capacity" class="dial" :value="d.power" :of="d.capacity" label="当前功率" :off="frozen!==undefined"/>
     <strong v-else>{{readingText(main(d))}} <small>{{unitOf(d.type)}}{{d.type==='STORAGE'?' '+flow(d.power):''}}</small></strong>
     <div v-if="d.type==='STORAGE'&&d.soc!=null" class="level" aria-hidden="true"><i :style="{width:Math.min(100,Math.max(0,d.soc))+'%'}"/></div>
     <p v-if="d.note" class="note">{{d.note}}</p>
     <p v-if="d.state==='unset'" class="note">还没有填写读数地址，填好后才能采集。</p>
     <dl><div v-for="v in [...today(d),...d.values]" :key="v.name"><dt>{{v.name}}</dt><dd>{{readingText(v.value)}} {{v.unit}}</dd></div></dl>
     <button v-if="d.parts?.length" type="button" class="inside" @click="opened=d.id">{{d.parts.length}} {{d.type==='PV'?'路组串':'个电池簇'}}<template v-if="d.parts.some(p=>p.note)">，{{d.parts.filter(p=>p.note).length}} {{d.type==='PV'?'路':'个'}}需要检查</template> ›</button>
     <ul v-if="d.guns?.length" class="guns"><li v-for="g in d.guns" :key="g.name" :data-state="g.state">{{g.name}}<span>{{g.state}}</span></li></ul>
    </article>
   </div>
   <div v-else class="panel scroll"><table><thead><tr><th>设备</th><th>状态</th><th class="n">当前（{{unitOf(view)}}）</th><th v-for="name in columns" :key="name" class="n">{{name}}</th><th>提醒</th></tr></thead>
    <tbody><tr v-for="d in shown" :key="d.id" :class="d.state" :data-device="d.id"><td><button type="button" class="open" :data-open-device="d.id" @click="opened=d.id">{{d.name}}</button></td><td><span class="state"><i aria-hidden="true"/>{{stateNames[d.state]}}</span></td>
     <td class="n">{{readingText(d.power)}}</td><td v-for="name in columns" :key="name" class="n">{{cell(d,name)}}</td><td class="note">{{d.note??(d.state==='unset'?'未填读数地址':'')}}</td></tr></tbody></table></div>
   <p class="calm">这里只读取设备数据，不会远程控制设备。</p>
  </template>
 </div>
</template>
<style scoped src="./parkBoard.css"></style>
<style scoped>
.ops{display:flex;flex-direction:column;gap:var(--g)}
.panel,.tiles article{background:#ffffff;border:1px solid #dbe5ee;border-radius:9px;padding:clamp(12px,1.1cqw,22px);min-width:0}
.ops h2{font-size:clamp(15px,1.1cqw,21px);font-weight:600;display:flex;align-items:center;gap:.6em;flex-wrap:wrap}
.ops h2 small{font-weight:400}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:var(--g)}
.tiles:has(>:nth-child(6)){grid-template-columns:repeat(6,minmax(0,1fr))}
.tiles span{color:#2b465f;min-height:26px;display:flex;align-items:center;gap:.4em}
.tiles strong{margin:.25em 0}
.tiles .lead{border-color:#3072c2;background:#e4edf6}
.tiles .bad{border-color:#a8574c;background:#fdeeee}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);gap:var(--g)}
.issues{list-style:none;margin:.8em 0 0;padding:0;display:grid;gap:.7em}
.issues li{display:flex;gap:.8em;align-items:center;padding:.8em;border-radius:7px;background:#fff6e5;border-left:3px solid #fab219}
.issues li.fault{background:#fdeeee;border-color:#e66767}
.issues li>div{flex:1;min-width:0}
.issues i{font:700 1em/1.7 sans-serif;width:1.7em;height:1.7em;text-align:center;border-radius:50%;background:#fab219;color:#1a1a19;flex:none}
.issues .fault i{background:#e66767}
.ops .issues button,.ops .main{border:1px solid #b9cadb;padding:.45em .9em;white-space:nowrap}
.ops .main{background:#0d64b8;margin-top:1em;color:#fff}
.calm{margin-top:.9em!important}
.ops .link{color:#3264a2;text-decoration:underline;margin-left:.6em}
.compare{display:flex;flex-wrap:wrap;align-items:center;gap:.6em 2.4em}
.compare div{display:flex;gap:.8em;align-items:baseline}.compare span{color:#2b465f}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr));gap:var(--g)}
.device header{display:flex;justify-content:space-between;align-items:center;gap:.8em}
.state{display:flex;align-items:center;gap:.45em;white-space:nowrap;font-size:.92em}
.state i{width:9px;height:9px;border-radius:50%;background:#8ea6b8}
.run .state i{background:#0ca30c}.warn .state i{background:#fab219}.fault .state i,.offline .state i{background:#e66767}
.device.warn{border-color:#8d6d2a}.device.fault,.device.offline{border-color:#a8574c}
.device strong{margin:.35em 0}
.ops .note{color:#755500;margin-bottom:.5em}
.device dl{margin:0;display:grid;gap:.35em}.device dl div{display:flex;justify-content:space-between;gap:1em;font-size:.93em}
.device dt{color:#566f86}.device dd{margin:0;text-align:right}
.guns{list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:.45em;margin:.9em 0 0;padding:0;font-size:.9em}
.guns li{display:flex;justify-content:space-between;padding:.4em .6em;background:#f3f6fa;border-radius:5px;border-left:3px solid #b9cadb}
.guns li[data-state=充电中]{border-color:#2971c6}.guns li[data-state=离线]{border-color:#e66767;background:#fdeeee}
.start{display:flex;align-items:center;flex-wrap:wrap;gap:.4em 1.2em}.start p{flex:1}.ops .start .main{margin:0}
.bar{display:flex;justify-content:space-between;align-items:center;gap:.8em;flex-wrap:wrap}.bar>div:first-child{display:flex;flex-wrap:wrap;gap:.5em}
.ops .bar>div:first-child button{display:flex;align-items:center;gap:.5em;padding:.35em .95em;border:1px solid #b9cadb;border-radius:6px}.bar i{width:9px;height:9px;border-radius:50%;background:#8ea6b8}
.ops .bar>div:first-child button[aria-pressed=true]{background:#0d64b8;border-color:#3072c2;color:#fff}.bar .run i{background:#0ca30c}.bar .warn i{background:#fab219}.bar .fault i,.bar .offline i{background:#e66767}
.levels{display:flex;gap:.8em;flex-wrap:wrap}.level-switch{display:flex;border:1px solid #b9cadb;border-radius:6px;overflow:hidden}.ops .level-switch button{padding:.35em .95em;border-radius:0}.ops .level-switch button[aria-pressed=true]{background:#0d64b8;color:#fff}
.ops .inside{margin-top:.8em;padding:0;color:#3264a2}
.ops .open{font-weight:600;text-decoration:underline;text-underline-offset:4px;text-decoration-color:#b9cadb}
.dial{margin:.4em auto .7em}.level{height:8px;border-radius:4px;background:#e4edf6;overflow:hidden;margin:.2em 0 .8em}.level i{display:block;height:100%;background:#3ea6e8;border-radius:4px}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.65em .8em;border-bottom:1px solid #dbe5ee;white-space:nowrap;font-weight:400}th{color:#566f86;font-size:.93em}tr:last-child td{border-bottom:0}.n{text-align:right;font-variant-numeric:tabular-nums}td.note{color:#755500}
@container(max-width:1250px){.tiles:has(>:nth-child(6)){grid-template-columns:repeat(3,minmax(0,1fr))}}
@container(max-width:900px){.split{grid-template-columns:1fr}}
@container(max-width:560px){.tiles:has(>:nth-child(6)){grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
