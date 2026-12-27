<script setup lang="ts">
import {invoke} from "@tauri-apps/api/core";
import { productName } from '../../application/desktopBrand';
import {observeReceipt,status as reception,type Receiver} from "./plantReceiver";
import { shallowRef,onBeforeUnmount,onMounted,computed, inject, nextTick, ref, watch } from "vue";
import { devices, energyKey, formatPoint, stamp } from "./energyLab";
import { continuous, palette, timeOf } from "./parkMetrics";
import { isSystem } from "./systemAnalysis";
import AlarmCenter from "./AlarmCenter.vue";
import ParkSystems from "./ParkSystems.vue";
import { isMeter } from "./meterAnalysis";
import MeterBoards from "./MeterBoards.vue";
import IndustryBoard from "./IndustryBoard.vue";
import {utilityMeters,parkWidth} from "./utilityMeters";
import {roleFor} from "./parkSources";
import { utilityNames, defaultTarget, sample } from "./industry";
import ConfiguredFeeds from "./ConfiguredFeeds.vue";
import ParkOverview from "./ParkOverview.vue";

import PointHistory from './PointHistory.vue';
import EnterpriseResults from './EnterpriseResults.vue'
import ParkMeters from './ParkMeters.vue'
import ParkNavigation from './ParkNavigation.vue'
import {readBook} from './deviceAccess'
import OperationsBoard from './OperationsBoard.vue'
import CollectSwitch from './CollectSwitch.vue'
import ModeMenu from './ModeMenu.vue'
import {changeProject,configureEnterprise,modeOf,withSamples,type Mode, listings, saved, membersOf, combined} from './campusDirectory'
import type {Station} from './plantReceiver'
import {parkNavigationHost} from './parkNavigation'
const parkHost=inject(parkNavigationHost,null)
import {plantFrames,plantTabs,afterPreview,joinPreview} from './plantPark'
import {duration as cadence} from './plantStream'
const requested=ref<{deviceIds?:string[];plans?:number[];plan?:number|undefined;sitePlan?:number|undefined;meter?:number|undefined}>({})
function openFactoryHistory(plan?:number,meter?:number){requested.value={plan,sitePlan:site.value?.plan,meter};historyVisible.value=true}
const historyVisible=ref(false);
const emit=defineEmits<{monitor:[];demo:[];configure:[]}>();
const {routed,pointFeed,sourceFor,boardConfig:config,latest,current,active,boardFrames:frames,issue,warning,configureProduct,configureProduction}=inject(energyKey)!;
// Keep existing, locally configured projects isolated from associated remote meters.
const receiver=shallowRef<Receiver>(), siteId=ref<number>(), meter=ref(-1)
const fault=ref(false), seconds=ref(30)
const local=computed(()=>!saved.value.companies.some(c=>!c.hidden)&&!!(latest.value||active.value||routed.value))
const raw=computed(()=>local.value?[]:(receiver.value?.sites??[]).filter(s=>s.state!=='removed'&&s.streamPlan!=null).sort((a,b)=>Number(!!a.cloudProject)-Number(!!b.cloudProject)))
const directory=computed(()=>withSamples(saved.value,raw.value))
const sourceLabel=computed(()=>members.value.some(m=>m.cloudProject)||site.value?.cloudProject?'光伏按自用计':'')
const sites=computed(()=>local.value?[]:listings(directory.value,raw.value))
const campusId=ref<string|null>(null)
const sampled=computed(()=>campus.value?!!campus.value.sample:!!sites.value.find(s=>s.plan===site.value?.plan)?.sample)
const campus=computed(()=>directory.value.parks.find(p=>p.id===campusId.value))
const members=computed(()=>campus.value?membersOf(campus.value,sites.value):[])
const targets=computed<{org:import('./campusDirectory').Enterprise;offset:number;site:Station}[]>(()=>{
 const group=campus.value?members.value:sites.value.filter(s=>s.plan===site.value?.plan)
 let offset=0
 return group.map(s=>{
  const org=directory.value.companies.find(c=>c.id===s.enterprise)!
  const entry={org,offset,site:s}
  offset+=s.labels.length
  return entry
 })
})
/** One project, not a park: parks add up energy and carbon only. */
const project=computed(()=>site.value&&!site.value.campus?targets.value[0]?.org:undefined)
const operating=computed(()=>modeOf(project.value)==='operations')
const setup=ref(false),modeProblem=ref('')
function setMode(mode:Mode){
 if(!project.value||modeOf(project.value)===mode)return
 setup.value=false
 modeProblem.value=changeProject(project.value,{mode})?'':'没有保存成功，请重试。'
 if(!modeProblem.value)void select(-1)
}
const owners=computed(()=>targets.value.flatMap(x=>x.site.labels.map(()=>x.org)))
const site=computed<Station|undefined>(()=>{
 if(local.value)return undefined
 if(campus.value)return combined(campus.value,members.value,directory.value.parks.indexOf(campus.value))
 if(campusId.value!==null||(!sites.value.length&&directory.value.companies.length))return {plan:0,park:'能碳管理',name:campusId.value!==null?'暂无园区':'暂无项目',labels:[],state:'unlinked',frames:[]}
 return sites.value.find(s=>s.plan===siteId.value)??sites.value[0]
})
watch(()=>directory.value.parks.map(p=>p.id).join(','),()=>{if(campusId.value!==null&&!campus.value)campusId.value=directory.value.parks[0]?.id??''})
// Keep the selected enterprise when a new list arrives in a different order.
watch(()=>site.value?.plan,plan=>{if(plan!=null&&!site.value?.campus&&plan!==0)siteId.value=plan})
const localName=computed(()=>{
 const production=config.value.production
 return local.value ? production?.plants[production.active]?.name || '本地园区' : ''
})
const clock=ref(Date.now()/1000)
const connection=computed(()=>{
 if(fault.value)return '连接中断'
 if(site.value?.state==='unlinked')return '待接入'
 if(!receiver.value)return '等待更新'
 if(!site.value?.campus)return reception(receiver.value,clock.value,site.value)
 if(!members.value.length)return '待接入'
 return members.value.every(s=>reception(receiver.value!,clock.value,s)==='接收中')&&site.value.live?'接收中':'等待更新'
})
let timer:ReturnType<typeof setInterval>,pending=false,disposed=false,turn=0
async function poll(){
 if(local.value){receiver.value=undefined;return}
 if(pending){clock.value=Date.now()/1000;return}
 pending=true
 const key=turn
 try{
  const result=await invoke<Receiver>('energy_collector_control',{op:'plant_status',arg:afterPreview(receiver.value)})
  if(!disposed&&!local.value&&key===turn){
   receiver.value=result?.sites?joinPreview(receiver.value,observeReceipt(receiver.value,result,Date.now()/1000)):undefined
   fault.value=false
  }
 }catch{if(key===turn)fault.value=true}
 finally{if(key===turn){clock.value=Date.now()/1000;pending=false}}
}
// An answer from before the switch was used no longer counts.
function recheck(){turn++;pending=false;void poll()}
/** Only projects that this computer receives readings for can be switched. */
const collectable=computed(()=>!!receiver.value&&(site.value?.campus?members.value:site.value?[site.value]:[]).some(s=>raw.value.some(v=>v.plan===s.plan)))
onMounted(()=>{void poll();timer=setInterval(()=>void poll(),1000)})
onBeforeUnmount(()=>{disposed=true;clearInterval(timer)})
function create(){configureEnterprise.value='';full.value=false;emit('configure')}
function configure(){
 const org=sites.value.find(v=>v.plan===site.value?.plan)
 configureEnterprise.value=org?.enterprise??''
 full.value=false
 emit('configure')
}
function history(){
 if(site.value?.campus){
  const plans=members.value.flatMap(s=>s.streamPlan!=null?[s.streamPlan,s.plan]:[])
  if(plans.length){requested.value={plans};historyVisible.value=true}
  return
 }
 if(site.value?.streamPlan!=null){
  openFactoryHistory(site.value.streamPlan,meter.value<0?undefined:meter.value)
 }else if(site.value){
  const owner=sites.value.find(v=>v.plan===site.value?.plan)?.enterprise
  let deviceIds:string[]=[]
  try{if(owner)deviceIds=readBook().devices.filter(d=>d.enterpriseId===owner).map(d=>d.id)}catch{/* No global fallback. */}
  requested.value={deviceIds}
  historyVisible.value=true
 }else openFactoryHistory()
}
const productIndex=ref(0);
watch(()=>config.value.production,(next,prev)=>{
 const old=prev?.plants[prev.active],plant=next?.plants[next.active];
 const selected=old?.products[productIndex.value]?.name;
 productIndex.value=plant&&plant.name===old?.name?Math.max(0,plant.products.findIndex(p=>p.name===selected)):0;
});
function productionSettings(){full.value=false;
 const saved=latest.value?.production?.plant,r=config.value.production;
 configureProduct.value=saved&&r&&JSON.stringify(saved)===JSON.stringify(r.plants[r.active])?productIndex.value:0;
 configureProduction.value=true;emit("configure")}
