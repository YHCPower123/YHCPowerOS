<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch,watchPostEffect} from 'vue';
import WorkspacePanel from './WorkspacePanel.vue';
import AnalysisPeriodPicker from './AnalysisPeriodPicker.vue';
import {chartAxisTicks,chartBandCells,paintChartBands,type ChartBandSource} from '../../application/chartTime';
import {businessValue,energyDisplayValue,modelLabel,seriesPeriodIndices,smoothLineSegments} from '../../application/couplingProjection';
import type {AnalysisPeriod,AnalysisTimeline} from '../../application/couplingAnalysisProjection';
import type {ModelCode} from '../../application/couplingTypes';
const props=withDefaults(defineProps<{data:AnalysisTimeline;spotPrices?:{label?:string;timestamps:readonly string[];prices:readonly(string|null)[]}|null|undefined;bandSource?:ChartBandSource|null|undefined;models?:readonly ModelCode[];modelData?:Partial<Record<ModelCode,AnalysisTimeline>>}>(),{models:()=>[],modelData:()=>({})});
const focus=ref<'COUPLED'|ModelCode>('COUPLED');
watch(()=>props.models,models=>{if(focus.value!=='COUPLED'&&!models.includes(focus.value))focus.value='COUPLED';},{deep:true});
const currentData=computed(()=>focus.value==='COUPLED'?props.data:props.modelData[focus.value]??{timestamps:props.data.timestamps,lines:[]});
const priceLine=computed(()=>{if(!props.spotPrices)return null;const rows=new Map(props.spotPrices.timestamps.map((t,i)=>[t.slice(5,13),props.spotPrices!.prices[i]??null]));const values=currentData.value.timestamps.map(t=>rows.get(t.slice(5,13))??null);return values.some(v=>number(v)!==null)?{key:'spotPrice',label:props.spotPrices.label??'实时电价',color:'#c05a71',values}:null;});
const lines=computed(()=>[...currentData.value.lines,...(priceLine.value?[priceLine.value]:[])]),selectedLine=ref<string|null>(null);
watch(lines,value=>{if(selectedLine.value&&!value.some(l=>l.key===selectedLine.value))selectedLine.value=null;});
const opacity=(key:string)=>selectedLine.value===null||selectedLine.value===key?1:.18;
const strokeWidth=(key:string)=>key==='spotPrice'?3.4:key==='coupled'?3.2:['original','afterRenewable'].includes(key)?3:1.6;
const dashed=(key:string)=>key==='afterRenewable'||key==='spotPrice';
const legendStyle=(key:string,color:string)=>({borderTop:`${strokeWidth(key)}px ${dashed(key)?'dashed':'solid'} ${color}`});
const period=ref<AnalysisPeriod>({scale:'MONTH',anchor:props.data.timestamps[0]?.slice(0,7)??''});
const canvas=ref<HTMLCanvasElement>(),tooltip=ref<HTMLElement>();
const hover=ref<{index:number;x:number;y:number}|null>(null);
const indices=computed(()=>seriesPeriodIndices(currentData.value.timestamps,period.value.scale,period.value.anchor));
const w=1100,h=350,left=68,right=90,top=26,bottom=66;
function number(v:string|null|undefined){return v==null?null:Number.isFinite(Number(v))?Number(v):null;}
const display=(v:string|null|undefined)=>energyDisplayValue(v??null,'缺失');
function priceDisplay(value:string|null|undefined){if(value==null)return '缺失';const formatted=businessValue(value,4);return formatted==='-'?'0.0000':formatted;}
const current=computed(()=>hover.value===null?null:indices.value[hover.value.index]);
async function draw(){
 await nextTick();const el=canvas.value;if(!el)return;const c=el.getContext('2d');if(!c)return;el.width=w;el.height=h;c.clearRect(0,0,w,h);c.setLineDash([]);c.globalAlpha=1;
 const selected=indices.value,values=currentData.value.lines.flatMap(l=>selected.map(i=>number(l.values[i]))).filter((v):v is number=>v!==null);
 let min=Math.min(0,...values),max=Math.max(0,...values);if(min===max)max=min+1;const padding=(max-min)*.05;max+=padding;if(min<0)min-=padding;
 const y=(v:number)=>top+(max-v)/(max-min)*(h-top-bottom),x=(i:number)=>left+i/Math.max(selected.length-1,1)*(w-left-right);
 const style=getComputedStyle(el);c.font=`400 11px ${style.fontFamily||'sans-serif'}`;c.lineWidth=1;c.strokeStyle='#dce6ee';c.fillStyle='#526d80';
 for(let tick=0;tick<=8;tick++){const value=min+(max-min)*tick/8,cy=y(value);c.beginPath();c.moveTo(left,cy);c.lineTo(w-right,cy);c.stroke();c.textAlign='right';c.fillText(Math.round(value).toLocaleString('en-US'),left-9,cy+4);}
 paintChartBands(c,chartBandCells(currentData.value.timestamps,selected,props.bandSource,period.value.scale==='DAY'),left,w-right,h-44);
 for(const tick of chartAxisTicks(currentData.value.timestamps,selected,el.getBoundingClientRect().width,period.value.scale==='DAY')){c.textAlign=tick.index===0?'left':tick.index===selected.length-1?'right':'center';c.fillStyle='#526d80';c.fillText(tick.label,x(tick.index),h-17);}
 c.strokeStyle='#9aafbd';c.beginPath();c.moveTo(left,y(0));c.lineTo(w-right,y(0));c.stroke();
 if(priceLine.value){
  const prices=selected.map(i=>number(priceLine.value!.values[i])).filter((v):v is number=>v!==null);let low=Math.min(0,...prices),high=Math.max(0,...prices);if(low===high)high=low+1;const pad=(high-low)*.05;high+=pad;if(low<0)low-=pad;
  const py=(v:number)=>top+(high-v)/(high-low)*(h-top-bottom);
  c.fillStyle=priceLine.value.color;c.textAlign='right';c.fillText('元/kWh',w-8,14);
  for(let tick=0;tick<=8;tick++){const value=low+(high-low)*tick/8;c.textAlign='left';c.fillText(value.toFixed(3),w-right+10,py(value)+4);}
  c.globalAlpha=opacity('spotPrice');c.strokeStyle=priceLine.value.color;c.lineWidth=strokeWidth('spotPrice');c.setLineDash([10,6]);let open=false;
  c.beginPath();selected.forEach((index,i)=>{const value=number(priceLine.value!.values[index]);if(value===null){open=false;return;}if(open)c.lineTo(x(i),py(value));else c.moveTo(x(i),py(value));open=true;});c.stroke();c.setLineDash([]);c.globalAlpha=1;
 }
 for(const line of currentData.value.lines){let points:{x:number;y:number}[]=[];c.globalAlpha=opacity(line.key);
  const flush=()=>{if(!points.length)return;const first=points[0]!,last=points[points.length-1]!,segments=smoothLineSegments(points);const trace=()=>{c.moveTo(first.x,first.y);for(const s of segments)c.bezierCurveTo(s.c1.x,s.c1.y,s.c2.x,s.c2.y,s.to.x,s.to.y);};
   c.beginPath();trace();c.lineTo(last.x,y(0));c.lineTo(first.x,y(0));c.closePath();const gradient=c.createLinearGradient(0,top,0,h-bottom);gradient.addColorStop(0,line.color+'32');gradient.addColorStop(.65,line.color+'10');gradient.addColorStop(1,line.color+'04');c.fillStyle=gradient;c.fill();c.beginPath();trace();c.strokeStyle=line.color;c.lineWidth=strokeWidth(line.key);c.setLineDash(line.key==='afterRenewable'?[8,5]:[]);c.stroke();points=[];};
  selected.forEach((index,i)=>{const value=number(line.values[index]);if(value===null){flush();return;}points.push({x:x(i),y:y(value)});});flush();
 }c.globalAlpha=1;c.setLineDash([]);
}
function point(event:PointerEvent){
 const box=canvas.value?.getBoundingClientRect();
 if(!box?.width||!indices.value.length){hover.value=null;return;}
 const x=event.clientX-box.left,y=event.clientY-box.top;
 const px=x/box.width*w;
 if(px<left||px>w-right){hover.value=null;return;}
 const index=Math.round((px-left)/(w-left-right)*(indices.value.length-1));
 hover.value={index,x,y};
}
function tooltipOffset(pointer:number,size:number,start:number,end:number){
 const gap=12;
 const preferred=pointer+gap+size<=end?pointer+gap:pointer-gap-size;
 return Math.max(start,Math.min(preferred,end-size));
}
watchPostEffect(()=>{
 const position=hover.value,element=tooltip.value,chart=canvas.value;
 if(!position||!element||!chart)return;
 const box=chart.getBoundingClientRect();
 const {width,height}=element.getBoundingClientRect();
 element.style.left=`${tooltipOffset(position.x,width,Math.max(0,-box.left),Math.min(box.width,window.innerWidth-box.left))}px`;
 element.style.top=`${tooltipOffset(position.y,height,Math.max(0,-box.top),Math.min(box.height,window.innerHeight-box.top))}px`;
});
watch([currentData,indices,lines,selectedLine,()=>props.bandSource],()=>{hover.value=null;void draw();},{flush:'post',immediate:true});
let observer:MutationObserver|undefined,resizeObserver:ResizeObserver|undefined;
onMounted(()=>{void draw();if(typeof ResizeObserver!=='undefined'&&canvas.value){resizeObserver=new ResizeObserver(()=>{void draw();});resizeObserver.observe(canvas.value);}observer=new MutationObserver(()=>{void draw();});observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-ui-font-size']});});
onBeforeUnmount(()=>{observer?.disconnect();resizeObserver?.disconnect();});
</script>
<template>
 <WorkspacePanel preview-section="first-year-timeline" title="运行时序图（首年）" :unit="priceLine?`kW；${priceLine.label}：元/kWh`:'kW'">
  <template #views><div class="timeline-controls"><div v-if="models.length" class="timeline-models" role="group" aria-label="本次耦合运行中的模型">
   <button type="button" data-timeline-model="COUPLED" :aria-pressed="focus==='COUPLED'" @click="focus='COUPLED'">耦合</button><button v-for="model in models" :key="model" type="button" :data-timeline-model="model" :aria-pressed="focus===model" @click="focus=model">{{modelLabel(model)}}</button>
  </div></div></template>
  <div class="timeline" @pointerleave="hover=null">
   <canvas ref="canvas" :width="w" :height="h" :data-point-count="indices.length" role="img" :aria-label="`首年运行时序，${period.anchor}，${lines.map(l=>l.label).join('、')}`" @pointermove="point"/>
   <p v-if="!indices.length" class="empty">本期间暂无运行数据。</p>
   <div v-if="current!==null&&current!==undefined" ref="tooltip" role="tooltip" class="timeline-tooltip"><strong>{{currentData.timestamps[current]?.slice(0,16).replace('T',' ')}}</strong><div v-for="line in lines" :key="line.key" :style="{opacity:opacity(line.key)}"><i :style="{background:line.color}"/>{{line.label}} <b>{{line.key==='spotPrice'?priceDisplay(line.values[current]):display(line.values[current])}}</b> {{line.key==='spotPrice'?'元/kWh':'kW'}}</div></div>
  </div>
  <AnalysisPeriodPicker v-model="period" :timestamps="currentData.timestamps"/>
  <template #legend><button v-for="line in lines" :key="line.key" type="button" class="line-legend" data-line-legend :data-line-key="line.key" :aria-pressed="selectedLine===line.key" @click="selectedLine=selectedLine===line.key?null:line.key"><i :style="{...legendStyle(line.key,line.color),opacity:opacity(line.key)}"/>{{line.label}}</button></template>
 </WorkspacePanel>
</template>
<style scoped>
.timeline{position:relative;min-width:0}canvas{width:100%;height:auto;display:block;font:inherit}.timeline-tooltip{position:absolute;width:max-content;max-width:100%;box-sizing:border-box;z-index:2;background:var(--yhc-surface,#fff);border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;padding:.7rem .8rem;font-size:var(--desktop-font-caption);box-shadow:0 .3rem 1rem #17394f1a;pointer-events:none}.timeline-tooltip div{margin-top:.3rem;display:flex;gap:.4rem;align-items:center}.timeline-tooltip b{font-weight:600;margin-left:auto}.line-legend{display:inline-flex;align-items:center;gap:.35rem;margin-left:.85rem;white-space:nowrap}.timeline-tooltip i{display:inline-block;height:.5rem;width:.8rem;border-radius:.15rem}.empty{color:var(--yhc-text-muted,#526d80);text-align:center;margin:0}:deep(.panel-views){background:transparent}:deep(.panel-legend){display:flex;flex-wrap:wrap;gap:.35rem 0}
.line-legend i{display:inline-block;width:1.2rem;height:0}.timeline-controls{display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:.5rem}.timeline-models{display:flex;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.65rem .65rem 0 0;overflow:hidden}.timeline-models button{border:0;border-radius:0;min-height:2.75rem;padding:.55rem .85rem;font:inherit;color:var(--yhc-text,#17394f);background:transparent;cursor:pointer}.timeline-models button[aria-pressed=true]{background:var(--yhc-surface,#fff);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}.timeline-models button:focus-visible{outline:2px solid var(--yhc-blue-action,#176197);outline-offset:-3px}
.line-legend{margin-left:0;border:1px solid var(--yhc-line,#dce6ee);border-radius:.4rem;min-height:2.2rem;padding:.4rem .65rem;font:inherit;color:var(--yhc-text,#17394f);background:var(--yhc-surface,#fff);cursor:pointer;transition:opacity .12s}.line-legend[aria-pressed=true]{border-color:var(--yhc-blue-action,#176197);background:var(--yhc-surface-tint,#e8f2fa)}.line-legend:focus-visible{outline:2px solid var(--yhc-blue-action,#176197);outline-offset:2px}:deep(.panel-legend){gap:.4rem}
</style>
