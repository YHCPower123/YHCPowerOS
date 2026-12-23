<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import type {AnalysisPeriod} from '../../application/couplingAnalysisProjection';
import {chartCalendar,chartWeeks,chartPeriod,type ChartMonthDetails} from '../../application/chartTime';
const props=defineProps<{timestamps:readonly string[];modelValue:AnalysisPeriod;monthDetails?:ChartMonthDetails|undefined}>();
const emit=defineEmits<{'update:modelValue':[value:AnalysisPeriod]}>();
const calendar=computed(()=>chartCalendar(props.timestamps));
const selectedMonth=ref(props.modelValue.anchor.slice(0,7));
const days=computed(()=>calendar.value.days.filter(d=>d.startsWith(selectedMonth.value)));
const weeks=computed(()=>chartWeeks(selectedMonth.value,calendar.value.days));
function selectMonth(month:string){selectedMonth.value=month;emit('update:modelValue',chartPeriod(props.modelValue.scale,month,calendar.value.days));}
function scale(value:'WEEK'|'DAY'){emit('update:modelValue',chartPeriod(props.modelValue.scale===value?'MONTH':value,selectedMonth.value,calendar.value.days));}
watch([calendar,()=>props.modelValue],()=>{
 const p=props.modelValue,validMonth=calendar.value.months.includes(selectedMonth.value);
 if(p.scale==='MONTH'&&calendar.value.months.includes(p.anchor))selectedMonth.value=p.anchor;
 else if(!validMonth)selectedMonth.value=calendar.value.months.find(m=>p.anchor.startsWith(m))??calendar.value.months[0]??'';
 const valid=p.scale==='MONTH'?calendar.value.months.includes(p.anchor):p.scale==='DAY'?days.value.includes(p.anchor):weeks.value.some(w=>w.anchor===p.anchor);
 if(!valid&&selectedMonth.value)emit('update:modelValue',chartPeriod(p.scale,selectedMonth.value,calendar.value.days));
},{immediate:true});
</script>
<template>
 <div class="analysis-period" data-chart-calendar>
  <div class="period-main"><div class="month-buttons" role="group" aria-label="图表月份">
   <button v-for="month in calendar.months" :key="month" type="button" :data-chart-month="month"
    :data-load-month-source="monthDetails?.[month]?.source" :title="monthDetails?.[month]?.title"
    :aria-pressed="selectedMonth===month" @click="selectMonth(month)">{{Number(month.slice(5))}}月</button>
  </div><div class="period-buttons" role="group" aria-label="周或日查看"><button v-for="item in ([['WEEK','周'],['DAY','日']] as const)" :key="item[0]" type="button" :data-series-scale="item[0]" :aria-pressed="modelValue.scale===item[0]" @click="scale(item[0])">{{item[1]}}</button></div></div>
  <div v-if="modelValue.scale!=='MONTH'" class="period-options" role="group" :aria-label="modelValue.scale==='WEEK'?'所选月份的周（结束日不含）':'所选月份的日期'">
   <template v-if="modelValue.scale==='WEEK'"><button v-for="week in weeks" :key="week.anchor" type="button" :data-chart-week="week.anchor" :title="'连续7天，结束日不含；数据范围外不补值'" :aria-pressed="modelValue.anchor===week.anchor" @click="emit('update:modelValue',{scale:'WEEK',anchor:week.anchor})">{{week.label}}</button></template>
   <template v-else><button v-for="day in days" :key="day" type="button" :data-chart-day="day" :aria-pressed="modelValue.anchor===day" @click="emit('update:modelValue',{scale:'DAY',anchor:day})">{{Number(day.slice(8))}}日</button></template>
  </div>
 </div>
</template>
<style scoped>
.analysis-period{margin-top:.75rem;min-width:0;color:var(--yhc-text,#17394f)}.period-main{display:flex;align-items:center;gap:1rem;justify-content:space-between}.month-buttons{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));flex:1;min-width:0}.period-buttons{display:flex;flex:none;gap:0}.month-buttons,.period-buttons{background:var(--yhc-surface-tint,#e8f2fa);border-radius:.45rem;overflow:hidden}.analysis-period button{font:inherit;color:inherit;cursor:pointer;min-height:2.25rem;padding:.35rem .55rem;border:0;background:transparent;white-space:nowrap}.analysis-period button[aria-pressed=true]{background:var(--yhc-surface,#fff);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}.period-options{display:flex;flex-wrap:wrap;gap:.3rem;margin-top:.5rem}.period-options button{font-size:var(--desktop-font-caption,.875rem);border:1px solid var(--yhc-line,#dce6ee);border-radius:.3rem;min-height:2rem;padding:.25rem .55rem}.period-options button[aria-pressed=true]{background:var(--yhc-surface-tint,#e8f2fa)}button:focus-visible{outline:2px solid var(--yhc-blue-action,#176197);outline-offset:-2px}@media(max-width:48rem){.period-main{gap:.5rem}.analysis-period button{padding:.3rem .25rem;font-size:var(--desktop-font-caption,.875rem)}}
.month-buttons button:is([data-load-month-source="USER"],[data-load-month-source="MIXED"]){
 background:var(--yhc-load-user-month,#c9e0f1);
}
.month-buttons button:is([data-load-month-source="USER"],[data-load-month-source="MIXED"])[aria-pressed=true]{
 background:var(--yhc-load-user-month-selected,#b2d3ec);
}
</style>
