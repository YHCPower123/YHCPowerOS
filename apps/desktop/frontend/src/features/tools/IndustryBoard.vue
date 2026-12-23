<script setup lang="ts">
import {countText,readingText} from './energyDisplay'
import ParkIndustry from "./ParkIndustry.vue"
import {computed,ref} from 'vue';
import FootprintReport from './FootprintReport.vue';
const showHistory=ref(false);
import type {Frame} from './energyLab';
import {gridFactor,type Series} from './parkMetrics';
import {industry,mul,plus,sample,type Process,type Value} from './industry';
import ProductionBoard from './ProductionBoard.vue';
import ParkChart from './ParkChart.vue';

const p=defineProps<{id:number;frames:Frame[];target:number;enabled:boolean}>();
defineEmits<{open:[number];settings:[]}>();
const productIndex=defineModel<number>('productIndex',{default:0});
const digits=(n:Value|undefined,d=2)=>d===0?countText(n):readingText(n);
const m=computed(()=>industry(p.frames,productIndex.value));
const selected=computed(()=>m.value.factory?.selected);
const goal=computed(()=>selected.value?.displayTarget??p.target);
const unit=computed(()=>selected.value?.unit??'件');
const last=computed(()=>p.frames.at(-1));
const ink=['#ffbe68','#5aedce','#ff9fbc','#91bbff','#64efb4'];
const yellow=ink[0]!,mint=ink[1]!,pink=ink[2]!,blue=ink[3]!;
const val=(k:keyof Process)=>sample(last.value,k);
const totalRate=(f:Frame)=>plus(mul(f.v[0],gridFactor),mul(sample(f,'gas'),f.process?.factor??0));
const fraction=(a:Value,b:Value)=>a==null||!b?null:100*a/b;
const bar=(n:Value,max:Value)=>({width:Math.min(100,Math.max(0,fraction(n,max)??0))+'%'});
type Point=[string,Value,string];
const kpis=computed<Point[]>(()=>{
 const a=m.value;
 switch(p.id){
  case 9:return [['进气流量',val('gas'),'Nm³/h'],['管网压力',val('gasKpa'),'kPa'],['区间用气',a.gas,'Nm³'],['直接排放',a.direct,'kg CO₂']];
  case 10:return [['供气流量',val('air'),'Nm³/min'],['母管压力',val('airMPa'),'MPa'],['空压机功率',val('compressor'),'kW'],['区间产气',a.air,'Nm³']];
  case 11:return [['蒸汽流量',val('steam'),'kg/h'],['出口温度',val('temp'),'℃'],['供汽压力',val('steamMPa'),'MPa'],['区间供汽',a.steam,'kg']];
  case 12:return [['区间完工',a.pieces,'件'],['车间用电',a.workshop,'kWh'],['工艺排放',a.foot,'kg CO₂'],['单件碳足迹',a.intensity,'kg CO₂/件']];
  default:return [['区间总排放',a.total,'kg CO₂'],['燃气直接排放',a.direct,'kg CO₂'],['购电间接排放',a.grid,'kg CO₂'],['当前排放速率',last.value?totalRate(last.value):null,'kg CO₂/h']];
 }
});
const charts=computed(()=>{
 const s=(name:string,color:string,key:keyof Process|((f:Frame)=>Value)):Series=>({name,color,
   values:p.frames.map(f=>typeof key==='function'?key(f):sample(f,key))});
 const chart=(name:string,unit:string,...lines:Series[])=>({name,unit,lines});
 const carbon=chart('分源排放速率','kg CO₂/h',s('购电',blue,f=>mul(f.v[0],gridFactor)),s('燃气',yellow,f=>mul(sample(f,'gas'),f.process?.factor??0)));
 if(p.id===9)return [chart('燃气分支负荷','Nm³/h',s('总进气',yellow,'gas'),s('锅炉',pink,'boiler'),s('直燃',mint,'fire')),chart('调压后压力','kPa',s('供气',blue,'gasKpa'))];
 if(p.id===10)return [chart('供气负荷','Nm³/min',s('压缩空气',mint,'air')),chart('母管压力','MPa',s('压力',blue,'airMPa'))];
 if(p.id===11)return [chart('锅炉产汽','kg/h',s('蒸汽',pink,'steam')),chart('出口温度','℃',s('温度',yellow,'temp'))];
 if(p.id===12)return [chart('生产负荷','kW',s('车间',blue,f=>f.v[2]??null),s('其中空压机',mint,'compressor')),
  chart('工艺燃气','Nm³/h',s('直燃加工',yellow,'fire'),s('干燥锅炉',pink,'boiler'))];
 return [carbon,chart('园区排放速率','kg CO₂/h',s('燃气与购电',mint,totalRate))];
});
const split=computed<Point[]>(()=>{
 const a=m.value;
 if(p.id===9)return [['锅炉用气',a.boiler,'Nm³'],['加工直燃',a.fire,'Nm³']];
 if(p.id===10)return [['空压机用电',a.compression,'kWh'],['车间总用电',a.workshop,'kWh']];
 if(p.id===11)return [['锅炉用气',a.boiler,'Nm³'],['锅炉排放',a.factor==null?null:mul(a.boiler,a.factor),'kg CO₂']];
 if(p.id===12)return a.stages.map(s=>[s.name,s.kg,'kg CO₂']);
 return [['工艺分摊',a.foot,'kg CO₂'],['园区其余',a.remaining,'kg CO₂']];
});
const basis=computed(()=>[m.value.gas,m.value.workshop,null,m.value.foot,m.value.total][p.id-9]??null);
const notes=[
 '天然气按标况流量积分。直燃用气取总进气减锅炉支路，锅炉用气已计入直接排放。',
 '空压机用电属于车间分表，按采集功率积分；不再加进园区购电。产气按标况计量。',
 '按母管流量积分统计供汽量。蒸汽为自供，碳排放在燃气入口计一次，与热量表分列。',
 '示例工艺按 20% / 50% / 30% 分配车间电量，直燃归加工、锅炉归干燥。完工量按每 3 秒 1 件估算，不含原料及运输。',
 '园区仅计购电与燃气。工艺按车间用电占购电、风光及放电之和分摊本期购电碳，另加生产燃气。不追溯储能跨期碳。'
];
</script>
<template>
 <ParkIndustry v-if="last?.metering" :frames="frames" :id="id"/>
 <ProductionBoard v-else-if="id===12&&m.factory" :factory="m.factory" :frames="frames" @select="productIndex=$event" @carbon="$emit('open',13)" @settings="$emit('settings')"/>
 <section v-else-if="id===12&&(!last?.process||!enabled)" class="works" data-industry="12">
  <article><header>生产工艺 · 等待采样</header>
   <span>在配置管理中选择企业、配置工艺路线和计量点，再从设备接入启用气汽与工艺统计并启动采集。</span>
   <button type="button" @click="$emit('settings')">配置生产工艺 ›</button>
   <button type="button" data-open-report @click="showHistory=true">生成碳足迹报告</button>

  </article>
 </section>
 <section v-else class="works" :style="{'--accent':ink[id-9]}" :data-industry="id">
  <div class="caption"><b>{{!enabled?'工艺统计已关闭':last?.process?.metered?'正在采集':last?.process?'气汽与产量 · 按参数估算':'暂无气汽与产量样本'}}</b>
   <span v-if="last?.process?.metered&&last.process.fire==null&&(id===9||id===11)">总进气或锅炉支路缺测，或支路超过总量。暂不分配燃气排放。</span>
   <span v-else-if="id===13&&selected">{{m.factory?.name}} · 园区仅计购电与天然气。产品的原料和运输不计入园区排放。</span>
   <span v-else>{{id===12?'历史估算 · ':''}}{{notes[id-9]}}</span></div>
  <div class="reading">
   <div v-for="[name,n,u] in kpis" :key="name"><span>{{name}}</span><strong>{{digits(n,u==='件'?0:3)}} <small>{{u}}</small></strong></div>
  </div>
  <div class="analysis">
   <article v-for="c in charts" :key="c.name">
    <header>{{c.name}} <small v-for="line in c.lines" :key="line.name" :style="{color:line.color}">● {{line.name}}</small></header>
    <ParkChart :frames="frames" :lines="c.lines" :unit="c.unit"/>
   </article>
   <article class="split">
    <header>{{['区间用气去向','产气电耗分析','锅炉投入与排放','工序排放贡献','排放归属'][id-9]}}</header>
    <div v-for="([name,n,u],i) in split" :key="name" class="allocation">
     <span>{{name}}</span><b>{{digits(n)}} <small>{{u}}</small></b>
     <div v-if="basis!=null&&basis>0&&n!=null" class="track"><i :style="{...bar(n,basis),background:[blue,yellow,mint][i]}"/></div>
    </div>
    <span v-if="id===10">单位供气电耗　{{digits(m.air&&m.compression!=null?m.compression/m.air:null,4)}} kWh/Nm³</span>
    <span v-if="id===11">产汽比　{{digits(m.boiler&&m.steam!=null?m.steam/m.boiler:null,1)}} kg/Nm³</span>
    <span v-if="id===9">锅炉占比　{{digits(fraction(m.boiler,m.gas),1)}} %</span>
    <button v-if="id===12" type="button" data-open-report @click="showHistory=true">生成碳足迹报告</button>
    <button type="button" @click="$emit('open',id===12?13:12)">{{id===12?'查看园区碳管理':'查看产品碳足迹'}} ›</button>
   </article>
   <article v-if="id===12" class="chain">
    <header>工序分配 <small>本期工艺边界 · 含自供气汽</small></header>
    <div class="phases">
     <div v-for="(stage,i) in m.stages" :key="i">
      <b>0{{i+1}}　{{stage.name}}</b>
      <span>分配电量　{{digits(stage.kwh)}} kWh</span><span>燃气归属　{{digits(stage.gas)}} Nm³</span>
      <strong>{{digits(stage.kg)}} kg CO₂</strong>
     </div>
    </div>
   </article>
   <article v-else-if="id===13" class="chain">
    <header>排放台账 <small>按示例排放因子计算</small></header>
    <div class="allocation"><span>外购电　{{digits(m.gridKwh)}} kWh × {{gridFactor}} kg CO₂/kWh</span><b>{{digits(m.grid)}} kg CO₂</b></div>
    <div class="allocation"><span>燃气　{{digits(m.gas)}} Nm³ × {{digits(m.factor)}} kg CO₂/Nm³</span><b>{{digits(m.direct)}} kg CO₂</b></div>
    <div class="allocation"><span>购电间接排放占比</span><b>{{digits(fraction(m.grid,m.total),1)}} %</b></div>
   </article>
   <article v-if="id>=12" class="goal">
    <header>{{selected?.name??""}} · {{selected?.boundary??"工艺"}}强度 <small>目标 {{goal}} kg CO₂/{{unit}}</small></header>
    <strong>{{digits(m.intensity,5)}} <small>kg CO₂/{{unit}}</small></strong>
    <div v-if="m.intensity!=null" class="track"><i :style="bar(m.intensity,goal)"/></div>
    <span :class="{alert:m.intensity!=null&&m.intensity>goal}">{{m.intensity==null?'正在等待足够的读数和产量':m.intensity>goal?'超过目标 '+digits(m.intensity-goal,5)+' kg CO₂/'+unit:'目标内 · 剩余 '+digits(goal-m.intensity,5)+' kg CO₂/'+unit}}</span>
   </article>
  </div>
  <div class="caption"><span>— 表示没有足够的读数 · 排放因子为示例，可在配置管理中修改</span>
   <button type="button" @click="$emit('open',id===13?9:13)">{{id===13?'查看燃气':'进入碳管理'}} ›</button></div>
 </section>
 <Teleport to="body"><FootprintReport v-if="showHistory" company="" product="" :frames="frames" @close="showHistory=false"/></Teleport>
</template>
<style scoped src="./industry.css"></style>
