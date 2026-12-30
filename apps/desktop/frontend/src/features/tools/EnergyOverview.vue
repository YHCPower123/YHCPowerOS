<script setup lang="ts">
import {readingText} from './energyDisplay'
import { computed, inject, ref } from "vue";
import ParkDashboard from "./ParkDashboard.vue";
import EnergyDesk from "./EnergyDesk.vue";
import { isLocalPark } from "./localPark";
import EnergyMonitor from "./EnergyMonitor.vue";
import { energyKey } from "./energyLab";
defineEmits<{ configure:[] }>();
const lab = inject(energyKey);
const local = computed(()=>isLocalPark(lab));
const page = ref<"park"|"monitor"|"demo">(lab?"park":"demo");
// UI-only synthetic consumption. The illustrative grid factor is not a catalog or accounting input.
const periods = {
  day: { title:"日", range:"6 月 14 日", labels:Array.from({length:24},(_,i)=>String(i).padStart(2,"0")+":00"),
    grid:[133,122,115,114,120,132,158,231,263,270,236,220,151,194,226,279,313,305,288,244,211,202,186,155],
    solar:[0,0,0,0,0,0,5,22,41,59,85,92,104,86,80,59,43,29,9,0,0,0,0,0],
    periods:[9,32,36,23], areas:[42,31,18,9] },
  week: { title:"周", range:"6 月 8 日 – 14 日", labels:["6/8","6/9","6/10","6/11","6/12","6/13","6/14"],
    grid:[4220,4960,4780,4620,5270,3820,0], solar:[512,630,376,588,621,473,0],
    periods:[8,31,39,22], areas:[39,29,21,11] },
};
const period = ref<keyof typeof periods>("day");
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
periods.week.grid[6]=sum(periods.day.grid);
periods.week.solar[6]=sum(periods.day.solar);
const sample=computed(()=>periods[period.value]);
const grid=computed(()=>sum(sample.value.grid));
const solar=computed(()=>sum(sample.value.solar));
const use=computed(()=>grid.value+solar.value);
const carbon=computed(()=>grid.value*0.5/1000);
const fmt=(n:number)=>readingText(n);
const series=computed(()=>sample.value.grid.map((v,i)=>v+sample.value.solar[i]!));
const ceiling=computed(()=>Math.ceil(Math.max(...series.value)/(period.value==="day"?100:1000))*(period.value==="day"?100:1000));
const x=(i:number)=>i*600/(series.value.length-1);
const y=(v:number)=>160-v*152/ceiling.value;
const path=(xs:number[])=>xs.map((v,i)=>x(i)+","+y(v)).join(" ");
const zones=["生产一车间","生产二车间","动力站房","综合办公"];
const bands=["尖","峰","平","谷"];
const colors=["#cb582f","#b18407","#038eb0","#0b9673"];
const ring=computed(()=>{
  let at=0;
  return "conic-gradient("+sample.value.periods.map((v,i)=>colors[i]+" "+at+"% "+(at+=v)+"%").join(",")+")";
});
const selected = ref<number|null>(null);
const cursor = computed(()=>selected.value ?? series.value.indexOf(Math.max(...series.value)));
function trace(event:PointerEvent){
  const rect=(event.currentTarget as SVGElement).getBoundingClientRect();
  selected.value=Math.max(0,Math.min(series.value.length-1,Math.round((event.clientX-rect.left)/rect.width*(series.value.length-1))));
}
const full=ref(false);
const root=ref<HTMLElement>();
function expand(){full.value=!full.value;root.value?.focus();}
</script>
<template>
  <EnergyDesk v-if="page==='park' && lab && !local" />
  <ParkDashboard v-else-if="page==='park' && lab" @monitor="page='monitor'" @demo="page='demo'" @configure="$emit('configure')" />
  <EnergyMonitor v-else-if="page==='monitor' && lab" @demo="page='park'" @configure="$emit('configure')" />
  <section v-else class="energy" data-energy-overview ref="root" tabindex="-1" :class="{full}" @keydown.esc="full=false" aria-label="能碳管理">
    <header>
      <div><h1>能碳管理 <span>示例分析</span></h1><p><b>演示数据</b> 未接入现场设备 · {{sample.range}}</p></div>
      <div class="actions">
        <button v-if="lab" type="button" data-back-park @click="full=false;page='park'">园区总览 →</button>
        <button v-for="(opt,id) in periods" :key="id" type="button" :data-period="id" :aria-pressed="period===id" @click="period=id;selected=null">{{opt.title}}视图</button>
        <button type="button" :aria-pressed="full" @click="expand">{{full?'退出全屏':'全屏展示'}}</button>
      </div>
    </header>
    <div class="metrics">
      <article><span>园区用电量</span><strong data-energy-total>{{fmt(use)}} <small>kWh</small></strong></article>
      <article><span>电网购电</span><strong>{{fmt(grid)}} <small>kWh</small></strong></article>
      <article><span>光伏自用</span><strong class="solar">{{fmt(solar)}} <small>kWh</small></strong></article>
      <article><span>购电间接碳排放</span><strong>{{carbon.toFixed(2)}} <small>tCO₂</small></strong></article>
    </div>
    <div class="panels">
      <article>
        <h2>用电趋势 <small>kWh / {{period==='day'?'小时':'日'}}</small></h2>
        <div class="readout" aria-live="polite"><b>{{sample.labels[cursor]}}</b><span>用电 {{fmt(series[cursor]!)}}</span><span class="solar">光伏自用 {{fmt(sample.solar[cursor]!)}}</span></div>
        <div class="plot">
          <div class="ys"><small v-for="i in [4,3,2,1,0]" :key="i">{{ceiling*i/4}}</small></div>
          <svg viewBox="0 0 600 166" preserveAspectRatio="none" role="img" :aria-label="'园区用电趋势，最高 '+Math.max(...series)+' 千瓦时'" @pointermove="trace" @pointerleave="selected=null">
            <defs><linearGradient id="park-load" x2="0" y2="1"><stop stop-color="#008cb9" stop-opacity=".35"/><stop offset="1" stop-color="#008cb9" stop-opacity=".02"/></linearGradient></defs>
            <path v-for="i in [4,3,2,1,0]" :key="i" :d="'M0 '+(160-i*38)+'H600'" stroke="#dbe5ee" stroke-dasharray="4 4"/>
            <polygon :points="'0,160 '+path(series)+' 600,160'" fill="url(#park-load)"/>
            <polyline :points="path(series)" fill="none" stroke="#128db4" stroke-width="2.5"/>
            <polyline :points="path(sample.solar)" fill="none" stroke="#15957a" stroke-width="2.5"/>
            <path :d="'M'+x(cursor)+' 6V160'" stroke="#566f86" stroke-dasharray="4 4"/>
            <circle :cx="x(cursor)" :cy="y(series[cursor]!)" r="4" fill="#102a43"/>
          </svg>
          <div class="xs"><small v-for="label in sample.labels.filter((_,i)=>period==='week'||i%4===0||i===23)" :key="label">{{label}}</small></div>
        </div>
      </article>
      <article>
        <h2>分时购电占比</h2>
        <div class="time">
          <div class="donut" :style="{background:ring}"><div><strong>{{sample.periods[0]!+sample.periods[1]!}}%</strong><small>尖峰合占</small></div></div>
          <div><div v-for="(band,i) in bands" :key="band" class="band"><i :style="{background:colors[i]}"/>{{band}}<b>{{sample.periods[i]}}%</b></div></div>
        </div>
      </article>
      <article><h2>用电区域排名 <small>占园区用电量</small></h2>
        <div v-for="(zone,i) in zones" :key="zone" class="rank"><span>{{zone}}</span><div><i :style="{width:sample.areas[i]+'%'}"/></div><b>{{sample.areas[i]}}%</b></div>
      </article>
    </div>
  </section>