const full=ref(false), focus=ref(-1), limit=ref(30),root=ref<HTMLElement>();
const map=ref(false),expanded=ref(false);
const tabs=computed(()=>site.value?plantTabs:[0,2,3,4,5,1,6,7,8])
const factoryLabels=['配电房','电表','光伏发电','储能','充电桩','','用水','','','','压缩空气','','工艺用碳','碳管理']
watch(()=>[site.value?.plan,site.value?.streamPlan,site.value?.labels.join('|')].join(':'),()=>{
 meter.value=-1;focus.value=-1;historyVisible.value=false;setup.value=false;modeProblem.value='';requested.value={};expanded.value=false
})
const titles=["配电房","车间电表","光伏发电","储能系统","充电桩","风力发电","园区用水","供冷系统","供热系统",...utilityNames];

// Live point clocks are independent. The chart and accounting below still
// use the common frames; never substitute this last-value view in a formula.
function observation(k:number,j:number,fallback:number|null,unit:string){
 const device=sourceFor(k);
 const point=device?.points.find(p=>roleFor(device,p)===j);
 const bin=point&&pointFeed.value.windows?.[point.id]?.[0];
 if(!bin)return formatPoint(fallback)+' '+unit;
 const v=bin.value,valid=v!=null&&Math.abs(v)<2147484&&(k===3&&j===0||v>=0)&&!(k===3&&j===1&&v>100);
 const stale=pointFeed.value.fault||!active.value||pointFeed.value.now-bin.at>bin.step+4;
 return formatPoint(valid?v:null)+' '+unit+' · '+timeOf(bin.at)+(stale?' 历史':'');
}
const scope=computed(()=>site.value?.labels[meter.value]??'计量点合计')
const channel=computed(()=>site.value?scope.value:routed.value?(sourceFor(focus.value)?.protocol??'未接入'):'');
const enabled=computed(()=>site.value?devices.map((_,i)=>plantTabs.includes(i)):config.value.assets.map(a=>a.enabled));
const live=computed(()=>site.value?connection.value==='接收中'&&!!last.value:!!current.value);
const status=computed(()=>warning.value||issue.value||(live.value?"采集中":active.value?"等待采样":latest.value?"已停止":"未采集"));
// Fixed header slot. Do not insert rows when a packet arrives late.
const signal=computed(()=>{
 if(!site.value)return {label:live.value?'采集中':latest.value?'历史读数':'等待采集',detail:status.value,error:false}
 const detail=connection.value
 if(live.value)return {label:'采集中',detail,error:false}
 const labels:Record<string,string>={
  '接收中':'等待读数','连接中断':'连接中断','网络中断，正在重连':'重连中','正在重新连接':'重连中',
  '数据源已暂停':'已暂停','已停止接收':'已停止','等待关联工厂':'待关联','暂时无法保存':'保存异常','等待已超时':'已超时'
 }
 const label=labels[detail]??detail
 return {label,detail:(detail==='接收中'?'等待读数':detail)+(last.value?' · 上次读数':''),error:['保存异常','读数异常','连接中断','已超时'].includes(label)}
})
const windowFrames=computed<import('./energyLab').Frame[]>((previous)=>{
 const s=site.value
 if(s){
  const prev=previous?.at(-1)
  // A busy shared-memory read may return no packet. Retain the same
  // authorised view for display only, with a non-live status. A missing
  // preview is never a cursor, an additional sample or a history write.
  if(!s.live&&prev?.metering&&prev.session===s.streamPlan&&prev.metering.labels===s.labels&&
   prev.metering.selected===meter.value&&receiver.value?.enabled&&clock.value<receiver.value.expires&&s.state==='running')
   return previous!
  return plantFrames(s,meter.value,seconds.value,owners.value)
 }
 return continuous(frames.value.slice(-limit.value),config.value.seconds).map(f=>({
  ...f, production:config.value.processEnabled===false?undefined:f.production, process:config.value.processEnabled===false?undefined:f.process, v:f.v.map((v,j)=>enabled.value[j>>1]?v:null)
}))});
const last=computed(()=>windowFrames.value.at(-1));
const hubName=computed(()=>site.value?factoryLabels[focus.value]!:config.value.assets[focus.value]?.name??'')
const alt=computed(()=>site.value?false:!!config.value.assets[focus.value]?.alternate)

