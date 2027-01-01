<script setup lang="ts">
import {computed,ref} from 'vue'
import AlarmCenter from './AlarmCenter.vue'
import AlarmSetup from './AlarmSetup.vue'
import {devicesOf} from './projectState'
import type {Company} from './energyScope'
import type {Attention} from './operations'
/** What needs attention on this level, with the way to the device; below it the limits of one's own devices. */
const props=defineProps<{companies:Company[];one:boolean;owner:string|null}>()
const emit=defineEmits<{device:[plan:number,device:Attention];repair:[plan:number,device:Attention]}>()
const issues=computed(()=>props.companies.flatMap(c=>c.state.issues.map(i=>({...i,company:c}))).sort((a,b)=>Number(b.state==='fault')-Number(a.state==='fault')))
const quiet=computed(()=>props.companies.filter(c=>c.state.switchable&&!c.state.on).map(c=>c.name).join('、')),sample=computed(()=>props.companies.some(c=>c.org.sample))
const own=computed(()=>props.owner?devicesOf(props.owner).map(d=>d.id):[])
const form=ref<InstanceType<typeof AlarmSetup>>(),note=ref(''),problem=ref('')
async function save(){const why=await form.value!.save();problem.value=why;note.value=why?'':'告警设置已保存。'}
defineExpose({dirty:computed(()=>!!form.value?.dirty),save:async()=>{await save();return !problem.value},cancel:()=>form.value?.cancel()})
</script>
<template>
 <div class="col" data-project-alarms>
  <div class="g g4"><article class="card kv"><span>需要处理</span><strong>{{issues.length}} <em>条</em></strong></article><article class="card kv"><span>异常</span><strong>{{issues.filter(i=>i.state==='fault').length}} <em>条</em></strong></article><article class="card kv"><span>需要检查</span><strong>{{issues.filter(i=>i.state==='warn').length}} <em>条</em></strong></article></div>
  <section class="card"><div class="hd"><h2>实时告警</h2><small v-if="sample&&issues.length">示例告警</small></div>
   <div v-for="i in issues" :key="i.company.plan+i.id" class="al" :class="i.state"><div><b>{{one?'':i.company.name+' · '}}{{i.device}}：{{i.text}}</b><p>{{i.advice}}</p></div><button type="button" class="btn" data-web-allow :data-issue-device="i.id" @click="emit('device',i.company.plan,i)">查看设备</button><button type="button" class="btn" :data-repair="i.id" @click="emit('repair',i.company.plan,i)">建工单</button></div>
   <p v-if="!issues.length" class="note">{{companies.length?'目前没有需要处理的设备。':'还没有项目。'}}</p>
   <p v-if="quiet" class="note quiet">{{quiet}}已停止采集，停止期间不发新告警，这里是停止前最后一次的状态。</p></section>
  <section v-if="!sample" class="card"><div class="hd"><h2>点位告警</h2><small>这台电脑上全部项目</small></div><AlarmCenter/></section>
  <section v-if="own.length" class="card"><AlarmSetup ref="form" part="rules" :devices="own"/><p v-if="problem" role="alert" class="note">{{problem}}</p><p v-else-if="note" role="status" class="note">{{note}}</p><button v-if="form?.dirty" type="button" class="btn main" :disabled="form.saving" data-save-alarms @click="save">保存告警设置</button></section>
  <p v-else-if="one&&!sample" class="card note">接入设备后，可以在这里给每个点位设置上下限。</p>
  <p v-if="!sample" class="note">声音、弹窗和微信接收人在「配置管理 → 告警提醒」里设置，对全部项目有效。</p>
 </div>
</template>
<style scoped>.quiet{margin-top:12px}</style>
