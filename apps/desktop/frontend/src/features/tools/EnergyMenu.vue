<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import EnergyIcon from './EnergyIcon.vue'
import EnergySignIn from './EnergySignIn.vue'
import {signedOut} from './energyOwner'
import {boardsOf,isScreen,menuOf,type Facts,type Page} from './energyMenu'
import type {Health,Listing} from './projectState'
/** The sidebar of the energy pages: where one is, the way back, and the columns of this level. */
type Entry=Listing&{health:Health}
type Park={id:string;name:string;sample?:boolean|undefined;entries:Entry[]}
const props=defineProps<{facts:Facts;page:Page;name:string;up?:{name:string;id:string|null}|undefined;alarms:number;parks:Park[];single:Entry[];siblings:{id:string;name:string}[];current:string;choice?:'own'|'sample'|undefined}>()
const emit=defineEmits<{page:[page:Page];up:[];park:[id:string];project:[plan:number];sibling:[id:string];choice:[which:'own'|'sample'];create:[]}>()
const words:Record<Health,string>={on:'正在采集',warn:'需要检查',off:'已停止采集',none:'还没有读数'}
const sections=computed(()=>menuOf(props.facts)),boards=computed(()=>boardsOf(props.facts).slice(1))
const opened=ref(new Set<string>())
/** One column is open at a time, so the list stays short; the parks and companies fold on their own. */
function open(id:string){opened.value=new Set([id,...(opened.value.has('places')?['places']:[])])}
opened.value.add('places')
watch(()=>[props.page,props.current].join(),()=>open(sections.value.find(s=>s.pages.some(([id])=>id===props.page))?.id??'live'),{immediate:true})
function fold(id:string){if(opened.value.has(id))opened.value.delete(id);else if(id==='places')opened.value.add(id);else open(id)}
const lists=computed(()=>props.facts.level==='all'?[false,true].map(sample=>({sample,parks:props.parks.filter(p=>!!p.sample===sample),single:props.single.filter(e=>!!e.sample===sample)})).filter(l=>!l.sample||l.parks.length||l.single.length):[])
const members=computed(()=>props.facts.level==='park'?props.parks.find(p=>p.id===props.current)?.entries??[]:[])
</script>
<template>
 <div class="menu" data-park-directory>
  <div class="where"><button v-if="up" type="button" class="up" data-web-allow data-up @click="emit('up')">‹ 返回{{up.name}}</button>
   <small>{{{all:'全部汇总',park:'园区',company:'企业'}[facts.level]}}{{facts.sample&&facts.level!=='all'?' · 示例':''}}</small><b data-project-name>{{name}}</b>
   <select v-if="siblings.length>1" :value="current" :aria-label="facts.level==='park'?'切换园区':'切换企业'" data-sibling @change="emit('sibling',($event.target as HTMLSelectElement).value)"><option v-for="s in siblings" :key="s.id" :value="s.id">{{s.name}}</option></select>
   <div v-if="choice" class="choice" role="group" aria-label="汇总哪些项目"><button type="button" data-web-allow data-choice="own" :aria-pressed="choice==='own'" @click="emit('choice','own')">我的项目</button><button type="button" data-web-allow data-choice="sample" :aria-pressed="choice==='sample'" @click="emit('choice','sample')">示例项目</button></div></div>
  <EnergySignIn v-if="facts.level==='all'&&signedOut()" compact/>
  <nav aria-label="栏目">
   <button type="button" class="big" data-web-allow data-page="screen" :aria-current="page==='screen'?'page':undefined" @click="emit('page','screen')"><EnergyIcon name="screen"/>数据大屏</button>
   <button v-for="[id,label] in boards" :key="id" type="button" class="sub" data-web-allow :data-page="id" :aria-current="page===id?'page':undefined" @click="emit('page',id)">{{label}}大屏</button>
   <div v-for="s in sections" :key="s.id" class="group" :class="{here:s.pages.some(([id])=>id===page)||s.id==='live'&&isScreen(page)}">
    <button type="button" data-web-allow :data-section="s.id" :aria-expanded="opened.has(s.id)" @click="fold(s.id)"><EnergyIcon :name="s.icon"/>{{s.name}}<b v-if="s.id==='alarm'&&alarms" class="count">{{alarms}}</b><i aria-hidden="true">›</i></button>
    <template v-if="opened.has(s.id)"><button v-for="[id,label] in s.pages" :key="id" type="button" class="sub" data-web-allow :data-page="id" :aria-current="page===id?'page':undefined" @click="emit('page',id)">{{label}}</button></template></div>
   <div v-if="facts.level!=='company'" class="group here"><button type="button" data-web-allow data-section="places" :aria-expanded="opened.has('places')" @click="fold('places')"><EnergyIcon :name="facts.level==='all'?'park':'load'"/>{{facts.level==='all'?'园区和企业':'园区内企业'}}<i aria-hidden="true">›</i></button>
    <template v-if="opened.has('places')">
     <template v-for="list in lists" :key="String(list.sample)"><h3 v-if="list.sample">示例</h3>
      <template v-for="p in list.parks" :key="p.id"><button type="button" class="sub park" data-web-allow :data-park-group="p.id" @click="emit('park',p.id)">{{p.name}}</button>
       <button v-for="e in p.entries" :key="e.plan" type="button" class="sub deep" data-web-allow :data-park-site="e.plan" @click="emit('project',e.plan)"><span>{{e.name}}</span><u :class="e.health" :title="words[e.health]"/></button></template>
      <button v-for="e in list.single" :key="e.plan" type="button" class="sub" data-web-allow :data-park-site="e.plan" @click="emit('project',e.plan)"><span>{{e.name}}</span><u :class="e.health" :title="words[e.health]"/></button>
      <template v-if="!list.sample&&!signedOut()"><p v-if="!list.parks.length&&!list.single.length">还没有自己的项目。</p><button type="button" class="sub add" data-create-own @click="emit('create')">＋ 新建项目或园区</button></template></template>
     <button v-for="e in members" :key="e.plan" type="button" class="sub" data-web-allow :data-park-site="e.plan" @click="emit('project',e.plan)"><span>{{e.name}}</span><u :class="e.health" :title="words[e.health]"/></button>
     <p v-if="facts.level==='park'&&!members.length">园区里还没有项目。</p></template></div>
  </nav>
 </div>
