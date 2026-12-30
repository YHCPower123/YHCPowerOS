<script setup lang="ts">
import {computed,nextTick,ref} from 'vue'
import {invoke} from '@tauri-apps/api/core'
/** Starts and stops collecting for one project, or for the chosen projects of a park. Other projects go on. */
export type Target={key:string;name:string;on:boolean}
const props=defineProps<{targets:Target[];park?:string|undefined;label?:string;detail?:string;live?:boolean;error?:boolean;compact?:boolean}>()
const emit=defineEmits<{changed:[]}>()
const dialog=ref<HTMLDialogElement|null>(null)
// The question keeps what was asked, whatever the state does meanwhile.
const asked=ref<{on:boolean;list:Target[]}|null>(null),picked=ref<string[]>([]),busy=ref(false),problem=ref('')
const running=computed(()=>props.targets.filter(t=>t.on)),stopped=computed(()=>props.targets.filter(t=>!t.on))
const verb=computed(()=>asked.value?.on?'开始':'停止')
async function ask(on:boolean){
 const list=(on?stopped:running).value.map(t=>({...t}))
 if(!list.length)return
 asked.value={on,list};picked.value=list.map(t=>t.key);problem.value=''
 await nextTick();dialog.value?.showModal?.()
}
function close(){if(busy.value)return;dialog.value?.close?.();asked.value=null}
async function confirm(){
 if(!asked.value||busy.value||!picked.value.length)return
 busy.value=true;problem.value=''
 try{await invoke('energy_collector_control',{op:asked.value.on?'plant_start':'plant_stop',arg:{sites:picked.value}});busy.value=false;close();emit('changed')}
 catch{problem.value=`没有${verb.value}采集，请稍后重试。`}
 finally{busy.value=false}
}
</script>
<template>
 <span v-if="park" class="group">
  <span role="status" class="state" :class="{ok:live,error}" :title="detail"><i aria-hidden="true"/>{{label}}</span>
  <button type="button" class="collect go" data-collect-all="start" :disabled="!stopped.length" @click="ask(true)">全部开始</button>
  <button type="button" class="collect" data-collect-all="stop" :disabled="!running.length" @click="ask(false)">全部停止</button>
 </span>
 <button v-else-if="compact" type="button" class="collect small" :class="{go:!running.length}" :data-collect-one="targets[0]?.key" @click="ask(!running.length)">{{running.length?'停止采集':'开始采集'}}</button>
 <button v-else type="button" class="collect one" data-collect :class="{ok:live,error}" :title="detail" @click="ask(!running.length)">
  <i aria-hidden="true"/><span role="status">{{label}}</span><b>{{running.length?'停止采集':'开始采集'}}</b></button>
 <dialog v-if="asked" ref="dialog" class="ask" aria-labelledby="collect-title" data-collect-dialog @cancel.prevent="close" @keydown.esc.stop>
  <h2 id="collect-title">{{verb}}「{{park??asked.list[0]!.name}}」的采集？</h2>
  <template v-if="park">
   <p>{{asked.on?'下面的项目会开始接收并保存读数。':'下面正在采集的项目会停止。停止期间没有新读数，也不发新告警。'}}</p>
   <label v-for="t in asked.list" :key="t.key"><input type="checkbox" v-model="picked" :value="t.key">{{t.name}}</label>
  </template>
  <p v-else>{{asked.on?'开始后接收并保存这个项目的读数。':'停止期间没有新读数，也不发新告警。已保存的历史不变。'}}</p>
  <p>其他项目不受影响。</p>
  <p v-if="problem" role="alert">{{problem}}</p>
  <div><button type="button" :disabled="busy" @click="close">取消</button>
   <button type="button" class="go" data-collect-confirm :disabled="busy||!picked.length" @click="confirm">{{busy?'请稍候…':park?`${verb} ${picked.length} 个项目`:verb+'采集'}}</button></div>
 </dialog>
</template>
<style scoped>
.group{display:flex;align-items:center;gap:.6em;flex-wrap:wrap;width:auto}
.state{display:flex;align-items:center;gap:.5em;width:auto;color:#795303;white-space:nowrap}.state.ok{color:#00755b}.state.error{color:#a43c30}
button.collect.collect{background:#f3f6fa;border-radius:6px;font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:.55em;padding:.45em .85em;border:1px solid #b9cadb;color:#102a43;white-space:nowrap}
button.collect.one{border-color:#d5c29e;color:#795303}
button.collect.ok{color:#00755b;border-color:#94d3c7}button.collect.error{color:#a43c30;border-color:#efb3ad}
button.collect.go.go{background:#0d64b8;border-color:#2b85bb;color:#fff}button.collect.small.small{padding:.25em .8em}
button.collect:disabled{opacity:.45;cursor:default}
i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor;flex:none}
.collect span{width:auto}
.collect b{padding-left:.65em;border-left:1px solid currentColor;color:#102a43}
.ask{width:min(29em,calc(100vw - 2rem));padding:1.4em 1.6em;border:1px solid #2f5f82;border-radius:12px;background:#f3f6fa;color:#102a43;box-shadow:0 18px 48px #102a4322;font-size:15px;white-space:normal;text-align:left}
.ask::backdrop{background:#102a4358}
.ask h2{margin:0 0 .6em;font-size:1.2em}.ask p{font-size:1em;line-height:1.7;color:#2b465f;margin:0 0 .6em}.ask [role=alert]{color:#a43c30}
.ask label{display:flex;align-items:center;gap:.7em;padding:.4em 0}.ask input{width:17px;height:17px;accent-color:#2b85bb}
.ask>div{display:flex;justify-content:flex-end;gap:.8em;margin-top:1.2em}
.ask button{border:1px solid #b9cadb;border-radius:6px;padding:.5em 1.2em;background:none;color:inherit;font:inherit;cursor:pointer}.ask button.go{background:#0d64b8;color:#fff}
.ask button:disabled{opacity:.5}
</style>
