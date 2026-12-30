<script setup lang="ts">
import {computed} from 'vue';
import type {Span} from './historyTotals';
const props=defineProps<{name:string;unit:string;color:string;series:(number|null)[];slots:Span[];cursor:number;field:string}>();
defineEmits<{pick:[number]}>();
const nums=computed(()=>props.series.filter((x):x is number=>x!=null));
const lo=computed(()=>Math.min(...nums.value)),hi=computed(()=>Math.max(...nums.value));
const pad=computed(()=>Math.max(.000001,(hi.value-lo.value)*.15,hi.value*.003));
const bottom=computed(()=>Math.max(0,lo.value-pad.value));
const top=computed(()=>hi.value+pad.value);
const x=(i:number)=>8+584*i/Math.max(1,props.series.length-1);
const y=(v:number)=>158-146*(v-bottom.value)/(top.value-bottom.value);
const fmt=(n:number|null|undefined)=>n==null?'—':Number(n.toPrecision(5)).toString();
const runs=computed(()=>{
 const groups:string[][]=[];
 props.series.forEach((v,i)=>{
  if(v==null)return;
  if(props.series[i-1]==null)groups.push([]);
  groups[groups.length-1]!.push(x(i)+','+y(v));
 });
 return groups;
});
const labels=computed(()=>props.slots.map((s,i)=>({label:s.label,i})).filter(({i})=>
 i===0||i===props.slots.length-1||i%Math.ceil(props.slots.length/5)===0&&props.slots.length-i>props.slots.length/7));
</script>
<template>
 <section class="trace" :style="{'--ink':color}">
  <div class="head"><b>{{name}}</b><span>{{unit}}</span><strong>{{fmt(series[cursor])}}</strong></div>
  <div class="plot" v-if="nums.length">
   <div class="scale"><span v-for="j in [1,.75,.5,.25,0]" :key="j">{{fmt(bottom+(top-bottom)*j)}}</span></div>
   <div class="canvas">
    <svg viewBox="0 0 600 170" preserveAspectRatio="none" role="img" :aria-label="name+'变化趋势'">
     <defs><linearGradient :id="'fade-'+field" x1="0" x2="0" y1="0" y2="1">
       <stop offset="0%" :stop-color="color" stop-opacity=".32"/><stop offset="100%" :stop-color="color" stop-opacity="0"/>
     </linearGradient></defs>
     <path v-for="i in 5" :key="i" :d="'M0 '+(12+36.5*(i-1))+'h600'" stroke="#dbe5ee" stroke-dasharray="4 4"/>
     <g v-for="(run,i) in runs" :key="'r'+i">
      <polygon :points="run[0]!.split(',')[0]+',158 '+run.join(' ')+' '+run.at(-1)!.split(',')[0]+',158'" :fill="'url(#fade-'+field+')'"/>
      <polyline :points="run.join(' ')" fill="none" :stroke="color" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
     </g>
     <path :d="'M'+x(cursor)+' 4V162'" stroke="#566f86" stroke-dasharray="4 3"/>
     <template v-for="(n,i) in series" :key="i">
      <circle v-if="n!=null" :cx="x(i)" :cy="y(n)" :r="cursor===i?5:2.7" :fill="cursor===i?'#7d94a8':'#dbe5ee'" :stroke="color" stroke-width="2"/>
     </template>
    </svg>
    <div class="axis"><span v-for="l in labels" :key="l.i" :style="{left:x(l.i)/6+'%'}">{{l.label}}</span></div>
    <div class="hit"><button v-for="(s,i) in slots" :key="i" type="button" :aria-label="s.label+' '+fmt(series[i])"
     @mouseenter="$emit('pick',i)" @focus="$emit('pick',i)" @click="$emit('pick',i)"></button></div>
   </div>
  </div>
  <div v-else class="empty">该时段暂无可计算的{{name}}</div>
 </section>
</template>
<style scoped>
.trace{background:#ffffff;border:1px solid #dbe5ee;padding:15px 21px 19px;border-radius:13px;min-width:0}
.head{display:flex;align-items:center;gap:12px;color:#566f86;font-size:13px}
.head b{color:#102a43;font-size:16px;border-left:3px solid var(--ink);padding-left:10px}
.head strong{margin-left:auto;color:var(--ink);font-size:20px}
.plot,.empty{display:flex;height:clamp(153px,21vh,340px);margin:14px 0 19px}
.empty{justify-content:center;align-items:center;color:#566f86}
.scale{display:flex;flex-direction:column;justify-content:space-between;padding:calc(1.45vh - 6px) 10px calc(1.45vh - 6px) 0;min-width:52px;text-align:right}
.canvas{flex:1;min-width:0;position:relative}
svg{width:100%;height:100%;overflow:visible}
.hit{position:absolute;inset:0;display:flex}
.hit button{display:block;flex:1;border:0;min-width:0;padding:0;background:none;cursor:crosshair}
.scale,.axis{font-size:12px;color:#566f86;font-variant-numeric:tabular-nums}
.axis span{position:absolute;top:102%;transform:translateX(-50%);white-space:nowrap}
.axis span:first-child{transform:translateX(-15%)}.axis span:last-child{transform:translateX(-85%)}
</style>
