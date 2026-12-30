<script setup lang="ts">
import {computed,ref} from 'vue'
import {readingText} from './energyDisplay'
import {timeOf} from './parkMetrics'
import {loadOf,type Tick} from './operations'
/** What covered the demand through the day: grid, storage and sun stacked, with the factory load as a line. */
const props=defineProps<{curve:Tick[]}>()
type Part={key:'grid'|'battery'|'pv';name:string;color:string}
const parts:Part[]=[{key:'grid',name:'电网购电',color:'#7d94a8'},{key:'battery',name:'储能放电',color:'#2a78d6'},{key:'pv',name:'光伏发电',color:'#c77f00'}]
const share=(t:Tick,key:Part['key'])=>t[key]==null?null:Math.max(0,t[key]!)
const points=computed(()=>props.curve.map(t=>{
 let sum=0
 const tops=parts.map(p=>{sum+=share(t,p.key)??0;return sum}),whole=parts.every(p=>share(t,p.key)!=null)
 return {t,tops,whole,load:loadOf(t)}
}))
/** A round step, so that the axis reads 0, 200, 400 and not 0, 193, 387. */
const step=computed(()=>{const top=Math.max(1,...points.value.flatMap(p=>[p.whole?p.tops[2]!:0,p.load??0])),raw=top/4,size=10**Math.floor(Math.log10(raw));return [1,2,2.5,5,10].map(n=>n*size).find(n=>n*4>=top)!})
const high=computed(()=>step.value*4),ticks=computed(()=>[4,3,2,1,0].map(n=>n*step.value))
const first=computed(()=>props.curve[0]?.at??0),span=computed(()=>Math.max(1,(props.curve.at(-1)?.at??0)-first.value))
const x=(at:number)=>1000*(at-first.value)/span.value,y=(v:number)=>200*(1-v/high.value)
/** Uninterrupted stretches; a quarter with a missing reading leaves a gap. */
const runs=<T,>(list:T[],ok:(v:T)=>boolean)=>list.reduce<T[][]>((all,v,i)=>{if(!ok(v))return all;if(!i||!ok(list[i-1]!))all.push([]);all.at(-1)!.push(v);return all},[]).filter(r=>r.length>1)
const areas=computed(()=>parts.map((p,k)=>({...p,paths:runs(points.value,v=>v.whole).map(run=>
 'M'+run.map(v=>x(v.t.at).toFixed(1)+' '+y(v.tops[k]!).toFixed(1)).join('L')+'L'+[...run].reverse().map(v=>x(v.t.at).toFixed(1)+' '+y(k?v.tops[k-1]!:0).toFixed(1)).join('L')+'Z')})))
const line=computed(()=>runs(points.value,v=>v.load!=null).map(run=>'M'+run.map(v=>x(v.t.at).toFixed(1)+' '+y(v.load!).toFixed(1)).join('L')))
/** Whole hours, set where they belong on the axis. */
const hours=computed(()=>{const every=[1,2,3,4,6].find(n=>span.value/3600/n<=6)??24;return Array.from({length:Math.floor(span.value/3600/every)+1},(_,i)=>first.value+i*every*3600)})
const over=ref<number>(),probe=computed(()=>over.value==null?undefined:points.value[over.value])
function inspect(e:PointerEvent){
 const box=(e.currentTarget as Element).getBoundingClientRect(),at=(e.clientX-box.left)/box.width*1000
 over.value=points.value.reduce((best,p,i)=>Math.abs(x(p.t.at)-at)<Math.abs(x(points.value[best]!.t.at)-at)?i:best,0)
}
</script>
<template>
 <div class="load-chart">
  <div class="legend"><span><i class="line" aria-hidden="true"/>工厂用电</span><span v-for="p in [...parts].reverse()" :key="p.key"><i :style="{background:p.color}" aria-hidden="true"/>{{p.name}}</span></div>
  <div class="frame"><div class="scale" aria-hidden="true"><span v-for="t in ticks" :key="t">{{t.toLocaleString('zh-CN')}}</span></div>
   <div class="plot" role="img" aria-label="当日工厂用电功率，以及电网、储能和光伏各供了多少" @pointermove="inspect" @pointerleave="over=undefined">
    <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
     <path v-for="t in ticks" :key="t" :d="`M0 ${y(t)}H1000`" class="rule"/>
     <template v-for="a in areas" :key="a.key"><path v-for="d in a.paths" :key="d" :d="d" :fill="a.color" class="area"/></template>
     <path v-for="d in line" :key="d" :d="d" class="load"/></svg>
    <div v-if="probe" class="probe" :style="{left:x(probe.t.at)/10+'%'}"><div :class="{flip:x(probe.t.at)>500}"><b>{{timeOf(probe.t.at).slice(0,5)}}</b>
     <span><i class="line"/>工厂用电 <em>{{readingText(probe.load)}}</em></span><span v-for="p in [...parts].reverse()" :key="p.key"><i :style="{background:p.color}"/>{{p.name}} <em>{{readingText(share(probe.t,p.key))}}</em></span>
     <span v-if="(probe.t.battery??0)<0"><i/>储能充电 <em>{{readingText(-probe.t.battery!)}}</em></span><span><i/>充电桩 <em>{{readingText(probe.t.ev)}}</em></span></div></div>
    <div class="time" aria-hidden="true"><span v-for="h in hours" :key="h" :style="{left:x(h)/10+'%'}">{{timeOf(h).slice(0,5)}}</span></div>
   </div></div>
 </div>
</template>
<style scoped>
.load-chart{display:flex;flex-direction:column;min-height:clamp(220px,22cqw,400px)}
.legend{display:flex;flex-wrap:wrap;gap:.3em 1.4em;margin:.5em 0 .9em;font-size:.93em;color:#2b465f}i{display:inline-block;width:12px;height:10px;border-radius:2px;margin-right:.5em;vertical-align:middle}i.line{height:3px;background:#102a43}
.frame{flex:1;display:flex;gap:10px;padding:6px 6px 24px 0;font-variant-numeric:tabular-nums}.scale{display:flex;flex-direction:column;justify-content:space-between;margin:-8px 0;text-align:right;color:#566f86;font-size:12px}
.plot{position:relative;flex:1;min-width:0}svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}path{vector-effect:non-scaling-stroke}
.rule{stroke:#dbe5ee;fill:none}.area{stroke:#fff;stroke-width:1.5;opacity:.82}.load{fill:none;stroke:#102a43;stroke-width:2.2;stroke-linejoin:round}
.time{position:absolute;inset:calc(100% + 7px) 0 auto;height:16px;color:#566f86;font-size:12px}.time span{position:absolute;transform:translateX(-50%)}.time span:first-child{transform:none}
.probe{position:absolute;top:0;bottom:0;border-left:1px dashed #b5dbe9;pointer-events:none;z-index:3}.probe>div{position:absolute;top:0;left:8px;display:grid;gap:.25em;padding:.6em .9em;background:#ffffff;border:1px solid #b9cadb;border-radius:6px;white-space:nowrap;font-size:.93em}.probe>div.flip{left:auto;right:8px}
.probe span{display:flex;align-items:center}.probe em{font-style:normal;font-weight:600;margin-left:auto;padding-left:1.4em}
</style>
