<script setup lang="ts">
import {computed,ref} from 'vue'
import AlarmSetup from './AlarmSetup.vue'
import {devicesOf,type Listing,type Summary} from './projectState'
/** What needs attention in one project, or in all projects of a park. */
const props=defineProps<{members:Listing[];states:Map<number,Summary>;park?:boolean;owner:string}>()
const emit=defineEmits<{open:[plan:number]}>()
const rows=computed(()=>props.members.map(site=>({site,state:props.states.get(site.plan)!})))
const issues=computed(()=>rows.value.flatMap(r=>r.state.issues.map(i=>({...i,site:r.site}))))
const quiet=computed(()=>rows.value.filter(r=>r.state.switchable&&!r.state.on).map(r=>r.site.name).join('、'))
const own=computed(()=>devicesOf(props.owner).map(d=>d.id))
const form=ref<InstanceType<typeof AlarmSetup>>(),note=ref(''),problem=ref('')
async function save(){const why=await form.value!.save();problem.value=why;note.value=why?'':'告警设置已保存。'}
defineExpose({dirty:computed(()=>!!form.value?.dirty),save:async()=>{await save();return !problem.value},cancel:()=>form.value?.cancel()})
</script>
<template>
 <div class="page" data-project-alarms>
  <section class="panel"><h2>需要处理 <small>{{issues.length}} 项{{members.some(m=>m.sample)&&issues.length?' · 示例告警':''}}</small></h2>
   <ul v-if="issues.length" class="issues"><li v-for="i in issues" :key="i.site.plan+i.id" :class="i.state"><div><b>{{park?i.site.name+' · ':''}}{{i.device}}：{{i.text}}</b><p>{{i.advice}}</p></div><button v-if="park" type="button" class="act" @click="emit('open',i.site.plan)">进入项目</button></li></ul>
   <p v-else>{{members.length?'目前没有需要处理的设备。':'园区里还没有项目。'}}</p>
   <p v-if="quiet" class="warned">{{quiet}}已停止采集，停止期间不发新告警，这里是停止前最后一次的状态。</p></section>
  <section v-if="own.length" class="sheet">
   <AlarmSetup ref="form" part="rules" :devices="own"/>
   <p v-if="problem" role="alert">{{problem}}</p><p v-else-if="note" role="status">{{note}}</p>
   <button v-if="form?.dirty" type="button" class="act main" :disabled="form.saving" data-save-alarms @click="save">保存告警设置</button></section>
  <p v-else-if="!park&&!members.some(m=>m.sample)">接入设备后，可以在这里给每个点位设置上下限。</p>
  <p>声音、弹窗和微信接收人在「配置管理 → 告警提醒」里设置，对全部项目有效。</p>
 </div>
</template>
<style scoped src="./projectPages.css"></style>
<style scoped>.sheet{background:#f7fafd;color:#203650;border-radius:9px;padding:16px;color-scheme:light}.sheet [role=alert]{color:#a03a19}.sheet p{color:#50697e}.sheet .act{margin-top:12px}.warned{margin-top:.8em!important}</style>
