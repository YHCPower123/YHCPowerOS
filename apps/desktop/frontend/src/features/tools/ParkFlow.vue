<script setup lang="ts">
import { computed, useId } from "vue";
import { fixed, type overview } from "./parkAnalysis";
import { palette } from "./parkMetrics";
import type { Reading } from "./systemAnalysis";

const props=defineProps<{factory?:boolean;summary:ReturnType<typeof overview>;kw:Reading[];soc:Reading;enabled:boolean[];live:boolean}>();
defineEmits<{open:[id:number]}>();
const uid=useId();
const nodes=[
 {id:0,title:"配电房进线",icon:"M12 2 5 22M12 2l7 20M3 8h18M1 13h22M6 20l10-7M18 20 8 13M2 13v2M22 13v2"},
 {id:2,title:"光伏发电",icon:"M5 6h14l3 11H2zM9 6 8 17m7-11 1 11M4 11h16M12 17v4M8 21h8"},
 {id:5,title:"风力发电",icon:"M12 10a2 2 0 1 0 .01 0M12 10 10 3l1-2 2 9M10 13l-8 4 1-2 7-4M14 12l8 4-2 1-7-3M12 14v8M9 22h6"},
 {id:1,title:"车间电表",icon:"M2 21V9l7-4v5l7-4v5h6v10zM18 11V3h3v8M6 15v2m5-2v2m5-2v2"},
 {id:4,title:"充电终端",icon:"M2 21h14M4 21V4q0-2 2-2h6q2 0 2 2v17M7 6h4M14 11h2q2 0 2 2v3a2 2 0 0 0 4 0V8l-3-4M10 10l-3 4h4l-2 3"},
 {id:-1,title:"其他负荷估算",icon:"M4 21V3h12v18m0-11h5v11H2M8 7h1m3 0h1M8 11h1m3 0h1M8 15h1m3 0h1M10 21v-3"}
];
const cell=computed(()=>props.kw[3]??null);
const direction=computed(()=>cell.value==null?"缺测":cell.value===0?"待机":cell.value>0?"放电":"充电");
const paths=computed(()=>{
 const {flow,incoming,splitConflict}=props.summary;
 const bus=Math.max(.001,(incoming.supply??0)+(flow.discharge??0));
 return [...nodes,{id:3,title:"储能",icon:""}].map((node,j)=>{
   const y=props.factory&&j<2?[98,202][j]!:[46,150,254][j%3]!;
   const slot=[96,133,170][j%3]!;
   const d=j===6?"M500 273V172":j<3
    ? "M192 "+y+" C322 "+y+" 336 "+slot+" 470 "+slot
    : "M530 "+slot+" C664 "+slot+" 678 "+y+" 808 "+y;
   const n=node.id<0?flow.rest:props.kw[node.id]??null;
   const arrow=j===6?"":("translate("+(j<3?329.5:670.5)+" "+(y+slot)/2+") rotate("+Math.atan2((j<3?1:-1)*(slot-y),153)*180/Math.PI+")");
   const ok=n!=null&&flow.load!=null&&!(splitConflict&&j>=3&&j<6);
   const fraction=ok?Math.min(1,Math.abs(n)/bus):0;
   const target=props.factory?(node.id===-1?10:node.id===1?12:node.id):node.id;
   const title=props.factory?(node.id===-1?"空压机":node.id===1?"生产工艺":node.id===0?"电网购电":node.title):node.title;
   return {...node,target,title,d,n,ok,arrow,width:4+fraction*46,color:palette[node.id]??"#65dbbc"};
 });
});
</script>
<template>
 <div class="rivers" data-park-flow>
  <svg class="routes" viewBox="0 0 1000 320" preserveAspectRatio="none" aria-hidden="true">
   <g v-for="p in paths" v-show="!factory||p.id!==5" :key="p.id" fill="none" :style="{color:p.color}">
    <path :d="p.d" stroke="#45667c" stroke-dasharray="3 6" opacity=".55"/>
    <g v-if="p.ok && p.n" :data-current="p.id">
     <defs>
       <linearGradient :id="uid+'tube'+p.id" x1="0%" x2="100%" y1="0%" y2="0%" gradientUnits="userSpaceOnUse">
        <stop offset=".18" stop-color="currentColor" stop-opacity=".65"/>
        <stop offset=".5" stop-color="currentColor" stop-opacity=".22"/>
        <stop offset=".82" stop-color="currentColor" stop-opacity=".65"/>
       </linearGradient>
     </defs>
     <path :d="p.d" stroke="currentColor" opacity=".10" :stroke-width="p.width+9"/>
     <path :d="p.d" :stroke="'url(#'+uid+'tube'+p.id+')'" :stroke-width="p.width"/>
     <path :d="p.d" stroke="currentColor" stroke-width="1.5"/>
     <path v-if="p.arrow" :transform="p.arrow" d="M-8 -6L-1 0 -8 6M1 -6L8 0 1 6" stroke="#f4ffff" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.7"/>
     <path v-if="live" :d="p.d" class="travel" :class="{reverse:p.id===3&&p.n<0}" stroke="#e0ffff"
       stroke-linecap="round" stroke-width="3" stroke-dasharray="9 54"/>
    </g>
   </g>
  </svg>
  <div class="core" data-load>
   <svg viewBox="-110 -110 220 220" aria-hidden="true">
    <circle r="102" fill="#0a263b" stroke="#24506a"/>
    <circle r="95" fill="#071c30" stroke="#53c7d6" stroke-width="5" stroke-dasharray="1 5.03" opacity=".7"/>
    <circle r="86" fill="none" stroke="#397390" stroke-width="1.5"/>
    <circle r="103" fill="none" stroke="#6ef9ef" stroke-width="3.5" stroke-dasharray="75 86.8" transform="rotate(24)"/>
    <path d="M-15 -49h30m-30 98h30" stroke="#5eb2c5" stroke-width="2"/>
   </svg>
   <span>终端负荷估算</span><strong>{{fixed(summary.flow.load)}}</strong><small>kW</small>
  </div>
  <component v-show="!factory||p.id!==5" :is="p.target<0?'div':'button'" v-for="(p,j) in paths.slice(0,6)" :key="p.id"
    :data-flow="p.target<0?undefined:p.target" :data-residual="p.id<0?'':undefined" class="node"
    :type="p.target<0?undefined:'button'" :style="{top:(factory&&j<2?30.625+j*32.5:j%3*32.5+14.375)+'%','--hue':p.color}"
    :class="{right:j>=3}" @click="p.target>=0 && $emit('open',p.target)">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="p.icon"/></svg>
    <div><span>{{p.title}}</span>
     <b>{{p.id<0&&summary.splitConflict?'待核':p.id>=0&&!enabled[p.id]?'停用':fixed(p.n)}} <small v-if="p.n!=null">kW</small></b>
    </div>
  </component>
  <button type="button" class="storage" data-flow="3" @click="$emit('open',3)">
    <span class="case"><i v-if="soc!=null" :style="{width:soc+'%'}"/></span>
    <span v-if="cell" class="polarity" aria-hidden="true">{{cell>0?"↑":"↓"}}</span>储能{{!enabled[3]?'停用':direction}}
    <b v-if="cell!=null">{{fixed(Math.abs(cell))}} <small>kW</small></b>
    <span>SOC {{fixed(soc,1)}}{{soc!=null?'%':''}}</span>
  </button>
 </div>
