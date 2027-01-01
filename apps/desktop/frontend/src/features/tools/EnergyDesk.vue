<script setup lang="ts">
import {computed,inject,nextTick,onBeforeUnmount,onMounted,ref,shallowRef,toRef,watch} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import AlarmsPage from './AlarmsPage.vue'
import AllProjects from './AllProjects.vue'
import AnalysisPage from './AnalysisPage.vue'
import BigScreen from './BigScreen.vue'
import CareOverview from './CareOverview.vue'
import CarePage from './CarePage.vue'
import CollectSwitch from './CollectSwitch.vue'
import DailyPage from './DailyPage.vue'
import DevicesPage from './DevicesPage.vue'
import EnergyIcon from './EnergyIcon.vue'
import EnergyMenu from './EnergyMenu.vue'
import ExportPage from './ExportPage.vue'
import ForecastPage from './ForecastPage.vue'
import LoadPage from './LoadPage.vue'
import MeasuredPage from './MeasuredPage.vue'
import NewProject from './NewProject.vue'
import OperationsSetup from './OperationsSetup.vue'
import OverviewPage from './OverviewPage.vue'
import PowerLedger from './PowerLedger.vue'
import PointHistory from './PointHistory.vue'
import ProjectHistory from './ProjectHistory.vue'
import ProjectSettings from './ProjectSettings.vue'
import ProjectSetup from './ProjectSetup.vue'
import TwinManager from '../twins/TwinManager.vue'
import {combined,discover,listings,membersOf,parkOwner,saved,withSamples} from './campusDirectory'
import {held} from './energyDraft'
import {readingText} from './energyDisplay'
import {energyKey,stamp} from './energyLab'
import {owner} from './energyOwner'
import {useToday} from './energyDays'
import {companyOf,dayOf,type Company} from './energyScope'
import {boardOf,isScreen,keepPage,menuOf,pageName,pageOfType,type Facts,type Kind,type Level,type Page} from './energyMenu'
import {dayStart,learnSamples,type Attention,type OpsDevice} from './operations'
import {parkNavigationHost} from './parkNavigation'
import {afterPreview,aligned,joinPreview,keepLast} from './plantPark'
import {collecting,observeReceipt,status as reception,type Receiver,type Station} from './plantReceiver'
import {devicesOf,summary,targetOf,type Summary} from './projectState'
import type {DeviceTypeId} from '../../application/deviceTemplates'
import type {OrderKind} from '../../application/buildRecords'
import {hasSolar} from './solarOutlook'
import './energyDesk.css'
/** Energy management: all projects, a park or one project, each with its own columns in the sidebar. The only place that asks for readings. */
const lab=inject(energyKey)!,host=inject(parkNavigationHost,null),hosted=!!host,root=ref<HTMLElement>()

const receiver=shallowRef<Receiver>(),fault=ref(false),clock=ref(Date.now()/1000)
// A busy reader may answer without a packet. For a minute the last one stays on the page; it is never sent back or counted as a new reading.
const recent=new Map<string,NonNullable<Station['live']>>(),keyOf=(s:Station)=>[s.plan,s.streamPlan,...s.labels].join('|')
const bridged=(s:Station):Station=>{const old=s.live?undefined:recent.get(keyOf(s));return old&&clock.value-old.at<60&&collecting(receiver.value,s)?{...s,live:old}:s}
const raw=computed(()=>(receiver.value?.sites??[]).map(bridged).filter(s=>s.state!=='removed'&&s.streamPlan!=null).sort((a,b)=>Number(!!a.cloudProject)-Number(!!b.cloudProject)))
const directory=computed(()=>withSamples(saved.value,raw.value)),sites=computed(()=>listings(directory.value,raw.value))
const states=computed(()=>new Map<number,Summary>(sites.value.map(s=>[s.plan,summary(directory.value.companies.find(c=>c.id===s.enterprise)!,s,receiver.value,lab,clock.value,fault.value)])))
const everyone=computed<Company[]>(()=>sites.value.map(s=>companyOf(directory.value.companies.find(c=>c.id===s.enterprise)!,s,states.value.get(s.plan)!)))
let timer:ReturnType<typeof setInterval>|undefined,pending=false,disposed=false,turn=0
async function poll(){
 if(pending){clock.value=Date.now()/1000;return}
 pending=true
 const key=turn
 try{
  const result=await invoke<Receiver>('energy_collector_control',{op:'plant_status',arg:afterPreview(receiver.value)})
  if(!disposed&&key===turn){
   learnSamples(result?.sites??[])
   receiver.value=result?.sites?keepLast(receiver.value,joinPreview(receiver.value,observeReceipt(receiver.value,result,Date.now()/1000))):undefined
   for(const s of receiver.value?.sites??[])if(s.live)recent.set(keyOf(s),s.live)
   fault.value=false
   // A project that a reader found becomes one that can be named, put into a park and removed.
   const found=discover(saved.value,raw.value)
   if(found.companies.length>saved.value.companies.length)saved.value=found
  }
 }catch{if(key===turn)fault.value=true}
 finally{if(key===turn){clock.value=Date.now()/1000;pending=false}}
}
// An answer from before a switch was used no longer counts.
function recheck(){turn++;pending=false;void poll()}
onMounted(()=>{void poll();timer=setInterval(()=>void poll(),1000)})
onBeforeUnmount(()=>{disposed=true;clearInterval(timer)})

