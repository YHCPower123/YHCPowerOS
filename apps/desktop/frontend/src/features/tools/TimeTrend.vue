<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {num,seriesColor} from './pointComparison';
import {stampLocal} from './pointHistory';
import type {TimeReport} from './timeCompare';

const props=defineProps<{result:TimeReport}>();
const cursor=ref<number>(),bars=ref(false);
watch(()=>props.result,()=>cursor.value=undefined);
const plot=computed(()=>{
 const {lines,rows}=props.result,n=rows.length;
 const values=rows.flatMap(r=>r.values.filter((v):v is number=>v!=null));
 if(!values.length)return null;
 const min=Math.min(...values),max=Math.max(...values);
 const pad=Math.max((max-min)*.12,Math.abs(max)*.005,.000001);
 const lo=bars.value?Math.min(0,min-pad):min-pad,hi=bars.value?Math.max(0,max+pad):max+pad;
 const y=(n:number)=>(hi-n)/(hi-lo)*152;
 const x=(i:number)=>(i+.5)*1000/n;
 const width=Math.min(34,720/n/lines.length);
 const series=lines.map((l,j)=>{
  const marks:{x:number;y:number;bar:number;h:number;partial:boolean}[]=[];
  let d='',link=false;
  rows.forEach((row,i)=>{
   const cell=row.cells[j],v=row.values[j];
   if(!cell||v==null){link=false;return}
   d+=(link?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2);
   link=true;
   marks.push({x:x(i),y:y(v),bar:x(i)+width*(j-lines.length/2),h:y(0)-y(v),partial:cell.seconds<cell.span});
  });
  return {name:l.name,d,marks,color:seriesColor(j)};
 });
 const step=Math.max(1,Math.ceil(n/7));
 return {n,series,width,x,ticks:rows.map((row,i)=>({i,text:row.label})).filter(t=>t.i%step===0),
  labels:[0,.25,.5,.75,1].map(t=>num(hi-(hi-lo)*t))};
});
function hover(e:PointerEvent){
 const box=(e.currentTarget as HTMLElement).getBoundingClientRect(),n=props.result.rows.length;
 cursor.value=Math.max(0,Math.min(n-1,Math.floor((e.clientX-box.left)*n/box.width)));
}
const tip=computed(()=>cursor.value===undefined?null:props.result.rows[cursor.value]);
</script>
<template>
 <section class="plot-card">
  <div class="heading">
   <strong>{{result.metric}}趋势 <small> / {{result.unit}}</small></strong>
   <span v-for="(line,i) in result.lines" :key="line.name" class="legend" :style="{color:seriesColor(i)}"><i/>{{line.name}}</span>
   <div class="style">
    <button type="button" :aria-pressed="!bars" @click="bars=false">折线</button>
    <button type="button" :aria-pressed="bars" @click="bars=true">柱状</button>
   </div>
  </div>
  <div v-if="plot" class="layout">
   <div class="labels"><span v-for="(y,i) in plot.labels" :key="i">{{y}}</span></div>
   <div class="surface" @pointermove="hover" @pointerleave="cursor=undefined">
    <svg viewBox="0 0 1000 152" preserveAspectRatio="none" role="img" aria-label="同一点位跨期趋势对比">
     <path stroke="#345169" stroke-dasharray="4 5" fill="none" d="M0 0H1000 M0 38H1000 M0 76H1000 M0 114H1000 M0 152H1000"/>
     <g v-for="(s,i) in plot.series" :key="s.name" :color="s.color">
      <template v-if="bars">
       <rect v-for="(m,j) in s.marks" :key="j" :x="m.bar" :y="Math.min(m.y,m.y+m.h)" :height="Math.max(.8,Math.abs(m.h))" :width="plot.width*.9" rx="2" fill="currentColor" :opacity="m.partial ? .6 : 1"/>
      </template>
      <template v-else>
       <path :d="s.d" fill="none" stroke="currentColor" :stroke-width="i?2:2.5" :stroke-dasharray="i===2?'6 4':undefined" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
       <circle v-for="(m,j) in s.marks" :key="j" :cx="m.x" :cy="m.y" :r="cursor!==undefined&&plot.x(cursor)===m.x?5:3" stroke="currentColor" stroke-width="1.6" :fill="m.partial?'#0a2036':'currentColor'"/>
      </template>
     </g>
    </svg>
    <span class="tick" v-for="t in plot.ticks" :key="t.i" :style="{left:plot.x(t.i)/10+'%',transform:t.i===0?'none':t.i===plot.n-1?'translateX(-100%)':'translateX(-50%)'}">{{t.text}}</span>
    <div class="guide" v-if="tip&&cursor!==undefined" :style="{left:plot.x(cursor)/10+'%'}">
     <div class="tip" :class="{flip:cursor>=plot.n/2}">
      <div v-for="(l,j) in result.lines" :key="l.name">
       <b :style="{color:seriesColor(j)}">{{l.name}}　{{num(tip.values[j])}} {{result.unit}}</b>
       <small v-if="tip.cells[j]">{{stampLocal(tip.cells[j]!.from)}} · {{tip.cells[j]!.status}}</small>
       <small v-else>无对应时段</small>
      </div>
     </div>
    </div>
   </div>
  </div>
  <p v-else>此点位在所选期间没有读数，请换一个时间。</p>
 </section>
</template>
<style scoped>
.plot-card{border:1px solid #284059;border-radius:11px;background:linear-gradient(105deg,#0c263b,#0b1d32);padding:10px 18px 12px}
.heading,.legend,.style{display:flex;align-items:center;gap:7px}.heading{gap:22px;flex-wrap:wrap;margin-bottom:16px}
strong{font-size:15px}small,.labels,.tick,p{font-weight:400;color:#a3bed3;font-size:12px}
.legend{font-size:13px}.legend i{width:8px;height:8px;border-radius:50%;background:currentColor}.style{margin-left:auto;gap:2px}
button{background:transparent;border:1px solid transparent;color:#b5cde3;border-radius:6px;cursor:pointer;padding:4px 12px;font-size:13px}
button[aria-pressed=true]{color:#80f3d9;border-color:#295b64;background:#123a48}
.layout{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;margin-right:4px;padding-bottom:24px}
.labels{display:flex;flex-direction:column;justify-content:space-between;align-items:flex-end;margin:-9px 0;line-height:18px}
.surface{position:relative;cursor:crosshair;height:clamp(124px,17vh,230px)}svg{width:100%;height:100%;display:block;overflow:visible}
.tick{position:absolute;top:calc(100% + 8px);white-space:nowrap}.guide{pointer-events:none;position:absolute;top:0;bottom:0;border-left:1px dashed #bddde6}
.tip{position:absolute;z-index:3;left:12px;top:0;padding:9px 13px;border:1px solid #395c79;border-radius:8px;width:max-content;background:#041524f7;box-shadow:0 7px 12px #08122077;font-size:13px}
.flip{left:auto;right:12px}small{display:block}.heading small{display:inline}.tip>div+div{margin-top:6px}p{text-align:center;padding:25px}
@media(max-width:820px){.heading{gap:8px}.tick:nth-of-type(even){display:none}.tip{max-width:168px}}
</style>
