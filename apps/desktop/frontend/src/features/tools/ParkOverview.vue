<script setup lang="ts">
import {factorCaption} from './plantPark'
import {computed,ref} from "vue";
import {devices, type Frame} from "./energyLab";
import { palette, timeOf, type Series} from "./parkMetrics";
import {meterWindow, type MeterId} from "./meterAnalysis";
import type {Reading} from "./systemAnalysis";
import {fixed,overview,percent} from "./parkAnalysis";
import {columns,volume,measureLine} from "./plantPark";
import ParkChart from "./ParkChart.vue";
import {utilityMeters} from './utilityMeters';
import {industry,sample} from "./industry";
import CampusMap from "./CampusMap.vue";
import ParkScene from "./ParkScene.vue";
import ParkFlow from "./ParkFlow.vue";

const props=defineProps<{productIndex?:number;frames:Frame[];enabled:boolean[];live:boolean;immersive:boolean;alternate:boolean[]}>();
defineEmits<{open:[id:number]}>();
const map=defineModel<boolean>('map',{default:false}),expanded=defineModel<boolean>('expanded',{default:false});
const rate=ref(false),uses=ref(false),trend=ref(0);
const summary=computed(()=>overview(props.frames));
const carbonSlice=computed(()=>industry(props.frames,props.productIndex));
const co2=computed(()=>summary.value.co2);
const span=computed(()=>summary.value.window);
const latest=computed(()=>props.frames.at(-1));
const meters=computed(()=>latest.value?.metering);
const utilities=computed(()=>utilityMeters.map((m,i)=>{
 const tag=m.tags[0],key=tag[3];
 return {...m,id:9+i,unit:tag[1],values:props.frames.map(f=>f.process?.metered?sample(f,key):null),
  delta:carbonSlice.value[key]};
}));
const powers=computed(()=>devices.map((_,i)=>latest.value?.v[2*i]??null));
const soc=computed(()=>latest.value?.v[7]??null);
const raw=(i:number)=>props.frames.map(f=>f.v[i]??null);
const grid=computed(()=>raw(0));
const green=computed(()=>summary.value.powers.map(m=>m.green));
const kpis=computed(()=>[
 {title:"电网购电",unit:"kW",color:palette[0]!,values:grid.value},
 {title:meters.value?"光伏出力":"风光出力",unit:"kW",color:"#ffd17a",values:green.value},
 {title:meters.value?"光伏供电占比":"风光瞬时占比",unit:"%",color:"#4bdfde",values:summary.value.powers.map(m=>m.share)},
 {title:"储能 SOC",unit:"%",color:palette[3]!,values:raw(7)},
 {title:"购电排放速率",unit:"kg CO₂/h",color:"#88edaf",values:co2.value.rate}
]);
const series=(name:string,color:string,values:Reading[]):Series=>({name,color,values});
const tracks=computed(()=>{
 switch(trend.value){
   case 1:return meters.value?[1,10,11].map(k=>measureLine(props.frames,k)):[series("光伏",palette[2]!,raw(4)),series("风电",palette[5]!,raw(10)),series("储能净放电",palette[3]!,raw(6))];
   case 2:return meters.value?[8,4,7].map(k=>measureLine(props.frames,k)):[series("车间",palette[1]!,raw(2)),series("充电桩",palette[4]!,raw(8))];
   default:return [series("终端估算","#7af3dc",summary.value.demand),series("购电",palette[0]!,grid.value),series(meters.value?"光伏":"风光","#ffca6b",green.value)];
 }
});
const emissions=computed(()=>[
 series("全购电对照","#90a9d3",rate.value?co2.value.baseRate:co2.value.basePath),
 series("购电估算","#67f1b6",rate.value?co2.value.rate:co2.value.gridPath)
]);
const services=computed(()=>meters.value?[5,6,9].map((k,j)=>({
 i:[6,10,12][j]!,label:columns[k]!.name,color:columns[k]!.color,current:meters.value!.rates[k]!,unit:columns[k]!.unit,
 delta:meters.value!.amounts[k]!,volume:volume(k),rate:measureLine(props.frames,k).values
})):[6,7,8].map(i=>({
 i, label:devices[i]![1],color:palette[i]!,...meterWindow(props.frames,i as MeterId,props.alternate[i]!)
})));
const parts=computed(()=>{
 const w=span.value;
 if(uses.value)return [
  {i:meters.value?12:1,label:meters.value?"生产工艺":"车间",color:palette[1],n:w.workshop},
  {i:4,label:"充电桩",color:palette[4],n:w.ev},
  {i:meters.value?10:-1,label:meters.value?"空压机":"其他估算",color:"#50e4b3",n:w.residual}
 ];
 return [
  {i:0,label:"进线购电",color:palette[0],n:w.grid},
  {i:2,label:"光伏",color:palette[2],n:w.pv},
  ...(meters.value?[]:[{i:5,label:"风电",color:palette[5],n:w.wind}])
 ];
});
const total=computed(()=>uses.value?span.value.consumed:span.value.supply);
const conflict=computed(()=>uses.value&&(span.value.residual??0)<0);
const ring=computed(()=>{
 if(!total.value||conflict.value||parts.value.some(p=>p.n==null))return "#244660";
 let pos=0;
 return "conic-gradient("+parts.value.map(p=>{
   const start=pos;
   pos+=p.n!*100/total.value!;
   return p.color+" "+start+"% "+pos+"%";
 }).join(",")+")";
});
const label=(value:Reading)=>value==null?"缺测":fixed(value,1)+"%";
</script>

