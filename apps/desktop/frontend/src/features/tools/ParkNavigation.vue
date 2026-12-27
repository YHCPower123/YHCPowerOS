<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import type {Station} from './plantReceiver'
import {signedOut} from './energyOwner'
import EnergySignIn from './EnergySignIn.vue'
/** The main menu of energy management: parks with their projects, then the projects on their own. */
export type Health='on'|'warn'|'off'|'none'
export type Entry=Pick<Station,'plan'|'name'|'park'|'labels'|'cloudProject'>&{enterprise:string;sample?:boolean;health?:Health}
const props=defineProps<{sites:Entry[];current?:number|undefined;localName:string;campuses:{id:string;name:string;members:string[];sample?:boolean}[];campus:string|null;all:boolean}>()
const emit=defineEmits<{select:[plan:number];switch:[id:string];all:[];create:[]}>()
const words:Record<Health,string>={on:'正在采集',warn:'需要检查',off:'已停止采集',none:'还没有读数'}
const sections=computed(()=>[false,true].map(sample=>{
 const sites=props.sites.filter(s=>!!s.sample===sample),parks=props.campuses.filter(c=>!!c.sample===sample).map(c=>({...c,entries:sites.filter(s=>c.members.includes(s.enterprise))}))
 return {sample,parks,single:sites.filter(s=>!parks.some(p=>p.members.includes(s.enterprise)))}
}))
/** A park is as well as the worst of its projects. */
const health=(list:Entry[]):Health=>list.some(e=>e.health==='warn')||list.some(e=>e.health==='on')&&list.some(e=>e.health==='off')?'warn':list.some(e=>e.health==='on')?'on':list.some(e=>e.health==='off')?'off':'none'
const closed=ref(new Set<string>())
watch(()=>props.current,plan=>{for(const s of sections.value)for(const p of s.parks)if(p.entries.some(e=>e.plan===plan))closed.value.delete(p.id)})
const chosen=(e:Entry)=>!props.all&&props.campus===null&&props.current===e.plan?'true':undefined
function fold(id:string){if(closed.value.has(id))closed.value.delete(id);else closed.value.add(id)}
</script>
<template>
 <nav class="directory" aria-label="选择园区与项目">
  <p v-if="localName" class="local">{{localName}}</p>
  <template v-else>
   <button type="button" data-all-projects :aria-current="all?'true':undefined" @click="emit('all')"><span>全部项目</span></button>
   <template v-for="part in sections" :key="String(part.sample)">
    <h3 v-if="part.sample&&(part.parks.length||part.single.length)">示例</h3>
    <EnergySignIn v-if="!part.sample&&signedOut()" compact/>
    <h3 v-if="!part.sample&&part.parks.length">园区</h3>
    <div v-for="p in part.parks" :key="p.id" class="group">
     <div class="park">
      <button type="button" class="fold" :aria-expanded="!closed.has(p.id)" :aria-label="(closed.has(p.id)?'展开':'收起')+p.name" @click="fold(p.id)"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m5 2 6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>
      <button type="button" :data-park-group="p.id" :aria-current="!all&&campus===p.id?'true':undefined" @click="emit('switch',p.id)"><span>{{p.name}}<small>{{p.entries.length}} 个项目</small></span><i :class="health(p.entries)" :title="words[health(p.entries)]"/></button>
     </div>
     <div v-show="!closed.has(p.id)" class="enterprises">
      <button v-for="e in p.entries" :key="e.plan" type="button" :data-park-site="e.plan" :aria-current="chosen(e)" @click="emit('select',e.plan)"><span>{{e.name}}</span><i :class="e.health??'none'" :title="words[e.health??'none']"/></button>
     </div>
    </div>
    <h3 v-if="!part.sample&&part.single.length">单独的项目</h3>
    <button v-for="e in part.single" :key="e.plan" type="button" class="single" :data-park-site="e.plan" :aria-current="chosen(e)" @click="emit('select',e.plan)"><span>{{e.name}}</span><i :class="e.health??'none'" :title="words[e.health??'none']"/></button>
    <template v-if="!part.sample&&!signedOut()">
     <p v-if="!part.parks.length&&!part.single.length" class="empty">还没有自己的项目。</p>
     <button type="button" class="add" data-create-own @click="emit('create')">＋ 新建项目或园区</button>
    </template>
   </template>
  </template>
 </nav>
</template>
<style scoped>
.directory{padding:10px 0;font-size:var(--desktop-font-body,14px);color:#193952;line-height:1.5}
.directory h3{margin:16px 7px 5px;font-size:var(--desktop-font-caption,13px);font-weight:600;color:#5c768f}
.directory button{display:flex;gap:8px;align-items:center;padding:9px 9px;text-align:left;min-height:38px;width:100%;font:inherit;color:inherit;background:transparent;border:0;border-radius:8px;cursor:pointer}
.directory button:hover{background:#e6f0fa}
.directory button:focus-visible{outline:2px solid #1d75bc;outline-offset:-2px}
.directory span{flex:1;min-width:0;overflow-wrap:anywhere}
.directory small{display:block;color:#5c768f;font-weight:400;font-size:var(--desktop-font-caption,12px)}
.directory i{width:9px;height:9px;border-radius:50%;flex:none;background:#c3d0dc}
.directory i.on{background:#1b9a5d}.directory i.warn{background:#e08a00}.directory i.off{background:#7b8fa1}
.group+.group{margin-top:6px}.park{display:flex;align-items:stretch}
.directory .fold{width:26px;padding:0;justify-content:center;flex:none}
.fold[aria-expanded=true] svg{transform:rotate(90deg)}
.enterprises{margin:2px 0 2px 12px;border-left:1px solid #cdddea;padding-left:8px}
.directory [aria-current],.local{background:#e2efff;color:#075699;font-weight:600;box-shadow:inset 3px 0 #1574c8}
.local{padding:12px;border-radius:7px}
.empty{color:#607990;font-size:var(--desktop-font-caption,13px);margin:14px 7px 0}
.directory .add{margin-top:10px;justify-content:center;border:1px dashed #9dbcd8;color:#075699}
</style>
