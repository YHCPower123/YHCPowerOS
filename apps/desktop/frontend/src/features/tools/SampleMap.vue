<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref} from 'vue'
import EnergyIcon from './EnergyIcon.vue'
import {spotOf,town} from './sampleMap'
export type Pin={id:string;source:string;name:string;value:string;icon:string;bad?:boolean;group?:string|undefined}
const props=defineProps<{pins:Pin[];groups:{id:string;name:string;value:string}[];inset:number[]}>()
const emit=defineEmits<{pick:[id:string];group:[id:string]}>()
const box=ref<HTMLElement>(),size=ref([1000,700])
let watcher:ResizeObserver|undefined
onMounted(()=>{if(typeof ResizeObserver==='undefined'||!box.value)return;watcher=new ResizeObserver(([e])=>{const r=e!.contentRect;if(r.width)size.value=[r.width,r.height]});watcher.observe(box.value)})
onBeforeUnmount(()=>watcher?.disconnect())
const shown=computed(()=>props.pins.flatMap(p=>{const at=spotOf(p.source);return at?[{...p,at}]:[]}))
const view=computed(()=>{
 const xs=shown.value.map(p=>p.at[0]),ys=shown.value.map(p=>p.at[1]),[w,h]=size.value as [number,number],[t,edge,b,l]=props.inset as [number,number,number,number],r=edge+(props.groups.length?0:110),m=shown.value.length>1?90:170
 if(!xs.length)return {k:1,x:0,y:0}
 const x0=Math.min(...xs)-m,x1=Math.max(...xs)+m+60,y0=Math.min(...ys)-m-(props.groups.length?50:0),y1=Math.max(...ys)+m*.6,k=Math.min((w-l-r)/(x1-x0),(h-t-b)/(y1-y0),2.2)
 return {k,x:l+(w-l-r)/2-(x0+x1)/2*k,y:t+(h-t-b)/2-(y0+y1)/2*k}
})
const place=([x,y]:[number,number])=>({left:x*view.value.k+view.value.x+'px',top:y*view.value.k+view.value.y+'px'})
const areas=computed(()=>[...new Set(shown.value.flatMap(p=>p.group?[p.group]:[]))].flatMap(id=>{
 const list=shown.value.filter(p=>p.group===id),xs=list.map(p=>p.at[0]),ys=list.map(p=>p.at[1])
 return list.length>1?[{id,x:Math.min(...xs)-80,y:Math.min(...ys)-75,w:Math.max(...xs)-Math.min(...xs)+200,h:Math.max(...ys)-Math.min(...ys)+130,group:props.groups.find(g=>g.id===id)}]:[]
}))
</script>
<template>
 <div ref="box" class="map"><svg aria-hidden="true"><rect width="100%" height="100%" fill="#eef3f7"/><g :transform="`translate(${view.x} ${view.y}) scale(${view.k})`" fill="none">
   <path :d="town.green" fill="#dbe9dc"/><path :d="town.houses" fill="#e1e8ef"/><path :d="town.river" stroke="#bcdcf2" stroke-width="54"/>
   <path :d="town.small.join('')" stroke="#d3dde7" stroke-width="13"/><path :d="town.small.join('')" stroke="#fff" stroke-width="9"/><path :d="town.roads.join('')" stroke="#c6d3df" stroke-width="27"/><path :d="town.roads.join('')" stroke="#fff" stroke-width="22"/><path :d="town.roads.slice(0,2).join('')" stroke="#f3c977" stroke-width="2.5"/>
   <rect v-for="a in areas" :key="a.id" :x="a.x" :y="a.y" :width="a.w" :height="a.h" rx="30" fill="#0d64b8" fill-opacity=".08" stroke="#0d64b8" stroke-opacity=".55" :stroke-width="1.6/view.k" :stroke-dasharray="`${6/view.k} ${5/view.k}`"/></g></svg>
  <button v-for="p in shown" :key="p.id" type="button" class="pin" data-web-allow :class="{bad:p.bad}" :data-pin="p.id" :style="place(p.at)" @click="emit('pick',p.id)"><i><EnergyIcon :name="p.icon"/></i><span :class="{quiet:groups.length&&p.group}">{{p.name}}<b>{{p.value}}</b></span></button>
  <template v-for="a in areas" :key="a.id"><button v-if="a.group" type="button" class="area" data-web-allow :style="place([a.x+a.w/2,a.y])" @click="emit('group',a.id)">{{a.group.name}}<b>{{a.group.value}}</b></button></template>
  <p :style="{right:inset[1]+'px',bottom:inset[2]+'px'}">示例地图，位置为虚构</p></div>
</template>
<style scoped>
.map,svg:not(i svg){position:absolute;inset:0;width:100%;height:100%}.map{overflow:hidden}
button{position:absolute;border:0;background:none;font:inherit;color:#16263a;cursor:pointer;white-space:nowrap;text-align:left}
.pin{display:flex;gap:6px;align-items:center;padding:0;transform:translate(-17px,-40px)}.pin i{width:34px;height:34px;border-radius:50% 50% 50% 0;rotate:-45deg;background:#0d64b8;color:#fff;display:grid;place-items:center;border:2px solid #fff;box-shadow:0 3px 8px #1b365d40}.pin i svg{rotate:45deg}.pin.bad i{background:#c26a00}
.pin span{background:#fffffff2;border-radius:6px;padding:2px 9px;font-size:13px;line-height:1.35}.pin b{display:block;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}.pin .quiet{display:none}.pin:hover .quiet,.pin:focus-visible .quiet{display:block}.pin:hover{z-index:2}.pin:hover span{color:#0d64b8}
.area{transform:translate(-50%,calc(-100% - 6px));padding:5px 13px;border-radius:8px;background:#0d64b8;color:#fff;font-size:13px;box-shadow:0 3px 12px #1b365d2e;text-align:center;z-index:1}.area b{display:block;font-size:14px;font-weight:600}
p{position:absolute;margin:0 0 8px;background:#ffffffc7;border-radius:4px;padding:1px 8px;font-size:12px;color:#4a617d}
</style>
