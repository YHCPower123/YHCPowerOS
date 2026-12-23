<script setup lang="ts">
import {computed} from "vue";
import {formatPoint, type Frame} from "./energyLab";
import {timeOf} from "./parkMetrics";
import {rounded,type Reading} from "./systemAnalysis";
const props=defineProps<{frames:Frame[];speed:Reading[];power:Reading[];unit:string}>();
const pairs=computed(()=>props.frames.flatMap((f,i)=>{
 const v=props.speed[i],p=props.power[i];
 return v==null||p==null?[]:[{index:i,at:timeOf(f.at),p,v}];
}));
function scale(ns:number[],digits:number){
 const min=Math.min(...ns),max=Math.max(...ns);
 const pad=Math.max((max-min)*.12,Math.pow(10,-digits));
 const lo=Math.max(0,min-pad),hi=max+pad;
 return {ticks:[0,.5,1].map(t=>rounded(lo+t*(hi-lo),digits)),at:(v:number)=>(v-lo)/(hi-lo)*100};
}
const x=computed(()=>scale(pairs.value.map(m=>m.v),2));
const y=computed(()=>scale(pairs.value.map(m=>m.p),props.unit==="kW"?2:5));
</script>
<template>
  <div class="scatter" data-series aria-label="风速与机组功率散点">
   <template v-if="pairs.length>1">
    <div class="vertical"><span v-for="t,i in y.ticks" :key="i">{{t}}</span></div>
    <div class="field">
     <i v-for="p in pairs" :key="p.index" :class="{recent:p.index===frames.length-1}"
       :title="p.at+'　'+p.v+' m/s　'+formatPoint(p.p)+' '+unit"
       :style="{bottom:y.at(p.p)+'%',left:x.at(p.v)+'%',opacity:0.35+0.65*(p.index+1)/frames.length}"/>
     <div class="horizontal"><span v-for="t,i in x.ticks" :key="i">{{t}}{{i===2?' m/s':''}}</span></div>
    </div>
   </template>
   <span v-else style="margin:auto">读数不足</span>
  </div>
</template>
<style scoped>
.scatter{flex:1;display:flex;gap:11px;padding:8px 8px 22px 0;min-height:80px;font:12px/1.2 'Segoe UI',sans-serif;color:#9ab9ce}
.field{flex:1;position:relative;border-left:1px solid #5b7a96;border-bottom:1px solid #5b7a96;
background:linear-gradient(#35537077 1px,transparent 1px),linear-gradient(90deg,#35537077 1px,transparent 1px);background-size:20% 25%}
.vertical,.horizontal{display:flex;justify-content:space-between}
.vertical{flex-direction:column-reverse;text-align:right;margin-block:-6px}
.horizontal{position:absolute;inset:calc(100% + 6px) 0 auto}
.field i{position:absolute;width:7px;height:7px;background:#45e6f4;transform:translate(-50%,50%);border-radius:50%}
.field .recent,.field i:hover{width:11px;height:11px;background:#ffd687;box-shadow:0 0 0 4px #ffcd7136,0 0 16px #ffcd7160;z-index:2}
</style>
