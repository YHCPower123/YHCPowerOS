<script setup lang="ts">
import {computed,inject,ref,shallowRef,watch} from 'vue'
import EnergySignIn from './EnergySignIn.vue'
import {changeProject} from './campusDirectory'
import {sampleCare} from './sampleCare'
import {buildPortKey} from '../../application/buildRecords'
import {projectRecordsKey,recordFault,type ProjectRecord} from '../../application/projectRecords'
import type {Company} from './energyScope'
/** Work orders, dates and the yearly review hang on the 项目档案 of a project. Here the two are brought together, once. */
const props=defineProps<{company:Company;/** What it is needed for. */what:string}>()
const records=inject(projectRecordsKey,null),build=inject(buildPortKey,null),sample=computed(()=>props.company.org.sample?sampleCare(props.company):null)
const list=shallowRef<readonly ProjectRecord[]|null>(null),busy=ref(false),fault=ref(''),chosen=ref(''),changing=ref(false)
const project=computed(()=>changing.value?undefined:list.value?.find(p=>p.id===props.company.org.record)),open=computed(()=>(list.value??[]).filter(p=>!p.retiredOn||p.id===props.company.org.record))
async function load(){
 const ask=records?.value
 if(!ask||sample.value||busy.value)return
 busy.value=true;fault.value=''
 try{const {projects}=await ask('GET');if(ask===records?.value){list.value=projects;chosen.value=props.company.org.record??projects.find(p=>!p.retiredOn&&p.name.trim()===props.company.name.trim())?.id??''}}
 catch(reason){fault.value=recordFault(reason)}finally{busy.value=false}
}
watch(()=>[records?.value,props.company.id] as const,()=>{list.value=null;changing.value=false;void load()},{immediate:true})
function link(id:string){if(changeProject(props.company.org,{record:id})){changing.value=false;fault.value=''}else fault.value='没有保存成功，请重试。'}
async function create(){
 const ask=records?.value,{company}=props
 if(!ask||busy.value)return
 busy.value=true;fault.value=''
 try{
  const before=new Set(list.value?.map(p=>p.id)),place=company.org.place,only=company.kinds.length===1&&!company.hasLoad
  const {projects}=await ask('POST','',{name:company.name,kind:only&&company.kinds[0]==='bat'?'STORAGE':only&&company.kinds[0]==='ev'?'CHARGING':'CI',place:'',regionCode:place?.code??null,longitude:place?.at?.[0]??null,latitude:place?.at?.[1]??null,pvKw:company.plant.pvKw??0,windKw:0,storageKwh:company.plant.storageKwh??0,shared:false,stage:'RUN'})
  list.value=projects
  const made=projects.find(p=>!before.has(p.id));if(made)link(made.id)
 }catch(reason){fault.value=recordFault(reason)}finally{busy.value=false}
}
</script>
<template>
 <div class="approved-project-library col" data-record-gate>
  <template v-if="sample"><p class="card note" data-sample-care>示例内容，可以随意试用。改动只留到关闭程序，不会上传。</p><slot :project="sample.project" :port="sample.port"/></template>
  <section v-else-if="!records||!build" class="card"><EnergySignIn compact/></section>
  <template v-else-if="project"><slot :project="project" :port="build"/><p class="note foot">使用项目档案「{{project.name}}」的{{what}}，两边看到的是同一份。<button type="button" class="link" data-relink @click="changing=true">换一份档案</button></p></template>
  <section v-else class="card" data-link-record><div class="hd"><h2>选一份项目档案</h2></div>
   <p class="note">{{what}}记在项目档案里，手机小程序和团队成员也能看到。选好以后，这里和项目档案看到的是同一份。</p>
   <p v-if="fault" class="bad" role="alert">{{fault}} <button v-if="!list" type="button" @click="load">重试</button></p><p v-if="!list&&busy" role="status" class="note">正在读取…</p>
   <div v-if="list" class="pick"><template v-if="open.length"><select v-model="chosen" aria-label="项目档案" data-record><option value="">请选择</option><option v-for="p in open" :key="p.id" :value="p.id">{{p.name}}（{{p.code}}）</option></select><button type="button" class="library-primary" :disabled="!chosen||busy" data-link @click="link(chosen)">使用这份</button></template>
    <button type="button" :class="{'library-primary':!open.length}" :disabled="busy" data-create-record @click="create">用“{{company.name}}”新建一份</button><button v-if="changing" type="button" @click="changing=false">取消</button></div></section>
 </div>
</template>
<style scoped>.pick{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.pick select{min-width:min(100%,260px);height:34px;border:1px solid #c9dbee;border-radius:8px;background:#fff;color:inherit;font:inherit;padding:0 8px}.bad{color:#b42318;margin:10px 0 0}.desk .foot button{border:0;padding:0;min-height:0;background:none;color:#0d64b8}</style>
