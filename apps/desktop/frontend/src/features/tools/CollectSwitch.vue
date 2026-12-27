<script setup lang="ts">
import {nextTick,ref} from 'vue'
import {invoke} from '@tauri-apps/api/core'
/** The same switch as 配置管理 → 采集服务: one for all projects of this computer. */
const props=defineProps<{enabled:boolean;label:string;detail:string;live:boolean;error:boolean}>()
const emit=defineEmits<{changed:[]}>()
const dialog=ref<HTMLDialogElement|null>(null)
// The question keeps what was asked, whatever the state does meanwhile.
const asked=ref<'plant_start'|'plant_stop'|null>(null),busy=ref(false),problem=ref('')
async function ask(){
 asked.value=props.enabled?'plant_stop':'plant_start';problem.value=''
 await nextTick();dialog.value?.showModal?.()
}
function close(){if(busy.value)return;dialog.value?.close?.();asked.value=null}
async function confirm(){
 if(!asked.value||busy.value)return
 busy.value=true;problem.value=''
 try{await invoke('energy_collector_control',{op:asked.value,arg:{}});busy.value=false;close();emit('changed')}
 catch{problem.value=asked.value==='plant_start'?'没有开始采集，请稍后重试。':'没有停止采集，请稍后重试。'}
 finally{busy.value=false}
}
</script>
<template>
 <button type="button" class="collect" data-collect :class="{ok:live,error}" :title="detail" @click="ask">
  <i aria-hidden="true"/><span role="status">{{label}}</span><b>{{enabled?'停止采集':'开始采集'}}</b></button>
 <dialog v-if="asked" ref="dialog" class="ask" aria-labelledby="collect-title" data-collect-dialog @cancel.prevent="close" @keydown.esc.stop>
  <h2 id="collect-title">{{asked==='plant_start'?'开始采集？':'停止采集？'}}</h2>
  <p>{{asked==='plant_start'?'开始后持续接收并保存读数，这台电脑上的所有项目一起开始。':'停止后不再接收新读数，已保存的历史不变。这台电脑上的所有项目一起停止。'}}</p>
  <p v-if="problem" role="alert">{{problem}}</p>
  <div><button type="button" :disabled="busy" @click="close">取消</button>
   <button type="button" class="go" data-collect-confirm :disabled="busy" @click="confirm">{{busy?'请稍候…':asked==='plant_start'?'开始采集':'停止采集'}}</button></div>
 </dialog>
</template>
<style scoped>
button.collect.collect{background:#113452;border-radius:6px;font:inherit;cursor:pointer;display:flex;align-items:center;gap:.55em;padding:.45em .85em;border:1px solid #6b5a3a;color:#ffcf85;white-space:nowrap}
button.collect.ok{color:#5eebc1;border-color:#2c6a60}button.collect.error{color:#ffa698;border-color:#7d4a46}
.collect i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.collect span{width:auto}
.collect b{padding-left:.65em;border-left:1px solid currentColor;color:#eaf7ff}
.ask{width:min(27em,calc(100vw - 2rem));padding:1.4em 1.6em;border:1px solid #2f5f82;border-radius:12px;background:#0f2b45;color:#eaf7ff;box-shadow:0 18px 48px #0008;font-size:15px;white-space:normal}
.ask::backdrop{background:#030b17b0}
.ask h2{margin:0 0 .6em;font-size:1.2em}.ask p{font-size:1em;line-height:1.7;color:#c9dcea;margin:0 0 .6em}.ask [role=alert]{color:#ffa698}
.ask>div{display:flex;justify-content:flex-end;gap:.8em;margin-top:1.2em}
.ask button{border:1px solid #4d7694;border-radius:6px;padding:.5em 1.2em;background:none;color:inherit;font:inherit;cursor:pointer}.ask button.go{background:#14618f}
.ask button:disabled{opacity:.5}
</style>
