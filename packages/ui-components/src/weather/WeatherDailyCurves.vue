<script setup lang="ts">
import {computed,ref} from 'vue';
type WeatherCoverage=readonly [number,number,number,number];
const props=withDefaults(defineProps<{year:number;month:number;fieldLabel:string;unit:string;values:readonly (number|null)[];coverage:readonly WeatherCoverage[];showYear?:boolean}>(),{showYear:true});
const selectedDay=ref(1);const hour=ref(0);
const days=computed(()=>Math.floor(props.values.length/24));
const extent=computed(()=>{const valid=props.values.filter((v):v is number=>v!==null);if(!valid.length)return [0,1] as const;let min=Math.min(...valid),max=Math.max(...valid);if(min===max){const padding=Math.max(Math.abs(min)*.05,1);min-=padding;max+=padding;}return [min,max] as const;});
const y=(v:number)=>220-(v-extent.value[0])/(extent.value[1]-extent.value[0])*180;
const x=(h:number)=>54+h/24*864;
const color=(day:number)=>`hsl(${(day-1)*137.508%360} 57% 43%)`;
// Display-only monotone Hermite segments through hour centres. Flat end caps
// keep the first/last mean inside its own interval; null intervals split runs.
function smoothRun(start:number,values:readonly number[]):string{
 const first=values[0]!;
 if(values.length===1)return `M${x(start)},${y(first)}L${x(start+1)},${y(first)}`;
 const tangents=Array<number>(values.length).fill(0);
 for(let i=1;i<values.length-1;i++){
  const left=values[i]!-values[i-1]!,right=values[i+1]!-values[i]!;
  if(left===0||right===0||Math.sign(left)!==Math.sign(right))continue;
  tangents[i]=2/(1/left+1/right);
 }
 let d=`M${x(start)},${y(first)}L${x(start+.5)},${y(first)}`;
 for(let i=0;i<values.length-1;i++){
  const centre=start+i+.5,next=centre+1;
  d+=`C${x(centre+1/3)},${y(values[i]!+tangents[i]!/3)} ${x(next-1/3)},${y(values[i+1]!-tangents[i+1]!/3)} ${x(next)},${y(values[i+1]!)}`;
 }
 return d+`L${x(start+values.length)},${y(values.at(-1)!)}`;
}
const paths=computed(()=>Array.from({length:days.value},(_,day)=>{
 let d='',start=0,run:number[]=[];
 for(let h=0;h<=24;h++){
  const value=h<24?props.values[day*24+h]:null;
  if(value===null||value===undefined){if(run.length)d+=smoothRun(start,run)+' ';run=[];continue;}
  if(!run.length)start=h;
  run.push(value);
 }
 return {day:day+1,d:d.trim()};
}));
const point=computed(()=>{const day=Math.min(selectedDay.value,days.value||1);const index=(day-1)*24+hour.value;return {day,value:props.values[index]??null,coverage:props.coverage[index]??[0,0,0,0]};});
const label=computed(()=>`${props.showYear?`${props.year}-`:''}${String(props.month).padStart(2,'0')}-${String(point.value.day).padStart(2,'0')} ${String(hour.value).padStart(2,'0')}:00–${String(hour.value+1).padStart(2,'0')}:00`);
function hover(event:MouseEvent){const box=(event.currentTarget as SVGSVGElement).getBoundingClientRect();const local=(event.clientX-box.left)/box.width*960;hour.value=Math.max(0,Math.min(23,Math.floor((local-54)/864*24)));}
</script>
<template>
 <section class="weather-curves" data-weather-curves>
  <header><h2><template v-if="showYear">{{year}} 年 </template>{{month}} 月 · {{fieldLabel}}</h2><span>{{days}} 天 · 北京时间 · 每小时区间均值</span></header>
  <svg viewBox="0 0 960 268" role="img" :aria-label="`${fieldLabel}每日小时曲线，${days}天，单位${unit}`" @mousemove="hover">
   <g v-for="tick in 5" :key="tick"><line x1="54" x2="918" :y1="40+(tick-1)*45" :y2="40+(tick-1)*45" stroke="#dce6ee"/><text x="48" :y="44+(tick-1)*45" text-anchor="end">{{(extent[1]-(tick-1)/4*(extent[1]-extent[0])).toFixed(1)}}</text></g>
   <text v-for="h in [0,6,12,18,24]" :key="h" :x="x(h)" y="245" text-anchor="middle">{{h}}:00</text>
   <path v-for="path in paths" :key="path.day" data-day-path :data-day="path.day" :d="path.d" fill="none" :stroke="color(path.day)" :stroke-width="selectedDay===path.day?2.8:1.2" :opacity="selectedDay===path.day?1:.5" @mouseenter="selectedDay=path.day"/>
   <line :x1="x(hour+.5)" :x2="x(hour+.5)" y1="40" y2="220" stroke="#355e7a" stroke-dasharray="4 4"/>
  </svg>
  <p class="weather-point" role="status"><strong>{{label}}</strong><span>{{point.value===null?'缺失':`${point.value} ${unit}`}}</span><span>有效子节点 {{point.coverage[0]}} / {{point.coverage[1]}} · 有效区县 {{point.coverage[2]}} / {{point.coverage[3]}}</span></p>
  <div class="weather-days" aria-label="选择查看日期"><button v-for="path in paths" :key="path.day" data-day-select :aria-pressed="selectedDay===path.day" :style="{'--day-color':color(path.day)}" @click="selectedDay=path.day">{{path.day}}日</button></div>
  <p class="weather-explanation">缺失时段留空；零值与负温度保留。平滑线仅用于显示，悬浮值为原始小时区间均值，24:00 是当日区间边界。</p>
 </section>
</template>
<style scoped>
.weather-curves{padding:1.25rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}header{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;flex-wrap:wrap}h2{margin:0;font-size:var(--desktop-font-section,1.12rem)}header span,.weather-explanation{color:var(--yhc-text-muted);font-size:var(--desktop-font-small,.78rem)}svg{display:block;width:100%;margin-top:1rem;touch-action:pan-y}svg text{font-size:var(--desktop-font-small,12px);fill:#526d80;font-family:var(--yhc-font-mono)}.weather-point{display:flex;gap:.8rem;flex-wrap:wrap;padding:.75rem;background:var(--yhc-paper);font-size:var(--desktop-font-small,.82rem)}.weather-days{display:flex;gap:.3rem;flex-wrap:wrap}.weather-days button{padding:.25rem .45rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-top:3px solid var(--day-color);color:var(--yhc-text);border-radius:.3rem;cursor:pointer}.weather-days button[aria-pressed=true]{background:var(--yhc-selected-soft);outline:2px solid var(--yhc-blue-600)}.weather-explanation{margin-bottom:0;line-height:1.6}
</style>
