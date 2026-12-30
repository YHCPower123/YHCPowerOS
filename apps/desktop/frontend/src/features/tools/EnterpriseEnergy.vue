<script setup lang="ts">
import {computed,inject,onBeforeUnmount,ref,watch} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import DeviceAccess from './DeviceAccess.vue'
import PointHistory from './PointHistory.vue'
import {type Enterprise,factoryId} from './campusDirectory'
import {type Receiver,type Station,status,observeReceipt} from './plantReceiver'
import {type Config,energyKey} from './energyLab'
import {type Book} from './deviceAccess'
import {carbonCatalogKey,resolveFactor,gridSource,factorMonth,resolveLifePower,lifeScope} from './enterpriseCarbon'
import {duration} from './plantStream'
import {readingText} from './energyDisplay'
import {carriers,hasKind,candidates,localPoints,readings,type Carrier,type Accounting} from './enterpriseSettings'
import {activeReading} from './enterpriseSettings'
import {readBook} from './deviceAccess'
const props=defineProps<{company:Enterprise;receiver?:Receiver|undefined;locked:boolean;part:'devices'|'accounting'}>()
const book=defineModel<Book>({required:true})
const config=defineModel<Config>('config',{required:true})
const lab=inject(energyKey)!
const carrier=ref<Carrier|'all'>(props.part==='accounting'?'carbon':'all'),chosen=ref(''),points=ref(false),history=ref(false)
const siteFor=(r?:Receiver)=>r?.sites?.find(s=>s.state!=='removed'&&factoryId(s)===props.company.source)
const site=computed(()=>siteFor(props.receiver))
const owned=computed(()=>localPoints(book.value,props.company.id))
const list=computed(()=>owned.value.filter(d=>carrier.value==='all'||hasKind(carrier.value,d.kind)))
const rows=computed(()=>{const c=carrier.value;return c==='all'?carriers.flatMap(v=>v.id==='carbon'?[]:readings(site.value,v.id)):readings(site.value,c)})
/** Every interface with the devices behind it; the ones connected directly come last. */
const interfaces=computed(()=>[...(book.value.gateways??[]).filter(g=>g.enterpriseId===props.company.id).map(g=>({id:g.id,name:g.name,note:g.protocol==='MQTT'?'消息上报':'网线直连',devices:owned.value.filter(d=>d.gatewayId===g.id)})),
 {id:'',name:'直接接入',note:'设备自己连到网络',devices:owned.value.filter(d=>!d.gatewayId)}].filter(g=>g.id||g.devices.length))