const V=(i:number,p=0)=>last.value?.v[i*2+p]??null;
const extra=computed(()=>utilityMeters.map((meter,k)=>{
 const d=sourceFor(9+k);
 return meter.tags.map(([name,unit,,key],j)=>({
  name:d?.points.find(p=>roleFor(d,p)===j)?.name||name,unit,
  value:d&&last.value?.process?.metered?sample(last.value,key):null
 }));
}));
const received=computed(()=>devices.filter((_,i)=>V(i)!=null&&V(i,1)!=null).length+
 extra.value.filter(row=>row.every(t=>t.value!=null)).length);
const expected=computed(()=>enabled.value.filter(Boolean).length+utilityMeters.filter((_,k)=>sourceFor(9+k)).length);
const pointCount=computed(()=>(last.value?.v.filter(v=>v!=null).length??0)+extra.value.flat().filter(p=>p.value!=null).length);
const meterStatus=computed(()=>{
 const batch=last.value?.production;
 if(!batch)return '等待工序用能';
 const points=batch.plant.products.flatMap(p=>p.stages.flatMap(s=>s.machines.flatMap(m=>m.points)));
 const direct=points.flatMap((pt,i)=>pt.source==='direct'?[i]:[]);
 const shared=points.filter(pt=>pt.source==='branch').length;
 const mains=points.length-direct.length-shared;
 return '独立用能 '+direct.filter(i=>batch.points[i]!=null).length+'/'+direct.length+' · 分摊 '+shared+(mains?' · 总表 '+mains:'');
});
const outputStatus=computed(()=>{
 const batch=last.value?.production;
 if(!batch)return '';
 const stages=batch.plant.products.flatMap(p=>p.stages);
 if(!stages.some(s=>s.counter!==undefined))return '产量按节拍估算';
 const ok=stages.filter((s,i)=>s.counter&&batch.outputs[i]!=null).length;
 return '产量点 '+ok+' / '+stages.length+' · 同步采样';
});
const duration=computed(()=>last.value?last.value.at-windowFrames.value[0]!.at:0);
async function select(i:number){
 if(site.value&&i>=0&&!plantTabs.includes(i))return
 focus.value=i;
 await nextTick();
 if(root.value){root.value.scrollTop=0;root.value.focus({preventScroll:true});}
}
function toggle(){
 full.value=!full.value;
 void select(focus.value);
}
</script>

