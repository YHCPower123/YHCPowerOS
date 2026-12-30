<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import type {DeviceTypeId} from '../../application/deviceTemplates'
import DeviceDetail from './DeviceDetail.vue'
import DeviceParts from './DeviceParts.vue'
import ListViewSwitch from './ListViewSwitch.vue'
import PowerGauge from './PowerGauge.vue'
import {readingText} from './energyDisplay'
import {flowWord,type Company} from './energyScope'
import {listView} from './listView'
import {stateNames,typeName,type Day,type OpsDevice,type State} from './operations'
/** The devices of one kind, their inner units, or one device with its readings and what to do. */
const props=defineProps<{company:Company;type:DeviceTypeId;units?:boolean;opened:string|null;raw:Day|null;reading:boolean;word:string;off:boolean}>()
const emit=defineEmits<{open:[id:string|null];history:[meter:number|undefined,device:string];configure:[]}>()
const list=computed(()=>props.company.devices.filter(d=>d.type===props.type)),device=computed(()=>list.value.find(d=>d.id===props.opened))
// Only states that occur are offered; a choice whose last device changed falls back to all.
const filter=ref<State|null>(null),choices=computed(()=>(Object.keys(stateNames) as State[]).map(id=>({id,name:stateNames[id],count:list.value.filter(d=>d.state===id).length})).filter(c=>c.count))
const chosen=computed(()=>choices.value.some(c=>c.id===filter.value)?filter.value:null),shown=computed(()=>list.value.filter(d=>!chosen.value||d.state===chosen.value))
watch(()=>[props.company.id,props.type].join(),()=>{filter.value=null})
const clusters=computed(()=>shown.value.flatMap(d=>(d.parts??[]).map(part=>({part,device:d.name,id:d.id}))))
const most=computed(()=>Math.max(0,...shown.value.map(d=>d.parts?.length??0)))
function today(d:OpsDevice){
 const m=d.meter!=null&&d.state!=='offline'?props.raw?.meters[d.meter]:undefined,s=d.share??1,w=props.word
 if(!m)return []
 if(d.type==='PV')return [{name:w+'发电',value:m.pv*s,unit:'kWh'},{name:w+'等效小时',value:d.capacity?m.pv*s/d.capacity:null,unit:'小时'}]
 if(d.type==='STORAGE')return [{name:w+'充电',value:m.charge*s,unit:'kWh'},{name:w+'放电',value:m.discharge*s,unit:'kWh'}]
 if(d.type==='CHARGER')return [{name:w+'充电量',value:m.ev*s,unit:'kWh'},{name:'平均每枪',value:d.guns?.length?m.ev*s/d.guns.length:null,unit:'kWh'}]
 return d.type==='METER'?[{name:w+'购电',value:m.grid,unit:'kWh'}]:[]
}
const values=(d:OpsDevice)=>[...today(d),...d.values.filter(v=>d.type!=='STORAGE'||v.name!=='剩余电量')]
const columns=computed(()=>[...new Set(list.value.flatMap(d=>values(d).map(v=>v.name)))])
const cell=(d:OpsDevice,name:string)=>{const v=values(d).find(v=>v.name===name);return v?readingText(v.value)+' '+v.unit:'—'}
const unitOf=computed(()=>props.type==='WATER'?'m³/h':props.type==='GAS'?'Nm³/h':props.type==='HEAT'?'kW热':'kW')
const counts=computed(()=>list.value.length+' 台')
</script>
<template>
 <DeviceDetail v-if="device" :device="device" :devices="company.devices" :day="raw" :today="today(device)" :word="word" :reading="reading" :sample="company.org.sample" :off="off" @back="emit('open',null)" @show="emit('open',$event)" @history="emit('history',device.meter,device.id)"/>
 <div v-else class="col" :data-devices="type">
  <div v-if="list.length" class="filters"><button type="button" class="btn" data-web-allow data-state-filter="all" :aria-pressed="!chosen" @click="filter=null">全部 {{counts}}</button><template v-if="choices.length>1"><button v-for="c in choices" :key="c.id" type="button" class="btn" data-web-allow :data-state-filter="c.id" :aria-pressed="chosen===c.id" @click="filter=c.id">{{c.name}} {{c.count}}</button></template><div v-if="!units" class="r"><ListViewSwitch/></div></div>
  <section v-if="!list.length" class="card"><p class="note">还没有接入{{typeName(type)}}。</p><button v-if="!company.org.sample" type="button" class="btn main first" @click="emit('configure')">接入设备</button></section>
  <section v-else-if="units&&type==='PV'" class="card" data-strings><div class="hd"><h2>组串电流</h2><small>单位 A，低于同台其他组串七成的标黄{{company.org.sample?'，示例读数':''}}</small></div><div class="sc"><table class="grid-table"><thead><tr><th>逆变器</th><th>状态</th><th v-for="n in most" :key="n" class="n">{{n}} 号</th></tr></thead>
   <tbody><tr v-for="d in shown" :key="d.id"><td><button type="button" class="link" data-web-allow @click="emit('open',d.id)">{{d.name}}</button></td><td><span class="pill" :class="d.state">{{stateNames[d.state]}}</span></td><td v-for="n in most" :key="n" class="n" :class="{odd:d.parts?.[n-1]?.note}">{{d.parts?.[n-1]?readingText(d.parts[n-1]!.values.current):''}}</td></tr></tbody></table></div></section>
  <section v-else-if="units" class="card" data-clusters><div class="hd"><h2>各电池簇</h2><small>{{clusters.length}} 个{{company.org.sample?'，示例读数':''}}</small></div><DeviceParts v-if="clusters.length" :rows="clusters" @open="emit('open',$event)"/><p v-else class="note">还没有电池簇的读数。</p></section>
  <div v-else-if="listView==='cards'" class="g auto">
   <article v-for="d in shown" :key="d.id" class="card" :data-device="d.id"><div class="hd"><h3><button type="button" class="link name" data-web-allow :data-open-device="d.id" @click="emit('open',d.id)">{{d.name}}</button></h3><div class="r"><span class="pill" :class="d.state">{{stateNames[d.state]}}</span></div></div>
    <div class="in" :class="{wide:!(d.type==='PV'&&d.capacity||d.type==='STORAGE'&&d.soc!=null)}"><PowerGauge v-if="d.type==='PV'&&d.capacity" :value="d.power" :of="d.capacity" label="当前功率" :off="off"/><PowerGauge v-else-if="d.type==='STORAGE'&&d.soc!=null" :value="d.soc" :of="100" unit="%" label="剩余电量" :off="off"/>
     <dl class="rows"><div v-if="d.type!=='PV'||!d.capacity"><dt>当前{{d.type==='STORAGE'?flowWord(d.power)||'功率':d.type==='WATER'||d.type==='GAS'?'流量':'功率'}}</dt><dd>{{readingText(d.type==='STORAGE'&&d.power!=null?Math.abs(d.power):d.power)}} <em>{{unitOf}}</em></dd></div><div v-for="v in values(d).slice(0,d.type==='PV'?4:6)" :key="v.name"><dt>{{v.name}}</dt><dd>{{readingText(v.value)}} <em>{{v.unit}}</em></dd></div></dl></div>
    <p v-if="d.note||d.state==='unset'" class="odd">{{d.note??'还没有填写读数地址，填好后才能采集。'}}</p>
    <div v-if="d.type==='PV'&&d.parts?.length" class="bits" role="img" :aria-label="d.parts.length+' 路组串，'+d.parts.filter(p=>p.note).length+' 路需要检查'"><i v-for="p in d.parts" :key="p.no" :class="{low:p.note,none:p.values.current==null}" :title="p.name"/></div>
    <ul v-if="d.guns?.length" class="guns"><li v-for="g in d.guns" :key="g.name" :data-state="g.state">{{g.name}}<span>{{g.state}}</span></li></ul></article></div>
  <section v-else class="card"><div class="sc"><table class="grid-table"><thead><tr><th>设备</th><th>状态</th><th class="n">当前（{{unitOf}}）</th><th v-if="type==='STORAGE'" class="n">剩余电量</th><th v-for="name in columns" :key="name" class="n">{{name}}</th><th>提醒</th></tr></thead>
   <tbody><tr v-for="d in shown" :key="d.id" :data-device="d.id"><td><button type="button" class="link" data-web-allow :data-open-device="d.id" @click="emit('open',d.id)">{{d.name}}</button></td><td><span class="pill" :class="d.state">{{stateNames[d.state]}}</span></td><td class="n">{{readingText(d.power)}}</td><td v-if="type==='STORAGE'" class="n">{{readingText(d.soc)}}%</td><td v-for="name in columns" :key="name" class="n">{{cell(d,name)}}</td><td>{{d.note??(d.state==='unset'?'未填读数地址':'')}}</td></tr></tbody></table></div></section>
 </div>
</template>
<style scoped>
.in{display:grid;grid-template-columns:118px minmax(0,1fr);gap:14px;align-items:center}.in.wide{grid-template-columns:minmax(0,1fr)}.name{font-weight:600;color:#16263a}
.first{margin-top:12px}p.odd{margin:10px 0 0;color:#8a5200;font-size:13px}td.odd{background:#fff1d6;color:#8a5200;font-weight:600}
.bits{display:flex;gap:3px;flex-wrap:wrap;margin-top:12px}.bits i{width:7px;height:14px;border-radius:2px;background:#3aa866}.bits .low{background:#e09a1f}.bits .none{background:#c5ced8}
.guns{list-style:none;margin:12px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:13px}.guns li{display:flex;justify-content:space-between;background:#f4f7fa;border-radius:7px;padding:7px 10px}.guns span{color:#5a6b7f}.guns [data-state=充电中]{background:#fbe9f0}.guns [data-state=离线]{background:#fde6e4}
</style>
