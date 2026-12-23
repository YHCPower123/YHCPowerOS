<script setup lang="ts">
import {factorCaption} from './plantPark'
import {computed, ref} from "vue";
import {devices, formatPoint as fmt, protocol, type Frame} from "./energyLab";
import {balance, counterDelta, describe, gridCarbon,  palette, precision, timeOf, type Series} from "./parkMetrics";
import {bins, business, feeder, meterSteps, simulatedPoints, storageIntegral, type Reading, type SystemId} from "./systemAnalysis";
import ParkChart from "./ParkChart.vue";
import ParkBranches from "./ParkBranches.vue"
import {measureLine,display} from "./plantPark"
import PowerDiagram from "./PowerDiagram.vue";
import WindowBars from "./WindowBars.vue";
import WindPlot from "./WindPlot.vue";

const props=defineProps<{id:SystemId;frames:Frame[];live:boolean;enabled:boolean;name:string;channel?:string;alternate:boolean}>();
defineEmits<{open:[id:number]}>();
// The host already filtered disabled equipment and selected the last continuous time window.
const last=computed(()=>props.frames.at(-1));
const raw=(f:Frame|undefined,i=props.id as number,j=0)=>f?.v[2*i+j]??null;
const kw=computed(()=>raw(last.value)),total=computed(()=>raw(last.value,props.id,1));
const unit=computed(()=>props.alternate?"MW":"kW"),energy=computed(()=>unit.value+"h");
const unitValue=(v:Reading)=>v==null?null:props.alternate?precision(v/1000):v;
const val=(v:Reading)=>fmt(unitValue(v));
const fixed=(v:Reading,_digits?:number)=>fmt(v);
const pct=(x:Reading,d:Reading)=>x!=null&&d&&x>=0&&x<=d?fixed(100*x/d)+"%":"缺测";
const state=computed(()=>!props.enabled?"停用":kw.value==null||total.value==null?"缺测":props.live?"采集中":"历史");
const meters=computed(()=>last.value?.metering)
const aux=computed(()=>props.frames.map(f=>simulatedPoints(f.metering?undefined:f)));
const latest=computed(()=>aux.value.at(-1));
const line=(name:string,color:string,values:Reading[]):Series=>({name,color,values});
const p=computed(()=>props.frames.map(f=>unitValue(raw(f))));
const color=computed(()=>palette[props.id]!);
const primary=computed(()=>line(devices[props.id]![2],color.value,p.value));
const info=computed(()=>describe(p.value));
const delta=computed(()=>counterDelta(props.frames,props.id));
const steps=computed(()=>meterSteps(props.frames,props.id));
const selected=ref(0);
const fields=computed(()=>meters.value?meters.value.labels.map((l,i)=>({l,i})).filter(e=>meters.value!.selected<0||e.i===meters.value!.selected):["A 区","B 区","C 区","D 区"].map((l,i)=>({l,i})));
const zone=computed(()=>fields.value.find(e=>e.i===selected.value)??fields.value[0]!);
const area=(i:number)=>meters.value?.rows[i]?.[1]??latest.value?.pv?.arrays[i]??null;
const arraySeries=computed(()=>line(zone.value.l,"#ffd074",props.frames.map((f,i)=>unitValue(f.metering?.rows[zone.value.i]?.[1]??aux.value[i]?.pv?.arrays[zone.value.i]??null))));
const sun=computed(()=>line("辐照度","#ffad6d",aux.value.map(a=>a.pv?.sun??null)));
const hiIndex=computed(()=>p.value.findIndex(x=>x!=null&&x===info.value.peak));
const hiTime=computed(()=>hiIndex.value<0?"—":timeOf(props.frames[hiIndex.value]!.at));
const batteryIntegral=computed(()=>storageIntegral(props.frames));
const soc=computed(()=>line("SOC","#66dfc7",props.frames.map(f=>raw(f,3,1))));
const socChange=computed(()=>{
 const a=soc.value.values;
 return a.length>1&&!a.includes(null)?precision(a.at(-1)!-a[0]!):null;
});
const probes=computed(()=>latest.value?.storage?.probes??[]);
const phase=(n:Reading)=>n==null?"缺测":n>0?"放电":n<0?"充电":"待机";
const powerBand=computed(()=>bins(p.value.map((_v,i)=>raw(props.frames[i])),[15,18,20]));
const messages=computed(()=>props.frames.map((f,i)=>({at:timeOf(f.at),power:val(raw(f)),total:val(raw(f,4,1)),wh:steps.value[i]??null})).slice(-6).reverse());
const wind=computed(()=>latest.value?.wind);
const speed=computed(()=>line("风速","#87baff",aux.value.map(a=>a.wind?.speed??null)));
const bearings=["北","东北","东","东南","南","西南","西","西北"];
const sector=(d:number)=>Math.round(d/45)%8;
const directions=computed(()=>bearings.map((_,i)=>aux.value.filter(x=>x.wind && sector(x.wind.direction)===i).length));
const directionName=computed(()=>wind.value?bearings[sector(wind.value.direction)]+"风":"缺测");
const pf=computed(()=>latest.value?.grid);
const gridLines=computed(()=>[primary.value,line("终端负荷","#e9be73",props.frames.map(f=>unitValue(balance(f).load)))]);
const branchValues=computed(()=>props.frames.map(f=>[raw(f,1),raw(f,4),feeder(f).rest]));
const branches=computed(()=>(meters.value?["工艺用电","充电","空压机"]:["车间","充电","其他估算"]).map((name,i)=>line(name,["#809ffc","#d5a6ff","#62e7d1"][i]!,branchValues.value.map(v=>unitValue(v[i]??null)))));
</script>
<template>
<section class="ops" :data-system-board="id" :data-business="business[id]">
 <div class="origin">
  <b>{{name}}</b><span v-if="channel">{{channel}}{{meters?'':' · 本地采集'}}</span><span v-else>{{protocol(id)}}</span><em>{{state}}</em>
  <span v-if="!meters" class="explain">这部分为估算值，不是设备实测</span>
 </div>

 <div v-if="id===2" class="zone solar">
  <article class="tile pv-field">
   <h2>屋顶光伏阵列 <small>交流功率 · {{unit}}</small></h2>
   <div class="solar-top">
    <strong>{{val(kw)}} <small>{{unit}}</small></strong>
    <span v-if="!meters"><small>辅助估算</small>　辐照度　<b>{{fmt(latest?.pv?.sun??null)}}</b> W/m²<br/>组件温度　<b>{{fixed(latest?.pv?.module??null)}}</b> °C</span>
    <div class="sun-disc" v-if="latest?.pv"></div>
   </div>
   <div class="roof" :class="{absent:!meters&&!latest?.pv}">
    <button v-for="{l:label,i} of fields" :key="i" type="button" :aria-pressed="zone.i===i" :data-array="i" @click="selected=i">
      <span>{{label}}　<b>{{val(area(i))}}</b></span>
    </button>
   </div>
   <p>{{meters?"计量点出力":"分区出力（估算）"}}</p>
  </article>
  <article class="tile pv-sum">
   <h2>发电统计 <small>交流侧</small></h2>
   <div class="figures">
    <div v-if="meters">平均出力 <b>{{fmt(info.average)}} <small>{{unit}}</small></b></div><div v-else>累计发电 <b>{{val(total)}} <small>{{energy}}</small></b></div>
    <div>区间发电量 <b>{{val(delta)}} <small>{{energy}}</small></b></div>
    <div>峰值 · {{hiTime}} <b>{{fmt(info.peak)}} <small>{{unit}}</small></b></div>
    <div v-if="meters">供电占比 <b>{{pct(kw,balance(last).supply)}}</b></div><div v-else>风光中光伏占比 <b>{{pct(kw,balance(last).green)}}</b></div>
   </div>
   <h3>阵列出力分布 <small>{{meters?'':'辅助估算 · '}}{{unit}}</small></h3>
   <div class="ladder">
    <button v-for="{l:label,i} of fields" :key="i" type="button" :aria-pressed="zone.i===i" @click="selected=i">
     {{label}}<span><i v-if="kw&&area(i)!=null" :style="{width:100*area(i)!/kw+'%'}"/></span><b>{{val(area(i))}}</b>
    </button>
   </div>
  </article>
  <article class="tile">
   <h2>{{meters?'光伏出力':'全站出力'}} <small>{{unit}} · 采样均值 {{fixed(info.average,alternate?6:3)}}</small></h2>
   <ParkChart :frames="frames" :lines="[primary]" :unit="unit"/>
  </article>
  <article class="tile">
   <h2>{{zone.l}}出力 <small>{{meters?'':'辅助估算 · '}}{{unit}}</small></h2>
   <ParkChart :frames="frames" :lines="[arraySeries]" :unit="unit"/>
  </article>
  <article class="tile">
   <template v-if="meters"><h2>区间发电量 <small>kWh</small></h2><ParkChart :frames="frames" :lines="[measureLine(frames,1,true)]" unit="kWh"/></template>
   <template v-else><h2>辐照变化 <small>辅助估算 · W/m²</small></h2>
   <ParkChart :frames="frames" :lines="[sun]" unit="W/m²"/></template>
  </article>
 </div>

 <div v-else-if="id===3" class="zone storage">
  <article class="tile rack">
   <h2>荷电状态 SOC <small>储能 EMS</small></h2>
   <div class="tank" :class="{drawing:kw!=null&&kw<0}">
    <div :style="{height:(total??0)+'%'}"></div>
    <strong>{{fmt(total)}}<small> %</small></strong>
   </div>
   <div class="state-num">{{meters&&meters.rates[10]&&meters.rates[11]?'净功率':phase(kw)}}　<b>{{val(kw==null?null:Math.abs(kw))}}</b> {{unit}}</div>
   <div class="change">区间 SOC 变化　{{fixed(socChange,3)}} 个百分点</div>
   <div v-if="meters" class="probe-area"><h3>即时功率 · kW</h3><p>充入 {{display(meters.rates[10])}}　放出 {{display(meters.rates[11])}}</p>
    <p v-for="{l,i} in fields" :key="i">{{l}}　{{display(meters.rows[i]![3],2)}} %</p></div>
   <div v-else class="probe-area">
    <h3>电池温度分布 <small>辅助估算 · °C</small></h3>
    <div v-if="probes.length" class="temps">
     <span v-for="(v,j) in probes" :key="j" :title="'测点 '+(j+1)+' · '+v+' °C'" :style="{'--heat':Math.min(100,Math.max(0,(v-22)*11))+'%'}">{{fmt(v)}}</span>
    </div><p v-else>温度缺测</p>
    <p v-if="probes.length">最高 {{Math.max(...probes)}} °C　温差 {{fixed(Math.max(...probes)-Math.min(...probes))}} °C</p>
   </div>
  </article>
  <article class="tile exchange">
   <h2>区间充放电估算 <small>{{meters?'':'功率分段积分 · '}}Wh</small></h2>
   <div class="pair">
    <div>充入 <b style="color:#96afff">{{fixed(batteryIntegral?.inWh??null)}}</b></div>
    <div>放出 <b>{{fixed(batteryIntegral?.outWh??null)}}</b></div>
    <div>净放出 <b>{{fixed(batteryIntegral?batteryIntegral.outWh-batteryIntegral.inWh:null)}}</b></div>
   </div>
  </article>
  <article class="tile">
   <h2>双向功率 <small><span style="color:#6ce6c8">放电 ＋</span>　<span style="color:#a1b7ff">充电 −</span>　{{val(kw)}} {{unit}}</small></h2>
   <WindowBars :frames="frames" :values="p" name="充放电" :unit="unit" split/>
  </article>
  <article class="tile">
   <h2>SOC 轨迹 <small>最低 {{fixed(describe(soc.values).low)}}%　最高 {{fixed(describe(soc.values).peak)}}%</small></h2>
   <ParkChart :frames="frames" :lines="[soc]" unit="%"/>
  </article>
 </div>

 <div v-else-if="id===4" class="zone charging">
  <article class="tile gun">
   <h2 v-if="meters">充电站负荷 <small>{{channel}}</small></h2><h2 v-else>单枪遥测 <small>{{channel ? "采集网关 · "+channel : "连接器 01 · OCPP 1.6J"}}</small></h2>
   <div class="vehicle">
    <div><strong>{{val(kw)}} <small>{{unit}}</small></strong>
     <span>{{kw==null?'功率缺测':kw===0?'无负荷':live?'正在取电':'采样时取电'}}</span></div>
    <svg viewBox="0 0 300 140" aria-label="单枪充电示意">
     <defs>
      <linearGradient id="ev-body" x2="0" y2="1"><stop stop-color="#ddeaff"/><stop offset=".54" stop-color="#b69ced"/><stop offset="1" stop-color="#56399d"/></linearGradient>
     </defs>
     <path d="M10 121H293" stroke="#afa3ff"/>
     <path d="M33 121V25Q33 17 39 17H65Q71 17 71 25V121Z" fill="#413e81" stroke="#d6d3ff" stroke-width="2"/>
     <path d="M39 26H65V57H39Z" fill="#0a172c"/><path d="M55 30L43 44H51L48 53L61 39H54Z" fill="#8cf0ea"/>
     <path d="M72 45C97 45 69 105 109 87" stroke="#886fe1" stroke-width="6" fill="none"/>
     <path v-if="live&&kw" class="cable" d="M72 45C97 45 69 105 109 87" stroke="#efe7ff" stroke-width="3" stroke-dasharray="9 11" fill="none"/>
     <path fill="url(#ev-body)" stroke="#cfc3ff" d="M102 106L104 84L117 79L143 56Q151 51 181 51Q204 51 235 76L269 85Q277 88 281 106Z"/>
     <path fill="#0d2745" d="M129 76L151 57H174V76ZM180 57Q199 54 226 76H180Z"/>
     <path d="M178 80V101M107 87H122M260 88H272" stroke="#eefaff" stroke-width="2"/>
     <g v-for="x of [140,245]" :key="x"><circle :cx="x" cy="105" r="16" fill="#0a1634" stroke="#c7bfff"/><circle :cx="x" cy="105" r="8" fill="#767abc"/></g>
    </svg>
   </div>
   <div class="pair"><div v-if="meters">平均功率 <b>{{fmt(info.average)}} <small>kW</small></b></div><div v-else>累计充电 <b>{{val(total)}} <small>{{energy}}</small></b></div><div>区间充电 <b>{{val(delta)}} <small>{{energy}}</small></b></div></div>
   <p v-if="!meters">辅助估算 · 直流侧　{{fixed(latest?.ev?.volts??null)}} V　{{fixed(latest?.ev?.amps??null,2)}} A</p>
  </article>
  <article class="tile ev-trend">
   <h2>充电功率 <small>{{unit}}　峰值 {{fmt(info.peak)}} · {{hiTime}}</small></h2>
   <ParkChart :frames="frames" :lines="[primary]" :unit="unit"/>
  </article>
  <article class="tile ev-table">
   <h2 v-if="meters">充电记录</h2><h2 v-else>最近计量记录 <small>读数摘录</small></h2>
   <table><thead><tr><th>时间</th><th>功率 / {{unit}}</th><th>{{meters?'区间累计':'表底'}} / {{energy}}</th><th>增量 / Wh</th></tr></thead>
    <tbody><tr v-for="m in messages" :key="m.at"><td>{{m.at}}</td><td>{{m.power}}</td><td>{{m.total}}</td><td>{{fmt(m.wh)}}</td></tr></tbody>
   </table>
   <p v-if="!frames.length">等待充电读数</p>
  </article>
  <article class="tile">
   <h2>逐次电量增量 <small>Wh</small></h2>
   <WindowBars :frames="frames" :values="steps" name="电量增量" unit="Wh"/>
  </article>
  <article class="tile">
   <ParkBranches v-if="meters" :frames="frames" :metric="4"/>
   <template v-else><h2>功率分布 <small>kW · 样本数</small></h2>
   <div class="ladder">
    <div v-for="(n,i) in powerBand" :key="i">{{['＜15','[15, 18)','[18, 20)','≥20'][i]}}
     <span><i :style="{width:100*n/Math.max(1,info.count)+'%'}"/></span><b>{{info.count?n:'缺测'}}</b></div>
   </div>
   </template><p>占园区终端负荷　{{pct(kw,balance(last).load)}}</p>
  </article>
 </div>

 <div v-else-if="id===5" class="zone wind">
  <article class="tile compass">
   <h2>来流风向 <small>辅助估算 · {{wind?wind.direction+'°':'缺测'}}</small></h2>
   <div class="dial">
    <svg viewBox="0 0 300 300" aria-label="风向频次与当前来向">
     <circle v-for="r in [58,86,112,125]" :key="r" cx="150" cy="150" :r="r" stroke="#346280" fill="none" stroke-dasharray="2 4"/>
     <path v-for="i in 72" :key="i" :transform="'rotate('+i*5+' 150 150)'" :d="i%9?'M150 23V27':'M150 23V33'" stroke="#7c9eb9"/>
     <g v-for="(n,i) in directions" :key="i">
      <path v-if="n" :transform="'rotate('+i*45+' 150 150)'" :d="'M131 95L116 '+(89-51*n/Math.max(...directions))+'H184L169 95Z'" fill="#44cce7" opacity=".58">
        <title>{{bearings[i]}}风　{{n}} 次</title></path>
      <text :x="150+138*Math.sin(i*Math.PI/4)" :y="154-138*Math.cos(i*Math.PI/4)" fill="#ceefff" text-anchor="middle" font-size="13">{{bearings[i]}}</text>
     </g>
     <path v-if="wind" :transform="'rotate('+wind.direction+' 150 150)'" d="M150 30L159 54L150 49L141 54Z M150 47V91" stroke="#ffe9ae" fill="#ffcc73" stroke-width="2"/>
     <circle cx="150" cy="150" r="57" fill="#102d43" stroke="#2e7a8f"/>
     <text x="150" y="145" text-anchor="middle" fill="#6be8fd" font-size="26" font-weight="bold">{{fixed(wind?.speed??null,2)}}</text>
     <text x="150" y="170" fill="#d9f5ff" font-size="14" text-anchor="middle">m/s · {{directionName}}</text>
    </svg>
   </div>
   <p>金色指针为当前来向，青色扇区为各方向相对频次。</p>
  </article>
  <article class="tile turbine">
   <h2>机组出力 <small>占风光出力  {{pct(kw,balance(last).green)}}</small></h2>
   <div class="wind-hero">
    <div><strong>{{val(kw)}} <small>{{unit}}</small></strong>
     <p>转速 · 辅助估算</p><b>{{fixed(wind?.rpm??null)}} rpm</b></div>
    <svg viewBox="0 0 210 180" aria-label="风轮示意">
     <path d="M1 166Q49 137 105 155T209 139V180H1" fill="#19556a"/>
     <path d="M1 172Q62 178 148 146T210 156V180H1" fill="#1e425f"/>
     <path d="M101 70L99 163L111 163L107 70Z" fill="#92d2e6"/>
     <g class="rotor" :style="{animationDuration:wind?60/wind.rpm+'s':'0s',animationPlayState:wind&&live?'running':'paused'}">
      <path v-for="i in 3" :key="i" :transform="'rotate('+120*i+' 105 70)'" d="M102 69L99 52L105 3Q109 1 108 40L107 68Z" fill="#c7f5ff"/>
     </g><circle cx="105" cy="70" r="6" fill="#44dce9" stroke="#eaffff" stroke-width="3"/>
    </svg>
   </div>
   <div class="pair">
    <div>累计发电 <b>{{val(total)}} <small>{{energy}}</small></b></div>
    <div>区间发电量 <b>{{val(delta)}} <small>{{energy}}</small></b></div>
   </div>
  </article>
  <article class="tile">
   <h2>风速与功率 <small>{{unit}} · 辅助估算风速</small></h2>
   <WindPlot :frames="frames" :speed="speed.values" :power="p" :unit="unit"/>
   <p>高亮点为最新估算值</p>
  </article>
  <article class="tile wind-line">
   <h2>风电有功功率 <small>{{unit}} · 峰值 {{fmt(info.peak)}} · {{hiTime}}</small></h2>
   <ParkChart :frames="frames" :lines="[primary]" :unit="unit"/>
  </article>
  <article class="tile wind-speed">
   <h2>风速轨迹 <small>辅助估算 · m/s</small></h2>
   <ParkChart :frames="frames" :lines="[speed]" unit="m/s"/>
  </article>
 </div>

 <div v-else class="zone grid">
  <article class="tile circuit">
   <h2>园区配电单线图 <small>功率平衡示意 · 点击支路切换</small></h2>
   <PowerDiagram :frame="last" :live="live" :mw="alternate" @open="$emit('open',$event)"/>

  </article>
  <article class="tile metering">
   <h2>进线计量 <small>{{meters?"购电排放因子":"示例因子"}} {{factorCaption(meters)}}</small></h2>
   <div class="pair">
    <div v-if="meters">购电功率 <b>{{val(kw)}} <small>kW</small></b></div><div v-else>累计购电 <b>{{val(total)}} <small>{{energy}}</small></b></div>
    <div>区间购电 <b>{{val(delta)}} <small>{{energy}}</small></b></div>
    <div>排放估算 <b>{{fixed(gridCarbon(frames),3)}} <small>kg CO₂</small></b></div>
   </div>
   <ParkBranches v-if="meters" :frames="frames" :metric="0"/>
   <template v-else><h3>三相运行 <small>辅助估算 · 相电压</small></h3>
   <div class="phases">
    <div v-for="(tag,i) in ['A','B','C']" :key="tag" :style="{'--phase':['#ffcc72','#70efc0','#ff907e'][i]}">
      <b>{{tag}}</b><span>{{fixed(pf?.phases[i]?.v??null)}} V</span>
      <span class="amp"><i v-if="pf" :style="{width:100*pf.phases[i]!.amps/Math.max(1,...pf.phases.map(x=>x.amps))+'%'}"/></span>
      <span>{{fixed(pf?.phases[i]?.amps??null)}} A</span>
    </div>
   </div>
   <p>频率　{{fmt(pf?.frequency??null)}} Hz　　 功率因数　{{fmt(pf?.pf??null)}}</p></template>
  </article>
  <article class="tile">
   <h2>购电与终端负荷 <small class="keys"><span v-for="l in gridLines" :key="l.name" :style="{color:l.color}">● {{l.name}}</span> {{unit}}</small></h2>
   <ParkChart :frames="frames" :lines="gridLines" :unit="unit"/>
   <p>进线峰值 {{fmt(info.peak)}} {{unit}}　{{hiTime}}　·　均值 {{fixed(info.average,alternate?6:3)}} {{unit}}</p>
  </article>
  <article class="tile">
   <h2>支路负荷 <small class="keys"><span v-for="l in branches" :key="l.name" :style="{color:l.color}">● {{l.name}}</span> {{unit}}</small></h2>
   <ParkChart :frames="frames" :lines="branches" :unit="unit"/>
   <p v-if="!meters">其他负荷为估算值</p>
  </article>
 </div>
</section>
</template>
<style scoped src="./systemBoards.css"></style>