// Where one is: a level, what is chosen on it, its page and perhaps one device.
const parkId=ref<string|null>(null),companyId=ref<string|null>(null),page=ref<Page>('screen'),device=ref<string|null>(null)
const park=computed(()=>directory.value.parks.find(p=>p.id===parkId.value)),company=computed(()=>everyone.value.find(c=>c.id===companyId.value))
const level=computed<Level>(()=>company.value?'company':park.value?'park':'all')
/** Without readings from own projects the examples come first; both are never added up together. */
const choice=ref<'own'|'sample'>(),own=computed(()=>everyone.value.filter(c=>!c.org.sample)),samples=computed(()=>everyone.value.filter(c=>c.org.sample))
const which=computed(()=>!samples.value.length?'own':!own.value.length?'sample':choice.value??(own.value.some(c=>c.devices.length||c.site.live)?'own':'sample'))
const companies=computed<Company[]>(()=>company.value?[company.value]:park.value?membersOf(park.value,sites.value).flatMap(s=>everyone.value.find(c=>c.plan===s.plan)??[]):which.value==='own'?own.value:samples.value)
/** A stopped project, or one without devices, must not falsify a sum. Only when all are stopped, their last readings are added. */
const active=(c:Company)=>c.site.state==='unlinked'?c.devices.length>0:collecting(receiver.value,c.site)
const counted=computed(()=>{if(level.value==='company')return companies.value;const on=companies.value.filter(active);return on.length?on:companies.value.filter(c=>c.site.live)})
const missing=computed(()=>companies.value.filter(c=>!counted.value.includes(c)).map(c=>c.name+(c.site.state==='unlinked'?'（未接设备）':counted.value.some(active)?'（已停止）':'（还没有读数）')).join('、'))
const groups=computed(()=>level.value!=='all'?[]:directory.value.parks.flatMap(p=>{const list=companies.value.filter(c=>p.members.includes(c.id));return list.length?[{id:p.id,name:p.name,companies:list}]:[]}))
const name=computed(()=>company.value?.name??park.value?.name??(which.value==='sample'&&samples.value.length?'示例项目':'全部项目'))
function factsOf(list:Company[],at:Level,sample:boolean):Facts{
 const devices=list.flatMap(c=>c.devices),types=new Set(devices.map(d=>d.type))
 return {level:at,sample,load:list.some(c=>c.hasLoad&&(c.site.labels.length>0||!c.devices.length||c.devices.some(d=>d.type==='METER'))),kinds:(['pv','bat','ev'] as const).filter(k=>list.some(c=>c.kinds.includes(k))),
  more:[...types].filter(t=>!['PV','STORAGE','CHARGER','METER'].includes(t)),strings:devices.some(d=>d.type==='PV'&&d.parts?.length),clusters:devices.some(d=>d.type==='STORAGE'&&d.parts?.length),stream:list.some(c=>c.hasLoad&&c.site.streamPlan!=null),twins:at!=='all'&&!sample,solar:list.some(hasSolar)}
}
const facts=computed(()=>factsOf(companies.value,level.value,company.value?!!company.value.org.sample:!!park.value?.sample))
/** A page that what is shown does not have gives way to the big screen. */
const shown=computed<Page>(()=>page.value==='new'?'new':keepPage(page.value,facts.value)),board=computed(()=>isScreen(shown.value)?boardOf(shown.value,facts.value)??'mix':'mix')
const opened=computed(()=>company.value?.devices.find(d=>d.id===device.value))
const place=computed(()=>company.value?.id??park.value?.id??'')
const home=computed(()=>company.value?directory.value.parks.find(p=>p.members.includes(company.value!.id)):undefined)
const up=computed(()=>company.value?{name:home.value?.name??'全部项目',id:home.value?.id??null}:park.value?{name:'全部项目',id:null}:undefined)
const siblings=computed(()=>{
 if(park.value)return directory.value.parks.filter(p=>!!p.sample===!!park.value!.sample).map(p=>({id:p.id,name:p.name}))
 if(!company.value)return []
 const members=home.value?.members
 return everyone.value.filter(c=>members?members.includes(c.id):!!c.org.sample===!!company.value!.org.sample&&!directory.value.parks.some(p=>p.members.includes(c.id))).map(c=>({id:c.id,name:c.name}))
})
const entry=(c:Company)=>({...c.site,health:c.state.health}),parks=computed(()=>directory.value.parks.map(p=>({id:p.id,name:p.name,sample:p.sample,entries:everyone.value.filter(c=>p.members.includes(c.id)).map(entry)})))
const single=computed(()=>everyone.value.filter(c=>!directory.value.parks.some(p=>p.members.includes(c.id))).map(entry))
const alarms=computed(()=>companies.value.reduce((n,c)=>n+c.state.issues.length,0))

