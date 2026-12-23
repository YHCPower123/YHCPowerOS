<script setup lang="ts">
import { computed, ref, useId } from "vue";
import { formatPoint, type Frame } from "./energyLab";
import { timeOf, type Series } from "./parkMetrics";

const props=defineProps<{frames:Frame[];lines:Series[];unit:string;small?:boolean}>();
const id=useId();
const over=ref<number>();
const bounds=computed(()=>{
 const nums=props.lines.flatMap(l=>l.values).filter((v):v is number=>v!==null);
 if(!nums.length)return null;
 const a=Math.min(...nums),b=Math.max(...nums),pad=Math.max(.001,(b-a)*.12,a===b?Math.abs(a)*.015:0);
 return {low:a>=0?Math.max(a-pad,0):a-pad,high:b+pad};
});
const x=(i:number)=>{
 const f=props.frames;
 return 1000*(f[i]!.at-f[0]!.at)/Math.max(1,f.at(-1)!.at-f[0]!.at);
};
const y=(v:number)=>200*(bounds.value!.high-v)/(bounds.value!.high-bounds.value!.low);
const curves=computed(()=>props.lines.map(l=>{
 const paths:string[]=[];
 let drawing=false;
 l.values.forEach((v,i)=>{
   if(v===null){drawing=false;return;}
   const p=x(i).toFixed(2)+" "+y(v).toFixed(2);
   if(!drawing)paths.push("M"+p+"h.05");else paths[paths.length-1]+=" L"+p;
   drawing=true;
 });
 const last=l.values.at(-1);
 return {paths,fill:paths.length===1&&!l.values.includes(null)?paths[0]+" L1000 200H0Z":"",color:l.color,last:last==null?null:y(last)};
}));
const ticks=computed(()=>bounds.value?[0,.5,1].map(t=>formatPoint(bounds.value!.high-t*(bounds.value!.high-bounds.value!.low))):[]);
const cursor=computed(()=>over.value==null?null:Math.max(0,Math.min(props.frames.length-1,over.value)));
function inspect(e:PointerEvent){
 const box=(e.currentTarget as Element).getBoundingClientRect();
 const p=(e.clientX-box.left)/box.width*1000;
 let j=0;
 for(let i=1;i<props.frames.length;i++)if(Math.abs(x(i)-p)<Math.abs(x(j)-p))j=i;
 over.value=j;
}
</script>
<template>
  <div class="trace" :class="{micro:small}" data-series :aria-label="lines.map(l=>l.name).join('、')+'趋势 '+unit">
    <template v-if="bounds && lines.some(l=>l.values.some((v,i)=>i>0&&v!=null&&l.values[i-1]!=null))">
      <div v-if="!small" class="scale"><span v-for="(t,i) in ticks" :key="i">{{t}}</span></div>
      <div class="plot" @pointermove="!small&&inspect($event)" @pointerleave="over=undefined">
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
          <path v-if="!small" d="M0 0H1000M0 50H1000M0 100H1000M0 150H1000M0 200H1000" stroke="#355571" stroke-dasharray="3 5"/>
          <path v-if="!small&&bounds.low<0&&bounds.high>0" :d="'M0 '+y(0)+'H1000'" stroke="#769bb3"/>
          <g v-for="(line,i) of curves" :key="i">
            <defs><linearGradient :id="id+'g'+i" x1="0" x2="0" y1="0" y2="1">
              <stop :stop-color="line.color" stop-opacity=".25"/><stop offset="1" :stop-color="line.color" stop-opacity=".01"/>
            </linearGradient></defs>
            <path v-if="line.fill" :d="line.fill" :fill="'url(#'+id+'g'+i+')'"/>
            <path v-for="p of line.paths" :key="p" :d="p" :stroke="line.color" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </g>
        </svg>
        <template v-if="!small">
          <template v-for="(line,i) in curves" :key="i">
            <i v-if="line.last!=null" :style="{top:line.last/2+'%',color:line.color}"/>
          </template>
          <div v-if="cursor!==null&&frames[cursor]" class="probe" :style="{left:x(cursor)/10+'%'}">
            <div :class="{flip:x(cursor)>500}">{{timeOf(frames[cursor]!.at)}}
              <div v-for="l in lines" :key="l.name" :style="{color:l.color}">{{l.name}}　{{formatPoint(l.values[cursor]??null)}} {{unit}}</div>
            </div>
          </div>
          <div class="time"><span>{{timeOf(frames[0]!.at)}}</span><span>{{timeOf(frames.at(-1)!.at)}}</span></div>
        </template>
      </div>
    </template>
    <span v-else-if="!small" class="empty">读数不足</span>
  </div>
</template>
<style scoped>
.trace{display:flex;flex:1;min-height:60px;align-items:stretch;gap:9px;color:#88a9c4;font:12px/1.2 'Segoe UI',sans-serif;font-variant-numeric:tabular-nums;padding:8px 8px 21px 0}
.trace.micro{padding:0;min-height:0;height:35px;flex:0 1 32%;pointer-events:none}
.plot{position:relative;min-width:0;flex:1}
svg{width:100%;height:100%;position:absolute;inset:0;overflow:visible}
path{vector-effect:non-scaling-stroke}.micro path{stroke-width:1.4}
.scale,.time{display:flex;justify-content:space-between}
.scale{flex-direction:column;margin:-6px 0;text-align:right}
.time{position:absolute;inset:calc(100% + 6px) 0 auto}
.plot i{position:absolute;right:-3px;width:6px;height:6px;margin-top:-3px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.probe{pointer-events:none;position:absolute;top:0;bottom:0;border-left:1px dashed #b5dbe9;z-index:3}
.probe>div{position:absolute;top:0;left:5px;background:#06172bf5;border:1px solid #2b536f;color:white;padding:7px 10px;white-space:nowrap;line-height:1.7;border-radius:5px}
.probe>div.flip{right:6px;left:auto}.empty{margin:auto}
</style>
