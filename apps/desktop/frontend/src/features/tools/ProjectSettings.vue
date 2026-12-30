<script setup lang="ts">
import {computed,nextTick,ref} from 'vue'
import {changeDirectory,changeProject,parkOwner,removePark,removeProject,saved,type Campus,type Enterprise} from './campusDirectory'
import {devicesOf} from './projectState'
import PlaceForm from './PlaceForm.vue'
import type {Place} from './projectPlaces'
/** Name, members and removal of one project or park. Saved on the spot. */
const props=defineProps<{org?:Enterprise|undefined;park?:Campus|undefined}>()
const emit=defineEmits<{removed:[]}>()
const name=ref(props.park?.name??props.org?.name??''),members=ref([...props.park?.members??[]]),note=ref(''),problem=ref('')
const place=ref<Place|undefined>((props.park??props.org)?.place),form=ref<InstanceType<typeof PlaceForm>>()
const own=computed(()=>saved.value.companies.filter(c=>!c.hidden)),word=computed(()=>props.park?'园区':'项目')
const list=computed(()=>saved.value.parks.filter(p=>p.members.includes(props.org?.id??'')).map(p=>p.name).join('、'))
function result(ok:boolean){note.value=ok?'已保存':'';problem.value=ok?'':'没有保存成功，请重试。';return ok}
function save(){
 const text=name.value.trim(),park=props.park,org=props.org
 if(!text||text.length>48){problem.value='请输入 1 至 48 字的名称。';return}
 if(form.value?.wrong){problem.value='请先改正具体位置。';return}
 if((park?saved.value.parks:own.value).some(c=>c.id!==(park??org)!.id&&c.name===text)){problem.value='名称已存在。';return}
 result(park?changeDirectory(d=>{
  const row=d.parks.find(p=>p.id===park.id)
  if(!row)return
  for(const c of d.companies)if(row.members.includes(c.id)!==members.value.includes(c.id))c.standalone=true
  row.name=text;row.members=[...members.value]
  if(place.value)row.place=place.value;else delete row.place
 }):changeProject(org!,{name:text,place:place.value as Place}))
}
const asking=ref(false),dialog=ref<HTMLDialogElement|null>(null)
async function ask(){
 if(props.park&&devicesOf(parkOwner(props.park.id)).length){problem.value='园区里还有公用设备，请先在「设备与接口」里删除。';return}
 asking.value=true;await nextTick();dialog.value?.showModal?.()
}
function close(){dialog.value?.close?.();asking.value=false}
function remove(){const ok=props.park?removePark(props.park.id):removeProject(props.org!.id);close();if(result(ok))emit('removed')}
</script>
<template>
 <div class="page" data-project-settings>
  <template v-if="org?.sample||park?.sample"><section class="panel"><h2>{{word}}设置</h2><p>示例{{word}}的名称和成员不能修改。可以单独停止采集。</p></section></template>
  <template v-else>
   <form class="panel" @submit.prevent="save">
    <h2>{{word}}设置</h2>
    <label>{{word}}名称<input v-model="name" data-rename maxlength="48" :aria-label="word+'名称'"></label>
    <PlaceForm ref="form" v-model="place"/>
    <fieldset v-if="park"><legend>成员项目</legend><label v-for="c in own" :key="c.id" class="tick"><input type="checkbox" v-model="members" :value="c.id">{{c.name}}</label>
     <p v-if="!own.length">还没有自己的项目。</p><p v-else>移出成员不会改动项目的设备和历史。</p></fieldset>
    <p v-else class="where">所属园区：{{list||'单独的项目'}}。在园区的「园区设置 → 基本信息」里加入或移出。</p>
    <p v-if="problem" role="alert">{{problem}}</p><p v-else-if="note" role="status">{{note}}</p>
    <div class="row end"><button type="submit" class="act main" data-save-project>保存</button></div>
   </form>
   <section class="panel head"><div><h2>删除{{word}}</h2><p>{{park?'成员项目保留，会变成单独的项目。':'设备和历史保留，可以在「全部项目」里恢复。'}}</p></div><button type="button" class="act danger" data-remove @click="ask">删除{{word}}</button></section>
  </template>
  <dialog v-if="asking" ref="dialog" class="panel" data-remove-dialog @cancel.prevent="close" @keydown.esc.stop><h2>删除「{{park?.name??org?.name}}」？</h2><p>{{park?'园区的合计和报告不再显示，成员项目不受影响。':'这个项目不再显示在菜单里，设备和历史保留。'}}</p>
   <div class="row end"><button type="button" class="act" @click="close">取消</button><button type="button" class="act danger" data-remove-confirm @click="remove">删除</button></div></dialog>
 </div>
</template>
<style scoped src="./projectPages.css"></style>
<style scoped src="./projectForms.css"></style>
<style scoped>dialog{color:#102a43;width:min(28em,calc(100vw - 2rem))}dialog::backdrop{background:#102a4358}.where{margin-top:.9em}.end{justify-content:flex-start}</style>
