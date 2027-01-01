<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref} from 'vue'
import {readingText} from './energyDisplay'
/** Lines over a day, supplies stacked under the load, or bars per day. Values that are missing leave a gap. */
export type Line={name:string;color:string;values:(number|null)[]}
const props=defineProps<{type:'line'|'stack'|'bar';lines:Line[];over?:Line|undefined;at:number[];unit:string;now?:number|undefined;label:string;/** Bars of whole months. */months?:boolean}>()
const box=ref<HTMLElement>(),size=ref([800,220]),id=(n:number)=>Math.round(n*10)/10
let watcher:ResizeObserver|undefined
onMounted(()=>{if(typeof ResizeObserver==='undefined'||!box.value)return;watcher=new ResizeObserver(([e])=>{const r=e!.contentRect;if(r.width)size.value=[Math.round(r.width),Math.round(r.height)]});watcher.observe(box.value)})
onBeforeUnmount(()=>watcher?.disconnect())
const nice=(m:number)=>{const p=10**Math.floor(Math.log10(m||1)),q=m/p;return [1,1.2,1.6,2,2.4,3,4,5,6,8,10].find(k=>q<=k+1e-9)!*p}
const bar=computed(()=>props.type==='bar'),stacked=computed(()=>props.type!=='line')
const tops=computed(()=>{const base=props.at.map(()=>0);return props.lines.map(l=>l.values.map((v,i)=>{if(v==null)return [base[i]!,null] as const;if(!stacked.value)return [0,v] as const;const from=base[i]!;base[i]=from+Math.max(0,v);return [from,base[i]!] as const}))})
const range=computed(()=>{
 const all=[...tops.value.flatMap(l=>l.map(v=>v[1]??0)),...props.over?.values.map(v=>v??0)??[]],top=Math.max(0,...all)*1.02,low=stacked.value?0:Math.min(0,...all)*1.02
 if(low<0){const m=nice(Math.max(top,-low));return [-m,m] as const}
 return [0,nice(top||1)] as const
})
const left=computed(()=>Math.max(...ticks.value.map(t=>tickText(t).length))*7+14),bottom=22
const ticks=computed(()=>[0,.25,.5,.75,1].map(q=>range.value[0]+(range.value[1]-range.value[0])*q))
const tickText=(v:number)=>v.toLocaleString('zh-CN',{maximumFractionDigits:range.value[1]-range.value[0]<4?2:range.value[1]-range.value[0]<20?1:0})
const day=computed(()=>{const d=new Date((props.at[0]??0)*1000);d.setHours(0,0,0,0);return d.getTime()/1000})
const width=computed(()=>size.value[0]!-left.value-10),slot=computed(()=>width.value/Math.max(1,props.at.length))
const x=(at:number,i:number)=>left.value+(bar.value?(i+.5)*slot.value:(at-day.value)/86400*width.value)
const y=(v:number)=>10+(size.value[1]!-10-bottom)*(range.value[1]-v)/(range.value[1]-range.value[0])
const point=(i:number,v:number)=>id(x(props.at[i]!,i))+' '+id(y(v))
/** Uninterrupted stretches of a line. */
const runs=(values:(number|null)[])=>values.reduce<number[][]>((all,v,i)=>{if(v==null)return all;if(!i||values[i-1]==null)all.push([]);all.at(-1)!.push(i);return all},[]).filter(r=>r.length>1)
const shapes=computed(()=>props.lines.map((l,k)=>{
 const t=tops.value[k]!,list=runs(l.values)
 return {color:l.color,line:list.map(r=>'M'+r.map(i=>point(i,t[i]![1]!)).join('L')).join(''),area:list.map(r=>'M'+r.map(i=>point(i,t[i]![1]!)).join('L')+'L'+[...r].reverse().map(i=>point(i,t[i]![0])).join('L')+'Z').join(''),
  bars:bar.value?t.flatMap(([a,b],i)=>b==null||b<=a?[]:[{x:id(x(0,i)-Math.min(22,slot.value*.62)/2),y:id(y(b)),w:id(Math.min(22,slot.value*.62)),h:id(y(a)-y(b))}]):[]}
}))
const load=computed(()=>props.over?runs(props.over.values).map(r=>'M'+r.map(i=>point(i,props.over!.values[i]!)).join('L')).join(''):'')
const clock=(at:number)=>new Date(at*1000).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}),date=(at:number)=>new Date(at*1000).toLocaleDateString('zh-CN',props.months?{month:'long'}:{month:'numeric',day:'numeric'})
const marks=computed(()=>{
 if(bar.value){const each=Math.max(1,Math.ceil(props.at.length/(width.value/60)));return props.at.flatMap((at,i)=>i%each?[]:[{x:x(at,i),text:date(at)}])}
 const each=width.value>760?2:width.value>380?4:6;return Array.from({length:24/each},(_,i)=>({x:left.value+i*each/24*width.value,text:String(i*each).padStart(2,'0')+':00'}))
})
const over=ref<number>()
function probe(e:PointerEvent){
 const at=e.clientX-box.value!.getBoundingClientRect().left
 over.value=props.at.length?props.at.reduce((best,t,i)=>Math.abs(x(t,i)-at)<Math.abs(x(props.at[best]!,best)-at)?i:best,0):undefined
}
const found=computed(()=>over.value==null||props.at[over.value]==null?undefined:{x:x(props.at[over.value]!,over.value),title:bar.value?date(props.at[over.value]!):clock(props.at[over.value]!),rows:[...(props.over?[props.over]:[]),...[...props.lines].reverse()].map(l=>({name:l.name,color:l.color,value:l.values[over.value!]}))})
</script>
<template>
 <div ref="box" class="day-chart" role="img" :aria-label="label" @pointermove="probe" @pointerleave="over=undefined">
  <svg :viewBox="`0 0 ${size[0]} ${size[1]}`" aria-hidden="true">
   <g v-for="t in ticks" :key="t"><line :x1="left" :x2="size[0]!-10" :y1="y(t)" :y2="y(t)" :class="{zero:t===0}"/><text :x="left-8" :y="y(t)+4" text-anchor="end">{{tickText(t)}}</text></g>
   <template v-for="(s,k) in shapes" :key="k"><rect v-for="b in s.bars" :key="b.x" :x="b.x" :y="b.y" :width="b.w" :height="b.h" :fill="s.color" rx="1.5"/>
    <template v-if="!bar"><path v-if="type==='stack'||lines.length===1" :d="s.area" :fill="s.color" :opacity="type==='stack'?.85:.13"/><path v-if="type==='line'" :d="s.line" :stroke="s.color" fill="none" stroke-width="2" stroke-linejoin="round"/></template></template>
   <path v-if="load" :d="load" :stroke="props.over!.color" fill="none" stroke-width="2.4" stroke-linejoin="round"/>
   <text v-for="m in marks" :key="m.text" :x="m.x" :y="size[1]!-5" :text-anchor="bar||m.x>left?'middle':'start'">{{m.text}}</text>
   <g v-if="now&&!bar" class="now"><line :x1="x(now,0)" :x2="x(now,0)" y1="10" :y2="size[1]!-bottom"/><text v-if="size[0]!-x(now,0)>84" :x="x(now,0)+8" y="22">此刻 {{clock(now)}}</text></g>
   <line v-if="found" class="hover" :x1="found.x" :x2="found.x" y1="10" :y2="size[1]!-bottom"/>
  </svg>
  <div v-if="found" class="hint" :class="{flip:found.x>size[0]!/2}" :style="{left:found.x+'px'}"><b>{{found.title}}</b><span v-for="r in found.rows" :key="r.name"><i :style="{background:r.color}"/>{{r.name}}<em>{{readingText(r.value)}} {{unit}}</em></span></div>
 </div>
</template>
<style scoped>
.day-chart{position:relative;width:100%;height:240px;touch-action:pan-y}svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
line{stroke:#e2e8ef}line.zero{stroke:#b9c8d8}text{font-size:12px;fill:#5a6b7f;font-variant-numeric:tabular-nums}.now line{stroke:#0d64b8;stroke-width:1.5}.now text{fill:#0d64b8}.hover{stroke:#5a6b7f;stroke-dasharray:3 3}
.hint{position:absolute;top:0;margin-left:10px;z-index:5;display:grid;gap:2px;padding:8px 12px;border:1px solid #dbe5ee;border-radius:8px;background:#fff;box-shadow:0 6px 20px #1b365d2b;font-size:13px;white-space:nowrap;pointer-events:none}.hint.flip{margin-left:-10px;transform:translateX(-100%)}
.hint span{display:flex;align-items:center}.hint i{width:10px;height:10px;border-radius:3px;margin-right:7px}.hint em{font-style:normal;font-weight:600;margin-left:auto;padding-left:18px}
</style>
