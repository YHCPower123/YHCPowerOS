<script setup>
import {computed,ref} from 'vue'
import {fmt} from './io.js'
const p=defineProps({series:Array,labels:Array,unit:String})
const focus=ref(-1)
const samples=computed(()=>p.labels.length)
const range=computed(()=>{
 let min=Infinity,max=-Infinity
 for(const s of p.series)for(const v of s.values)if(Number.isFinite(v)){min=Math.min(min,v);max=Math.max(max,v)}
 if(!Number.isFinite(min))return [0,1]
 if(max===min)return [min-1,max+1]
 const margin=(max-min)*.06
 return [min-margin,max+margin]
})
const x=i=>60+(samples.value===1?345:690*i/(samples.value-1))
const y=n=>12+180*(range.value[1]-n)/(range.value[1]-range.value[0])
function path(arr){
 let gap=true
 return arr.map((v,i)=>{
   if(!Number.isFinite(v)){gap=true;return ''}
   const s=(gap?'M':'L')+x(i).toFixed(2)+' '+y(v).toFixed(2)
   gap=false;return s
 }).join(' ')
}
const ticks=computed(()=>Array.from({length:Math.min(5,samples.value)},(_,i)=>Math.round(i*(samples.value-1)/Math.max(1,Math.min(5,samples.value)-1))))
const idx=computed(()=>focus.value<0||focus.value>=samples.value?samples.value-1:focus.value)
function pointer(e){
 const rect=e.currentTarget.getBoundingClientRect()
 focus.value=Math.round(Math.max(0,Math.min(1,((e.clientX-rect.left)/rect.width*810-60)/690))*(samples.value-1))
}
</script>
<template>
<div class="trend">
 <div class="legend"><b>{{labels[idx]}}</b><span v-for="s of series" :key="s.label"><i :style="{background:s.color}"></i>{{s.label}} <strong>{{fmt(s.values[idx])}}</strong> {{unit}}</span></div>
 <div class="plot"><svg viewBox="0 0 810 225" role="img" :aria-label="'趋势图 · '+series.map(x=>x.label).join('、')" @pointermove="pointer" @pointerleave="focus=-1" @pointerdown="pointer">
   <g v-for="j in [0,1,2,3,4]" :key="j"><line x1="60" x2="750" :y1="12+45*j" :y2="12+45*j" stroke="#dfebea" stroke-dasharray="4 4"/><text x="52" text-anchor="end" :y="16+45*j">{{fmt(range[1]-(range[1]-range[0])*j/4,Math.abs(range[1]-range[0])<3?2:0)}}</text></g>
   <text v-for="i in ticks" :key="i" :x="x(i)" y="216" text-anchor="middle">{{labels[i]?.slice(5)}}</text>
   <line :x1="x(idx)" :x2="x(idx)" y1="12" y2="192" stroke="#8ea8a7"/>
   <g v-for="s in series" :key="s.label"><path :d="path(s.values)" fill="none" :stroke="s.color" stroke-width="2.6" stroke-linejoin="round"/>
    <circle v-if="Number.isFinite(s.values[idx])" :cx="x(idx)" :cy="y(s.values[idx])" r="4.5" :fill="s.color" stroke="white" stroke-width="1.6"/></g>
 </svg></div>
</div></template>