<template>
 <section data-park data-energy-overview ref="root" tabindex="-1" aria-label="园区能碳管理" class="park" :class="{wide:full}" @keydown.esc="full=false">
  <Teleport v-if="parkHost" :to="parkHost">
    <ParkNavigation :sites="sites" :campuses="directory.parks" :campus="campusId" @switch="campusId=$event" :current="site?.plan" :local-name="localName" @select="siteId=$event" @configure="configure" @create="create"/>
  </Teleport>
  <div class="board" :style="{'--accent':palette[focus]||'#53e0dc'}">
    <header class="mast">
     <div class="brand"><svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true"><path d="M18 2L33 10V26L18 34L3 26V10Z" stroke="#56dcfb" fill="#124667" stroke-width="2"/><path d="M20 4L9 21H17L15 32L28 14H19Z" fill="#62f4d5"/></svg>
       <div><b>{{ productName() }}</b><small>{{site ? (operating?"新能源运维":"能碳管理") : "园区 01"}}</small></div>
       <ModeMenu v-if="project" :key="project.id" :mode="modeOf(project)" @pick="setMode"/></div>
     <h1>{{operating?'新能源运维中心':focus<0?'园区能碳管理中心':(site?factoryLabels[focus]:titles[focus])+'运行大屏'}}</h1>
     <div class="signal"><CollectSwitch v-if="collectable" :enabled="!!receiver?.enabled" :label="signal.label" :detail="signal.detail" :live="live" :error="signal.error" @changed="recheck"/>
       <span v-else role="status" :class="{ok:live,error:signal.error}" :title="signal.detail"><i aria-hidden="true"/>{{signal.label}}</span>
       <time>{{last?timeOf(last.at):'--:--:--'}}</time><button type="button" class="expand" @click="toggle">{{full?'退出全屏':'全屏展示'}}</button>
     </div>
    </header>
    <p v-if="modeProblem" role="alert">{{modeProblem}}</p>
    <nav v-if="!operating" class="systems" aria-label="园区分系统">
      <button type="button" data-back-park :aria-pressed="focus<0" @click="select(-1)">{{focus<0?'园区总览':'‹ 园区总览'}}</button>
      <button type="button" v-for="i in tabs" :key="i" :data-metric="i>=9?i:undefined" :data-park-link="i" :aria-pressed="focus===i" @click="select(i)">{{site?factoryLabels[i]:devices[i]![0]}}</button>
      <div class="more">
       <button type="button" v-if="site" data-reports @click="select(13)">碳足迹与报告</button>
       <button type="button" data-history :disabled="!!site&&(site.campus?!members.some(m=>m.streamPlan!=null):!site.plan)" @click="history">历史查询</button>
       <button type="button" v-if="!site" data-monitor @click="emit('monitor')">设备监测</button>
       <button type="button" v-if="!site" data-sample @click="emit('demo')">示例分析</button>
       <button type="button" data-configure-devices @click="configure">配置设备</button>
      </div>
    </nav>
    <AlarmCenter v-if="!site"/>
    <PointHistory :requested="requested" v-if="historyVisible" @close="historyVisible=false"/>
    <template v-if="site&&operating&&project">
     <div class="scopebar factory" data-project-scope><div><strong>{{site.name}}</strong><span>{{sampled?'示例数据':'仅本机'}}</span><span v-if="last">更新于 {{timeOf(last.at)}}</span></div></div>
     <OperationsBoard :key="project.id" :org="project" :site="site" :live="live" :now="clock" v-model:setup="setup" @configure="configure" @history="history"/>
    </template>
    <template v-else-if="site">
     <div class="scopebar factory" data-factory-scope>
      <div><strong v-if="site.campus || sites.length<=1 || (parkHost && !full)">{{site.park}}　/　{{site.name}}</strong>
       <select v-else aria-label="园区与工厂" v-model="siteId"><option v-for="s in sites" :key="s.plan" :value="s.plan">{{s.park}} / {{s.name}}</option></select>
       <span v-if="site.campus">{{sampled?'示例数据 · ':''}}{{members.length}} 个项目 · </span>
       <span v-else>{{sampled?'示例数据':site.cloudProject?'云端同步':'仅本机'}} · </span>
       <span>{{scope}} · {{site.labels.length}} 个计量点{{sourceLabel?" · "+sourceLabel:""}}</span>
      </div>
      <div><span v-if="last">{{stamp(last.at)}}　·　{{windowFrames.length}} 秒</span>
       <button type="button" v-for="n in [30,60,90]" :key="n" :data-time="n" :aria-pressed="seconds===n" @click="seconds=n">最近 {{cadence(n)}}</button></div>
     </div>
     <div class="campus-members" v-if="site.campus">
      <button type="button" v-for="(m,i) in members" :key="m.plan" @click="siteId=m.plan;campusId=null">
       {{i+1}} · {{m.name}}　{{m.labels.length}} 个计量点　›
      </button>
     </div>
     <EnterpriseResults v-if="targets.length" :key="targets.map(t=>t.org.id).join(',')+':'+meter" :targets="targets" :frames="windowFrames" :focus="focus" :meter="meter" :live="live"/>
     <p v-if="!last?.metering" class="campus-blank">{{site.campus?(members.length?'等待各项目同一时段的读数，暂不汇总。':'请在配置管理中选择园区项目。'):site.state==='unlinked'?'暂无已接入的计量点。':'正在等待读数…'}}</p>
     <ParkMeters v-if="last?.metering" :sample="last.metering" :focus="focus" :seconds="windowFrames.length" @pick="meter=$event" @open="select"/>
    </template>
    <template v-else>
    <div class="scopebar">
      <span>{{last?stamp(last.at):'暂无采样'}}　·　{{live?'已接收':'历史可读'}} {{received}} / {{expected}} 台　·　{{config.seconds}} 秒{{routed?'联合采样':'采样'}}</span>
      <div class="sector" aria-label="公用工程与碳管理">
       <button v-for="(name,j) in utilityNames" type="button" :key="name" :data-metric="j+9" :aria-pressed="focus===j+9" @click="select(j+9)">{{name}}</button>
      </div>
      <div><span>{{windowFrames.length}} 次读数 · {{duration}} 秒</span><button type="button" v-for="n in [30,90,180]" :key="n" :data-time="n" :aria-pressed="limit===n" @click="limit=n">最近 {{n}} 次</button></div>
    </div>

    <div v-if="routed" data-park-input class="origin">
     <span class="key">设备接入</span>
     <template v-if="focus<0">
      <b>{{pointCount}} / {{parkWidth}} 能源点</b><span v-if="outputStatus">{{outputStatus}}</span>
      <span>{{pointFeed.devices.filter(d=>d.parkSource&&d.protocol==='Modbus TCP').length}} 台 Modbus TCP</span>
      <span>{{pointFeed.devices.filter(d=>d.parkSource&&d.protocol==='MQTT').length}} 台 MQTT</span>

     </template>
     <template v-else-if="focus<9">
      <b>{{config.assets[focus]?.name}}</b><span>{{sourceFor(focus)?.protocol}}</span>
      <span v-for="j in [0,1]" :key="j">{{config.channels?.[focus*2+j]?.name||devices[focus]?.[j?3:2]}} <b>{{observation(focus,j,V(focus,j),devices[focus]?.[j?5:4]??'')}}</b></span>
     </template>
     <template v-else-if="focus<12">
      <b>{{sourceFor(focus)?.name??'未指定设备'}}</b><span>{{channel}}</span>
      <span v-for="(tag,j) in extra[focus-9]" :key="j">{{tag.name}} <b>{{observation(focus,j,tag.value,tag.unit)}}</b></span>
     </template>
     <span v-else>{{last?.process?.metered?'按接入点位统计 · '+meterStatus+' · '+outputStatus:'等待工艺计量数据'}}</span>
     <span class="rev">{{last?'更新于 '+timeOf(last.at):'等待更新'}}</span>
    </div>
    <ConfiguredFeeds v-else :kind="focus" @configure="full=false;emit('configure')"/>
    </template>
    <template v-if="!operating&&(!site||last?.metering)">
    <ParkOverview v-if="focus<0" :product-index="productIndex" v-model:map="map" v-model:expanded="expanded" :frames="windowFrames" :enabled="enabled" :live="live" :immersive="full" :alternate="config.assets.map(a=>!site&&a.alternate)" @open="select"/>
    <ParkSystems v-else-if="isSystem(focus)" :class="{immersive:full}" :key="focus" :id="focus" :name="hubName" :channel="channel"
      :enabled="enabled[focus]!" :frames="windowFrames" :alternate="alt" :live="live" @open="select"/>
    <MeterBoards v-else-if="isMeter(focus)" :class="{immersive:full}" :key="focus" :id="focus" :name="hubName" :channel="channel"
      :enabled="enabled[focus]!" :frames="windowFrames" :alternate="alt" :live="live" @open="select"/>
    <IndustryBoard v-else-if="focus>=9" v-model:product-index="productIndex" @settings="productionSettings" :key="focus" :id="focus" :frames="windowFrames" :target="config.target??defaultTarget"
      :enabled="!!site||config.processEnabled!==false" @open="select"/>

    </template>
  </div>
 </section>
