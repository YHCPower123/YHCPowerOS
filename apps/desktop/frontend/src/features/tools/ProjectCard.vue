<script setup lang="ts">
import {computed} from 'vue'
import CollectSwitch from './CollectSwitch.vue'
import PowerGauge from './PowerGauge.vue'
import {countText,readingText} from './energyDisplay'
import {modeNames,modeOf,type Campus,type Enterprise} from './campusDirectory'
import {plantOf,type Day} from './operations'
import {stoppedText,targetOf,type Listing,type Summary} from './projectState'
import type {Receiver} from './plantReceiver'
/** One project at a glance: present power, today's amounts, and what needs attention. */
const props=defineProps<{site:Listing;org:Enterprise;state:Summary;parks:Campus[];receiver?:Receiver|undefined;day?:Day|null|undefined}>()
const emit=defineEmits<{open:[page?:'alarms'];park:[id:string];changed:[]}>()
const view=computed(()=>props.state.glance)
const plant=computed(()=>plantOf(props.org))
const word=computed(()=>props.state.on||!props.site.live?'今日':'当日')
const rows=computed(()=>{
 const list:{name:string;value:string;unit:string;main?:boolean}[]=[],{load,pv,storage,guns}=view.value,total=props.day?.total
 if(load!=null)list.push({name:'工厂用电',value:readingText(load),unit:'kW',main:true})
 if(pv){
  list.push({name:word.value+'发电',value:readingText(total?.pv),unit:'kWh'})
  if(plant.value.pvKw)list.push({name:word.value+'等效小时',value:readingText(total&&total.pv/plant.value.pvKw),unit:'小时'})
 }
 if(storage)list.push({name:'储能剩余电量',value:readingText(storage.soc),unit:'%'})
 if(guns)list.push({name:'正在充电',value:`${countText(guns.busy)} / ${countText(guns.total)}`,unit:'把枪'})
 return list
})
const badge=computed(()=>props.state.issues.some(i=>i.state==='fault')?'fault':props.state.health)
</script>
<template>
 <article class="panel card" :class="badge" :data-project-row="site.plan">
  <header><div><button type="button" class="name" data-web-allow @click="emit('open')">{{site.name}}</button>
    <p><template v-for="p in parks" :key="p.id"><button type="button" class="park" data-web-allow @click="emit('park',p.id)">{{p.name}}</button> · </template>{{modeNames[modeOf(org)]}} · {{state.devices}} 台设备</p></div>
   <span class="state"><i class="dot" :class="state.health" aria-hidden="true"/>{{state.state}}</span></header>
  <div v-if="view.pv||view.storage||rows.length" class="body">
   <PowerGauge v-if="view.pv" :value="view.pv.power" :of="view.pv.capacity" label="光伏功率" :off="!state.on"/>
   <PowerGauge v-else-if="view.storage" :value="view.storage.power==null?null:Math.abs(view.storage.power)" :of="view.storage.capacity" label="储能功率" :off="!state.on"/>
   <dl><div v-for="r in rows" :key="r.name" :class="{key:r.main}"><dt>{{r.name}}</dt><dd>{{r.value}} <small>{{r.unit}}</small></dd></div></dl>
  </div>
  <p v-else class="none">{{state.devices?'还没有可以显示的读数。':'接入设备后，这里显示功率和今日电量。'}}</p>
  <footer><button v-if="state.issues.length" type="button" class="name warned" data-web-allow @click="emit('open','alarms')">{{state.issues.length}} 项需要处理</button><span v-else>{{!state.on&&stoppedText(site)||(state.health==='on'?'运行正常':'')}}</span>
   <CollectSwitch v-if="state.switchable" compact :targets="[targetOf(site,receiver)]" @changed="emit('changed')"/><button v-else type="button" class="act" data-web-allow @click="emit('open')">进入</button></footer>
 </article>
</template>
<style scoped src="./projectPages.css"></style>
<style scoped>
.card{display:flex;flex-direction:column;gap:.9em;border-top:3px solid #dbe5ee}
.card.on{border-top-color:#2fbf7f}.card.warn{border-top-color:#fab219}.card.fault{border-top-color:#e66767}
.card header,.card footer{display:flex;justify-content:space-between;gap:1em}.card header>div{min-width:0}.card footer{align-items:center;margin-top:auto;color:#566f86}
.card button.name{background:none;border:0;padding:0;font:inherit;text-align:left;cursor:pointer;color:#102a43;font-weight:600;text-decoration:underline;text-underline-offset:4px;text-decoration-color:#b9cadb}
.card header .name{font-size:1.12em;overflow-wrap:anywhere}.card button.name.warned{color:#755500}
.card .park{background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer}.card .park:hover{color:#102a43;text-decoration:underline}
.card .act{border:1px solid #b9cadb;border-radius:6px;padding:.35em 1em;background:none;color:#102a43;font:inherit;cursor:pointer}
.card p{color:#566f86;margin:.25em 0 0}.state{white-space:nowrap;flex:none}
.body{display:flex;align-items:center;gap:clamp(12px,1.4cqw,26px)}
dl{flex:1;min-width:0;margin:0;display:grid;gap:.4em}dl div{display:flex;justify-content:space-between;align-items:baseline;gap:.8em;padding:.32em .7em;border-radius:5px;background:#f3f6fa}
dl .key{background:#e4edf6}.key dt{color:#102a43}dt{color:#566f86;font-size:.93em}dd{margin:0;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}dd small{font-weight:400;color:#566f86}
</style>
