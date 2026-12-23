<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {stampLocal} from './pointHistory';
import {scaleFor,seriesColor,num,type Comparison} from './pointComparison';
const props=defineProps<{result:Comparison;stats:boolean;aligned?:boolean}>();
const pointer=ref<number>();
watch([()=>props.result,()=>props.stats],()=>pointer.value=undefined);
const graph=computed(()=>{
 const {series,start,end,cuts,grain}=props.result;
 const n=cuts.length-1,stats=props.stats,scale=scaleFor(series,stats);
 const bars=stats&&n<=36&&series.length*n<=220&&!scale.relative;
 const datasets=series.map((s,i)=>stats?
   s.periods.map((p,j)=>({x:(j+.5)/n,y:p.amount,at:p.from,split:false})):
   s.trend.map(t=>({...t,x:(t.at-start)/(end-start)})));
 let low=Infinity,high=-Infinity;
 for(const line of datasets)for(const {y} of line)if(y!=null){low=Math.min(low,y);high=Math.max(high,y)}
 if(!Number.isFinite(low))return null;
 if(scale.relative){low=0;high=100}
 else if(bars){
  low=Math.min(low*1.08,0);high=Math.max(high*1.08,0);if(high===low)high=1;
 }else{
  const pad=low===high?Math.max(Math.abs(low)*.01,.001):(high-low)*.09;
  low-=pad;high+=pad;
 }
 const y=(i:number,v:number)=>160*(high-scale.value(i,v))/(high-low);
 const base=160*high/(high-low);
 const width=Math.min(54,720/n/series.length);
 const lines=datasets.map((points,i)=>{
  let d='',join=false;
  const dots:{x:number;y:number}[]=[];
  const rects:{x:number;y:number;width:number;height:number}[]=[];
  for(let j=0;j<points.length;j++){
   const point=points[j]!;
   if(point.y==null){join=false;continue}
   const x=point.x*1000,v=y(i,point.y);
   if(bars){
    rects.push({x:x+(i-series.length/2)*width+width*.08,y:Math.min(v,base),width:width*.84,height:Math.max(1,Math.abs(v-base))});
   }else{
    d+=(join&&!point.split?'L':'M')+x.toFixed(2)+' '+v.toFixed(2)+'h.01';
    if(points.length<=36)dots.push({x,y:v});
    join=true;
   }
  }
  return {d,dots,rects,color:seriesColor(i),points};
 });
 const ticks=stats?Array.from({length:Math.min(5,n)},(_,j)=>{
  const k=Math.floor(j*(n-1)/Math.max(1,Math.min(5,n)-1));
  const full=series[0]!.periods[k]!.name;
  return {x:(k+.5)/n,text:!props.aligned&&grain==='hour'&&n>2?full.slice(5):full};
 }):[0,.25,.5,.75,1].map(x=>({x,text:stampLocal(Math.floor(start+(end-start)*x)).slice(end-start>=86400?5:11,end-start>=86400?16:19)}));
 return {lines,scale,ticks,y,axis:[0,.25,.5,.75,1].map(t=>num(high-(high-low)*t))};
});
function inspect(e:PointerEvent){
 const r=(e.currentTarget as HTMLElement).getBoundingClientRect();
 pointer.value=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));
}
const tip=computed(()=>{
 const x=pointer.value,plot=graph.value;
 if(x===undefined||!plot)return null;
 const list=plot.lines.map((line,i)=>{
  let left=0,right=line.points.length-1;
  while(left<right){
   const mid=(left+right)>>1;
   if(Math.abs(line.points[mid]!.x-x)<=Math.abs(line.points[mid+1]!.x-x))right=mid;else left=mid+1;
  }
  const p=line.points[left],s=props.result.series[i]!;
  const close=p&&(props.stats||Math.abs(x-p.x)*(props.result.end-props.result.start)<=
    Math.max(s.sel.point.sampleSeconds,s.sel.point.archiveSeconds)*Math.ceil(s.windows/line.points.length));
  return {name:s.name,color:line.color,unit:props.stats?s.unit:s.sel.point.unit,
   time:close?(props.stats?s.periods[left]!.name:stampLocal(p.at).slice(5)):'',value:close?p.y:null};
 });
 return {x,list};
});
const align=(x:number)=>x<.08?'0':x>.92?'-100%':'-50%';
</script>
<template>
 <div v-if="graph" class="viz">
  <div class="axis-name">{{graph.scale.relative?'不同单位 · 各点在自身最小至最大值间的相对位置（恒值居中）':'共用纵轴 · '+graph.scale.unit}}
   <span>{{aligned?'按本期分段对齐':stats?'按自然周期统计':'按实际采集时间对齐'}}　·　悬停查看原值</span>
  </div>
  <div class="content">
   <div class="labels"><span v-for="(t,k) in graph.axis" :key="k">{{t}}{{graph.scale.relative?'%':''}}</span></div>
   <div class="plot" @pointermove="inspect" @pointerleave="pointer=undefined">
    <svg viewBox="0 0 1000 160" preserveAspectRatio="none" role="img" :aria-label="result.series.length+' 个点位'+(stats?'分时统计':'读数趋势')+'对比'">
     <path fill="none" d="M0 0H1000 M0 40H1000 M0 80H1000 M0 120H1000 M0 160H1000" stroke="#345066" stroke-width="1" stroke-dasharray="4 5"/>
     <g v-for="(s,i) in graph.lines" :key="i" :color="s.color">
      <path v-if="s.d" :d="s.d" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" fill="none"/>
      <circle v-for="(dot,j) in s.dots" :key="'d'+j" :cx="dot.x" :cy="dot.y" r="3.8" fill="currentColor"/>
      <rect v-for="(bar,k) in s.rects" :key="'b'+k" v-bind="bar" fill="currentColor" rx="2"/>
     </g>
    </svg>
    <span class="tick" v-for="(t,j) in graph.ticks" :key="j" :style="{left:t.x*100+'%',transform:'translateX('+align(t.x)+')'}">{{t.text}}</span>
    <div v-if="tip" class="pin" :style="{left:tip.x*100+'%'}">
     <div class="tooltip" :class="{left:tip.x>.5}">
      <div v-for="(item,j) in tip.list.slice(0,6)" :key="j">
       <strong :style="{color:item.color}">{{item.name}}</strong>
       <span>{{item.time}}　{{num(item.value)}} {{item.unit}}</span>
      </div>
      <small v-if="tip.list.length>6">其余点位请查看下方统计或 Excel</small>
     </div>
    </div>
   </div>
  </div>
 </div>
 <div v-else class="blank">所选时段没有可绘制的{{stats?'有效区间':'末次读数'}}，请调整时间范围。</div>