function lastOf(d:Book['devices'][number]){const on=d.points.filter(p=>p.enabled);if(!on.length)return '还没填读数地址';const at=Math.max(0,...on.map(p=>latestPoint(d.id,p.id)?.at??0));return at?'最近读数 '+time(at):'等待读数'}
function edit(id:string){carrier.value='all';chosen.value=id;points.value=false}
const query=computed(()=>({deviceIds:owned.value.map(d=>d.id),plans:[site.value?.streamPlan,site.value?.plan].filter((v):v is number=>v!=null&&v<0)}))
const notice=ref(''),busy=ref(false)
let revision=0
watch(carrier,()=>{points.value=false;chosen.value='';notice.value='';busy.value=false;revision++},{flush:'sync'})
watch(chosen,()=>{notice.value=''})
onBeforeUnmount(()=>{revision++})
function statusOf(r?:Receiver,s?:Station){
 return r&&s?status(r,Date.now()/1000,s):'未连接'
}
function time(n?:number){return n?new Date(n*1000).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'暂无读数'}
const emit=defineEmits<{updated:[r:Receiver]}>()
async function check(){
 if(busy.value)return
 const key=++revision
 busy.value=true;notice.value=''
 try{
  const r=await invoke<Receiver>('energy_collector_control',{op:'plant_status',arg:{dashboard:true,readOnly:true}})
  if(revision!==key)return
  const next=observeReceipt(props.receiver,r,Date.now()/1000),s=siteFor(next)
  if(!s){notice.value='未找到该项目的接口';return}
  emit('updated',next)
  const state=statusOf(next,s)
  notice.value=state==='接收中'?'连接正常 · '+time(s.live?.at??s.frames.at(-1)?.at):state
 }catch{if(revision===key)notice.value='连接测试未完成，保留上次读数。'}
 finally{if(revision===key)busy.value=false}
}
const accounting=computed<Accounting>(()=>props.company.accounting??{basis:'electricity',factor:0,link:site.value?.streamPlan?'meter:all':''})
const catalog=inject(carbonCatalogKey,null)
const regions=ref<readonly {id:string;label:string}[]>([]),region=ref(''),catalogMessage=ref(''),fetching=ref(false)
const currentFactor=computed(()=>resolveFactor(props.company,site.value?.live?.at??Date.now()/1000))
let turn=0
watch([()=>props.company.id,carrier,()=>catalog?.value],()=>{
 turn++;regions.value=[];fetching.value=false;catalogMessage.value='';region.value=gridSource(props.company)?.catalog?.region??''
})
onBeforeUnmount(()=>turn++)
async function loadCatalog(){
 const api=catalog?.value,owner=props.company,key=++turn
 if(!api||fetching.value||props.locked)return
 fetching.value=true;catalogMessage.value=''
 try{
  if(!regions.value.length){
   const list=await api.regions()
   if(key!==turn||owner!==props.company)return
   regions.value=list
   catalogMessage.value=list.length?'请选择项目所在地，再读取因子。':'暂无可用省份，请检查登录和网络。原设置保留。'
   return
  }
  const choice=regions.value.find(r=>r.id===region.value)
  if(!choice)return
  const data=await api.port.read(choice.id)
  if(key!==turn||owner!==props.company||basis.value!=='electricity'||props.locked||region.value!==choice.id)return
  const pin={country:api.country,region:choice.id,label:choice.label,list:data}
  const at=site.value?.live?.at??Date.now()/1000
  const result=resolveFactor({...props.company,accounting:{...accounting.value,catalog:pin}},at)
  if(result.value==null){catalogMessage.value=factorMonth(at)+' · '+result.source+'，原设置保留。';return}
  change({catalog:pin,catalogRequired:true,factor:result.value})
  catalogMessage.value='已读取，保存后按核算月份使用。'
 }catch{if(key===turn)catalogMessage.value='读取失败，请检查网络和登录状态。原设置不变。'}
 finally{if(key===turn)fetching.value=false}
}
function manual(){
 const {catalog:_,catalogRequired:_required,...a}=accounting.value
 if(!props.locked)props.company.accounting={...a,factor:currentFactor.value.value??0}
}
function change(update:Partial<Accounting>){
 if(!props.locked)props.company.accounting={...accounting.value,...update}
}
const basis=computed({get:()=>accounting.value.basis,set:(value:Accounting['basis'])=>{
 if(props.locked)return
 const org=props.company
 if(value==='gas'){
  if(org.accounting?.basis==='electricity')org.electricity=org.accounting
  org.accounting=org.gas??{basis:value,link:'',factor:0}
 }else{
  if(org.accounting?.basis==='gas')org.gas=org.accounting
  org.accounting=org.electricity?{...org.electricity,basis:value}:{basis:value,link:site.value?.streamPlan?'meter:all':'',factor:0}
 }
 catalogMessage.value=''
}})
const options=computed(()=>candidates(props.company,book.value,site.value,basis.value))
const fromCatalog=computed(()=>!!(accounting.value.catalog||accounting.value.catalogRequired))
const factor=computed({
 get:()=>fromCatalog.value?currentFactor.value.value:(accounting.value.factor||null),
 set:(value:number|null)=>change({factor:Number(value)})})
