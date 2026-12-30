<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref,watch} from 'vue'
import type {PictureLoad,Schematic} from './schematic'
/** The light 3D picture of a project, its devices or its neighbours, with names and values beside the objects. */
export type Mark={id:string;name:string;value:string;bad?:boolean}
const props=defineProps<{picture:PictureLoad;marks:Mark[];flows:Partial<Record<'pv'|'bat'|'ev'|'grid'|'load',number>>;inset:number[]}>()
const emit=defineEmits<{pick:[id:string]}>()
const canvas=ref<HTMLCanvasElement>(),at=ref<Record<string,[number,number]>>({}),failed=ref(false)
let stage:Schematic|undefined,watcher:ResizeObserver|undefined,gone=false,drawn=''
// Readings change every second; the picture only when something in it looks different.
const look=()=>JSON.stringify([props.picture,props.inset,Object.entries(props.flows).map(([k,v])=>[k,Math.abs(v)>.5?Math.sign(v):0])])
function draw(){const next=look();if(!stage||next===drawn)return;drawn=next;stage.show({...props.picture,flows:props.flows,inset:props.inset,places:p=>{at.value=p}})}
onMounted(async()=>{
 try{
  const {createSchematic}=await import('./schematic.js')
  if(gone||!canvas.value)return
  stage=createSchematic(canvas.value);draw()
  watcher=new ResizeObserver(()=>stage?.resize());watcher.observe(canvas.value)
 }catch{failed.value=true}
})
watch(look,draw)
onBeforeUnmount(()=>{gone=true;watcher?.disconnect();stage?.stop()})
</script>
<template>
 <div class="stage"><canvas ref="canvas" aria-hidden="true"/>
  <template v-for="m in marks" :key="m.id"><button v-if="at[m.id]" type="button" data-web-allow :class="{bad:m.bad}" :data-mark="m.id" :style="{left:at[m.id]![0]+'px',top:at[m.id]![1]+'px'}" @click="emit('pick',m.id)"><span>{{m.name}}</span><b>{{m.value}}</b></button></template>
  <p v-if="failed">这台电脑打不开立体图。读数不受影响。</p></div>
</template>
<style scoped>
.stage,canvas{position:absolute;inset:0;width:100%;height:100%;display:block}.stage{overflow:hidden;background:linear-gradient(#fff,#f2f7fd 60%,#e6eff9)}
.stage button{position:absolute;transform:translate(-50%,calc(-100% - 12px));padding:3px 9px;border:0;border-radius:7px;background:#ffffffd9;color:#16263a;font:inherit;line-height:1.3;text-align:center;white-space:nowrap;cursor:pointer}
button span{display:block;font-size:12px;color:#4a617d}button b{font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}button:hover{background:#fff;box-shadow:0 3px 12px #1b365d2e;z-index:1}button.bad{background:#fff1d9}
button::after{content:"";position:absolute;left:50%;top:100%;height:12px;border-left:1px solid #7fb0ee}p{position:absolute;inset:40% 0 auto;text-align:center;color:#4a617d}
</style>
