<script setup lang="ts">
import {invoke} from "@tauri-apps/api/core";
import { productName } from '../../application/desktopBrand';
import {collecting,observeReceipt,status as reception,type Receiver} from "./plantReceiver";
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
import AllProjects from './AllProjects.vue'
import NewProject from './NewProject.vue'
import ProjectAlarms from './ProjectAlarms.vue'
import ProjectHistory from './ProjectHistory.vue'
import ProjectSettings from './ProjectSettings.vue'
import ProjectSetup from './ProjectSetup.vue'
import {held} from './energyDraft'
import {owner} from './energyOwner'
import {devicesOf,summary,targetOf,type Summary} from './projectState'
import CollectSwitch from './CollectSwitch.vue'
import ModeMenu from './ModeMenu.vue'
import {hasLoad,learnSamples} from './operations'
import {discover,changeProject,parkOwner,modeOf,withSamples,type Mode, listings, saved, membersOf, combined} from './campusDirectory'
import type {Station} from './plantReceiver'
import {parkNavigationHost} from './parkNavigation'
const parkHost=inject(parkNavigationHost,null)
import {aligned,blankFrame,keepLast,plantFrames,plantTabs,afterPreview,joinPreview} from './plantPark'
import {duration as cadence} from './plantStream'
const requested=ref<{deviceIds?:string[];plans?:number[];plan?:number|undefined;sitePlan?:number|undefined;meter?:number|undefined}>({})
function openFactoryHistory(plan?:number,meter?:number){requested.value={plan,sitePlan:site.value?.plan,meter};historyVisible.value=true}
const historyVisible=ref(false);
const emit=defineEmits<{monitor:[];demo:[];configure:[]}>();
const lab=inject(energyKey)!
const {routed,pointFeed,sourceFor,boardConfig:config,latest,current,active,boardFrames:frames,issue,warning,configureProduct,configureProduction}=lab;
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
const everyone=computed(()=>campus.value?membersOf(campus.value,sites.value):[])
// A stopped project, or one without devices, must not hold up or falsify the sum of the others.
// Only when all of them are stopped, the sum stays at their last readings.
const running=computed(()=>everyone.value.filter(s=>s.state!=='unlinked'&&collecting(receiver.value,s)))
const resting=computed(()=>running.value.length?[]:everyone.value.filter(s=>s.live))
const members=computed(()=>resting.value.length?aligned(resting.value):running.value)
const missing=computed(()=>everyone.value.filter(s=>!members.value.some(m=>m.plan===s.plan)).map(s=>s.name+(s.state==='unlinked'?'（未接设备）':running.value.length?'（已停止）':'（还没有读数）')).join('、'))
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
const modeProblem=ref('')
function setMode(mode:Mode){
 if(!project.value||modeOf(project.value)===mode)return
 modeProblem.value=changeProject(project.value,{mode})?'':'没有保存成功，请重试。'
 if(!modeProblem.value&&(page.value==='report'||page.value==='view'))void select(-1)
}
const alarmCount=computed(()=>present.value.reduce((n,s)=>n+states.value.get(s.plan)!.issues.length,0))
const owners=computed(()=>targets.value.flatMap(x=>x.site.labels.map(()=>x.org)))
const site=computed<Station|undefined>(()=>{
 if(local.value)return undefined
 if(campus.value)return combined({...campus.value,members:members.value.map(m=>m.enterprise)},members.value,directory.value.parks.indexOf(campus.value))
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
 if(!running.value.length)return switches.value.length?'已停止接收':'待接入'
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
   learnSamples(result?.sites??[])
   receiver.value=result?.sites?keepLast(receiver.value,joinPreview(receiver.value,observeReceipt(receiver.value,result,Date.now()/1000))):undefined
   fault.value=false
   // A project that a reader found becomes one that can be named, put into a park and removed.
   const found=discover(saved.value,raw.value)
   if(found.companies.length>saved.value.companies.length)saved.value=found
  }
 }catch{if(key===turn)fault.value=true}
 finally{if(key===turn){clock.value=Date.now()/1000;pending=false}}
}
// An answer from before the switch was used no longer counts.
function recheck(){turn++;pending=false;void poll()}
/** Only projects that this computer receives readings for can be switched. */
const switches=computed(()=>receiver.value?(campus.value?everyone.value:sites.value.filter(s=>s.plan===site.value?.plan)).filter(s=>raw.value.some(v=>v.plan===s.plan)).map(s=>targetOf(s,receiver.value)):[])
const states=computed(()=>new Map<number,Summary>(sites.value.map(s=>[s.plan,summary(directory.value.companies.find(c=>c.id===s.enterprise)!,s,receiver.value,lab,clock.value,fault.value)])))
const menu=computed(()=>sites.value.map(s=>({...s,health:states.value.get(s.plan)!.health})))