</template>
<style scoped>
.menu{padding:4px 0 16px;font-size:var(--desktop-font-body,14px);line-height:1.45;color:#16263a}
.where{margin:2px 0 10px;padding:11px 12px;background:#f0f5fa;border-radius:10px}.where small{display:block;color:#5a6b7f;font-size:12px}.where>b{display:block;font-weight:600;font-size:15px;overflow-wrap:anywhere}
.menu button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;text-align:left}.menu button:focus-visible,select:focus-visible{outline:2px solid #0d64b8;outline-offset:-2px}
.menu .up{color:#0d64b8;padding:0 0 6px;min-height:28px}.where select{width:100%;height:32px;margin-top:8px;border:1px solid #d3deea;border-radius:6px;background:#fff;color:inherit;font:inherit;font-size:13px;padding:0 6px}
.choice{display:flex;margin-top:8px;border:1px solid #d3deea;border-radius:7px;background:#fff;padding:2px}.menu .choice button{flex:1;text-align:center;border-radius:5px;padding:4px 0;font-size:13px}.menu .choice [aria-pressed=true]{background:#0d64b8;color:#fff}
nav button{display:flex;align-items:center;gap:10px;width:100%;min-height:39px;padding:4px 10px;border-radius:8px}nav button:hover{background:#eaf2fa}nav svg{flex:none}
.menu .big{border:1px solid #c5dbf2;color:#0d64b8;font-weight:600;margin-bottom:5px}.menu .sub{padding-left:38px;min-height:35px;color:#33465b}.menu .deep{padding-left:52px;font-size:13px}.menu .park{font-weight:600}.sub span{flex:1;min-width:0;overflow-wrap:anywhere}
nav .big[aria-current],nav .sub[aria-current]{background:#0d64b8;color:#fff}
.group>button[aria-expanded]{font-weight:500}.group.here>button[aria-expanded]{color:#0d64b8}.group i{margin-left:auto;font-style:normal;color:#77879a;transition:transform .15s}[aria-expanded=true] i{transform:rotate(90deg)}
.count{margin-left:auto;background:#d23c3c;color:#fff;border-radius:9px;font-size:12px;font-weight:500;line-height:18px;min-width:18px;text-align:center;padding:0 5px}.count+i{margin-left:0}
u{width:8px;height:8px;border-radius:50%;background:#c3d0dc;flex:none}u.on{background:#1b9a5d}u.warn{background:#e08a00}u.off{background:#7b8fa1}
h3{margin:12px 10px 2px 38px;font-size:12px;font-weight:600;color:#5a6b7f}p{margin:4px 10px 6px 38px;color:#5a6b7f;font-size:13px}.menu .add{color:#0d64b8}
</style>
