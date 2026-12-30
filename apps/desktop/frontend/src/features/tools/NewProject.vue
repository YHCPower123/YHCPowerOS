<script setup lang="ts">
import {computed,inject,ref} from 'vue'
import {changeDirectory,saved} from './campusDirectory'
import {builtProjectsKey} from './builtProjects'
import PlaceForm from './PlaceForm.vue'
import type {Place} from './projectPlaces'
/** One step: a name. Everything else can be changed later inside the project or park. */
const emit=defineEmits<{done:[kind:'project'|'park',id:string];cancel:[]}>()
const kind=ref<'project'|'park'>('project'),name=ref(''),park=ref(''),from=ref(''),place=ref<Place>(),members=ref<string[]>([]),message=ref(''),busy=ref(false)
const built=inject(builtProjectsKey,null),calculated=computed(()=>built?.list.value??[]),own=computed(()=>saved.value.companies.filter(c=>!c.hidden))
function named(){const p=calculated.value.find(p=>p.id===from.value);if(p&&!name.value.trim())name.value=p.name.slice(0,40)}
async function create(){
 const text=name.value.trim(),project=kind.value==='project'
 if(busy.value)return
 if(!text||text.length>40){message.value='请输入 1 至 40 字的名称。';return}
 if((project?own.value:saved.value.parks).some(c=>c.name===text)){message.value='名称已存在。';return}
 busy.value=true;message.value=''
 let facts={}
 const source=calculated.value.find(p=>p.id===from.value)
 // The project is made in any case; sizes and prices can be typed in later.
 if(project&&source)try{const read=await built!.read(source.id);facts={plant:{...read.plant,from:{id:source.id,name:source.name}},prices:read.prices}}catch{/* Typed in later. */}
 const id=crypto.randomUUID()
 const ok=changeDirectory(d=>{
  if(!project){d.parks.push({id,name:text,members:[...members.value],...(place.value?{place:place.value}:{})});for(const c of d.companies)if(members.value.includes(c.id))c.standalone=true;return}
  d.companies.push({id,name:text,source:'',standalone:true,...facts,...(place.value?{place:place.value}:{})})
  d.parks.find(p=>p.id===park.value)?.members.push(id)
 })
 busy.value=false
 if(ok)emit('done',kind.value,id)
 else message.value='没有保存成功，请重试。'
}
</script>
<template>
 <form class="page" data-create-form @submit.prevent="create">
  <section class="panel">
   <h2>{{kind==='project'?'新建项目':'新建园区'}}</h2>
   <div class="row kinds" role="radiogroup" aria-label="新建项目或园区">
    <button type="button" role="radio" class="act" :class="{main:kind==='project'}" :aria-checked="kind==='project'" data-kind="project" @click="kind='project'">项目</button>
    <button type="button" role="radio" class="act" :class="{main:kind==='park'}" :aria-checked="kind==='park'" data-kind="park" @click="kind='park'">园区</button>
    <p>{{kind==='project'?'一个电站、一座工厂或一栋楼。设备接在项目里。':'把几个项目放在一起看合计，也可以一起开始和停止采集。'}}</p></div>
   <label>名称<input v-model="name" maxlength="40" :aria-label="kind==='project'?'项目名称':'园区名称'" autofocus></label>
   <PlaceForm v-model="place" :map="false"/>
   <template v-if="kind==='project'">
    <label v-if="saved.parks.length">所属园区<select v-model="park" data-new-park><option value="">单独的项目</option><option v-for="p in saved.parks" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
    <label v-if="calculated.length">测算项目<select v-model="from" data-new-from @change="named"><option value="">不关联</option><option v-for="p in calculated" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
   </template>
   <fieldset v-else-if="own.length"><legend>加入的项目</legend><label v-for="c in own" :key="c.id" class="tick"><input type="checkbox" v-model="members" :value="c.id">{{c.name}}</label></fieldset>
   <p v-if="message" role="alert">{{message}}</p>
   <div class="row end"><button type="submit" class="act main" :disabled="busy">{{busy?'正在新建…':kind==='project'?'新建，并接入设备':'新建园区'}}</button><button type="button" class="act" @click="emit('cancel')">取消</button></div>
  </section>
 </form>
</template>
<style scoped src="./projectPages.css"></style>
<style scoped src="./projectForms.css"></style>