const timeOfReading=computed(()=>site.value?.live?.at??Date.now()/1000)
const productFactor=computed({
 get:()=>resolveLifePower(props.company,timeOfReading.value)?.value??null,
 set:(value:number|null)=>{
  if(props.locked)return
  if(!value){delete props.company.lifePower;return}
  props.company.lifePower={...lifeScope(props.company),purpose:'PRODUCT_ELECTRICITY',unit:'kgCO2e/kWh',
   month:factorMonth(timeOfReading.value),value:Number(value)}
 }
})
const link=computed({get:()=>accounting.value.link,set:(value:string)=>change({link:value})})
// Only an enabled point from the saved map of this enterprise can supply a local reading.
function latestPoint(device:string,point:string){return activeReading(lab.pointFeed.value,owned.value,device,point)}
const mqttNotice=ref('')
watch([chosen,carrier,book],()=>{mqttNotice.value=''}, {deep:true})
function mqttCheck(id:string){
 const d=list.value.find(v=>v.id===id)
 if(!d||d.protocol!=='MQTT')return
 mqttNotice.value=''
 let saved
 try{saved=readBook().devices.find(dev=>dev.id===id)}catch{/* Protected legacy book */}
 if(!saved||saved.enterpriseId!==props.company.id||JSON.stringify(saved)!==JSON.stringify(d)){
  mqttNotice.value='请先保存本项目的接口和点位，再检查本机接收状态。';return
 }
 const now=Math.floor(Date.now()/1000)
 const active=d.points.filter(p=>p.enabled)
 const recent=active.filter(p=>{
  const sample=latestPoint(id,p.id)
  return sample&&sample.at<=now&&now-sample.at<=(p.sampleSeconds??d.sampleSeconds??d.seconds)+5
 })
 mqttNotice.value=!lab.background.value?.desired||!recent.length?'还没有收到新数据。请检查采集是否启动，以及主题和点位设置。':
  '本机已接收 · '+recent.length+' / '+active.length+' 个点位有最新读数'
}
const preview=computed(()=>{
 const a=accounting.value
 if(!a.link||factor.value==null||!Number.isFinite(factor.value)||factor.value<=0||fromCatalog.value&&currentFactor.value.value==null)return
 if(a.link==='meter:all'&&a.basis==='electricity'&&site.value?.live?.rows.length===site.value?.labels.length&&site.value?.live)return site.value.live.rows.reduce((s,r)=>s+r[0]!,0)*factor.value
 if(!options.value.some(o=>o.id===a.link))return
 const d=owned.value.find(d=>d.points.some(p=>p.id===a.link))
 const raw=d?latestPoint(d.id,a.link)?.value:site.value?.live?.rows[Number(a.link.slice(6))]?.[0]
 if(raw!=null&&Number.isFinite(raw))return raw*factor.value
})
</script>
<template>
<section data-enterprise class="profile">
 <header>
  <div><h2>{{company.name}}</h2><small>{{company.sample?'示例':site?.cloudProject?'云端同步':company.source&&!site?'状态待更新':'仅本机'}} · {{site?.labels.length??0}} 个接入计量点{{company.sample?'':' · '+owned.length+' 台自建设备'}}</small></div>
  <button v-if="query.plans.length||owned.length" type="button" data-enterprise-history @click="history=true">查询本项目历史</button>
 </header>
 <nav v-if="part==='devices'" aria-label="能源分类"><button type="button" data-carrier="all" :aria-pressed="carrier==='all'" @click="carrier='all'">全部<small>{{owned.length+(site?.labels.length??0)}} 组</small></button><button v-for="c in carriers.filter(c=>c.id!=='carbon')" :key="c.id" type="button" :data-carrier="c.id" :aria-pressed="carrier===c.id" @click="carrier=c.id">
  {{c.name}}<small>{{owned.filter(d=>hasKind(c.id,d.kind)).length+new Set(readings(site,c.id).map(r=>r.label)).size}} 组</small>
 </button></nav>
 <article v-if="carrier==='carbon'" class="carbon">
  <h3>碳排放核算</h3>
  <fieldset :disabled="locked">
   <label>排放因子<select v-model="basis"><option value="electricity">外购电力</option><option value="gas">天然气燃烧</option></select></label>
   <label>排放因子（kg CO₂/{{basis==='electricity'?'kWh':'Nm³'}}）<input v-model.number="factor" :readonly="fromCatalog" data-carbon-factor placeholder="因子不可用" type="number" min="0" step="any"></label>
   <label>关联点位<select v-model="link" data-carbon-link><option value="">暂不关联</option><option v-if="basis==='electricity'&&site?.streamPlan" value="meter:all">全部进线计量点</option>
    <option v-if="link&&link!=='meter:all'&&!options.some(o=>o.id===link)" :value="link">原点位暂不可用</option>
    <option v-for="o in options" :key="o.id" :value="o.id">{{o.name}}</option>
   </select></label>
  </fieldset>
  <p>按关联点位最近一次读数估算 · <strong>{{readingText(preview)}} kg CO₂/h</strong></p>
  <template v-if="basis==='electricity'">
   <p>电力因子来源 · {{currentFactor.source}}</p>
   <div class="local" v-if="catalog">
    <select v-if="regions.length" v-model="region" aria-label="项目省份" :disabled="locked||fetching"><option value="">选择项目所在省份</option><option v-for="r in regions" :key="r.id" :value="r.id">{{r.label}}</option></select>
    <button type="button" data-carbon-catalog :disabled="locked||fetching||!!regions.length&&!region" @click="loadCatalog">{{fetching?'读取中…':regions.length?'读取平台因子':'请先选择省份'}}</button>
    <button type="button" v-if="fromCatalog" :disabled="locked||fetching" @click="manual">改为自己填写</button>
   </div>
   <p role="status" v-if="catalogMessage">{{catalogMessage}}</p>
   <small>用于计算本项目的购电排放。保存后生效，历史报告不变。</small>
   <h3>产品碳足迹 · {{factorMonth(timeOfReading)}}</h3>
   <fieldset :disabled="locked"><label>产品用电生命周期因子（kg CO₂e/kWh）
    <input v-model.number="productFactor" aria-label="产品用电生命周期因子" data-lifecycle-factor type="number" step="any" min="0" placeholder="因子不可用">
   </label></fieldset>
   <small>由您填写，只用于本月的产品碳足迹。</small>
  </template>
  <small v-else>天然气按燃烧用量单独计算。</small>
 </article>
 <article v-if="site&&rows.length">
  <div class="heading"><div><h3>项目计量接口</h3><small>{{statusOf(receiver,site)}} · {{site.period?duration(site.period):'15 分钟'}} · {{time(site.live?.at??site.frames.at(-1)?.at)}}</small></div>
   <button type="button" data-receiver-check :disabled="busy" @click="check">{{busy?'正在检查…':'测试连接'}}</button>
  </div>
  <p v-if="notice" role="status">{{notice}}</p>
  <div class="meters">
   <div v-for="(name,i) in site.labels" :key="i">
    <b>{{name}}</b>
    <div v-for="r in rows.filter(r=>r.id.startsWith(i+'-'))" :key="r.id" class="reading"><span>{{r.channel.name}}</span><strong>{{readingText(r.value)}} <small>{{r.channel.unit}}</small></strong></div>
   </div>
  </div>
 </article>
 <p v-else-if="!list.length&&carrier!=='carbon'" class="empty">{{company.sample?'示例没有该类数据。':'暂无该类设备，可添加接口和点位。'}}</p>
 <article v-if="part==='devices'&&interfaces.length" class="links" data-interfaces><h3>接口和设备</h3>
  <section v-for="g in interfaces" :key="g.id"><b>{{g.name}}</b> <small>{{g.note}} · {{g.devices.length}} 台设备</small>
   <button v-for="d in g.devices" :key="d.id" type="button" :aria-pressed="chosen===d.id" @click="edit(d.id)"><span>{{d.name}}</span><small>{{d.points.length}} 个点位</small><small>{{lastOf(d)}}</small></button></section></article>
 <template v-if="carrier!=='carbon'&&!company.sample">
  <div v-if="list.length" class="local">
   <button v-for="d in list" :key="d.id" type="button" :aria-pressed="chosen===d.id" @click="chosen=d.id;points=false">{{d.name}} · {{d.protocol}} · {{d.points.length}} 点</button>
  </div>
  <template v-for="d in list.filter(d=>d.id===chosen)" :key="d.id">
   <button v-if="d.protocol==='MQTT'" type="button" data-mqtt-check @click="mqttCheck(d.id)">检查 MQTT 接收与读数</button>
   <p v-if="mqttNotice" role="status">{{mqttNotice}}</p>
   <div v-for="p in d.points" :key="p.id" class="sample"><span>{{p.name}}</span><b>{{p.enabled?readingText(latestPoint(d.id,p.id)?.value):'停用'}} {{p.unit}}</b><span>{{time(latestPoint(d.id,p.id)?.at)}}</span></div>
  </template>
  <button v-if="points" type="button" class="back" @click="points=false">← 返回接口和设备</button>
  <DeviceAccess :key="carrier" v-model="book" v-model:config="config" v-model:chosen="chosen" :points="points" :locked="locked" :enterprise-id="company.id" :carrier="carrier==='all'?undefined:carrier" @go="points=$event==='points'"/>
 </template>
 <PointHistory v-if="history" :requested="query" @close="history=false"/>
