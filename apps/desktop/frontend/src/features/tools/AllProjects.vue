<script setup lang="ts">
import {computed,inject,ref} from 'vue'
import CollectSwitch from './CollectSwitch.vue'
import {changeDirectory,modeNames,modeOf,saved,type Directory} from './campusDirectory'
import {assignLegacy,legacySets} from './enterpriseSettings'
import {bookError,bookKey,readBook} from './deviceAccess'
import {accountKey,signedOut} from './energyOwner'
import {writeAll} from './energyDraft'
import {energyKey} from './energyLab'
import {stoppedText,targetOf,type Listing,type Summary} from './projectState'
import type {Receiver} from './plantReceiver'
/** Every project in one list: what is collected, what is disconnected, what needs attention. */
const props=defineProps<{sites:Listing[];directory:Directory;receiver?:Receiver|undefined;states:Map<number,Summary>}>()
const emit=defineEmits<{open:[plan:number,page?:'alarms'];park:[id:string];create:[];changed:[]}>()
const lab=inject(energyKey)
const rows=computed(()=>props.sites.map(s=>({s,org:props.directory.companies.find(c=>c.id===s.enterprise)!,state:props.states.get(s.plan)!,parks:props.directory.parks.filter(p=>p.members.includes(s.enterprise))})))
const parts=computed(()=>[{title:'我的项目',rows:rows.value.filter(r=>!r.s.sample),own:true},{title:'示例项目',rows:rows.value.filter(r=>r.s.sample),own:false}])
const total=(test:(r:Summary)=>boolean)=>rows.value.filter(r=>test(r.state)).length
const alarms=computed(()=>rows.value.reduce((n,r)=>n+r.state.issues.length,0))
const removed=computed(()=>saved.value.companies.filter(c=>c.hidden)),message=ref('')
function restore(id:string){message.value=changeDirectory(d=>{const c=d.companies.find(c=>c.id===id);if(c)c.hidden=false})?'':'没有恢复成功，请重试。'}
// Devices from before projects existed belong to nobody yet.
const turn=ref(0),legacy=ref(''),owner=ref('')
const groups=computed(()=>{void turn.value;try{return signedOut()?[]:legacySets(readBook())}catch{return []}})
function link(){
 try{
  const book=readBook()
  if(!assignLegacy(book,legacy.value,owner.value,saved.value))return
  message.value=bookError(book)||writeAll([[accountKey(bookKey),JSON.stringify(book)]])
  if(!message.value){legacy.value='';owner.value='';turn.value++;lab?.refreshPoints?.()}
 }catch{message.value='没有关联成功，原资料没有改动。'}
}
</script>
<template>
 <div class="page" data-all-page>
  <div class="tiles">
   <article class="panel"><span>项目</span><strong>{{sites.length}} <small>个</small></strong></article>
   <article class="panel"><span>正在采集</span><strong data-running>{{total(s=>s.on)}} <small>个</small></strong></article>
   <article class="panel"><span>已停止</span><strong>{{total(s=>s.switchable&&!s.on)}} <small>个</small></strong></article>
   <article class="panel"><span>需要处理</span><strong>{{alarms}} <small>项</small></strong></article>
  </div>
  <p v-if="message" role="alert">{{message}}</p>
  <template v-for="part in parts" :key="part.title">
   <section v-if="part.rows.length||part.own&&!signedOut()" class="panel">
    <div class="head"><h2>{{part.title}}</h2><button v-if="part.own&&!signedOut()" type="button" class="act main" data-new-project @click="emit('create')">＋ 新建项目或园区</button></div>
    <div v-if="part.rows.length" class="scroll"><table>
     <thead><tr><th>项目</th><th>所属园区</th><th>管理方式</th><th>设备</th><th>采集</th><th>提醒</th><th>操作</th></tr></thead>
     <tbody><tr v-for="r in part.rows" :key="r.s.plan" :data-project-row="r.s.plan">
      <td><button type="button" class="name" data-web-allow @click="emit('open',r.s.plan)">{{r.s.name}}</button></td>
      <td><template v-if="r.parks.length"><button v-for="p in r.parks" :key="p.id" type="button" class="name" data-web-allow @click="emit('park',p.id)">{{p.name}}</button></template><template v-else>单独的项目</template></td>
      <td>{{modeNames[modeOf(r.org)]}}</td><td>{{r.state.devices}} 台</td>
      <td><i class="dot" :class="r.state.health" aria-hidden="true"/>{{r.state.state}}<small v-if="!r.state.on&&stoppedText(r.s)">{{stoppedText(r.s)}}</small></td>
      <td><button v-if="r.state.issues.length" type="button" class="name warned" @click="emit('open',r.s.plan,'alarms')">{{r.state.issues.length}} 项需要处理</button><template v-else>无</template></td>
      <td><CollectSwitch v-if="r.state.switchable" compact :targets="[targetOf(r.s,receiver)]" @changed="emit('changed')"/><button v-else type="button" class="act" @click="emit('open',r.s.plan)">进入</button></td>
     </tr></tbody></table></div>
    <p v-else>还没有自己的项目。先新建一个项目，再接入设备。</p>
   </section>
  </template>
  <details v-if="removed.length" class="panel"><summary>已删除的项目 · {{removed.length}} 个</summary>
   <p v-for="c in removed" :key="c.id" class="row">{{c.name}}<button type="button" class="act" :data-restore="c.id" @click="restore(c.id)">恢复</button></p></details>
  <details v-if="groups.length" class="panel" data-legacy><summary>还没有归属的设备 · {{groups.length}} 组</summary>
   <p>选择原有设备和它所属的项目。共用网关的设备一起关联，点位和历史保留。</p>
   <div class="row"><select v-model="legacy" aria-label="待关联设备"><option value="">请选择设备或网关</option><option v-for="g in groups" :key="g.id" :value="g.id">{{g.label}} · {{g.devices.length}} 台</option></select>
    <select v-model="owner" aria-label="所属项目"><option value="">请选择项目</option><option v-for="c in saved.companies.filter(c=>!c.hidden)" :key="c.id" :value="c.id">{{c.name}}</option></select>
    <button type="button" class="act main" :disabled="!legacy||!owner" @click="link">关联项目</button></div></details>
 </div>
</template>
<style scoped src="./projectPages.css"></style>
<style scoped>
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:var(--g,12px)}
.tiles span{color:#bfd6e6}.tiles strong{display:block;font-size:1.8em;font-weight:650}.tiles small{font-size:.55em;color:#aec9d9;font-weight:500}
summary{cursor:pointer}details .row,details p{margin-top:.8em}
.name+.name{margin-left:.8em}
td small{display:block;color:#aec9d9}
</style>
