<script setup lang="ts">
import {computed,inject,onBeforeUnmount,onMounted,ref,shallowRef} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import {discover,factoryId,modeNames,modeOf,samplesOf,type Directory,type Mode} from './campusDirectory'
import {builtProjectsKey} from './builtProjects'
import {owner as account,waiting} from './energyOwner'
import HelpTip from '../../components/HelpTip.vue'
import {observeReceipt,type Receiver,type Station} from './plantReceiver'
import {legacySets,assignLegacy} from './enterpriseSettings'
import type {Book} from './deviceAccess'
import type {Config} from './energyLab'
import EnterpriseEnergy from './EnterpriseEnergy.vue'
const props=defineProps<{park:boolean;locked:boolean}>()
const book=defineModel<Directory>({required:true})
const devices=defineModel<Book>('devices',{required:true})
const config=defineModel<Config>('config',{required:true})
const selected=defineModel<string>('selected',{required:true})
const emit=defineEmits<{discovered:[Station[]]}>()
const receiver=shallowRef<Receiver>()
const message=ref(''),company=ref(''),parkName=ref(''),editing=ref(''),editPark=ref(''),legacy=ref(''),owner=ref('')
const visible=computed(()=>book.value.companies.filter(c=>!c.hidden))
// Everyone sees the same samples. Only an account's own calculation settings for them can change.
const samples=computed(()=>samplesOf(book.value,receiver.value?.sites??[]))
const active=computed(()=>visible.value.find(c=>c.id===selected.value)??(samples.value.companies.some(c=>c.id===selected.value)?book.value.examples?.find(c=>c.id===selected.value):undefined))
const source=(id:string)=>receiver.value?.sites.find(s=>s.state!=='removed'&&factoryId(s)===id)
const legacyGroups=computed(()=>legacySets(devices.value))
const built=inject(builtProjectsKey,null),calculated=computed(()=>built?.list.value??[])
const newMode=ref<Mode>('operations'),from=ref(''),creating=ref(false)
function named(){const p=calculated.value.find(p=>p.id===from.value);if(p&&!company.value.trim())company.value=p.name.slice(0,40)}
/** Sizes and prices of the calculation project, so that real readings can be compared with it. */
async function sized(id:string,source:string,name:string){
 creating.value=true
 try{
  const facts=await built!.read(source)
  const row=book.value.companies.find(c=>c.id===id)
  if(row)Object.assign(row,{plant:{...facts.plant,from:{id:source,name}},prices:facts.prices})
 }catch{message.value='项目已建好，但没有读到测算数据。可稍后在运维页面的「装机和电价」里带入。'}
 finally{creating.value=false}
}
let disposed=false
onBeforeUnmount(()=>{disposed=true})
onMounted(async()=>{
 try{
  const data=await invoke<Receiver>('energy_collector_control',{op:'plant_status',arg:{dashboard:true,readOnly:true}})
  if(disposed||!data?.sites)return
  receiver.value=observeReceipt(undefined,data,Date.now()/1000)
  const sources=data.sites.filter(s=>s.state!=='removed')
  emit('discovered',sources)
  book.value=discover(book.value,sources)
 }catch{if(!disposed)message.value='暂时无法读取设备列表。已保存的项目和园区仍可查看。'}
})
function add(kind:'company'|'park'){
 const field=kind==='company'?company:parkName
 if(creating.value)return
 const name=field.value.trim()
 if(!name||name.length>40){message.value='请输入 1 至 40 字的名称';return}
 const list=kind==='company'?visible.value:book.value.parks
 if(list.some(c=>c.name===name)){message.value='名称已存在';return}
 const id=crypto.randomUUID()
 if(kind==='company'){
  book.value.companies.push({id,name,source:'',standalone:true,mode:newMode.value})
  const calculation=calculated.value.find(p=>p.id===from.value)
  if(calculation)void sized(id,calculation.id,calculation.name)
  from.value=''
  selected.value=id;editing.value=''
 }else{
  book.value.parks.push({id,name,members:[]})
  editPark.value=id
 }
 field.value='';message.value=''
}
function drop(id:string,park:boolean){
 if(park){
  const members=book.value.parks.find(p=>p.id===id)?.members??[]
  for(const c of book.value.companies)if(members.includes(c.id))c.standalone=true
  book.value.parks=book.value.parks.filter(p=>p.id!==id)
  if(id==='auto')book.value.removed.push(id)
 }else{
  const item=book.value.companies.find(c=>c.id===id)
  if(item){item.hidden=true;item.standalone=true}
  if(selected.value===id)selected.value=''
  for(const p of book.value.parks)p.members=p.members.filter(v=>v!==id)
 }
}
function link(){
 if(!assignLegacy(devices.value,legacy.value,owner.value,book.value))return
 selected.value=owner.value;legacy.value='';owner.value=''
}
</script>
<template>
<section class="ledger">
 <p v-if="message" role="alert">{{message}}</p>
 <article v-if="!park">
  <div class="top"><h3>我的项目 <small>{{visible.length}} 个</small><HelpTip v-if="account" label="保存位置">项目、园区、装机电价和核算设置随账号保存，换一台电脑登录后仍可使用。设备连接和读数只保存在采集的电脑上。</HelpTip></h3>
   <form data-create-company @submit.prevent="add('company')"><input aria-label="项目名称" v-model="company" placeholder="项目名称" maxlength="40"/>
    <select data-new-mode aria-label="管理方式" v-model="newMode"><option v-for="(name,key) in modeNames" :key="key" :value="key">{{name}}</option></select>
    <select v-if="calculated.length" data-new-from aria-label="从测算项目创建" v-model="from" @change="named"><option value="">不关联测算项目</option><option v-for="p in calculated" :key="p.id" :value="p.id">按「{{p.name}}」创建</option></select>
    <button :disabled="creating">{{creating?'正在读取…':'＋ 新建项目'}}</button></form>
  </div>
  <div v-for="c in visible" :key="c.id" class="line" :class="{selected:selected===c.id}">
   <input v-if="editing===c.id" data-rename-company aria-label="编辑项目名称" v-model.trim="c.name" maxlength="48">
   <strong v-else>{{c.name}}</strong>
   <span>{{source(c.source)?.labels.length??0}} 个计量点 · {{devices.devices.filter(d=>d.enterpriseId===c.id).length}} 台设备</span>
   <small :class="{sync:source(c.source)?.cloudProject}">{{source(c.source)?.cloudProject?'云端同步':c.source&&!source(c.source)?'状态待更新':'仅本机'}}</small>
   <select :data-mode-of="c.id" :aria-label="c.name+'的管理方式'" :value="modeOf(c)" @change="c.mode=($event.target as HTMLSelectElement).value as Mode"><option v-for="(name,key) in modeNames" :key="key" :value="key">{{name}}</option></select>
   <button class="edit" :data-edit-company="c.id" type="button" @click="editing=editing===c.id?'':c.id">{{editing===c.id?'收起':'编辑'}}</button>
   <button type="button" class="drop" @click="drop(c.id,false)">删除项目</button>
   <button :data-company="c.id" type="button" @click="selected=c.id">{{selected===c.id?'正在配置':'设备和配置 →'}}</button>
  </div>
  <p v-if="!visible.length">还没有自己的项目，请先新建。</p>
  <p v-if="waiting" role="status">有修改尚未保存到账号，联网后自动保存。</p>
  <details v-if="book.companies.some(c=>c.hidden)"><summary>已移除项目</summary>
   <div class="line" v-for="c in book.companies.filter(c=>c.hidden)" :key="c.id">{{c.name}}
    <button type="button" @click="c.hidden=false">恢复项目</button></div>
  </details>
  <details v-if="legacyGroups.length">
   <summary>原有设备待关联 · {{legacyGroups.length}} 组</summary>
   <p>选择原有设备及所属项目。共用网关的设备一并关联，保留原点位与历史。</p>
   <select aria-label="待关联设备" v-model="legacy"><option value="">请选择设备或网关</option><option v-for="g in legacyGroups" :key="g.id" :value="g.id">{{g.label}} · {{g.devices.length}} 台</option></select>
   <select aria-label="所属项目" v-model="owner"><option value="">请选择项目</option><option v-for="c in visible" :key="c.id" :value="c.id">{{c.name}}</option></select>
   <button type="button" :disabled="locked||!legacy||!owner" @click="link">关联项目</button>
  </details>
 </article>
 <article v-if="!park&&samples.companies.length" data-samples>
  <div class="top"><h3>示例项目 <small>{{samples.companies.length}} 个</small></h3></div>
  <div v-for="c in samples.companies" :key="c.id" class="line" :class="{selected:selected===c.id}">
   <strong>{{c.name}}</strong><span>{{source(c.source)?.labels.length??0}} 个计量点</span><small>示例</small>
   <button :data-company="c.id" type="button" @click="selected=c.id">{{selected===c.id?'正在查看':'查看 →'}}</button>
  </div>
 </article>
 <article v-if="park">
  <div class="top"><h3>零碳园区 <small>{{book.parks.length}} 个</small></h3>
   <form @submit.prevent="add('park')"><input aria-label="园区名称" v-model="parkName" placeholder="园区名称" maxlength="40"/><button>＋ 新建园区</button></form>
  </div>
  <section class="region" v-for="p in book.parks" :key="p.id">
   <div class="top"><strong>{{p.name}} · {{p.members.length}} 个项目</strong><button type="button" class="edit" :data-edit-park="p.id" @click="editPark=editPark===p.id?'':p.id">{{editPark===p.id?'收起':'编辑'}}</button><button class="drop" type="button" @click="drop(p.id,true)">删除园区</button></div>
   <template v-if="editPark===p.id">
    <input aria-label="编辑园区名称" data-rename-park v-model.trim="p.name" maxlength="48">
    <div><label v-for="c in visible" :key="c.id"><input type="checkbox" v-model="p.members" :value="c.id" @change="c.standalone=true"/>{{c.name}}</label></div>
   </template>
   <p v-else>{{visible.filter(c=>p.members.includes(c.id)).map(c=>c.name).join('、')||'暂未加入项目'}}</p>
  </section>
  <p>移出成员或删除园区，不会删除项目或更改同步设置。</p>
 </article>
 <p v-if="!park&&!active&&visible.length">选择一个项目，分别管理设备和点位。移除项目后仍可恢复原设备与历史。</p>
