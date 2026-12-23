<script setup lang="ts">
import {computed,defineComponent,h,nextTick,onMounted,onBeforeUnmount,ref,watch} from 'vue';
import {hourlySeriesSummary,loadHeatColor,seriesPeriodIndices,smoothLineSegments,energyDisplayValue} from '../../application/couplingProjection';
import WorkspacePanel from './WorkspacePanel.vue';
import type {WorkspacePreviewSection} from '../../components/workspacePreview';
import AnalysisPeriodPicker from './AnalysisPeriodPicker.vue';
import {chartAxisTicks,chartBandCells,paintChartBands,type ChartBandSource,type ChartMonthDetails} from '../../application/chartTime';
import {monthlyReferenceSegments} from '../../application/couplingBillDetails';
import {Exact} from '../../application/economicDecimal';
const props=withDefaults(defineProps<{loading?:boolean;emptyMessage?:string;allowHeatmap?:boolean;timestamps:readonly string[];values:readonly (string|null)[];label:string;unit?:string;previewMode?:boolean;heatReference?:string|null;heatReferences?:Record<string,string|null>;referenceLabels?:Record<string,string>;panelTitle?:string;previewSection?:WorkspacePreviewSection|undefined;panelSummary?:string;fixedView?:'TIMELINE';bandSource?:ChartBandSource|null|undefined;monthDetails?:ChartMonthDetails|undefined}>(),{unit:'kW',previewMode:false,allowHeatmap:true});
const emit=defineEmits<{ready:[]}>();
type Scale='MONTH'|'WEEK'|'DAY';
const view=ref<'GROUP'|'TIMELINE'|'HEATMAP'>(props.fixedView??'GROUP'),period=ref<{scale:Scale;anchor:string}>({scale:'MONTH',anchor:props.timestamps[0]?.slice(0,7)??''}),canvas=ref<HTMLCanvasElement>();
const scale=computed(()=>period.value.scale);
const Plain=defineComponent({setup(_,{slots}){return()=>slots.default?.();}});
const summary=computed(()=>{if(props.loading)return null;try{return hourlySeriesSummary(props.timestamps,props.values);}catch{return null;}});
const indices=computed(()=>seriesPeriodIndices(props.timestamps,period.value.scale,period.value.anchor));
const referenceSegments=computed(()=>props.previewMode&&props.heatReferences?monthlyReferenceSegments(props.timestamps,indices.value,props.heatReferences,props.referenceLabels):[]);
const referenceLegend=computed(()=>referenceSegments.value.filter((s,i,rows)=>rows.findIndex(r=>r.month===s.month)===i));
const display=(value:string|null)=>{if(value===null)return '缺失';if(props.unit==='kW'||props.unit==='kWh')return energyDisplayValue(value,'缺失');const [whole,fraction='']=Exact.of(value).text(2).split('.');return `${whole}.${fraction.padEnd(2,'0')}`;};
const drawNumber=(value:string|null|undefined)=>{if(value===null||value===undefined)return null;const n=Number(value);return Number.isFinite(n)?n:null;};
const heatDisplay=(value:string|null|undefined)=>value==null?'—':Exact.of(value).text(0).replace(/\B(?=(\d{3})+(?!\d))/g,',');
const curveColor=(date:string)=>{let hash=0;for(const char of date)hash=(hash*31+char.charCodeAt(0))>>>0;return `hsl(${hash*137.508%360} 58% 42%)`;};
const Controls=()=>props.fixedView?null:h('div',{class:'controls','aria-label':'图表视图'},h('div',{class:'button-group',role:'group','aria-label':'图表类型','data-series-view-group':''},([['GROUP','曲线群'],['TIMELINE','时序图'],['HEATMAP','热力图']] as const).filter(([id])=>props.allowHeatmap||id!=='HEATMAP').map(([id,text])=>h('button',{type:'button',disabled:props.loading,'data-series-view':id,'aria-pressed':view.value===id,onClick:()=>{view.value=id;}},text))));
async function draw(){
 await nextTick();if(props.loading)return;if(!summary.value||props.emptyMessage){emit('ready');return;}const el=canvas.value;if(!el)return;const c=el.getContext('2d');if(!c)return;
 const selected=indices.value,dates=[...new Set(selected.map(i=>props.timestamps[i]!.slice(0,10)))];
 const w=1100,left=68,right=16,top=20,bottom=66,h=view.value==='HEATMAP'?Math.max(360,top+bottom+dates.length*22):360;el.width=w;el.height=h;c.clearRect(0,0,w,h);
 const values=selected.map(i=>drawNumber(props.values[i]));const finite=values.filter((v):v is number=>v!==null);if(view.value!=='HEATMAP')finite.push(...referenceSegments.value.map(s=>s.value));
 let min=finite.reduce((a,b)=>Math.min(a,b),0),max=finite.reduce((a,b)=>Math.max(a,b),0);if(max===min)max=min+1;
 const textStyle=getComputedStyle(el);c.font=`${textStyle.fontSize} ${textStyle.fontFamily}`;c.fillStyle='#526d80';c.strokeStyle='#dce6ee';c.lineWidth=1;
 if(view.value==='HEATMAP'){
  const dateRows=new Map(dates.map((d,i)=>[d,i]));
  const cw=(w-left-right)/24,ch=(h-top-bottom)/Math.max(dates.length,1);
  c.font=`400 ${Math.min(10,Number.parseFloat(textStyle.fontSize)||10)}px ${textStyle.fontFamily}`;c.textAlign='center';c.textBaseline='middle';
  for(const i of selected){const value=drawNumber(props.values[i]),x=Number(props.timestamps[i]!.slice(11,13)),y=dateRows.get(props.timestamps[i]!.slice(0,10))!;
   c.fillStyle=props.previewMode?loadHeatColor(props.values[i],props.heatReferences&&Object.hasOwn(props.heatReferences,props.timestamps[i]!.slice(0,7))?props.heatReferences[props.timestamps[i]!.slice(0,7)]:props.heatReference):value===null?'#d4dbe2':`hsl(${205-(value-min)/(max-min)*180} 68% ${88-(value-min)/(max-min)*44}%)`;c.fillRect(left+x*cw,top+y*ch,cw-.35,Math.max(ch-.2,.2));
   c.fillStyle='#06131b';c.fillText(heatDisplay(props.values[i]),left+(x+.5)*cw,top+(y+.5)*ch,cw-4);}
  c.textBaseline='alphabetic';
  paintChartBands(c,chartBandCells(props.timestamps,selected,props.bandSource,true),left,w-right,h-44);c.fillStyle='#526d80';c.textAlign='center';for(let hour=0;hour<24;hour++)c.fillText(`${hour}时`,left+(hour+.5)*cw,h-15);c.textAlign='right';c.textBaseline='middle';dates.forEach((date,row)=>c.fillText(date,left-6,top+(row+.5)*ch));c.textBaseline='alphabetic';c.textAlign='start';
 }else{
  const xSize=w-left-right,ySize=h-top-bottom;const y=(value:number)=>top+(max-value)/(max-min)*ySize;
  const ticks=10,dayDomain=view.value==='GROUP'||scale.value==='DAY';
  for(let tick=0;tick<=ticks;tick++){const value=min+(max-min)*tick/ticks,cy=y(value);c.beginPath();c.moveTo(left,cy);c.lineTo(w-right,cy);c.stroke();c.fillText(props.previewMode?display(value.toFixed(6)):value.toFixed(2),0,cy+4);}
  if(dayDomain)for(let hour=0;hour<24;hour++){const x=left+hour/23*xSize;c.beginPath();c.moveTo(x,top);c.lineTo(x,h-bottom);c.stroke();}
  const grouped=new Map<string,number[]>();
  if(view.value==='GROUP')for(const i of selected){const date=props.timestamps[i]!.slice(0,10);if(!grouped.has(date))grouped.set(date,[]);grouped.get(date)!.push(i);}
  const paths=view.value==='GROUP'?[...grouped.values()]:[selected];
  c.lineWidth=view.value==='GROUP'?1.25:1.5;
  for(const path of paths){c.strokeStyle=curveColor(props.timestamps[path[0]??0]?.slice(0,10)??'');let points:{x:number;y:number}[]=[];
   const flush=()=>{if(points.length){c.beginPath();c.moveTo(points[0]!.x,points[0]!.y);for(const s of smoothLineSegments(points))c.bezierCurveTo(s.c1.x,s.c1.y,s.c2.x,s.c2.y,s.to.x,s.to.y);c.stroke();points=[];}};
   path.forEach((i,j)=>{const value=drawNumber(props.values[i]);if(value===null){flush();return;}const x=left+(view.value==='GROUP'?Number(props.timestamps[i]!.slice(11,13))/23:j/(dayDomain?23:Math.max(path.length-1,1)))*xSize;points.push({x,y:y(value)});});flush();
  }
  if(referenceSegments.value.length){c.save();c.strokeStyle='#ad5b2a';c.lineWidth=1.75;c.setLineDash([7,4]);
  for(const segment of referenceSegments.value){const x1=view.value==='GROUP'?left:left+segment.start/(dayDomain?23:Math.max(selected.length-1,1))*xSize,x2=view.value==='GROUP'?w-right:left+segment.end/(dayDomain?23:Math.max(selected.length-1,1))*xSize;
   c.beginPath();c.moveTo(x1,y(segment.value));c.lineTo(x2,y(segment.value));c.stroke();}
  c.restore();}
  paintChartBands(c,chartBandCells(props.timestamps,selected,props.bandSource,dayDomain),left,w-right,h-44);
  c.fillStyle='#526d80';c.textAlign='center';
  if(dayDomain){for(let hour=0;hour<24;hour++)c.fillText(`${hour}时`,left+hour/23*xSize,h-15);}
  else{for(const tick of chartAxisTicks(props.timestamps,selected,el.getBoundingClientRect().width,false)){c.textAlign=tick.index===0?'left':tick.index===selected.length-1?'right':'center';c.fillText(tick.label,left+tick.index/Math.max(selected.length-1,1)*xSize,h-15);}}
  c.textAlign='start';
 }
 emit('ready');
}
watch([summary,indices,view,()=>props.heatReference,()=>props.heatReferences,()=>props.referenceLabels,()=>props.bandSource],draw,{flush:'post',immediate:true});
let fontObserver:MutationObserver|undefined,resizeObserver:ResizeObserver|undefined;
watch(canvas,el=>{resizeObserver?.disconnect();if(typeof ResizeObserver!=='undefined'&&el){resizeObserver=new ResizeObserver(()=>{void draw();});resizeObserver.observe(el);}},{flush:'post'});
onMounted(()=>{fontObserver=new MutationObserver(()=>{void draw();});fontObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-ui-font-size']});});
onBeforeUnmount(()=>{fontObserver?.disconnect();resizeObserver?.disconnect();});
</script>
<template>
 <component :is="panelTitle?WorkspacePanel:Plain" v-bind="panelTitle?{title:panelTitle,previewSection,summary:[label,panelSummary].filter(Boolean).join(' · '),unit}:{}">
 <template #views><div class="series-toolbar"><slot name="fields"/><Controls/><slot name="after-views"/></div></template><template #settings><slot name="settings"/></template>
 <div class="series-views" :aria-busy="loading||undefined">
  <Controls v-if="!panelTitle"/>
  <template v-if="loading"><div class="series-loading-chart" data-series-loading role="status">数据加载中……</div><div v-if="previewMode&&referenceLegend.length" class="reference-legend" aria-hidden="true" style="visibility:hidden"><span>负荷基准</span></div><AnalysisPeriodPicker v-model="period" :timestamps="timestamps" inert/></template>
  <template v-else-if="summary&&!emptyMessage">
   <canvas ref="canvas" width="1100" height="360" :data-point-count="indices.length" :data-series-anchor="period.anchor" :data-series-heatmap="view==='HEATMAP'?'':undefined" role="img" :aria-label="`${label}，${view==='GROUP'?'曲线群':view==='TIMELINE'?'时序图':'热力图'}，单位${unit}`"/>
   <div v-if="previewMode&&view!=='HEATMAP'&&referenceLegend.length" class="reference-legend" data-reference-legend><span v-for="row in referenceLegend" :key="row.month"><i aria-hidden="true"/>{{row.month}} {{row.label}}：{{display(String(row.value))}} {{unit}}</span></div>
   <AnalysisPeriodPicker v-model="period" :timestamps="timestamps" :month-details="monthDetails"/><p v-if="!panelTitle||summary.missingHours" class="caption"><template v-if="!panelTitle">{{label}} · 单位：{{unit}}</template><span v-if="summary.missingHours"> · {{summary.missingHours}} 个小时没有数据，图中留空。</span></p>
   <div v-if="view==='HEATMAP'&&previewMode" data-heat-legend class="heat-legend"><span>负荷比例</span><span>0%</span><span class="heat-gradient"/><span>100%</span><span>{{heatReferences?'基准按各月计费设置':'基准 '+(heatReference==null?'未填写':display(heatReference))+' '+unit}}；超过100%仍为红色，缺失为灰色。</span></div>
  </template>
  <p v-else class="empty" role="status">{{emptyMessage||'暂无可展示的小时数据，请先录入并采用资料。'}}</p>
 </div>
 </component>
</template>
<style scoped>
.series-loading-chart{aspect-ratio:1100/360;min-height:12rem;width:100%;display:grid;place-items:center;box-sizing:border-box;color:var(--yhc-text-muted,#526d80)}.controls :deep(button:disabled){opacity:1;cursor:default}
.series-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:.5em;background:var(--yhc-surface,#fff)}
.series-toolbar :deep(.climate-fields){display:flex;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.6rem .6rem 0 0;overflow:hidden}
.controls{display:flex;align-items:center;gap:.5em;flex-wrap:wrap;background:var(--yhc-surface,#fff)}.button-group{display:flex;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.6rem .6rem 0 0;overflow:hidden}button,select{font:inherit;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);padding:.5rem .7rem;min-height:2.75rem}button{cursor:pointer}.button-group button{border:0;border-radius:0;background:transparent}.button-group button[aria-pressed=true]{background:var(--yhc-surface,#fff);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}button:focus-visible,select:focus-visible,.table-scroll:focus-visible{outline:3px solid #237cab;outline-offset:2px}label{display:flex;gap:.5rem;align-items:center}.caption{color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-caption);line-height:1.6} .series-views{min-width:0;max-width:100%}canvas{font-size:var(--desktop-font-small);max-width:100%;width:100%;height:auto;min-height:12rem;display:block}.table-scroll{overflow:auto;max-width:100%;margin-top:1rem}table{border-collapse:collapse;white-space:nowrap;font-variant-numeric:tabular-nums;font-size:var(--desktop-font-small)}th,td{padding:.55rem .7rem;border:1px solid var(--yhc-line,#dce6ee);text-align:right}thead th{background:#edf4f8}tbody th{position:sticky;left:0;background:var(--yhc-surface,#fff)}.heat-legend{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-small)}.heat-gradient{width:8rem;height:.65rem;background:linear-gradient(to right,#2f9e44,#f2cf4a,#e4443a)}.empty{min-height:20rem;display:grid;place-items:center;box-sizing:border-box;padding:3rem 1rem;text-align:center;border:1px dashed var(--yhc-line,#cadce8);border-radius:.75rem;color:var(--yhc-text-muted,#526d80)}
.reference-legend{display:flex;gap:.5rem 1rem;flex-wrap:wrap;font-size:var(--desktop-font-caption);color:var(--yhc-text-muted,#526d80)}.reference-legend span{display:flex;align-items:center;gap:.4rem}.reference-legend i{display:inline-block;width:1.8rem;border-top:2px dashed #ad5b2a}
</style>
<style scoped>
/* Rendered header controls share these styles with the inline variant. */
.controls :deep(.button-group){display:flex;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.6rem .6rem 0 0;overflow:hidden}.controls :deep(button),.controls :deep(select){font:inherit;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);padding:.5rem .7rem;min-height:2.75rem}.controls :deep(button){cursor:pointer}.controls :deep(.button-group button){border:0;border-radius:0;background:transparent}.controls :deep(.button-group button[aria-pressed=true]){background:var(--yhc-surface,#fff);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}.controls :deep(label){display:flex;gap:.5rem;align-items:center}.controls :deep(:is(button,select):focus-visible){outline:3px solid #237cab;outline-offset:2px}
.controls :deep([data-series-data]){background:var(--yhc-blue-action,#176197);border-color:var(--yhc-blue-action,#176197);color:var(--yhc-on-primary,#fff)}
</style>
