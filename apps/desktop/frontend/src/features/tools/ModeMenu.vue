<script setup lang="ts">
import {nextTick,onBeforeUnmount,onMounted,ref} from 'vue'
import {modeNames,type Mode} from './campusDirectory'
defineProps<{mode:Mode}>()
const emit=defineEmits<{pick:[mode:Mode]}>()
const hints:Record<Mode,string>={operations:'看设备状态、告警和发电收益',carbon:'看能耗、碳排放和报告'}
const open=ref(false),root=ref<HTMLElement>(),button=ref<HTMLButtonElement>()
const items=()=>Array.from(root.value?.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]')??[])
async function toggle(){
 open.value=!open.value
 if(open.value){await nextTick();(items().find(b=>b.ariaChecked==='true')??items()[0])?.focus()}
}
function close(){open.value=false;button.value?.focus()}
function move(step:number){const list=items(),at=list.indexOf(document.activeElement as HTMLButtonElement);list[(at+step+list.length)%list.length]?.focus()}
function pick(mode:Mode){close();emit('pick',mode)}
const outside=(e:Event)=>{if(!root.value?.contains(e.target as Node))open.value=false}
onMounted(()=>document.addEventListener('pointerdown',outside))
onBeforeUnmount(()=>document.removeEventListener('pointerdown',outside))
</script>
<template>
 <div ref="root" class="modes" @keydown.esc="open&&($event.stopPropagation(),close())">
  <button ref="button" type="button" class="current" data-mode-menu aria-haspopup="menu" :aria-expanded="open" aria-label="管理方式" :title="'管理方式：'+modeNames[mode]" @click="toggle">
   {{modeNames[mode]}}<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>
  <div v-if="open" role="menu" aria-label="管理方式" class="menu" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
   <button v-for="(name,key) in modeNames" :key="key" type="button" role="menuitemradio" :aria-checked="mode===key" :data-mode="key" @click="pick(key)"><b>{{name}}</b><small>{{hints[key]}}</small></button>
   <p>设备和历史数据两种模式共用，随时可以切换。</p>
  </div>
 </div>
</template>
<style scoped>
.modes{position:relative;margin-left:1em;flex:none}
button.current.current{font:inherit;cursor:pointer;display:flex;align-items:center;gap:.6em;padding:.45em .9em;border:1px solid #b9cadb;border-radius:6px;background:#e4edf6;color:#102a43;font-weight:600;white-space:nowrap}
.current[aria-expanded=true] svg{transform:rotate(180deg)}
.menu{position:absolute;top:calc(100% + 6px);left:0;z-index:20;width:19em;padding:6px;background:#fff;border:1px solid #b9cadb;border-radius:8px;box-shadow:0 14px 34px #102a4322}
.menu button{display:block;width:100%;margin:0 0 4px;padding:.6em .8em;border:0;border-radius:6px;background:none;color:#102a43;font:inherit;text-align:left;cursor:pointer}
.menu button:hover,.menu button:focus-visible{background:#e4edf6}
.menu button[aria-checked=true]{background:#e3effb;color:#0d64b8}
.menu b,.menu small{display:block}.menu small,.menu p{color:#566f86;font-size:.9em}
.menu p{margin:0;padding:.4em .8em .3em;line-height:1.5}
</style>