<template>
 <div data-park-overview class="hub" :class="{immersive,enlarged:map&&expanded}">
  <div class="glance">
   <div class="reading" v-for="(item,j) in kpis" :key="item.title" :style="{'--ink':item.color}">
    <div><span>{{item.title}}</span>
     <strong>{{fixed(item.values.at(-1)??null,j===2?1:3)}} <small>{{item.unit}}</small></strong>
    </div>
    <ParkChart small :frames="frames" :lines="[series(item.title,item.color,item.values)]" :unit="item.unit"/>
   </div>
   <div class="utilities" v-if="latest?.process?.metered&&!meters">
    <button type="button" v-for="u in utilities" :key="u.id" :data-flow="u.id" :style="{'--tone':u.color}" @click="$emit('open',u.id)">
     <span>{{u.label}}</span>
     <b>{{fixed(u.values.at(-1)??null,3)}} <small>{{u.unit}}</small></b>
     <ParkChart small :frames="frames" :lines="[series(u.label,u.color,u.values)]" :unit="u.unit"/>
     <small>区间 {{fixed(u.delta,3)}} {{u.volume}}</small><span>›</span>
    </button>
   </div>
  </div>
  <article class="power">
   <div class="hd">
    <h2>园区能源流向</h2><small>{{map?'园区':'电力 · kW'}}</small>
    <div v-if="expanded&&map&&!meters" class="pulse">
     <button type="button" @click="$emit('open',13)">区间排放　<b>{{fixed(carbonSlice.total,3)}}</b> kg CO₂ ›</button>
     <button type="button" @click="$emit('open',12)">{{carbonSlice.factory?.selected.name??""}} · {{carbonSlice.factory?.selected.boundary??"工艺强度"}}　<b>{{fixed(carbonSlice.intensity,4)}}</b> kg CO₂/{{carbonSlice.factory?.selected.unit??"件"}} ›</button>
    </div>
    <div v-if="meters&&expanded&&map" class="pulse">
     <button type="button" @click="$emit('open',13)">区间购电排放　<b>{{fixed(co2.kg,3)}}</b> kg CO₂ ›</button>
     <button type="button" @click="$emit('open',12)">工艺用碳　<b>{{fixed(meters.amounts[9]!,3)}}</b> kg CO₂ ›</button>
    </div>
    <div class="switch">
     <button v-if="map" type="button" data-size @click="expanded=!expanded">{{expanded?'收起园区':'展开园区'}}</button>
     <button type="button" data-view="flow" :aria-pressed="!map" @click="map=false">功率流向</button>
     <button type="button" data-view="map" :aria-pressed="map" @click="map=true">3D 园区图</button>
    </div>
   </div>
   <ParkFlow v-if="!map" :factory="!!meters" :summary="summary" :live="live" :enabled="enabled" :kw="powers" :soc="soc" @open="$emit('open',$event)"/>
   <div v-else class="site"><CampusMap :frame="latest" :live="live" :big="expanded" @open="$emit('open',$event)"><ParkScene :factory="!!meters" :focus="-1" :live="live" :enabled="enabled" :powers="powers" @open="$emit('open',$event)"/></CampusMap></div>
   <div class="balance" :class="{check:summary.splitConflict}">
    <span v-if="meters">购电 {{fixed(span.grid)}} kWh　·　光伏 {{fixed(span.pv)}} kWh</span>
    <span v-else-if="summary.splitConflict">分表之和超过终端估算，其他负荷待核</span>
    <span v-else>终端负荷 ＝ 购电 ＋ 风光发电 ＋ 储能净放电</span>
    <span v-if="meters">储能充入 {{fixed(span.charge)}}　/　放出 {{fixed(span.discharge)}} kWh</span><span v-else>车间与充电桩已含在内</span>
   </div>
  </article>
  <article class="carbon" data-emissions>
   <div class="hd">
    <h2>购电间接碳排放</h2>
    <div class="switch">
     <button type="button" :aria-pressed="!rate" @click="rate=false">区间累计</button>
     <button type="button" data-rate :aria-pressed="rate" @click="rate=true">排放速率</button>
    </div>
   </div>
   <div class="carbon-top">
    <div><span>区间购电估算</span>
     <strong data-co2>{{fixed(co2.kg,4)}} <small>kg CO₂</small></strong></div>
    <div><span>{{co2.share==null?'与全购电对比':'较全购电低 '+label(co2.share)}}</span>
     <strong data-co2-gap>{{fixed(co2.difference,4)}} <small>kg CO₂</small></strong></div>
   </div>
   <div class="chart-key">
    <span v-for="l in emissions" :key="l.name"><i :style="{background:l.color}"/>{{l.name}} <b v-if="rate">{{fixed(l.values.at(-1)??null)}}</b></span>
    <small>{{rate?'kg CO₂/h':'kg CO₂'}}</small>
   </div>
   <ParkChart :lines="emissions" :unit="rate?'kg CO₂/h':'kg CO₂'" :frames="frames"/>
   <div class="compare"><span>等量供电全部外购</span><b data-co2-base>{{fixed(co2.baseline,4)}} kg CO₂</b></div>
   <small>{{meters?'购电排放因子':'示例因子'}} {{factorCaption(meters)}}<span v-if="!meters"> · 仅计购电，不抵扣储能放电</span></small>
  </article>
  <article class="sources">
   <div class="hd"><h2>区间电量</h2><small>kWh</small>
    <div class="switch">
     <button type="button" :aria-pressed="!uses" @click="uses=false">来源</button>
     <button type="button" data-uses :aria-pressed="uses" @click="uses=true">去向</button>
    </div>
   </div>
   <div class="portion">
    <div class="ring" :style="{background:ring}"><div>
     <span>{{uses?'终端估算':'电源合计'}}</span><b>{{fixed(total)}}</b>
    </div></div>
    <div class="parts">
     <component v-for="p in parts" :key="p.i" :is="p.i<0?'div':'button'" :type="p.i<0?undefined:'button'"
       @click="p.i>=0 && $emit('open',p.i)">
      <span><i :style="{background:p.color}"/>{{p.label}}</span>
      <b>{{p.n!=null && p.n<0?'待核':fixed(p.n)}}</b>
      <small>{{conflict?'待核':label(percent(p.n,total))}}</small>
     </component>
    </div>
   </div>
   <div class="foot" v-if="uses"><span>储能积分估算</span><span>充 <b>{{fixed(span.charge)}}</b>　放 <b>{{fixed(span.discharge)}}</b> kWh</span></div>
   <div class="foot" v-else><span>{{meters?'光伏发电':'风光合计'}} <b>{{fixed(span.clean)}}</b> kWh</span><span>区间占比 <b>{{label(percent(span.clean,span.supply))}}</b></span></div>
  </article>
  <article class="trends">
   <div class="hd"><h2>用能分析</h2>
    <div class="switch"><button type="button" v-for="(txt,i) in ['供需',meters?'光储':'风光储','分项']" :key="txt"
      :data-trend="i" :aria-pressed="trend===i" @click="trend=i">{{txt}}</button></div>
   </div>
   <div class="chart-key">
    <span v-for="l in tracks" :key="l.name"><i :style="{background:l.color}"/>{{l.name}}</span><small>kW</small>
   </div>
   <ParkChart :frames="frames" :lines="tracks" unit="kW"/>
   <div class="foot">
    <span>终端峰值 <b>{{fixed(summary.stats.peak)}}</b> kW <time v-if="summary.peakTime">{{timeOf(summary.peakTime)}}</time></span>
    <span>峰谷差 <b>{{fixed(summary.spread)}}</b> kW</span>
   </div>
  </article>
  <article class="services">
   <div class="hd"><h2>{{meters?'用水、供气与工艺用碳':'水、冷、热'}}</h2><small v-if="!meters">独立计量</small><span>区间用量</span></div>
   <button type="button" v-for="m in services" :key="m.i" :data-flow="m.i" :style="{'--hue':m.color}" @click="$emit('open',m.i)">
    <svg viewBox="0 0 24 24" aria-hidden="true">
     <path v-if="m.i===6" d="M12 2C10 6 5 10 5 15a7 7 0 0 0 14 0c0-5-5-9-7-13M8 15q0 3 3 4"/>
     <path v-if="m.i===10" d="M2 8h12a3 3 0 1 0-3-3M1 12h18a3 3 0 1 0-3-3M3 16h11a3 3 0 1 1-3 3"/>
     <path v-if="m.i===12" d="M4 20V9l6-4v5l6-4v4h4v10zM7 14h2m3 0h2m3 0h1M16 6V2h3v8"/>
     <path v-if="m.i===7" d="M12 1v22m-9-16 18 10M3 17 21 7M9 3l3 3 3-3M9 21l3-3 3 3M3 10l4-1-1-4m12 14-1-4 4-1M3 14l4 1-1 4m12-14-1 4 4 1"/>
     <path v-if="m.i===8" d="M6 21C-1 13 12 12 7 4c9 2 9 9 9 9s3-2 2-6c6 9-1 15-5 15 3-6-2-8-2-8s1 3-3 5l-2 2Z"/>
    </svg>
    <div><span>{{m.label}}</span><b>{{meters||enabled[m.i]?fixed(m.current,m.unit.startsWith('M')?6:3):'停用'}} <small>{{m.unit}}</small></b></div>
    <ParkChart small :frames="frames" :lines="[series(m.label,m.color,m.rate)]" :unit="m.unit"/>
    <b>{{fixed(m.delta,m.volume.startsWith('M')?6:3)}} <small>{{m.volume}}</small></b>
    <span>›</span>
   </button>
  </article>
 </div>
</template>
<style scoped src="./parkOverview.css"></style>