</template>
<style scoped>
.rivers{position:relative;container-type:size;flex:1;isolation:isolate;min-width:0}
.routes{position:absolute;inset:0;height:100%;width:100%;pointer-events:none}
.travel{animation:move 1.65s infinite linear}
.travel.reverse{animation-direction:reverse}
@keyframes move{to{stroke-dashoffset:-63}}
@media(prefers-reduced-motion:reduce){.travel{animation:none}}
.core{position:absolute;left:50%;top:41.6%;transform:translate(-50%,-50%);width:min(23cqw,74cqh);min-width:min(18cqw,128px);aspect-ratio:1;
 display:flex;align-items:center;justify-content:center;flex-direction:column;color:#b2e3f0;
 font-size:clamp(12px,min(1.55cqw,5.4cqh),20px);line-height:1.3;border-radius:50%;
 background:radial-gradient(#176080,#0c344d);box-shadow:0 0 28px #30e0ff33,0 0 0 5px #3dc7db13}
.core svg{position:absolute;width:100%;inset:0;z-index:-1}
.core strong{font:650 2.15em/1.15 "Segoe UI",sans-serif;letter-spacing:-.015em;color:#f0ffff;text-shadow:0 0 19px #81eeff69}
.core small{font-size:.88em;color:#91c7e0}
.rivers .node,.rivers .storage{position:absolute;display:flex;align-items:center;gap:.75em;min-width:0;
 border:1px solid #315573;background:linear-gradient(104deg,#153959,#0a2037);border-radius:6px;
 color:#cee3f6;line-height:1.28;font-weight:400;font-size:clamp(12px,min(1.48cqw,5.1cqh),19px);white-space:nowrap}
.rivers .node{left:0;width:21.2%;height:25.5%;transform:translateY(-50%);padding:0 1.1cqw;
 border-left:3px solid var(--hue);text-align:left}
.node svg{width:3.25cqw;flex:none;stroke:var(--hue);fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.rivers .node.right{left:auto;right:0;border-left:1px solid #315573;border-right:3px solid var(--hue)}
.node b,.storage b{display:block;font:650 1.38em/1.3 'Segoe UI',sans-serif;color:var(--hue)}
.node small,.storage small{font-size:.65em;font-weight:400;color:#bbd6e7}
.rivers .storage{--hue:#68f6c2;bottom:0;left:50%;transform:translateX(-50%);background:#0d303c;border-color:#28695f;
 padding:.2em 1em;justify-content:center;height:17%;border-radius:24px;color:#9eefdc}
.storage b{font-size:1.21em}.storage span:last-child{color:#b4d7d9;font-size:.92em;border-left:1px solid #49707c;padding-left:.65em}
.polarity{font-size:1.22em;font-weight:bold;margin-inline:-.2em}.case{width:2.1em;height:1em;border:1px solid #72ffcf;border-radius:2px;padding:2px;position:relative}
.case:after{position:absolute;right:-4px;top:25%;height:50%;width:2px;background:#72ffcf;content:""}
.case i{background:#72ffcf;display:block;height:100%}
.rivers button:hover,.rivers button:focus-visible{border-color:var(--hue);background:#1a4057;box-shadow:0 0 15px #50d6fa33}
@container(min-width:661px) and (max-width:1050px) and (min-height:235px){
 .core{width:min(22cqw,181px);font-size:clamp(12px,1.55cqw,14px)}
}
@container(max-width:660px){
 .rivers .node{width:24%;padding:0 .5em}.node svg{display:none}.node b{font-size:1.2em}
 .core{width:28cqw}.core strong{font-size:1.6em}.rivers .storage{gap:.5em;padding:0 .65em}
}
@container(max-width:425px){
 .node b{font-size:1em}.rivers .node{width:26%;padding:0 .3em;font-size:11px}
 .core{width:32cqw;font-size:10px}.core strong{font-size:1.45em}
 .core svg path,.case{display:none}.rivers .storage{font-size:11px}.node small{font-size:.77em}
}
</style>