</section>
</template>
<style scoped>
.profile{color:#183754;min-width:0}.links section{margin-top:10px}.links section button{display:grid;grid-template-columns:minmax(0,2fr) 1fr 2fr;gap:10px;width:100%;margin-top:6px;text-align:left;align-items:center}.links button[aria-pressed=true] small{color:#102a43}.profile header,.heading,.reading,.sample,.local{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
.profile header{background:#e4edf6;color:#102a43;padding:20px 22px;border-radius:14px 14px 0 0}
.profile h2,.profile h3{margin:0 0 6px;font-size:18px;overflow-wrap:anywhere}.profile h2{font-size:21px}.profile small{font-size:13px;color:#597087}.profile header small{color:#2b465f}
.profile button,.profile input,.profile select{border:1px solid #caddea;border-radius:8px;min-height:36px;background:white;color:#115c99;font:inherit;padding:7px 13px;max-width:100%}
.profile button{cursor:pointer}.profile button[aria-pressed=true]{background:#1168aa;color:white}
.profile nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:6px;background:#e8f2fa;padding:9px;border-radius:0 0 12px 12px}
.profile nav button{font-weight:650;border:0}.profile nav small{display:block;color:inherit;font-size:12px;font-weight:400}
.profile article{margin:16px 0;padding:18px;background:white;border:1px solid #d3e4ef;border-radius:14px}
.meters{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:10px;margin-top:14px}
.meters>div,.sample,.empty{background:#f2f8fc;padding:13px;border-radius:9px}.reading{margin-top:8px;font-size:14px}.reading strong,.carbon strong{color:#006d68;font-variant-numeric:tabular-nums}
.profile button.back{margin:12px 0}.local{margin:14px 0 8px;justify-content:flex-start}.sample{font-size:14px;padding:9px 13px}.carbon fieldset{display:flex;flex-wrap:wrap;border:0;gap:14px;padding:10px 0}.carbon label{display:grid;gap:6px;min-width:0;flex:1 1 185px}
@media(max-width:1050px){.profile nav{grid-template-columns:repeat(3,minmax(0,1fr))}}
</style>
