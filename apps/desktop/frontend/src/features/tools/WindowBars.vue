<script setup lang="ts">
import {computed} from "vue";
import {formatPoint, type Frame} from "./energyLab";
import {timeOf} from "./parkMetrics";
import type {Reading} from "./systemAnalysis";
const props=defineProps<{frames:Frame[];values:Reading[];name:string;unit:string;split?:boolean}>();
const scale=computed(()=>Math.max(...props.values.map(n=>Math.abs(n??0))));
const y=(v:number)=>(props.split?50:100)*(1-v/(scale.value||1));
const step=computed(()=>1000/Math.max(props.values.length,1));
const ready=computed(()=>props.values.some(x=>x!=null));
</script>
<template>
 <div data-series class="bars" :aria-label="name+' · '+unit">
  <template v-if="ready && frames.length>1">
    <div class="ylabel"><span>{{formatPoint(scale)}}</span><span v-if="split&&scale">0</span><span>{{split&&scale?'−'+formatPoint(scale):'0'}}</span></div>
    <div class="columns">
     <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
      <path d="M0 0H1000 M0 25H1000 M0 50H1000 M0 75H1000 M0 100H1000" stroke="#36536c" stroke-dasharray="3 4"/>
      <path :d="'M0 '+y(0)+'H1000'" stroke="#6286a1"/>
      <g v-for="(v,i) in values" :key="i" :transform="'translate('+step*i+',0)'">
       <rect v-if="v!=null" :y="Math.min(y(0),y(v))" :height="Math.max(.6,Math.abs(y(v)-y(0)))" :x=".09*step" :width=".82*step" rx="1"
         :fill="v<0?'#789fff':'var(--accent)'"/>
       <rect :width="step" height="100" fill="transparent" class="cursor">
         <title>{{timeOf(frames[i]!.at)}}　{{name}}　{{formatPoint(v)}} {{v===null?'':unit}}</title>
       </rect>
      </g>
     </svg>
     <div><span>{{timeOf(frames[0]!.at)}}</span><span>{{timeOf(frames.at(-1)!.at)}}</span></div>
    </div>
  </template>
  <span v-else style="margin:auto">读数不足</span>
 </div>
</template>
<style scoped>
.bars{display:flex;flex:1;gap:.85em;min-height:68px;padding:9px 5px 24px 0;font:12px/1.2 'Segoe UI',sans-serif;color:#9ab9ce}
.columns{position:relative;flex:1}
svg{width:100%;height:100%;position:absolute;overflow:visible}
path{vector-effect:non-scaling-stroke;fill:none}
.columns div,.ylabel{display:flex;justify-content:space-between}
.columns div{position:absolute;inset:calc(100% + 6px) 0 auto}
.ylabel{flex-direction:column;margin:-6px 0;text-align:right}
.cursor:hover{fill:#ffffff1d}
</style>