</template>
<style scoped>
.viz{font-size:12px;color:#a6c1d8;min-width:0}.axis-name{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;color:#96b7cf;margin:0 0 15px}
.content{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;margin-right:3px;padding-bottom:23px}
.labels{display:flex;flex-direction:column;justify-content:space-between;align-items:flex-end;margin:-9px 0;line-height:18px}
.plot{height:clamp(136px,19.8vh,250px);position:relative;cursor:crosshair;min-width:0}svg{width:100%;height:100%;display:block;overflow:visible}
.tick{position:absolute;top:calc(100% + 8px);white-space:nowrap}.pin{position:absolute;top:0;bottom:0;border-left:1px dashed #aec9d9;pointer-events:none}
.tooltip{position:absolute;top:1px;left:10px;z-index:4;width:max-content;max-width:330px;padding:9px 14px;color:#f0fbff;background:#051627f7;border:1px solid #3f6684;box-shadow:0 5px 25px #04101dc0;border-radius:8px}
.tooltip.left{left:auto;right:10px}.tooltip>div+div{margin-top:6px}.tooltip span{display:block}.blank{text-align:center;color:#a9c0d5;padding:53px 0}
@media(max-width:925px){.tick:nth-child(odd){display:none}.tooltip{max-width:185px}}
</style>