// Ways to go. A page with unsaved changes is left only after the question.
const form=ref<{dirty:boolean;save:()=>boolean|Promise<boolean>;cancel:()=>void}|null>(null),next=shallowRef<()=>void>(),leaving=ref<HTMLDialogElement|null>(null)
async function go(action:()=>void){
 if(!form.value?.dirty){action();if(root.value)root.value.scrollTop=0;return}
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
const open=(to:Page)=>go(()=>{page.value=to;device.value=null;order.value=undefined;compare.value='units'})
const toAll=(to:Page='screen')=>go(()=>{parkId.value=null;companyId.value=null;page.value=to;device.value=null})
const toPark=(id:string,to:Page='screen')=>go(()=>{parkId.value=id;companyId.value=null;page.value=to;device.value=null})
const toCompany=(id:string,to:Page='screen',item:string|null=null)=>go(()=>{companyId.value=id;parkId.value=null;page.value=to;device.value=item})
const planned=(plan:number)=>everyone.value.find(c=>c.plan===plan)!
/** From a sum to one project the kind of big screen stays, where that project has it. */
const enter=(plan:number,kind:Kind|null=null)=>{const c=planned(plan),to:Page=kind?`screen-${kind}`:'screen';return toCompany(c.id,keepPage(to,factsOf([c],'company',!!c.org.sample)))}
const toDevice=(plan:number,d:OpsDevice|Attention)=>toCompany(planned(plan).id,pageOfType(d.type),d.id)
const back=()=>up.value?.id?toPark(up.value.id):toAll()
const beside=(id:string)=>park.value?toPark(id,keepPage(page.value,facts.value)):toCompany(id,keepPage(page.value,facts.value))
/** An alarm becomes a work order: the form opens with the device and what is wrong. */
const order=ref<{kind:OrderKind;title:string}>()
const repair=(plan:number,a:Attention)=>go(()=>{companyId.value=planned(plan).id;parkId.value=null;device.value=null;order.value={kind:'REPAIR',title:a.device+'：'+a.text};page.value='orders'})
const compare=ref<'units'|'forecast'>('units')
const system=(focus:number)=>{const to=({1:'meter',2:'inverter',3:'cabinet',4:'charger',6:'water',10:'air',12:'process',13:'footprint'} as Record<number,Page>)[focus];if(to&&keepPage(to,facts.value)===to)void open(to)}
const pick=(what:'own'|'sample')=>go(()=>{choice.value=what;if(!isScreen(page.value))page.value='overview'})
async function created(kind:'project'|'park',id:string){
 if(kind==='park'){parkId.value=id;companyId.value=null;page.value='setup';return}
 await nextTick()
 companyId.value=id;parkId.value=null;page.value='devices'
}
// Without examples and projects there is nothing to look at but the list, where the first project is made.
watch(()=>receiver.value?.sample===false&&!sites.value.length,empty=>{if(empty&&page.value==='screen')page.value='sites'})
onMounted(()=>{
 // Unsaved devices or accounting from before energy management was left.
 const kept=held.value
 if(!kept||kept.owner!==owner.value)return
 const of=directory.value.parks.find(p=>parkOwner(p.id)===kept.id),stop=watch(sites,list=>{
  if(of)parkId.value=of.id
  else if(list.some(s=>s.enterprise===kept.id))companyId.value=kept.id
  else return
  void nextTick(()=>{stop();page.value=kept.part==='devices'?'devices':'accounting'})
 },{immediate:true})
})

// Today, or the day of the last reading once collecting was stopped.
const {days,reading}=useToday(toRef(()=>counted.value))
const stopped=computed(()=>counted.value.length>0&&!counted.value.some(active)||level.value==='company'&&!!company.value?.state.switchable&&!company.value.state.on)
const frozenAt=computed(()=>stopped.value?Math.max(0,...counted.value.map(c=>c.site.live?.at??0)):0)
const now=computed(()=>stopped.value?frozenAt.value||undefined:clock.value),word=computed(()=>stopped.value&&frozenAt.value&&dayStart(frozenAt.value)!==dayStart(clock.value)?'当日':'今日')
const day=computed(()=>dayOf(counted.value.map(c=>({company:c,day:days.value.get(c.plan)})))),kindOf=computed(()=>board.value==='mix'?null:board.value)
const shownDay=computed(()=>kindOf.value?dayOf(counted.value.filter(c=>c.kinds.includes(kindOf.value!)).map(c=>({company:c,day:days.value.get(c.plan)}))):day.value)
const rawDay=computed(()=>company.value?days.value.get(company.value.plan)??null:null)
const notice=computed(()=>{
 if(shown.value==='new'||!receiver.value||!stopped.value&&counted.value.some(c=>c.site.live||c.devices.some(d=>d.power!=null)))return ''
 if(stopped.value){
  if(!frozenAt.value)return '已停止采集，还没有保存过读数。开始采集后显示数据。'
  return counted.value.length>1?'已全部停止采集，合计用各项目最后一次的读数。':'已停止采集，数据停在 '+stamp(frozenAt.value)+' 的最后一次读数。'
 }
 if(!companies.value.length)return level.value==='park'?'园区里还没有项目，请在「园区设置 → 基本信息」里加入。':''
 return companies.value.every(c=>c.site.state==='unlinked'&&!c.devices.length)?'还没有接入设备，接入并开始采集后显示数据。':'正在等待读数…'
})
const bare=computed(()=>company.value&&!company.value.org.sample&&company.value.site.state==='unlinked'&&!company.value.devices.length)
// A project or park as one station with all its metering points, for the measured pages.
const listed=computed(()=>counted.value.filter(c=>c.hasLoad&&c.site.streamPlan!=null)),together=computed(()=>stopped.value?aligned(listed.value.map(c=>c.site)):listed.value.map(c=>c.site))
const station=computed<Station|undefined>(()=>park.value?combined({...park.value,members:listed.value.map(c=>c.id)},together.value,directory.value.parks.indexOf(park.value)):company.value?.site)
const targets=computed(()=>{let offset=0;return listed.value.map((c,i)=>{const t={org:c.org,offset,site:together.value[i] as Station};offset+=c.site.labels.length;return t})})
const measured=computed(()=>({footprint:13,process:12,water:6,air:10} as Partial<Record<Page,number>>)[shown.value])

/** Only projects that this computer receives readings for can be switched, and never all of them at once. */
const switches=computed(()=>level.value==='all'||!receiver.value?[]:companies.value.filter(c=>raw.value.some(v=>v.plan===c.plan)).map(c=>targetOf(c.site,receiver.value)))
const connection=computed(()=>{
 if(fault.value)return '连接中断'
 if(!receiver.value)return '等待更新'
 if(company.value)return company.value.site.state==='unlinked'?'待接入':reception(receiver.value,clock.value,company.value.site)
 return !counted.value.some(active)?'已停止接收':counted.value.every(c=>c.site.state==='unlinked'||reception(receiver.value!,clock.value,c.site)==='接收中')?'接收中':'等待更新'
})
const live=computed(()=>connection.value==='接收中'&&!stopped.value)
const signal=computed(()=>{const c=connection.value;return live.value?{label:'采集中',error:false}:{label:({'接收中':'等待读数','网络中断，正在重连':'重连中','正在重新连接':'重连中','数据源已暂停':'已暂停','已停止接收':'已停止','等待关联工厂':'待关联','暂时无法保存':'保存异常','等待已超时':'已超时'} as Record<string,string>)[c]??c,error:['暂时无法保存','读数异常','连接中断','等待已超时'].includes(c)}})
const time=computed(()=>new Date((now.value??clock.value)*1000).toLocaleString('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}))

// History by point opens over the page.
const requested=ref<{deviceIds?:string[];plans?:number[];plan?:number|undefined;sitePlan?:number|undefined;meter?:number|undefined}>({}),historyOpen=ref(false)
function history(){
 const c=company.value
 if(park.value)requested.value={plans:companies.value.flatMap(c=>c.site.streamPlan!=null?[c.site.streamPlan,c.plan]:[]),deviceIds:devicesOf(parkOwner(park.value.id)).map(d=>d.id)}
 else if(c?.site.streamPlan!=null)requested.value={plan:c.site.streamPlan,sitePlan:c.plan}
 else requested.value={deviceIds:c?devicesOf(c.id).map(d=>d.id):[]}
 historyOpen.value=true
}
/** From one device: its own points, or the metering point that a sample device belongs to. */
function deviceHistory(meter:number|undefined,id:string){
 const c=company.value
 requested.value=meter!=null&&c?.site.streamPlan!=null?{plan:c.site.streamPlan,sitePlan:c.plan,meter}:{deviceIds:[id]}
 historyOpen.value=true
}
watch(()=>[companyId.value,parkId.value].join(),()=>{historyOpen.value=false})
function process(){lab.configureProduction.value=true;if(company.value)void open('accounting');else lab.configureProduction.value=false}
const listType=computed<DeviceTypeId|null>(()=>({inverter:'PV',string:'PV',cabinet:'STORAGE',cluster:'STORAGE',charger:'CHARGER',meter:'METER'} as Partial<Record<Page,DeviceTypeId>>)[shown.value]??(shown.value.startsWith('more-')?shown.value.slice(5) as DeviceTypeId:null))
</script>
<template>
 <section ref="root" class="desk" tabindex="-1" aria-label="能碳管理" data-energy-desk :class="{fill:isScreen(shown)}">
  <Teleport v-if="host||!hosted" :to="host??undefined" :disabled="!hosted"><EnergyMenu :facts="facts" :page="shown" :name="name" :up="up" :alarms="alarms" :parks="parks" :single="single" :siblings="siblings" :current="place" :choice="level==='all'&&own.length&&samples.length?which:undefined"
   @page="open" @up="back" @park="toPark" @project="enter($event)" @sibling="beside" @choice="pick" @create="open('new')"/></Teleport>
  <header class="bar"><nav aria-label="当前位置"><button type="button" data-web-allow data-all-projects @click="toAll()">全部项目</button><template v-if="company&&home"><i>/</i><button type="button" data-web-allow @click="toPark(home.id)">{{home.name}}</button></template><template v-if="company||park"><i>/</i><button type="button" data-web-allow data-place @click="open('screen')">{{name}}</button></template>
    <i>/</i><button v-if="opened" type="button" data-web-allow @click="device=null">{{pageName(shown,facts)}}</button><b v-else aria-current="page">{{pageName(shown,facts)}}</b><template v-if="opened"><i>/</i><b aria-current="page">{{opened.name}}</b></template></nav>
   <div class="right"><CollectSwitch v-if="switches.length&&shown!=='new'" :key="place" :targets="switches" :park="park?.name" :label="park?`${companies.length} 个项目，${switches.filter(s=>s.on).length} 个在采集`:signal.label" :detail="connection" :live="live" :error="signal.error" @changed="recheck"/>
    <span v-else-if="level!=='all'&&shown!=='new'" role="status">{{signal.label}}</span><time>{{time}}</time><button type="button" class="bell" data-web-allow data-bell @click="open('alarm')"><EnergyIcon name="alarm"/>告警<b v-if="alarms">{{alarms}}</b></button></div></header>
  <p v-if="notice||missing&&level!=='all'" class="notice" role="status"><span v-if="notice" :data-frozen="stopped||undefined">{{notice}}</span><button v-if="bare" type="button" class="link" data-first-device @click="open('devices')">添加设备</button><span v-if="missing&&!notice" data-missing>合计不含：{{missing}}</span></p>
  <BigScreen v-if="isScreen(shown)&&receiver" :level="level" :place="place" :name="name" :board="board" :page="shown" :load="facts.load" :kinds="facts.kinds" :companies="companies" :counted="counted" :parks="directory.parks" :groups="groups" :day="shownDay" :now="now" :word="word" @page="open" @device="toDevice" @company="enter" @group="toPark($event,keepPage(shown,facts))" @place="toCompany($event,'setup')"/>
  <p v-else-if="isScreen(shown)" class="wait" role="status">{{fault?'没有连上采集服务，正在重试…':'正在读取…'}}</p>
  <div v-else class="page-body">
   <OverviewPage v-if="shown==='overview'" :level="level" :load="facts.load" :kinds="facts.kinds" :companies="companies" :counted="counted" :groups="groups" :day="day" :days="days" :reading="reading" :now="now" :word="word" @page="open" @device="toDevice" @company="toCompany(planned($event).id,'overview')" @group="toPark($event,'overview')"/>
   <AllProjects v-else-if="shown==='sites'" :sites="park?companies.map(c=>c.site):sites" :directory="directory" :receiver="receiver" :states="states" :park="!!park" @open="(plan,to)=>toCompany(planned(plan).id,to??'overview')" @park="toPark($event,'overview')" @create="open('new')" @changed="recheck"/>
   <NewProject v-else-if="shown==='new'" @done="created" @cancel="toAll()"/>
   <PowerLedger v-else-if="shown==='ledger'"/>
   <LoadPage v-else-if="shown==='load'&&company" :company="company" :day="day" :raw="rawDay" :now="now" :reading="reading" :word="word"/>
   <DevicesPage v-else-if="listType&&company" :company="company" :type="listType" :units="shown==='string'||shown==='cluster'" :opened="device" :raw="rawDay" :reading="reading" :word="word" :off="stopped" @open="device=$event" @history="deviceHistory" @configure="open('devices')"/>
   <AlarmsPage v-else-if="shown==='alarm'" ref="form" :key="place" :companies="companies" :one="level==='company'" :owner="company?.id??(park?parkOwner(park.id):null)" @device="toDevice" @repair="repair"/>
   <ForecastPage v-else-if="shown==='forecast'" :key="'forecast'+place" :companies="companies" :one="level==='company'" @analysis="go(()=>{compare='forecast';page='analysis'})" @plant="open('price')" @company="toCompany(planned($event).id,'forecast')"/>
   <AnalysisPage v-else-if="shown==='analysis'" :key="'analysis'+place" :companies="companies" :one="level==='company'" :start="compare" @device="device=$event;page='inverter'" @company="toCompany(planned($event).id,'analysis')" @export="open('export')"/>
   <CarePage v-else-if="(shown==='orders'||shown==='upkeep'||shown==='review')&&company" :key="shown+place" :company="company" :about="shown" :start="order" @started="order=undefined"/>
   <CareOverview v-else-if="shown==='care'" :companies="companies" @open="(plan,to)=>toCompany(planned(plan).id,to)"/>
   <ExportPage v-else-if="shown==='export'" :key="'export'+place" :companies="companies" :name="name" @points="history"/>
   <DailyPage v-else-if="shown==='income'||shown==='usage'||shown==='carbon'" :key="shown" :about="shown" :companies="companies" :load="facts.load" :kinds="facts.kinds" @prices="open('price')" @export="open('export')"/>
   <template v-else-if="shown==='price'&&company"><OperationsSetup v-if="!company.org.sample" :key="company.id" :org="company.org" stay/>
    <section v-else class="card" data-sample-prices><div class="hd"><h2>装机和电价</h2><small>示例，不能修改</small></div><dl class="rows"><div v-if="company.plant.pvKw"><dt>光伏装机</dt><dd>{{readingText(company.plant.pvKw)}} <em>kWp</em></dd></div><div v-if="company.plant.storageKw"><dt>储能功率</dt><dd>{{readingText(company.plant.storageKw)}} <em>kW</em></dd></div><div v-if="company.plant.storageKwh"><dt>储能容量</dt><dd>{{readingText(company.plant.storageKwh)}} <em>kWh</em></dd></div><div v-if="company.plant.guns"><dt>充电枪</dt><dd>{{company.plant.guns}} <em>把</em></dd></div>
     <div v-for="[k,label] in ([['buy','平均电价'],['peak','储能放电时的电价'],['valley','储能充电时的电价'],['service','充电服务费']] as const)" v-show="company.prices[k]" :key="k"><dt>{{label}}</dt><dd>{{readingText(company.prices[k])}} <em>元/kWh</em></dd></div></dl></section></template>
   <MeasuredPage v-else-if="measured&&station" :key="place+':'+measured" :site="station" :targets="targets" :focus="measured" :name="pageName(shown,facts)" :live="live" :clock="clock" :hold="!!receiver?.enabled&&clock<receiver.expires" @open="system" @settings="process"/>
   <ProjectSetup v-else-if="shown==='accounting'&&company" ref="form" :key="'accounting'+company.id" part="accounting" :org="company.org" :receiver="receiver" @updated="receiver=keepLast(receiver,$event)"/>
   <ProjectHistory v-else-if="shown==='history'&&company" :key="company.id" :sites="[company.site]" :orgs="directory.companies" @query="history" @export="open('export')" @changed="recheck"/>
   <ProjectSetup v-else-if="shown==='devices'" ref="form" :key="'devices'+place" part="devices" :org="company?.org" :park="company?undefined:park" :receiver="receiver" @updated="receiver=keepLast(receiver,$event)"/>
   <TwinManager v-else-if="shown==='twin'" ref="form" :key="'twin'+place" :project="place" :devices="{[place]:park?[]:company?.devices??[]}"/>
   <ProjectSettings v-else-if="shown==='setup'" :key="'setup'+place" :org="company?.org" :park="company?undefined:park" @removed="toAll('sites')"/>
  </div>
  <PointHistory v-if="historyOpen" :requested="requested" @close="historyOpen=false"/>
  <dialog v-if="next" ref="leaving" class="leave" role="alertdialog" aria-labelledby="leave-title" @cancel.prevent="decide('stay')" @keydown.esc.stop><h2 id="leave-title">有修改还没有保存</h2><div><button type="button" class="btn" data-stay @click="decide('stay')">继续编辑</button><button type="button" class="btn" data-drop @click="decide('drop')">放弃修改</button><button type="button" class="btn main" data-keep @click="decide('save')">保存并离开</button></div></dialog>
 </section>
</template>
<style scoped>
.desk{--g:14px;--muted:#5a6b7f;--ink:#16263a;--edge:#dbe5ee;container-type:inline-size;width:100%;height:100%;min-width:0;overflow:auto;outline:none;display:flex;flex-direction:column;border-radius:12px;background:#f0f3f7;color:#16263a;color-scheme:light;font:14px/1.5 "Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif;font-variant-numeric:tabular-nums}
.bar{flex:none;position:sticky;top:0;z-index:6;min-height:54px;display:flex;align-items:center;gap:6px 16px;flex-wrap:wrap;padding:6px 20px;background:#fff;border-bottom:1px solid #e2e8ef}.bar nav{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;color:#5a6b7f}.bar i{font-style:normal;color:#9db0c3}.bar nav b{color:#16263a;font-weight:600}
.bar button{font:inherit;color:inherit;border:0;background:none;padding:4px 0;cursor:pointer}.bar nav button:hover{color:#0d64b8}.bar button:focus-visible{outline:2px solid #0d64b8;outline-offset:2px}
.right{margin-left:auto;display:flex;align-items:center;gap:16px;color:#5a6b7f;white-space:nowrap}.bar .bell{display:flex;align-items:center;gap:6px;color:#16263a}.bell b{background:#d23c3c;color:#fff;border-radius:9px;font-size:12px;font-weight:500;line-height:18px;min-width:18px;text-align:center;padding:0 5px}
.notice{flex:none;margin:0;padding:8px 20px;background:#fff6e5;color:#745501;font-size:13px;display:flex;gap:12px}.page-body{padding:16px 20px 28px}.screen{flex:1 0 auto;height:auto}.wait{margin:auto;color:#5a6b7f}
.leave{padding:22px 26px;border:1px solid #c9d8e6;border-radius:12px;background:#fff;color:#16263a}.leave::backdrop{background:#102a4358}.leave h2{margin:0;font-size:16px}.leave div{display:flex;gap:10px;margin-top:20px}
@container(max-width:760px){time{display:none}.page-body{padding:12px}}
</style>
