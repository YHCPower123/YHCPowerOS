<script setup lang="ts">
import {computed,ref,onMounted} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {stampLocal} from './pointHistory';
import {evidence,levelName,names,phases,state,verbs,type Entry,type Action} from './alarmReport';

const props=defineProps<{entry:Entry}>();
const emit=defineEmits<{close:[];saved:[id:number]}>();
const panel=ref<HTMLDialogElement>(),actor=ref(''),text=ref(''),saving=ref(false),error=ref(''),discard=ref(false);
const stage=computed(()=>props.entry.stage||'new');
let lastPayload='',request='';
onMounted(()=>panel.value?.showModal?.());
function back(){
 if(saving.value)return;
 if(text.value.trim()&&!discard.value){discard.value=true;return}
 panel.value?.close();emit('close');
}
async function submit(type:Action['type']){
 if(saving.value)return;
 if(!actor.value.trim()){error.value='请填写本次操作人。';return}
 if(type!=='ack'&&!text.value.trim()){error.value='请填写处理记录。';return}
 const e=props.entry;
 const args={event:e.id,prior:e.actions[e.actions.length-1]?.id??0,type,actor:actor.value.trim(),text:text.value.trim()};
 const payload=JSON.stringify(args);
 saving.value=true;discard.value=false;error.value='';
 try{
  if(payload!==lastPayload){request=Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');lastPayload=payload}
  const result=await invoke<{id:number}>('energy_collector_control',{op:'alarm_action',arg:{...args,request}});
  if(!result?.id)throw Error();
  panel.value?.close();emit('saved',e.id);
 }catch{error.value='未能确认保存结果。内容已保留，可原样重试。若进度已变化，请返回刷新后核对。'}
 finally{saving.value=false}
}
</script>
<template>
 <dialog class="record" ref="panel" aria-label="告警处置" @cancel.prevent="back" @keydown.esc.stop>
  <header><b>告警处置　#{{entry.id}}</b><button :disabled="saving" aria-label="返回告警列表" @click="back">×</button></header>
  <div class="evidence">
   <div><b>{{entry.label}}</b><span>{{levelName(entry)}} · {{names[entry.kind]}}</span></div>
   <p>{{evidence(entry)}}</p>
   <small>{{stampLocal(entry.started)}} 触发　·　{{state(entry)}}　·　{{phases[stage]}}</small>
  </div>
  <h3>处理记录 · {{entry.actions?.length??0}}</h3>
  <div class="trail" v-if="entry.actions?.length">
   <article v-for="a in entry.actions" :key="a.id">
    <div><b>{{verbs[a.type]}}　{{a.actor}}</b><time>{{stampLocal(a.at)}}</time></div>
    <p v-if="a.text">{{a.text}}</p>
   </article>
  </div>
  <p v-else>尚未确认。请核对触发时的读数和判据。</p>
  <template v-if="stage!=='done'">
   <label>操作人 <small>本机填报</small>
    <input v-model="actor" placeholder="填写姓名或值班代号" maxlength="40" aria-label="操作人" :disabled="saving" @input="discard=false">
   </label>
   <label>{{stage==='new'?'确认说明（选填）':'处理记录（必填）'}}
    <textarea v-model="text" :disabled="saving" aria-label="处理说明" maxlength="500" rows="3" placeholder="记录核查情况、处理措施或结果" @input="discard=false"></textarea>
   </label>
  </template>
  <p class="hint">人工确认和处理不会解除告警。读数恢复后，系统会独立记录恢复时间。</p>
  <p v-if="error" role="alert">{{error}}</p>
  <footer v-if="discard"><span>放弃未保存的内容？</span><button @click="discard=false">继续编辑</button><button @click="back">放弃并返回</button></footer>
  <footer v-else>
   <button :disabled="saving" @click="back">返回</button>
   <button class="primary" v-if="stage==='new'" :disabled="saving" @click="submit('ack')">确认告警</button>
   <template v-else-if="stage!=='done'">
    <button :disabled="saving" @click="submit('note')">追加记录</button>
    <button class="primary" :disabled="saving" @click="submit('done')">完成处理</button>
   </template>
  </footer>
 </dialog>
</template>
<style scoped>
.record{padding:22px;width:min(560px,94vw);max-height:88vh;overflow:auto;border:1px solid #315877;border-radius:14px;background:#0a1e33;color:#e4f4ff;font:14px/1.55 "Microsoft YaHei UI",sans-serif;margin:auto;color-scheme:dark}
.record::backdrop{background:#000a16ad}
.record header,.record article>div,.evidence div,.record footer{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap}
.record header{font-size:18px}.record h3{font-size:15px;margin:18px 0 8px}.record p{font-size:14px;margin:5px 0;color:#d4e6f6;overflow-wrap:anywhere;white-space:pre-wrap}
.record .hint,.record small,.record time{color:#94b3cf;font-size:12px}.record footer{justify-content:flex-end;margin-top:16px}
.evidence{margin-top:15px;padding:13px;background:#112f48;border-radius:9px}
.evidence span{color:#ffcd83}.record label{display:block;margin:12px 0 6px}
.record input,.record textarea,.record button{color:#e5f4ff;background:#112d48;border:1px solid #355571;border-radius:6px;font:inherit;padding:7px 12px;cursor:pointer}
.record input,.record textarea{width:100%;display:block;margin-top:6px;resize:vertical;background:#081828;cursor:text;box-sizing:border-box}
.record button.primary{background:#63e1c8;color:#072934;font-weight:700}.record button:hover{border-color:#65e6d5}
.record button:disabled{opacity:.6}.record header button{padding:3px 10px}.record [role=alert]{color:#ffb29c}
.trail{max-height:22vh;overflow:auto}.record article{border-left:2px solid #3eb4bb;padding:5px 12px;margin:7px 0;background:#0c263e}
.record article b{color:#8ce5df;overflow-wrap:anywhere}
</style>