</template>
<style scoped>
.energy{--text:#102a43;--muted:#566f86;--edge:#dbe5ee;--blue:#1d63b2;background:radial-gradient(ellipse at 12% 0,#f3f6fa,transparent 60%),#ffffff;color:var(--text);padding:clamp(14px,1.5vw,24px);border-radius:16px;min-height:100%;container-type:inline-size;font-variant-numeric:tabular-nums;outline:none}
.energy.full{position:fixed;inset:0;z-index:2000;overflow:auto;border-radius:0}
header,.actions,.readout,h2,.time,.band,.rank,.xs{display:flex;align-items:center;gap:12px}
header,h2,.xs{justify-content:space-between}header,.readout{flex-wrap:wrap}
h1,h2,p{margin:0;color:inherit}h1{font-size:1.45rem;font-weight:650;letter-spacing:.04em}
h1 span{font-size:.92rem;font-weight:500;margin-left:10px;color:var(--blue)}
h2{font-size:1rem;margin-bottom:16px}p,small,.metrics span,.xs,.ys{color:var(--muted);font-size:.82rem;font-weight:400}p{margin-top:9px;line-height:1.6}
p b{color:#725700;background:#f1e7d2;padding:3px 7px;border-radius:5px;margin-right:5px}
button{border:1px solid var(--edge);color:var(--text);background:#f3f6fa;padding:8px 12px;border-radius:8px;cursor:pointer}
button:focus-visible,button:hover,button[aria-pressed=true]{color:#416592;background:#e4edf6;border-color:#387fa5}
.actions{gap:6px;flex-wrap:wrap}.metrics,.panels{display:grid;gap:14px;margin-top:16px}
.metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.panels{grid-template-columns:minmax(0,1.75fr) minmax(266px,1fr)}
article{background:#ffffff;border:1px solid var(--edge);border-radius:12px;padding:17px;min-width:0}
.metrics strong{display:block;margin-top:10px;font-size:clamp(1.3rem,2.35cqw,2.25rem);font-weight:600}
.metrics small{white-space:nowrap}.solar{color:#037559}
.readout{color:var(--blue);font-size:.85rem}.readout b{color:var(--text)}
.plot{display:grid;grid-template-columns:auto 1fr;gap:4px 8px;margin-top:14px}
.ys{display:flex;flex-direction:column;text-align:right;justify-content:space-between}
svg{height:160px;width:100%;cursor:crosshair;overflow:visible}.xs{grid-column:2;gap:1px}.xs small,.ys small{font-size:.73rem}
.time{justify-content:space-evenly;flex-wrap:wrap;min-height:calc(100% - 42px)}
.donut{width:clamp(112px,15cqw,165px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center}
.donut div{width:76%;height:76%;background:#ffffff;border-radius:50%;display:grid;align-content:center;text-align:center;gap:3px}
.donut strong{font-size:1.5rem}.band{padding:7px 0;font-size:.88rem}.band b{margin-left:auto}
.band i{width:9px;height:9px;border-radius:50%}.rank{min-height:35px;font-size:.9rem}
.rank span{width:6em}.rank div{flex:1;border-radius:6px;background:#e4edf6}.rank i{display:block;height:8px;background:linear-gradient(to right,#358bdb,#64dfc3);border-radius:6px}.rank b{min-width:3em;text-align:right}
.panels>article:last-child{grid-column:1/-1}
@container(max-width:680px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.panels{grid-template-columns:1fr}.time{min-height:130px}article{padding:12px}.xs small:nth-child(even){display:none}}
@container(max-width:340px){.metrics{grid-template-columns:1fr}.rank{gap:4px}.metrics,.panels{gap:8px}.time{justify-content:space-around}}
</style>
