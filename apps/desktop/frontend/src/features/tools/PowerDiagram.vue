<script setup lang="ts">
import {computed} from "vue";
import {formatPoint, type Frame} from "./energyLab";
import {balance,palette,precision} from "./parkMetrics";
import {feeder} from "./systemAnalysis";
const props=defineProps<{frame:Frame|undefined;live:boolean;mw:boolean}>();
defineEmits<{open:[id:number]}>();
const reading=(i:number)=>props.frame?.v[i*2]??null;
const format=(n:number|null)=>n==null?'缺测':formatPoint(precision(Math.abs(n)/(props.mw?1000:1)));
const branches=computed(()=>{
 const battery=reading(3),m=props.frame?.metering;
 return [
 {id:0,label:m?"电网购电":"进线总表",x:13,y:14,p:reading(0)},
 {id:2,label:"光伏并网",x:m?50:38,y:14,p:reading(2)},
 ...(m?[]:[{id:5,label:"风电并网",x:62,y:14,p:reading(5)}]),
 {id:3,label:battery==null?"储能":battery<0?"储能充电":battery>0?"储能放电":"储能待机",x:87,y:14,p:battery},
 {id:m?12:1,label:m?"生产工艺":"车间分表",x:20,y:86,p:reading(1)},
 {id:4,label:"充电支路",x:50,y:86,p:reading(4)},
 {id:m?10:-1,label:m?"空压机":"其他负荷估算",x:80,y:86,p:feeder(props.frame).rest}
 ]});
</script>
<template>
 <div class="diagram" :class="{live}" aria-label="配电单线图，仅表示功率平衡">
  <svg viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
   <path d="M80 150H920" stroke="#83c9fd" stroke-width="4"/>
   <g v-for="b in branches" :key="b.id" :style="{color:palette[b.id]||'#adc4df'}">
    <path :d="'M'+b.x*10+' '+b.y*3+'V150'" stroke="currentColor" opacity=".5"/>
    <path v-if="b.p" :d="'M'+b.x*10+' '+b.y*3+'V150'" stroke="currentColor" class="flow" :class="{reverse:b.y>50||b.p<0}"/>
    <rect :x="b.x*10-6" y="144" width="12" height="12" fill="currentColor"/>
   </g>
  </svg>
  <div class="bus">终端负荷　<b>{{format(balance(frame).load)}}</b> {{mw?'MW':'kW'}}</div>
  <component v-for="b in branches" :key="b.id" :is="b.id<=0?'div':'button'" class="node"
    :data-branch="b.id" :style="{left:b.x+'%',top:b.y+'%','--line':palette[b.id]||'#adc4df'}"
    @click="b.id>0 && $emit('open',b.id)">
    <span>{{b.label}} {{b.id>0?'›':''}}</span>
    <b>{{format(b.p)}} <small>{{mw?'MW':'kW'}}</small></b>
  </component>
 </div>
</template>
<style scoped>
.diagram{flex:1;min-height:175px;position:relative;isolation:isolate;background:radial-gradient(#83b7ff29 1px,transparent 1px) center/15px 15px}
svg{position:absolute;width:100%;height:100%}
path{vector-effect:non-scaling-stroke;stroke-linecap:round;fill:none}
.flow{stroke-dasharray:5 12;stroke-width:2}
.live .flow{animation:current 1.3s linear infinite}.live .reverse{animation-direction:reverse}
@keyframes current{to{stroke-dashoffset:-34}}
@media(prefers-reduced-motion:reduce){.live .flow{animation:none}}
.bus,.diagram .node{position:absolute;transform:translate(-50%,-50%);text-align:center;background:#0c2541;border:1px solid #355776;border-radius:5px;font-size:.92em;line-height:1.34}
.diagram .node{width:22%;padding:.3em .1em;box-shadow:inset 0 2px var(--line)}
.node b{display:block;color:var(--line);font:600 1.19em 'Segoe UI',sans-serif}
.node small{font-size:.76em}.node:is(button):hover{background:#19446a}
.bus{left:50%;top:50%;padding:.43em .7em;background:#163c66;white-space:nowrap}
.bus b{font-size:1.2em}
@container(max-width:640px){.diagram{min-height:300px}.diagram .node{font-size:11px}.node small{display:block}}
</style>
