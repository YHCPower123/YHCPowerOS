<script setup lang="ts">
import {readingText} from './energyDisplay'
import {computed,ref} from 'vue'
import {groups,points,type Tick} from './plantStream'
const props=defineProps<{ticks:Tick[];focus:number;label:string;online:boolean}>()
const value=(x:number|undefined,_digits?:number)=>readingText(x)
const labelSafe=computed(()=>props.label)
const key=ref(0)
const metric=computed(()=>groups[key.value]!)
const samples=computed(()=>props.ticks.at(-1)?.values[props.focus]??[])
const cards=computed(()=>[1,2,4,5,6,9].map(i=>({i,...groups[i]!,...points(props.ticks,props.focus,i)})))
const graph=computed(()=>points(props.ticks,props.focus,key.value))
const stamp=(s:number)=>new Date((s+28800)*1000).toISOString().slice(11,19)
const note=(i:number,v?:number)=>{
 if(i===1)return v===0?'当前无出力':'并网功率'
 if(i===2)return '电量 '+value(samples.value[3],1)+' %'
 if(i===4)return v===0?'空闲':'充电功率'
 if(i===5)return '瞬时流量'
 if(i===6)return '空压机 '+value(samples.value[7],1)+' kW'
 return '工艺用电 '+value(samples.value[8],1)+' kW'
}
const label=(i:number,v?:number)=>i!==2?'':v==null?'':v<0?' · 充电':v>0?' · 放电':' · 待机'
</script>
<template>
<section class="flows" data-energy-stream>
 <div class="heading"><strong>{{labelSafe}}</strong><span>分项用能</span><span class="stamp">{{online?'更新于':'最后读数'}} {{stamp(ticks.at(-1)!.t)}}</span></div>
 <div class="systems">
  <button v-for="m in cards" :key="m.i" type="button" :aria-pressed="key===m.i" :style="{'--accent':m.color}" @click="key=m.i">
   <span class="name">{{m.name}}{{label(m.i,m.last)}}</span>
   <div class="reading"><b>{{value(m.i===2&&m.last!=null?Math.abs(m.last):m.last)}}</b> {{m.unit}}</div>
   <div class="hint">{{note(m.i,m.last)}}</div>
   <svg viewBox="0 0 305 35" preserveAspectRatio="none" aria-hidden="true">
    <path :d="m.path"/><circle v-if="m.last!=null" :cy="m.cy" cx="300" r="2.6"/>
   </svg>
  </button>
 </div>
 <div class="detail" :style="{'--accent':metric.color}">
  <div class="heading"><button class="grid-link" type="button" :aria-pressed="key===0" @click="key=0">电网购电</button>
   <strong>{{metric.name}} · {{metric.caption}}趋势</strong><span>{{metric.unit}}</span>
   <span class="stamp">最近 {{ticks.at(-1)!.t-ticks[0]!.t+1}} 秒　{{value(graph.lo)}} ~ {{value(graph.hi)}}</span>
  </div>
  <div class="plot"><svg viewBox="0 0 305 35" preserveAspectRatio="none" :aria-label="labelSafe+metric.name+'趋势'">
    <path :d="graph.path"/><circle v-if="graph.last!=null" :cy="graph.cy" cx="300" r="1.1"/>
   </svg>
   <div class="labels"><span v-for="sec in [89,60,30,0]" :key="sec">{{stamp(ticks.at(-1)!.t-sec)}}</span></div>
  </div>
  <div class="method" v-if="key===9">购电间接排放估算 · 参考因子 0.50 kgCO₂/kWh</div>
  <div class="method" v-if="key===2">放电为正，充电为负</div>
 </div>
</section>
</template>
<style scoped>
.flows{color:#102a43;display:grid;gap:12px;min-width:0}
.heading,.labels{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
.heading{font-size:14px;color:#566f86}
.heading strong{font-size:16px;color:#102a43}
.stamp{margin-left:auto;font-variant-numeric:tabular-nums}
.systems{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.systems button,.detail{background:linear-gradient(145deg,#f3f6fa,#ffffff);border:1px solid #dbe5ee;border-radius:12px;text-align:left;min-width:0}
.systems button{color:#2b465f;line-height:1.5;padding:12px 14px 8px;width:100%;text-align:left}
.systems button:hover,.systems button[aria-pressed=true]{border-color:var(--accent);background:#f3f6fa}
.name{font-weight:600;color:var(--accent);font-size:14px}
.reading{margin:4px 0;color:#566f86;font-size:12px;font-variant-numeric:tabular-nums}
.reading b{font-size:clamp(19px,1.65cqw,27px);color:#102a43}
.hint,.labels,.method{color:#566f86;font-size:12px}
svg{width:100%;height:29px;display:block;margin-top:6px}
path{stroke:var(--accent);stroke-width:1.8;vector-effect:non-scaling-stroke;fill:none;stroke-linecap:round}
circle{fill:var(--accent)}
.detail{padding:12px 18px}
.detail .grid-link{font-size:13px;border:1px solid #b9cadb;padding:4px 9px;border-radius:5px;color:#45658e}
.grid-link[aria-pressed=true]{color:#077464;border-color:#0d64b8}
.plot{background:repeating-linear-gradient(0deg,transparent,transparent 29px,#e4edf6 30px);margin-top:12px}
.plot svg{height:112px}
.labels{background:#ffffff;justify-content:space-between;padding-top:5px}
.method{margin-top:8px;text-align:right}
@container(max-width:1100px){.systems{grid-template-columns:repeat(3,minmax(0,1fr))}}
@container(max-width:620px){.systems{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
