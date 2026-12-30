<script setup lang="ts">
import {readingText} from './energyDisplay'
import {envelope} from './historyEnvelope'
import {computed,ref,watch} from 'vue';
import {stampLocal,readSeries,type Snapshot} from './pointHistory';
const props=defineProps<{snapshot:Snapshot}>();
const quantity=ref(false),hover=ref<number>();
watch([()=>props.snapshot,quantity],()=>hover.value=undefined);
const unit=computed(()=>quantity.value?props.snapshot.unit:props.snapshot.selection.point.unit);
const data=computed(()=>readSeries(props.snapshot,quantity.value));
const time=(at:number)=>stampLocal(at).slice(props.snapshot.selection.end-props.snapshot.selection.start>86400?5:11);
const compact=(value:number)=>readingText(value)
const chart=computed(()=>{
 const rows=data.value;
 let low=Infinity,high=-Infinity;
 for(const {y} of rows)if(y!=null){low=Math.min(low,y);high=Math.max(high,y)}
 if(!Number.isFinite(low))return null;
 const margin=low===high?Math.max(.001,Math.abs(low)*.01):(high-low)*.08;
 low-=margin;high+=margin;
 const start=rows[0]!.at,end=rows.at(-1)!.at;
 const scale=(at:number)=>end===start?500:1000*(at-start)/(end-start);
 const level=(y:number)=>148*(high-y)/(high-low);
 let line='',area='',pending='',x0='',last='';
 const seal=()=>{if(pending){line+=pending;area+=pending+' L'+last+' 148 L'+x0+' 148 Z';pending=''}};
 for(const r of envelope(rows)){
  if(r.split||r.y==null)seal();
  if(r.y==null)continue;
  last=scale(r.at).toFixed(2);
  if(!pending)x0=last;
  pending+=(pending?' L':'M')+last+' '+level(r.y).toFixed(2)+' h0.01';
 }
 seal();
 const ticks=high-low;
 return {line,area,scale,level,values:[0,.25,.5,.75,1].map(t=>compact(high-t*ticks)),
   labels:end===start?[time(start)]:[0,.25,.5,.75,1].map(t=>time(Math.round(start+(end-start)*t)))};
});
function inspect(e:PointerEvent){
 if(!chart.value)return;
 const rect=(e.currentTarget as HTMLElement).getBoundingClientRect(),target=(e.clientX-rect.left)/rect.width*1000;
 let a=0,b=data.value.length-1;
 const dist=(i:number)=>Math.abs(chart.value!.scale(data.value[i]!.at)-target);
 while(a<b){const i=Math.floor((a+b)/2);if(dist(i)<=dist(i+1))b=i;else a=i+1}
 hover.value=a;
}
const mark=computed(()=>{
 const row=hover.value===undefined?null:data.value[hover.value];
 if(!chart.value||!row)return null;
 return {x:chart.value.scale(row.at)/10,y:row.y!=null?chart.value.level(row.y)/1.48:null,
   text:stampLocal(row.at)+'  ·  '+(row.y==null?'无有效值':compact(row.y)+' '+unit.value)};
});
</script>
<template>
<section class="graph" :class="{amount:quantity}">
 <div class="legend">
  <h3>变化趋势 <span>{{unit}}</span></h3>
  <span v-if="mark" class="value">{{mark.text}}</span>
  <div class="pick">
   <button type="button" :aria-pressed="!quantity" @click="quantity=false">末次读数</button>
   <button type="button" :aria-pressed="quantity" @click="quantity=true">{{snapshot.label}}</button>
  </div>
 </div>
 <div v-if="chart" class="canvas">
  <div class="axis"><span v-for="(y,i) in chart.values" :key="i">{{y}}</span></div>
  <div class="plot" @pointermove="inspect" @pointerleave="hover=undefined">
   <svg preserveAspectRatio="none" viewBox="0 0 1000 148" role="img" :aria-label="snapshot.selection.point.name+(quantity?snapshot.label:'末次读数')+'变化趋势'">
    <defs><linearGradient id="history-gradient" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".29"/><stop offset="1" stop-color="currentColor" stop-opacity=".02"/></linearGradient></defs>
    <path d="M0 0H1000 M0 37H1000 M0 74H1000 M0 111H1000 M0 148H1000" fill="none" stroke="#dbe5ee" stroke-dasharray="4 4"/>
    <path :d="chart.area" fill="url(#history-gradient)"/>
    <path :d="chart.line" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
   </svg>
   <div v-if="mark" class="pin" :style="{left:mark.x+'%'}"><i v-if="mark.y!=null" :style="{top:mark.y+'%'}"/></div>
   <div class="times" :class="{single:chart.labels.length===1}"><span v-for="(t,i) in chart.labels" :key="i">{{t}}</span></div>
  </div>
 </div>
 <p v-else>此时段没有可绘制的{{quantity?snapshot.label:'读数'}}。</p>
</section>
</template>
<style scoped>
.graph{--ink:#0a7463;padding:13px 20px 16px;border:1px solid #dbe5ee;background:#ffffff;border-radius:12px;color:#566f86;font-size:13px}
.amount{--ink:#1762b6}.legend,.pick,.times{display:flex;align-items:center}.legend{gap:14px;flex-wrap:wrap;margin-bottom:16px}
h3{margin:0;color:#102a43;font-size:16px}h3 span{font-size:13px;margin-left:7px;color:var(--ink)}.value{color:var(--ink);font-weight:600}
.pick{margin-left:auto;background:#eef2f7;padding:3px;border-radius:8px;gap:4px}.pick button{cursor:pointer;border:0;padding:5px 14px;background:transparent;color:#566f86;border-radius:6px;font:inherit}
.pick button[aria-pressed=true]{background:#e4edf6;color:var(--ink);font-weight:600}.pick button:hover{color:#102a43}
.canvas{display:grid;grid-template-columns:auto minmax(0,1fr);gap:15px;padding:3px 6px 24px 0;font-size:12px}
.axis{display:flex;align-items:end;flex-direction:column;justify-content:space-between;margin:-8px 0}
.plot{height:clamp(116px,17vh,210px);position:relative;color:var(--ink);cursor:crosshair}
svg{display:block;width:100%;height:100%;overflow:visible}.times{position:absolute;top:calc(100% + 8px);width:100%;justify-content:space-between;color:#566f86}.single{justify-content:center}
.pin{position:absolute;top:0;bottom:0;width:1px;pointer-events:none;background:#b7ecec88}.pin i{position:absolute;display:block;border:2px solid white;background:var(--ink);width:10px;height:10px;border-radius:50%;transform:translate(-50%,-50%)}
p{padding:30px 0;text-align:center}
@media(max-width:850px){.times span:nth-child(even){display:none}.legend{gap:6px}.value{order:3;flex-basis:100%}}
</style>