</section>
<EnterpriseEnergy v-if="!park&&active" :key="active.id" :company="active" :receiver="receiver" :locked="locked" v-model="devices" v-model:config="config" @updated="receiver=$event"/>
</template>
<style scoped>
.ledger{color:#143956;line-height:1.65}.ledger article{padding:20px;background:white;border-radius:14px;border:1px solid #d6e5f1;margin:0 0 16px}
.ledger h3{font-size:17px;margin:0}.ledger p,.ledger small,.line span{color:#587289;font-size:14px}.ledger .sync{color:#007668}
.ledger .top,.ledger form,.line{display:flex;align-items:center;flex-wrap:wrap;gap:12px;justify-content:space-between}
.line,.region{padding:14px 0;border-top:1px solid #e5edf4;margin-top:12px}.line strong{flex:1 1 160px;overflow-wrap:anywhere}
.ledger button,.ledger input:not([type=checkbox]){border:1px solid #c9dced;background:white;padding:8px 12px;color:#123b58;border-radius:7px;font:inherit;max-width:100%}
.ledger form select,.line select{margin:0!important;max-width:240px!important}
.ledger button{cursor:pointer;color:white;background:#136bbc;border:0}.ledger .drop{background:#fff4ef;color:#ac4128}
.ledger label{display:inline-flex;align-items:center;gap:7px;margin:8px 12px 0 0;padding:8px 12px;background:#f1f7fc;border-radius:7px}
.ledger input[type=checkbox]{accent-color:#116fc3;width:16px;height:16px}.ledger summary{cursor:pointer;color:#126abc}
.line.selected{background:#f0f8ff;border-left:3px solid #1782cd;padding-inline:10px}.ledger button.edit{background:#ecf4fb;color:#0a639f}.ledger details{padding-top:12px}.ledger select{font:inherit;padding:7px;max-width:100%;margin:8px;border:1px solid #bcd1e5;border-radius:6px}.ledger button:disabled{opacity:.56}
</style>