// The pages of the chosen project or park. Everything about it stays inside it.
type Page='view'|'devices'|'alarms'|'history'|'report'|'setup'|'all'|'new'
const page=ref<Page>('view')
const pages=computed<[Page,string][]>(()=>[['view','总览'],['devices','设备与接口'],['alarms','告警'],['history','历史'],['report',operating.value?'收益':'碳核算与报告'],['setup',campus.value?'园区设置':'项目设置']])
const outside=computed(()=>page.value==='all'||page.value==='new')
const viewing=computed(()=>!outside.value&&(!site.value||page.value==='view'||page.value==='report'&&!operating.value))
const inside=computed(()=>!!site.value&&!outside.value)
// Without samples and projects there is nothing to look at but the list, where the first project is made.
watch(()=>!local.value&&receiver.value?.sample===false&&!sites.value.length,empty=>{if(empty&&page.value==='view')page.value='all'})
/** Projects on the present page: the members of the park, or the one project. */
const present=computed(()=>campus.value?everyone.value:sites.value.filter(s=>s.plan===site.value?.plan))
const form=ref<InstanceType<typeof ProjectSetup>|InstanceType<typeof ProjectAlarms>|null>(null)
const next=shallowRef<()=>void>(),leaving=ref<HTMLDialogElement|null>(null)
/** Leaves a page with unsaved changes only after the question. */
async function go(action:()=>void){
 if(!form.value?.dirty){action();return}
 next.value=action
 await nextTick();leaving.value?.showModal?.()
}
async function decide(what:'stay'|'drop'|'save'){
 const action=next.value
 leaving.value?.close?.();next.value=undefined
 if(what==='stay'||!action||!form.value)return
 if(what==='drop')form.value.cancel()
 else if(!await form.value.save())return
 action()
}
const open=(to:Page)=>go(()=>{if(to==='view'||to==='report')void select(to==='report'&&!operating.value?13:-1);page.value=to;top()})
const choose=(plan:number,to:Page='view')=>go(()=>{campusId.value=null;siteId.value=plan;focus.value=-1;page.value=to;top()})
const enter=(id:string)=>go(()=>{campusId.value=id;focus.value=-1;page.value='view';top()})
const home=()=>go(()=>{full.value=false;page.value='all';top()})
function top(){if(root.value)root.value.scrollTop=0}
async function created(kind:'project'|'park',id:string){
 if(kind==='park'){campusId.value=id;page.value='view';return}
 campusId.value=null
 await nextTick()
 const plan=sites.value.find(s=>s.enterprise===id)?.plan
 if(plan!=null){siteId.value=plan;await nextTick();page.value='devices'}
}
onMounted(()=>{void poll();timer=setInterval(()=>void poll(),1000)})
onBeforeUnmount(()=>{disposed=true;clearInterval(timer)})
const create=()=>go(()=>{page.value='new';full.value=false;top()})
function configure(){
 full.value=false
 if(site.value)void open('devices')
 else emit('configure')
}
onMounted(()=>{
 // Unsaved devices or accounting from before the page was left.
 const kept=held.value
 if(!kept||kept.owner!==owner.value)return
 const park=directory.value.parks.find(p=>parkOwner(p.id)===kept.id),stop=watch(sites,list=>{
  const plan=list.find(s=>s.enterprise===kept.id)?.plan
  if(park)campusId.value=park.id
  else if(plan!=null)siteId.value=plan
  else return
  void nextTick(()=>{stop();page.value=kept.part==='devices'?'devices':'setup'})
 },{immediate:true})
})
function history(){
 if(site.value?.campus){
  const plans=everyone.value.flatMap(s=>s.streamPlan!=null?[s.streamPlan,s.plan]:[])
  if(plans.length){requested.value={plans,deviceIds:devicesOf(parkOwner(campusId.value!)).map(d=>d.id)};historyVisible.value=true}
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
/** From one device: its own points, or the metering point that a sample device belongs to. */
function deviceHistory(meter:number|undefined,device:string){
 if(meter!=null&&site.value?.streamPlan!=null)openFactoryHistory(site.value.streamPlan,meter)
 else{requested.value={deviceIds:[device]};historyVisible.value=true}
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
 configureProduction.value=true
 if(site.value)void open('setup');else emit("configure")}
const full=ref(false), focus=ref(-1), limit=ref(30),root=ref<HTMLElement>();
const map=ref(false),expanded=ref(false);
const tabs=computed(()=>site.value?plantTabs:[0,2,3,4,5,1,6,7,8])
const factoryLabels=['配电房','电表','光伏发电','储能','充电桩','','用水','','','','压缩空气','','工艺用碳','碳管理']
watch(()=>[site.value?.plan,site.value?.streamPlan,site.value?.labels.join('|')].join(':'),()=>{
 meter.value=-1;focus.value=-1;historyVisible.value=false;modeProblem.value='';requested.value={};expanded.value=false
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
/** The time of the last reading while nothing here is collected. */
const frozen=computed(()=>inside.value&&switches.value.length&&!switches.value.some(s=>s.on)?last.value?.at??0:undefined)
// Without readings the page keeps its layout. The values in it stay empty.
const pageFrames=computed(()=>site.value&&!last.value?[blankFrame(site.value,meter.value,Math.floor(clock.value))]:windowFrames.value)
const notice=computed(()=>{
 if(!site.value)return ''
 if(frozen.value!==undefined){
  if(!last.value)return '已停止采集，还没有保存过读数。开始采集后显示数据。'
  if(resting.value.length>1)return '已全部停止采集，合计用各项目最后一次的读数：'+resting.value.map(s=>s.name+' '+stamp(s.live!.at)).join('、')
  return '已停止采集，数据停在 '+stamp(resting.value[0]?.live?.at??last.value.at)+' 的最后一次读数。'
 }
 if(last.value)return ''
 if(campus.value)return members.value.length?'等待各项目同一时段的读数，暂不汇总。':everyone.value.length?'成员项目还没有读数，暂无合计。':'园区里还没有项目，请在「园区设置」里加入。'
 return site.value.state==='unlinked'?'还没有接入设备，接入并开始采集后显示数据。':'正在等待读数…'
})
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
 if(site.value)page.value=i===13?'report':'view'
 await nextTick();
 if(root.value){root.value.scrollTop=0;root.value.focus({preventScroll:true});}
}
function toggle(){
 full.value=!full.value;
 if(viewing.value)void select(focus.value);
}
</script>

<template>
 <section data-park data-energy-overview ref="root" tabindex="-1" aria-label="园区能碳管理" class="park" :class="{wide:full}" @keydown.esc="full=false">
  <Teleport v-if="parkHost" :to="parkHost">
    <ParkNavigation :sites="menu" :campuses="directory.parks" :campus="campusId" :all="page==='all'||page==='new'" :current="site?.plan" :local-name="localName" @all="home" @switch="enter" @select="choose($event)" @create="create"/>
  </Teleport>
  <div class="board" :style="{'--accent':palette[focus]||'#0b9390'}">
    <header class="mast">
     <div class="brand"><svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true"><path d="M18 2L33 10V26L18 34L3 26V10Z" stroke="#118fa7" fill="#e4edf6" stroke-width="2"/><path d="M20 4L9 21H17L15 32L28 14H19Z" fill="#00967e"/></svg>
       <div v-if="!site&&!outside"><b>{{ productName() }}</b><small>园区 01</small></div>
       <h1 v-else class="own" data-project-name>{{page==='all'?'全部项目':page==='new'?'新建':site!.name}}<small v-if="inside">{{sampled?'示例':campus?everyone.length+' 个项目':site!.cloudProject?'云端同步':'仅本机'}}</small></h1>
       <ModeMenu v-if="project&&inside&&hasLoad(project)" :key="project.id" :mode="modeOf(project)" @pick="setMode"/></div>
     <h1 v-if="viewing&&(!site||full)">{{operating?'新能源运维中心':focus<0?'园区能碳管理中心':(site?factoryLabels[focus]:titles[focus])+'运行大屏'}}</h1>
     <div class="signal"><CollectSwitch v-if="inside&&switches.length" :key="site!.plan" :targets="switches" :park="campus?.name" :label="campus?`${everyone.length} 个项目，${switches.filter(s=>s.on).length} 个在采集`:signal.label" :detail="signal.detail" :live="live" :error="signal.error" @changed="recheck"/>
       <span v-else-if="!outside" role="status" :class="{ok:live,error:signal.error}" :title="signal.detail"><i aria-hidden="true"/>{{signal.label}}</span>
       <time v-if="viewing">{{last?timeOf(last.at):'--:--:--'}}</time><button v-if="viewing" type="button" class="expand" @click="toggle">{{full?'退出全屏':'全屏展示'}}</button>
     </div>
    </header>
    <p v-if="modeProblem" role="alert">{{modeProblem}}</p>
    <nav v-if="inside" class="pages" :aria-label="campus?'园区页面':'项目页面'">
     <button v-for="[id,name] in pages" :key="id" type="button" :data-page="id" :aria-current="page===id?'page':undefined" @click="open(id)">{{name}}<b v-if="id==='alarms'&&alarmCount">{{alarmCount}}</b></button>
    </nav>
    <dialog v-if="next" ref="leaving" class="leave" role="alertdialog" aria-labelledby="leave-title" @cancel.prevent="decide('stay')" @keydown.esc.stop>
     <h2 id="leave-title">有修改还没有保存</h2><div><button type="button" data-stay @click="decide('stay')">继续编辑</button><button type="button" data-drop @click="decide('drop')">放弃修改</button><button type="button" class="go" data-keep @click="decide('save')">保存并离开</button></div></dialog>
    <nav v-if="!operating&&viewing&&(!site||page==='view')" class="systems" aria-label="园区分系统">
      <button type="button" data-back-park :aria-pressed="focus<0" @click="select(-1)">{{focus<0?'园区总览':'‹ 园区总览'}}</button>
      <button type="button" v-for="i in tabs.filter(i=>!site||i!==13)" :key="i" :data-metric="i>=9?i:undefined" :data-park-link="i" :aria-pressed="focus===i" @click="select(i)">{{site?factoryLabels[i]:devices[i]![0]}}</button>
      <div v-if="!site" class="more">
       <button type="button" data-history @click="history">历史查询</button>
       <button type="button" data-monitor @click="emit('monitor')">设备监测</button>
       <button type="button" data-sample @click="emit('demo')">示例分析</button>
       <button type="button" data-configure-devices @click="configure">配置设备</button>
      </div>
    </nav>
    <AlarmCenter v-if="!site&&!outside"/>
    <PointHistory :requested="requested" v-if="historyVisible" @close="historyVisible=false"/>
    <AllProjects v-if="page==='all'" :sites="sites" :directory="directory" :receiver="receiver" :states="states" @open="(plan,to)=>choose(plan,to??'view')" @park="enter" @create="create" @changed="recheck"/>
    <NewProject v-else-if="page==='new'" @done="created" @cancel="home"/>
    <ProjectSetup v-else-if="site&&page==='devices'&&(project||campus)" ref="form" :key="'devices'+(project??campus)!.id" part="devices" :org="project" :park="campus" :receiver="receiver" @updated="receiver=keepLast(receiver,$event)"/>
    <ProjectAlarms v-else-if="site&&page==='alarms'" ref="form" :key="'alarms'+site.plan" :members="present" :states="states" :park="!!campus" :owner="campus?parkOwner(campus.id):project?.id??''" @open="choose($event,'alarms')"/>
    <ProjectHistory v-else-if="site&&(page==='history'||page==='report'&&operating)" :key="page+site.plan" :sites="present" :orgs="directory.companies" :revenue="page==='report'" @query="history" @changed="recheck" @prices="open('setup')"/>
    <ProjectSettings v-else-if="site&&page==='setup'" :key="'setup'+(project??campus)?.id" :org="project" :park="campus" :operating="operating" @removed="home">
     <ProjectSetup v-if="project&&!operating" ref="form" part="accounting" :org="project" :receiver="receiver" @updated="receiver=keepLast(receiver,$event)"/></ProjectSettings>
    <template v-else-if="site&&operating&&project">
     <p v-if="frozen!==undefined" class="campus-blank" role="status" data-frozen>{{notice}}</p>
     <OperationsBoard :key="project.id" :org="project" :site="site" :live="live" :now="frozen||clock" :frozen="frozen||undefined" @configure="open('devices')" @setup="open('setup')" @history="deviceHistory"/>
    </template>
    <template v-else-if="site">
     <div class="scopebar factory" data-factory-scope>
      <div><select v-if="!site.campus&&sites.length>1&&(!parkHost||full)" aria-label="园区与工厂" v-model="siteId"><option v-for="s in sites" :key="s.plan" :value="s.plan">{{s.park}} / {{s.name}}</option></select>
       <span v-if="missing" class="missing" data-missing>合计不含：{{missing}}</span>
       <span>{{scope}} · {{site.labels.length}} 个计量点{{sourceLabel?" · "+sourceLabel:""}}</span>
      </div>
      <div><span v-if="last">{{stamp(last.at)}}　·　{{windowFrames.length}} 秒</span>
       <button type="button" v-for="n in [30,60,90]" :key="n" :data-time="n" :aria-pressed="seconds===n" @click="seconds=n">最近 {{cadence(n)}}</button></div>
     </div>
     <section v-if="campus&&focus<0" class="campus-members" aria-label="成员项目" data-members>
      <div v-for="m in everyone" :key="m.plan"><button type="button" class="name" data-web-allow @click="choose(m.plan)">{{m.name}}　›</button><span>{{m.labels.length}} 个计量点</span>
       <span><i :class="states.get(m.plan)!.health" aria-hidden="true"/>{{states.get(m.plan)!.state}}</span>
       <button v-if="states.get(m.plan)!.issues.length" type="button" class="name" @click="choose(m.plan,'alarms')">{{states.get(m.plan)!.issues.length}} 项需要处理</button><span v-else/>
       <CollectSwitch v-if="states.get(m.plan)!.switchable" compact :targets="[targetOf(m,receiver)]" @changed="recheck"/><span v-else/></div>
     </section>
     <EnterpriseResults v-if="targets.length" :key="targets.map(t=>t.org.id).join(',')+':'+meter" :targets="targets" :frames="windowFrames" :focus="focus" :meter="meter" :live="live"/>
     <p v-if="notice" class="campus-blank" role="status" :data-frozen="frozen!==undefined||undefined">{{notice}}<button v-if="!site.campus&&site.state==='unlinked'&&project" type="button" data-first-device @click="open('devices')">添加设备</button></p>
     <ParkMeters v-if="pageFrames.at(-1)?.metering" :sample="pageFrames.at(-1)!.metering!" :focus="focus" :seconds="windowFrames.length" @pick="meter=$event" @open="select"/>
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
    <template v-if="!operating&&viewing">
    <ParkOverview v-if="focus<0" :product-index="productIndex" v-model:map="map" v-model:expanded="expanded" :frames="pageFrames" :enabled="enabled" :live="live" :immersive="full" :alternate="config.assets.map(a=>!site&&a.alternate)" @open="select"/>
    <ParkSystems v-else-if="isSystem(focus)" :class="{immersive:full}" :key="focus" :id="focus" :name="hubName" :channel="channel"
      :enabled="enabled[focus]!" :frames="pageFrames" :alternate="alt" :live="live" @open="select"/>
    <MeterBoards v-else-if="isMeter(focus)" :class="{immersive:full}" :key="focus" :id="focus" :name="hubName" :channel="channel"
      :enabled="enabled[focus]!" :frames="pageFrames" :alternate="alt" :live="live" @open="select"/>
    <IndustryBoard v-else-if="focus>=9" v-model:product-index="productIndex" @settings="productionSettings" :key="focus" :id="focus" :frames="pageFrames" :target="config.target??defaultTarget"
      :enabled="!!site||config.processEnabled!==false" @open="select"/>

    </template>
  </div>
 </section>
</template>
<style scoped src="./parkBoard.css"></style>

<style scoped>
@container(max-width:1000px){.signal time{display:none}}
@container(max-width:590px){.mast .brand{display:flex}.brand>svg{display:none}}
.campus-members{background:#ffffff;border:1px solid #dbe5ee;border-radius:9px;padding:4px 16px}
.campus-members>div{display:grid;grid-template-columns:minmax(0,2fr) 1fr 1.2fr 1.2fr auto;gap:12px;align-items:center;padding:9px 0;border-top:1px solid #dbe5ee}.campus-members>div:first-child{border-top:0}
.board .campus-members .name{color:#102a43;font-weight:600;justify-self:start}.campus-members i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:.6em;background:#6d8698}
.campus-members i.on{background:#2fbf7f}.campus-members i.warn{background:#fab219}
.brand .own{position:static;transform:none;font-size:clamp(18px,1.6cqw,32px);letter-spacing:.03em;display:flex;align-items:baseline;gap:.6em}.brand .own:before,.brand .own:after{display:none}.brand .own small{font-size:.6em;font-weight:400;letter-spacing:0;text-shadow:none}
.pages{display:flex;flex-wrap:wrap;gap:.2em 1.4em;border-bottom:1px solid #dbe5ee}
.board .pages button{padding:.6em .2em;color:#566f86;border-radius:0;border-bottom:2px solid transparent;font-size:1.06em}.board .pages button:hover{background:none;color:#102a43}
.board .pages [aria-current]{color:#102a43;font-weight:600;border-color:#3072c2}.pages b{margin-left:.5em;padding:.05em .55em;border-radius:1em;background:#8d4a1e;font-size:.8em;color:#fff}
.missing.missing{color:#755500!important}.board .campus-blank button{margin-left:1em;padding:.45em 1em;border:1px solid #b9cadb;background:#0d64b8;color:#fff}
.leave{padding:1.4em 1.6em;border:1px solid #2f5f82;border-radius:12px;background:#f3f6fa;color:#102a43}.leave::backdrop{background:#102a4358}.leave div{display:flex;gap:.8em;margin-top:1.4em}
.board .leave button{border:1px solid #b9cadb;border-radius:6px;padding:.5em 1.1em}.board .leave .go{background:#0d64b8;color:#fff}
@container(max-width:760px){.campus-members>div{grid-template-columns:1fr auto}.campus-members>div>:last-child{justify-self:start}}
.board p.campus-blank{margin:0;padding:.7em 1em;font-size:1em;color:#755500;background:#f3f6fa;border:1px solid #d5c29e;border-radius:8px;overflow-wrap:anywhere}
.factory>div{min-width:0;max-width:100%}.factory select{max-width:100%}.factory strong{overflow-wrap:anywhere;font-size:1.1em;color:#102a43;margin-right:15px}.factory select{background:#f3f6fa;border:1px solid #b9cadb;color:#102a43;padding:5px}.factory>div:first-child span{color:#0d7368}
.origin{display:flex;align-items:center;gap:8px 19px;flex-wrap:wrap;padding:8px 14px;font-size:clamp(12px,.85cqw,16px);color:#566f86;background:#ffffff;border:1px solid #dbe5ee;border-radius:8px}
.origin b{color:#102a43}.origin .key{color:#007460;font-weight:600}.origin .rev{margin-left:auto}
</style>
