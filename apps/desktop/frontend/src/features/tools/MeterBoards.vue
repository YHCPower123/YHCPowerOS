<script setup lang="ts">
import {computed,ref} from "vue";
import {devices, formatPoint as fmt, protocol, type Frame} from "./energyLab";
import {palette, timeOf, type Series} from "./parkMetrics";
import {change, heating, hydronics, meterWindow, waterBalance, workshop, type MeterId} from "./meterAnalysis";
import {rounded,type Reading} from "./systemAnalysis";
import ParkBranches from "./ParkBranches.vue"
import ParkChart from "./ParkChart.vue";
import WindowBars from "./WindowBars.vue";
import ThermalCircuit from "./ThermalCircuit.vue";

const props=defineProps<{id:MeterId;name:string;channel?:string;frames:Frame[];live:boolean;enabled:boolean;alternate:boolean}>();
defineEmits<{open:[id:number]}>();
const plant=computed(()=>!!props.frames.at(-1)?.metering);
const observations=computed(()=>plant.value&&props.id===1?props.frames.map(f=>{
 const v=f.v.slice();v[2]=v[0]!;v[3]=v[1]!;return {...f,v}
}):props.frames);
const m=computed(()=>meterWindow(observations.value,props.id,props.alternate));
const integralLabel=computed(()=>plant.value?'区间累计':m.value.channel[3]);
const latest=computed(()=>props.frames.at(-1));
const state=computed(()=>!props.enabled?"停用":m.value.current==null||m.value.total==null?"缺测":props.live?"采集中":"历史");
const log=ref(false), counter=ref(false), tempMode=ref<"both"|"lift"|"flow">("both");
const ramp=ref(false);
const heat=computed(()=>heating(props.frames,props.alternate));
const electric=computed(()=>workshop(observations.value));
const thermal=computed(()=>props.frames.map(f=>props.id===7||props.id===8?hydronics(f,props.id):null));
const loop=computed(()=>thermal.value.at(-1)??null);
const flowIntegral=computed(()=>waterBalance(props.frames));
const litres=computed(()=>m.value.delta==null?null:Math.round(m.value.delta*(props.alternate?1:1000)));
const perSecond=computed(()=>{const v=latest.value?.v[12];return v==null?null:rounded(v/3.6,3)});
const hourly=computed(()=>m.value.delta!=null&&m.value.elapsed?rounded(m.value.delta*3600/m.value.elapsed,props.alternate?2:3):null);
const slope=computed(()=>change(props.frames,m.value.rate));
const factor=(v:Reading)=>v==null?"缺测":fmt(v)+"%";
const sign=(v:Reading)=>v==null?"缺测":(v>0?"+":"")+fmt(v);
const label=computed(()=>["","用电","","","","","用水","供冷","供热"][props.id]);
const tempLines=computed<Series[]>(()=>{
 const supply=props.id===7?"#0090a3":"#cb5a1a", back=props.id===7?"#6a75d6":"#3e86bd";
 const values=(key:"supply"|"back"|"lift"|"flow")=>thermal.value.map(p=>p?.[key]??null);
 if(tempMode.value==="both")return [{name:"供水",color:supply,values:values("supply")},{name:"回水",color:back,values:values("back")}];
 return [{name:tempMode.value==="lift"?"供回温差":"循环流量",color:supply,values:values(tempMode.value)}];
});
const tempUnit=computed(()=>({both:"°C",lift:"K",flow:"m³/h"}[tempMode.value]));
const tempOptions=[["both","供回水"],["lift","温差"],["flow","流量"]] as const;
const tone=computed(()=>palette[props.id]!);
const bands=["≤ 85%","＞ 85% 至 95%","＞ 95%"];
const arc=computed(()=>electric.value.share==null?undefined:electric.value.share+" 100");
</script>
<template>
<section class="meters" :class="[m.meta.kind,{fresh:live&&enabled&&m.current!=null&&m.current>0}]" :data-system-board="id" :data-business="m.meta.kind">
 <div class="identity">
   <b>{{name}}</b><span v-if="channel">{{channel}}{{plant?'':' · 本地采集'}}</span><span v-else>{{protocol(id)}}</span><em>{{state}}</em>
   <span v-if="!plant" class="note">{{id===1?"车间分表已包含在终端负荷内":id===6?"水表独立计量 · 以累计表底差为准":"供回水温度与流量为估算值"}}</span>
   <button type="button" data-log :aria-pressed="log" @click="log=!log">{{log?"返回图表":"读数明细"}} ›</button>
 </div>
 <div v-if="log" class="book">
   <h2>最近读数 <small>{{m.info.count}} 次</small></h2>
   <div class="ledger"><table>
    <thead><tr><th>采样时间</th><th>{{m.channel[2]}} / {{m.unit}}</th><th>{{integralLabel}} / {{m.volume}}</th><th>增量 / {{m.meta.increment}}</th></tr></thead>
    <tbody><tr v-for="row in m.samples.slice().reverse()" :key="row.at">
     <td>{{timeOf(row.at)}}</td><td>{{fmt(row.rate)}}</td><td>{{fmt(row.total)}}</td><td>{{fmt(row.increment)}}</td>
    </tr></tbody>
   </table><p v-if="!m.samples.length">尚未接收采样</p></div>

   <div class="links">关联系统 <button v-for="i in plant?[0,4,3]:m.meta.links" :key="i" type="button" @click="$emit('open',i)">{{devices[i]![0]}} ›</button></div>
 </div>
 <div v-else class="canvas">
   <article class="headmeter">
     <h2>{{id===1?(plant?"电网购电":"车间用电负荷"):id===6?"生产给水管线":id===7?"冷冻水循环":"换热站二次侧"}} <small>{{m.channel[2]}}</small></h2>
     <div class="lead"><strong><span data-primary>{{fmt(m.current)}}</span> <small>{{m.unit}}</small></strong>
       <span v-if="id===1">区间变化 <b>{{sign(slope)}}</b> {{m.unit}}</span>
       <span v-else-if="id===6">折合 <b>{{fmt(perSecond)}}</b> L/s</span>
       <span v-else>循环流量 <b>{{fmt(loop?.flow??null)}}</b> m³/h</span>
     </div>
     <template v-if="id===1">
       <ParkBranches v-if="plant" :frames="frames" :metric="0"/><div v-else class="gauge">
        <svg viewBox="0 0 260 198" role="img" aria-label="车间用电占园区终端负荷比例">
         <path d="M49 175A105 105 0 1 1 211 175" stroke="#dbe5ee" pathLength="100"/>
         <path v-if="arc" d="M49 175A105 105 0 1 1 211 175" stroke="var(--accent)" pathLength="100" :stroke-dasharray="arc"/>
         <path d="M62 164A88 88 0 1 1 198 164" stroke="#6083ae" stroke-width="7" stroke-dasharray=".33 2.15" pathLength="100"/>
         <path d="M134 53l-18 24h13l-3 15 18-23h-13Z" fill="var(--accent)" stroke="none"/>
         <text x="130" y="127" font-size="30" fill="#102a43">{{factor(electric.share)}}</text>
         <text x="130" y="153" font-size="13">终端负荷占比</text><text x="48" y="196">0%</text><text x="212" y="196">100%</text>
        </svg>
       </div>
       <div class="strip"><span>采样负荷率 <b>{{factor(electric.factor)}}</b></span><span>峰谷差 / {{m.unit}} <b>{{fmt(m.range)}}</b></span></div>
       <p v-if="!plant">平均功率 ÷ 最高功率，不用于计费。</p>
       <button type="button" class="branch" @click="$emit('open',0)">查看配电房单线图 ›</button>
     </template>
     <template v-else-if="id===6">
       <div class="pipe">
        <svg viewBox="0 0 560 122" role="img" aria-label="水表流向示意">
         <path d="M0 61H560" stroke="#2c6c9a" stroke-width="54"/>
         <path d="M0 61H560" stroke="#dbe5ee" stroke-width="44"/>
         <path d="M0 61H560" stroke="#dbe5ee" stroke-width="24"/>
         <path class="jet" d="M0 61H560" stroke="#028fad" stroke-width="4" stroke-dasharray="18 14"/>
         <g v-for="x in [120,440]" :key="x" :transform="'translate('+x+',61)'">
          <path d="M-10 -10L3 0 -10 10M6 -10L19 0 6 10" stroke="#478ba1" fill="none" stroke-width="3"/>
         </g>
         <g v-for="x in [186,374]" :key="x"><rect :x="x-10" y="26" width="20" height="70" rx="3" fill="#e4edf6" stroke="#288bb7"/><path :d="'M'+x+' 28v66'" stroke="#5188a4"/></g>
         <g transform="translate(280 61)">
          <circle r="57" fill="#f3f6fa" stroke="#529ece" stroke-width="4"/>
          <circle r="47" fill="#ffffff" stroke="#158fa9" stroke-width="4" stroke-dasharray="1 6"/>
          <g class="impeller"><path v-for="i in 8" :key="i" :transform="'rotate('+45*i+')'" d="M0 0Q-21 -21 -9 -40L6 -39Q-3 -16 0 0Z" fill="#098db3"/></g>
          <circle r="9" fill="#566f86"/>
         </g>
        </svg>
       </div>
       <div class="strip"><span>最低流量<b>{{fmt(m.info.low)}}</b></span><span>采样均值<b>{{fmt(m.mean)}}</b></span><span>最高流量<b>{{fmt(m.info.peak)}}</b></span></div>
     </template>
     <template v-else>
       <ThermalCircuit :cold="id===7" :loop="loop" :active="live"/>
       <p>{{id===7?"回水温度 − 供水温度":"供水温度 − 回水温度"}}为温差。{{id===7?"冷量":"热量"}}不计入用电量。</p>
     </template>
   </article>
   <article class="readout">
    <h2>{{label}}计量 <small>{{plant?'区间用量':'表底差值'}} · {{m.volume}}</small></h2>
    <div class="strip totals"><span v-if="plant">当前 / {{m.unit}}<b>{{fmt(m.current)}}</b></span><span v-else>{{integralLabel}}<b>{{fmt(m.total)}}</b></span><span>区间{{label}}<b data-delta>{{fmt(m.delta)}}</b></span></div>
    <template v-if="id===6">
      <ParkBranches v-if="plant" :frames="frames" :metric="5"/><template v-else><h3>水量对照 <small>区间 · L</small></h3>
      <div class="comp"><span>表底差 <b>{{fmt(litres)}}</b></span><span>流量积分估算 <b>{{fmt(flowIntegral)}}</b></span></div></template>

    </template>
    <template v-else>
     <div class="strip meter-stats"><span>峰值 / {{m.unit}}<b>{{fmt(m.info.peak)}}</b></span>
       <span v-if="id===1">峰值时刻<b>{{m.peakAt?timeOf(m.peakAt):'缺测'}}</b></span>
       <span v-else>平均功率 / {{m.unit}}<b>{{fmt(hourly)}}</b></span></div>
     <p v-if="id===7">区间冷功率变化　{{sign(slope)}} {{m.unit}}</p>
     <p v-if="id===8">区间供热折合　<b>{{fmt(heat.gj)}} GJ</b></p>
    </template>
   </article>
   <article class="trend">
    <h2>{{ramp?'热负荷变化率':m.channel[2]+'趋势'}} <small>{{m.unit}}{{ramp?'/min':id===1?' · 采样均值 '+fmt(m.mean):' · 峰值时刻 '+(m.peakAt?timeOf(m.peakAt):'缺测')}}</small>
      <button v-if="id===8" data-ramp type="button" @click="ramp=!ramp">{{ramp?'看功率':'看升降速率'}}</button>
    </h2>
    <WindowBars v-if="ramp" split name="变化率" :unit="m.unit+'/min'" :frames="frames" :values="heat.rates"/>
    <ParkChart v-else :frames="frames" :unit="m.unit" :lines="[{name:m.channel[2],color:tone,values:m.rate}]"/>
   </article>
   <article class="quantity">
    <h2>{{counter?integralLabel:'逐次'+label+'增量'}} <small>{{counter?m.volume:m.meta.increment}}</small>
      <button data-counter type="button" @click="counter=!counter">{{counter?'看增量':plant?'看累计':'看表底'}}</button>
    </h2>
    <ParkChart v-if="counter" :frames="frames" :unit="m.volume" :lines="[{name:integralLabel,color:tone,values:m.cumulative}]"/>
    <WindowBars v-else :name="label+'增量'" :frames="frames" :unit="m.meta.increment" :values="m.steps"/>
   </article>
   <article v-if="id===1" class="bands">
    <h2>负荷分布 <small>相对窗口峰值</small></h2>
    <template v-if="electric.bands">
      <div class="band" v-for="(n,i) of electric.bands" :key="i"><span>{{bands[i]}} <b>{{n}} 次 · {{factor(rounded(n*100/electric.count,1))}}</b></span>
       <div><i :style="{width:n*100/electric.count+'%'}"/></div>
      </div>
    </template>
    <p v-else>需要连续采样与非零峰值</p>
   </article>
   <article v-else-if="id===7||id===8" class="temps">
    <h2>水路分析 <small>辅助估算 · {{tempUnit}}</small>
      <span class="pick"><button v-for="[k,v] in tempOptions" :key="k" type="button" :data-mode="k" :aria-pressed="tempMode===k" @click="tempMode=k">{{v}}</button></span>
    </h2>
    <div class="temp-key"><span :style="{color:tone}">● 供水　{{fmt(loop?.supply??null)}} °C</span><span>● 回水　{{fmt(loop?.back??null)}} °C</span><span>温差　{{fmt(loop?.lift??null)}} K</span></div>
    <ParkChart :key="tempMode" :frames="frames" :lines="tempLines" :unit="tempUnit"/>
   </article>
 </div>
</section>
</template>
<style scoped src="./meterBoards.css"></style>
