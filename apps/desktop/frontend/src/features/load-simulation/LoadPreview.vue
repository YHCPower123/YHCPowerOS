<script setup lang="ts">
import {computed,ref,watch} from 'vue';
const props=defineProps<{result:{monthlyTargets:{period:string;energyKwh:string}[];hours:readonly (readonly unknown[])[]}}>();
const periods=computed(()=>props.result.monthlyTargets.map(row=>row.period).sort());
const selected=ref(periods.value[0]??'');
watch(()=>props.result,()=>{selected.value=periods.value[0]??'';});
const maximumMonthly=computed(()=>Math.max(1,...props.result.monthlyTargets.map(row=>Number(row.energyKwh))));
const days=computed(()=>{
 const prefix=selected.value;
 const groups=new Map<string,{hour:number;power:number}[]>();
 for(const row of props.result.hours){
  const stamp=String(row[0]);if(!prefix||!stamp.startsWith(prefix+'-'))continue;
  const day=stamp.slice(0,10),hour=Number(stamp.slice(11,13)),power=Number(row[1]);
  if(!Number.isFinite(power)||!Number.isInteger(hour)||hour<0||hour>23)continue;
  if(!groups.has(day))groups.set(day,[]);groups.get(day)!.push({hour,power});
 }
 return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([date,values])=>({date,values:values.sort((a,b)=>a.hour-b.hour)}));
});
const peak=computed(()=>Math.max(1,...days.value.flatMap(day=>day.values.map(v=>v.power))));
const curves=computed(()=>days.value.map(day=>({date:day.date,points:day.values.map(v=>`${60+v.hour*35},${230-v.power/peak.value*190}`).join(' ')})));
</script>
<template>
 <section class="load-preview-chart" aria-label="负荷预览结果">
  <h3>月度电量（kWh）</h3>
  <div class="monthly-bars" :style="{gridTemplateColumns:`repeat(${periods.length},minmax(4.5rem,1fr))`}" role="img" aria-label="月度用电量柱状图"><div v-for="period in periods" :key="period"><span>{{Number(result.monthlyTargets.find(row=>row.period===period)?.energyKwh).toFixed(2)}}</span><i :style="{height:(Number(result.monthlyTargets.find(row=>row.period===period)?.energyKwh)/maximumMonthly*140)+'px'}"></i><span>{{period}}</span></div></div>
  <nav class="month-buttons" aria-label="查看月份"><button v-for="period in periods" :key="period" type="button" :data-month="Number(period.slice(5))" :data-period="period" :aria-pressed="selected===period" @click="selected=period">{{period}}</button></nav>
  <h3>{{selected}}月每日负荷曲线</h3><p>功率（kW） · 每天一条曲线</p>
  <svg viewBox="0 0 960 280" role="img" :aria-label="selected+'月每日负荷曲线，横轴0至24小时，纵轴功率kW'">
   <g class="grid"><line v-for="h in [0,4,8,12,16,20,24]" :key="h" :x1="60+h*35" :x2="60+h*35" y1="40" y2="230"/><line v-for="r in [0,.25,.5,.75,1]" :key="r" x1="60" x2="900" :y1="230-r*190" :y2="230-r*190"/></g>
   <g class="axis"><text v-for="h in [0,4,8,12,16,20,24]" :key="h" :x="60+h*35" y="253" text-anchor="middle">{{h}}</text><text x="900" y="274" text-anchor="end">小时</text><text v-for="r in [0,.5,1]" :key="r" x="53" :y="234-r*190" text-anchor="end">{{(peak*r).toFixed(1)}}</text></g>
   <polyline v-for="curve in curves" :key="curve.date" :data-day-curve="curve.date" :points="curve.points" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".55"><title>{{curve.date}}</title></polyline>
  </svg><p v-if="!days.length" role="status">所选月份暂无预览数据。</p>
 </section>
</template>
<style scoped>
.load-preview-chart{color:var(--yhc-text,#17394f)}h3{font-size:var(--desktop-font-subheading)}.monthly-bars{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:.5rem;align-items:end;overflow:auto}.monthly-bars>div{display:flex;flex-direction:column;align-items:center;gap:.4rem;min-width:3rem}.monthly-bars span{font-size:var(--desktop-font-caption)}.monthly-bars i{width:65%;display:block;background:var(--yhc-blue-action,var(--yhc-primary,#195d8d));border-radius:.25rem .25rem 0 0}.month-buttons{display:flex;gap:.4rem;flex-wrap:wrap;margin:1.5rem 0}button{font:inherit;min-height:2.75rem;padding:.5rem .75rem;background:var(--yhc-surface,#fff);color:inherit;border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;cursor:pointer}button[aria-pressed=true]{background:var(--yhc-blue-action,var(--yhc-primary,#195d8d));color:white}button:focus-visible{outline:3px solid var(--yhc-focus-color,#195d8d);outline-offset:2px}svg{width:100%;color:var(--yhc-blue-action,var(--yhc-primary,#195d8d))}.grid line{stroke:var(--yhc-line,#dce6ee);stroke-width:1}.axis text{fill:var(--yhc-text,#17394f);font-size:var(--desktop-font-small)}p{color:var(--yhc-text-muted,#526d80)}
</style>