</template>
<style scoped src="./parkBoard.css"></style>

<style scoped>
@container(max-width:1000px){.signal time{display:none}}
@container(max-width:590px){.mast .brand{display:flex}.brand>svg{display:none}}
.campus-members{display:flex;flex-wrap:wrap;gap:8px;margin:5px 0}
.campus-members button{font:inherit;font-size:13px;background:#123249;color:#a5e6fa;border:1px solid #215675;border-radius:6px;padding:6px 10px;cursor:pointer}
.campus-members button:hover{border-color:#62f4d5}.campus-blank{padding:32px;color:#b3d7e7;text-align:center}
.factory>div{min-width:0;max-width:100%}.factory select{max-width:100%}.factory strong{overflow-wrap:anywhere;font-size:1.1em;color:#e3f7ff;margin-right:15px}.factory select{background:#14314a;border:1px solid #32607b;color:#d5efff;padding:5px}.factory>div:first-child span{color:#80e1d2}
.origin{display:flex;align-items:center;gap:8px 19px;flex-wrap:wrap;padding:8px 14px;font-size:clamp(12px,.85cqw,16px);color:#b6cede;background:#0b223a;border:1px solid #224764;border-radius:8px}
.origin b{color:#f2faff}.origin .key{color:#6ff0d0;font-weight:600}.origin .rev{margin-left:auto}
</style>
