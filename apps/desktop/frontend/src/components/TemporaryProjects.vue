<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {keepText} from '../application/webProjects';
import type {CloudProjectLoadState,CloudProjectState,TemporaryProject} from '../infrastructure/projectFiles';
const props=defineProps<{state?:CloudProjectState|null|undefined;loadState?:CloudProjectLoadState|undefined;loginRequired?:boolean|undefined;accountEpoch?:number|undefined;confirm?:((entry:TemporaryProject)=>Promise<void>)|undefined;receive?:((entry:TemporaryProject)=>Promise<void>)|undefined}>();
const emit=defineEmits<{'pending-count':[value:number|null]}>();
const readState=computed(()=>props.loadState??(props.state?'ready':'idle'));
const elapsed=ref(0),pending=ref(''),message=ref('');let received=performance.now(),generation=0;
watch(()=>props.state,()=>{received=performance.now();elapsed.value=0;},{immediate:true});
watch([()=>props.accountEpoch,()=>props.loginRequired],()=>{pending.value='';message.value='';generation++;});
const timer=window.setInterval(()=>elapsed.value=performance.now()-received,1000);onBeforeUnmount(()=>{generation++;window.clearInterval(timer);});
const now=computed(()=>Date.parse(props.state?.serverTime??'')+elapsed.value);
const remaining=(entry:TemporaryProject)=>Date.parse(entry.expiresAt)-now.value;
// Use the existing server clock/countdown; a missing clock is not zero projects.
// What this computer uploaded is already here; only projects made in the browser wait to be saved.
const waiting=computed(()=>(Array.isArray(props.state?.temporaryProjects)?props.state.temporaryProjects:[]).filter(entry=>entry.source!=='DESKTOP'));
const pendingCount=computed(()=>{
 if(props.loginRequired||readState.value!=='ready'||!props.state?.temporaryRelayEnabled||!Number.isFinite(now.value)||!Array.isArray(props.state.temporaryProjects))return null;
 const active=waiting.value.filter(entry=>entry.status==='ACTIVE');
 return active.some(entry=>!Number.isFinite(remaining(entry)))?null:active.filter(entry=>remaining(entry)>0).length;
});
watch(pendingCount,value=>emit('pending-count',value),{immediate:true});
const beijing=(value:string)=>Number.isFinite(Date.parse(value))?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)):'截止时间暂不可读';
function status(entry:TemporaryProject){if(entry.status==='ACKED')return '已保存到这台电脑';if(entry.status==='EXPIRED'||remaining(entry)<=0)return '暂存已到期';const timing=Number.isFinite(remaining(entry))?`剩余约 ${Math.ceil(remaining(entry)/86400000)} 天`:'正在核对服务器时间';return entry.visualSha256?`${timing} · 含场地设计，请先保存到电脑并打开场地设计检查`:timing;}
async function receive(entry:TemporaryProject){if(!props.receive||pending.value)return;const ticket=generation;pending.value=entry.versionId;message.value='';try{await props.receive(entry);if(ticket===generation)message.value='场地设计已保存到电脑。请打开场地设计检查，再重启桌面端后确认。';}catch(error){if(ticket===generation)message.value=String(error).includes('CONFLICT')?'电脑上的场地设计有不同的修改，两份都已保留。':'场地设计领取未完成，云端副本继续保留，请稍后重试。';}finally{if(ticket===generation)pending.value='';}}
async function confirm(entry:TemporaryProject){if(!props.confirm||pending.value)return;const ticket=generation;pending.value=entry.versionId;message.value='';try{await props.confirm(entry);if(ticket===generation)message.value='已确认项目完整保存到这台电脑。';}catch(error){if(ticket===generation)message.value=/LOCAL_(DRAFT|VISUAL)_CONFLICT/.test(String(error))?'电脑上已有不同的修改，两份都已保留。':String(error).includes('VISUAL')?'场地设计尚未完整恢复。云端副本继续保留。':'还没有确认是否保存成功，请重新打开项目库查看，暂时不要重复操作。';}finally{if(ticket===generation)pending.value='';}}
</script>
<template>
 <section class="temporary-projects" aria-label="云端暂存项目" :aria-busy="readState==='loading'">
  <header><div class="temporary-heading"><h2>云端暂存项目</h2><slot name="actions" /></div><p>云端临时{{ keepText(state ?? null) }}。请先打开项目检查，再确认已保存到这台电脑。以下为北京时间。</p></header>
  <p v-if="loginRequired" role="status">登录后查看云端暂存项目。</p>
  <p v-else-if="readState==='loading'" role="status">正在读取云端暂存项目…</p>
  <p v-else-if="readState==='error'" role="alert">云端暂存项目读取失败，请重新打开项目库。</p>
  <p v-else-if="readState==='idle'||!state" role="status">云端暂存项目尚未读取。</p>
  <p v-else-if="!state.temporaryRelayEnabled" role="status">当前环境暂未启用云端暂存。</p>
  <p v-else-if="!Array.isArray(state.temporaryProjects)" role="status">云端暂存项目还没有读取到，请稍后重新打开项目库。</p>
  <template v-else>
   <p v-for="notice in state.temporaryNotices" :key="notice.noticeId" role="status">到期提醒：{{ notice.count }} 个项目，最早截止 {{ beijing(notice.earliestDeadline) }}。{{ notice.saveInstruction }}</p>
   <ul><li v-for="entry in waiting" :key="entry.versionId"><div><strong>项目 {{ entry.projectId.slice(-8) }}</strong><p>{{ status(entry) }} · 截止 {{ beijing(entry.expiresAt) }}</p></div>
    <div v-if="entry.status==='ACTIVE'" class="temporary-actions"><button v-if="entry.visualSha256&&props.receive" type="button" data-temporary-receive :disabled="!!pending||!Number.isFinite(remaining(entry))||remaining(entry)<=0" @click="receive(entry)">领取场地设计</button>
    <button type="button" data-temporary-confirm :disabled="!!pending||!props.confirm||!Number.isFinite(remaining(entry))||remaining(entry)<=0||(!!entry.visualSha256&&!props.receive)" @click="confirm(entry)">{{ pending===entry.versionId?'正在处理…':'确认已保存到电脑' }}</button></div>
   </li></ul>
   <p v-if="!waiting.length" role="status">暂无待保存的云端项目。</p>
  </template>
  <p v-if="message" role="status">{{ message }}</p>
 </section>
</template>
<style scoped>
.temporary-projects{margin:1rem 0;padding:1.25rem;background:#f2f8ff;border:1px solid #bfd8f3;border-radius:12px;color:#20394e}.temporary-heading{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}.temporary-projects h2{margin:0 0 .4rem;font-size:1.05rem}.temporary-projects p{margin:.4rem 0;line-height:1.6;font-size:.9rem}.temporary-projects ul{padding:0;list-style:none}.temporary-projects li{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.75rem 0;border-top:1px solid #d6e4f1}.temporary-projects button{white-space:nowrap}button:disabled{opacity:.6}
@media(max-width:700px){.temporary-projects li{align-items:flex-start;flex-direction:column}}
.temporary-actions{display:flex;gap:.5rem;flex-wrap:wrap;justify-content:flex-end}
</style>
