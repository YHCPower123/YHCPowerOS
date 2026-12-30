<script setup lang="ts">
import {readingText} from './energyDisplay'
import {computed,ref,watch} from 'vue';
import type {Frame} from './energyLab';
import {media,cumulative,type FactoryResult} from './production';
import IntensityBoard from './IntensityBoard.vue';
import FootprintReport from './FootprintReport.vue';
import LifeDetails from './LifeDetails.vue';
import SupplyDetails from './SupplyDetails.vue';
import ParkChart from './ParkChart.vue';
const p=defineProps<{factory:FactoryResult;frames:Frame[]}>();
defineEmits<{select:[number];carbon:[];settings:[]}>();
const fmt=(n:number|null,_digits?:number)=>readingText(n);
const current=computed(()=>p.factory.selected);
const analysis=ref(false);
const step=ref(0),point=ref(0),report=ref(false);
type Part='material'|'transport'|'process'|'use'|'end';
const part=ref<Part>('process');
const life=computed(()=>current.value.life);
const inputs=computed(()=>current.value.supply);
const total=computed(()=>current.value.displayTotal);
type Contribution={id:Part;name:string;hint:string;value:number|null;ink:string};
const parts=computed<Contribution[]>(()=>{
 const s=inputs.value,l=life.value;
 const list:Contribution[]=[];
 if(s)list.push(
  {id:'material',name:'原材料',hint:s.materials.length+' 种原料',value:s.materialKg,ink:'#1c88c6'},
  {id:'transport',name:'运输',hint:s.legs.length+' 段 · '+(s.outbound?'含成品配送':'仅进厂'),value:s.transportKg,ink:'#bd7c0b'},
 );
 list.push({id:'process',name:'生产工艺',hint:current.value.stages.length+' 道工序',value:current.value.kg,ink:'#0a9580'});
 if(l)list.push(
  {id:'use',name:'产品使用',hint:l.years+' 年 · 估算',value:l.useKg,ink:'#8b6acb'},
  {id:'end',name:'报废回收',hint:l.paths.length+' 种 · 估算',value:l.endKg,ink:'#2f9749'}
 );
 return list;
});
const stage=computed(()=>current.value.stages[step.value]??current.value.stages[0]!);
const chosen=computed(()=>stage.value.items[point.value]??stage.value.items[0]!);
watch(()=>[p.factory.name,current.value.name,!!inputs.value,!!life.value].join('/'),()=>{step.value=0;point.value=0;part.value='process'});
const rate=computed(()=>cumulative(chosen.value)?media[chosen.value.kind].unit:media[chosen.value.kind].rate);
const detail=computed(()=>{
 const m=chosen.value;
 if(m.source==='direct')return m.basis+(cumulative(m)?' · 累计表':' · 瞬时值');
 if(m.source==='branch'&&p.factory.metered)return m.basis+' · 可分摊 '+fmt(m.base,4)+' '+media[m.kind].unit+' · 总表趋势';
 return m.basis;
});
const curve=computed(()=>[{
 name:chosen.value.code,color:'#009581',
 values:p.frames.map(f=>p.factory.continuous?f.production?.points[chosen.value.index]??null:null)
}]);
const ratio=(n:number|null,d:number|null)=>n==null||d==null||d<=0?null:100*n/d;
const quality=computed(()=>ratio(current.value.displayIntensity,current.value.displayTarget));
</script>
<template>
 <section class="production" data-industry="12" data-footprint>
  <header class="strip">
   <b>{{factory.name}}</b><small>{{current.collected?'产量与用能同步采集 · 本地采集':factory.metered?'本机点位采集 · 产量按节拍估算':'按参数估算'}}</small>
   <div class="products">
    <button type="button" v-for="(item,i) in factory.products" :key="i" :data-sku="i" :aria-pressed="item===current" @click="$emit('select',i)">{{item.name}}</button>
   </div>
   <button type="button" data-open-intensity @click="analysis=true">单位能耗与碳排放分析</button>
   <Teleport to="body"><IntensityBoard v-if="analysis" :company="factory.name" :product="current.name" @close="analysis=false"/></Teleport>
   <button type="button" data-open-report @click="report=true">生成碳足迹报告</button>
   <Teleport to="body"><FootprintReport v-if="report" :frames="frames" :company="factory.name" :product="current.name" @close="report=false"/></Teleport>
   <button type="button" class="action" @click="$emit('settings')">配置生产工艺 ›</button>
   <button type="button" class="action" @click="$emit('carbon')">园区碳管理 ›</button>
  </header>
  <div v-if="current.issue" class="issue">{{current.issue}} · 仅展示可核实的读数</div>
  <div class="summary">
   <div><span>末道合格产量 · {{current.stages.at(-1)?.meter}}</span>
    <strong data-output>{{fmt(current.quantity)}} <small>{{current.unit}}</small></strong></div>
   <div><span>{{life?'本批全生命周期排放':inputs?'前三环节排放合计':'工序排放合计'}}</span><strong data-foot>{{fmt(total,5)}} <small>kg CO₂</small></strong></div>
   <div><span>{{life?'单位全生命周期碳足迹':inputs?'前三环节单位足迹':'单位工序排放'}}</span><strong data-intensity>{{fmt(current.displayIntensity,6)}} <small>kg CO₂/{{current.unit}}</small></strong></div>
   <div><span>{{life?'全周期目标':inputs?'前三环节目标':'工序目标'}} {{current.displayTarget}} kg CO₂/{{current.unit}}</span>
    <strong :class="{alert:quality!=null&&quality>100}">{{quality==null?'—':quality>100?'超出目标':'目标内'}} <small>{{quality==null?'':'占目标 '+fmt(quality,1)+'%'}}</small></strong></div>
  </div>
  <div v-if="life&&!inputs" class="issue">缺少原材料与运输清单，暂不计算全生命周期合计。</div>
  <div class="links" v-if="inputs||life" :class="{five:life&&inputs}" aria-label="碳足迹环节">
   <button v-for="a in parts" :key="a.id" type="button" :data-part="a.id" :aria-pressed="part===a.id"
     :style="{'--ink-part':a.ink}" @click="part=a.id">
    <span><b>{{a.name}}</b><small>{{a.hint}}</small></span>
    <span class="contribution"><b>{{fmt(a.value,5)}} <small>kg CO₂</small></b>
     <small>{{fmt(ratio(a.value,total),1)}} %　›</small></span>
    <i><em :style="{width:(ratio(a.value,total)??0)+'%'}"/></i>
   </button>
  </div>
  <div v-else class="issue">只包含生产工序，不含原材料和运输。</div>
  <LifeDetails v-if="life&&(part==='use'||part==='end')" :life="life" :retire="part==='end'" :unit="current.unit"/>
  <SupplyDetails v-else-if="inputs&&(part==='material'||part==='transport')" :supply="inputs" :transport="part==='transport'" :unit="current.unit"/>
  <div class="panes" v-else>
   <article class="steps">
    <h3>工序排放贡献 <small>选择工序查看用能明细</small></h3>
    <div class="route">
     <button type="button" v-for="(s,i) in current.stages" :key="i" :aria-pressed="stage===s" :data-stage="i" @click="step=i;point=0">
      <div><b>{{String(i+1).padStart(2,'0')}}　{{s.name}}</b><strong>{{fmt(s.kg,4)}} <small>kg CO₂</small></strong></div>
      <div class="bar"><i :style="{width:(ratio(s.kg,current.kg)??0)+'%'}"/></div>
      <div><span>{{s.meter}}　{{s.counter?'增量 ':''}}{{fmt(s.quantity)}} {{current.unit}}</span>
       <span>占比 {{fmt(ratio(s.kg,current.kg),1)}} %</span></div>
     </button>
    </div>
    <p>工序强度 {{fmt(current.intensity,5)}} / 目标 {{current.target}} kg CO₂/{{current.unit}}。中间品不计入成品数，空压机耗电和锅炉燃气只计一次。</p>
   </article>
   <article class="details">
    <h3>{{stage.name}} · 设备用能 <small>本工序 {{fmt(stage.intensity,5)}} kg CO₂/{{current.unit}}</small></h3>
    <div v-if="stage.counter" class="count-line" data-counter-reading>
     <span>{{stage.meter}} · {{stage.counter.field}}　累计合格量</span>
     <b>{{fmt(frames.at(-1)?.production?.outputs[stage.outputIndex]??null)}} {{current.unit}}</b>
     <span>区间产量　<b>{{fmt(stage.quantity)}} {{current.unit}}</b></span>
    </div>
    <div class="table">
     <div class="row headings"><span>设备 / 计量点</span><span>区间用量</span><span>折算因子</span><span>排放 kg CO₂</span></div>
     <button type="button" class="row" v-for="(meter,i) in stage.items" :key="i" :aria-pressed="chosen===meter" :data-meter="i" @click="point=i">
      <span>{{meter.machine}}<small>{{meter.code}} · {{media[meter.kind].name}}　{{meter.source==='direct'?'独立':meter.source==='main'?'总表':factory.metered?'分摊':'估算'}}</small></span>
      <b>{{fmt(meter.amount,4)}} <small>{{media[meter.kind].unit}}</small></b>
      <span>{{fmt(meter.factor,5)}} <small>kg CO₂/{{media[meter.kind].unit}}</small></span>
      <strong>{{meter.over?'超总表':fmt(meter.kg,5)}}</strong>
     </button>
    </div>
    <div class="trend">
     <h3>{{chosen.code}} · {{media[chosen.kind].name}} <small>{{detail}}　{{fmt(frames.at(-1)?.production?.points[chosen.index]??null)}} {{rate}}</small></h3>
     <ParkChart :frames="frames" :lines="curve" :unit="rate"/>
    </div>
   </article>
  </div>
  <div class="method"><template v-if="life">本批五环节排放合计 ÷ 末道合格产量　·　{{inputs?.outbound?'含成品配送':'未计成品配送'}}　·　使用与报废按配置估算，不抵扣回收收益</template><template v-else-if="inputs">单位足迹 =（原材料 + 运输 + 工序排放）÷ 末道合格产量　·　{{inputs.outbound?'含成品配送':'核算至出厂'}}，不含使用及报废</template><template v-else>工序强度 = 工序排放 ÷ 末道合格产量</template>　·　示例因子，没有足够读数时显示 —</div>
 </section>
</template>
<style scoped>
.production{display:flex;flex-direction:column;flex:1;min-height:500px;gap:var(--g);color:#102a43;font-size:clamp(13px,1cqw,18px);--a:#007462}
.count-line{display:flex;align-items:center;flex-wrap:wrap;gap:.7em;background:#f3f6fa;padding:.5em .8em;border-radius:5px;font-size:.95em}
.count-line span:last-child{margin-left:auto}.count-line b{color:#017466;font-variant-numeric:tabular-nums}
.production header,.products,.production h3,.steps button>div{display:flex;align-items:center;gap:.7em;flex-wrap:wrap}
.products{flex:1;min-width:180px;gap:.4em}
.production small,.production p,.method,.steps span,.headings{color:#566f86;font-size:clamp(12px,.87cqw,16px);font-weight:400}
.production p{line-height:1.7;margin:0;border-top:1px solid #dbe5ee;padding-top:.65em}
.production button{display:block;padding:.42em .82em;border-radius:6px;background:#f3f6fa;border:1px solid #dbe5ee;text-align:left;color:inherit;font-size:inherit;cursor:pointer;overflow-wrap:anywhere}
.production button:hover{background:#e4edf6}
.production button[aria-pressed=true]{background:linear-gradient(110deg,#e4edf6,#f3f6fa);border-color:#3bc6b9;color:#007461}
.production .action{color:#35649f;font-size:.94em}
.production .issue,.production .alert{color:#804e00}
.summary,.panes{display:grid;gap:var(--g)}
.summary{grid-template-columns:repeat(4,minmax(0,1fr));padding:1em 0;border:1px solid #b9cadb;background:linear-gradient(112deg,#e4edf6,#ffffff 45%,#f3f6fa);border-radius:10px}
.summary>div{display:grid;align-content:center;padding-left:1.55em;border-left:1px solid #b9cadb;gap:.4em;overflow-wrap:anywhere}
.summary>div:first-child{border:0}.summary span{color:#2b465f}
.summary strong{font-size:1.8em;color:#102a43;line-height:1.26}.summary>div:nth-child(3) strong,.summary>div:last-child strong:not(.alert){color:var(--a)}
.panes{grid-template-columns:36fr 64fr;flex:1;min-height:315px}
.production article{display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid #dbe5ee;background:linear-gradient(145deg,#f3f6fa,#ffffff);border-radius:10px;gap:var(--g);padding:var(--p)}
.production h3{font-size:1.1em;margin:0;color:#102a43;overflow-wrap:anywhere}
.production h3:before{content:'';height:1em;width:4px;background:var(--a);transform:skew(-15deg)}
.production h3 small{margin-left:auto}
.steps button{width:100%;padding:.9em 1em;margin-bottom:.65em}
.steps button>div{justify-content:space-between}
.steps button strong{color:#102a43;font-size:1.25em}
.route,.table{overflow:auto;scrollbar-width:thin}
.route{flex:1;min-height:155px}
.steps .bar{height:6px;background:#e4edf6;border-radius:5px;margin:.72em 0;overflow:hidden}
.bar i{height:100%;background:linear-gradient(90deg,#48aae9,#60efd2);border-radius:5px}
.table{max-height:49%;min-height:105px;flex-shrink:0}
.production .row{display:grid;grid-template-columns:1.4fr 1fr 1fr .9fr;align-items:center;width:100%;padding:.44em .85em;gap:.5em;margin:0 0 .28em;text-align:right;min-width:440px}
.row.headings{position:sticky;top:0;background:#ffffff;z-index:1}
.row > :first-child{text-align:left}
.row small{display:block;margin-top:.15em}
.row > span,.row > b,.row > strong{overflow-wrap:anywhere;min-width:0}
.row > :not(:first-child) small{text-align:right}
.row strong{color:var(--a)}
.trend{display:flex;flex-direction:column;gap:.6em;min-height:145px;flex:1}
.trend :deep(.trace){flex:1;min-height:110px}
@container(max-width:1000px){.summary{grid-template-columns:1fr 1fr}.panes{grid-template-columns:1fr;grid-auto-rows:minmax(330px,auto)}.route,.table{max-height:280px}.production{flex:none}}
@container(max-width:540px){.summary{grid-template-columns:1fr}.summary>div{padding:.25em 1em}.products{flex-basis:100%}}
.links{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--g)}
.production .links button{display:grid;gap:.54em;padding:.68em 1.15em;border-color:#dbe5ee;background:linear-gradient(110deg,#f3f6fa,#ffffff)}
.production .links button:hover,.production .links button[aria-pressed=true]{border-color:var(--ink-part);background:linear-gradient(110deg,#e4edf6,#ffffff);color:#102a43}
.links span{display:flex;align-items:baseline;justify-content:space-between;gap:.3em;flex-wrap:wrap}
.links span:first-child b,.links .contribution>small{color:var(--ink-part)}
.links .contribution b{font:600 1.18em 'Segoe UI',sans-serif}
.links i{height:4px;background:#e4edf6;overflow:hidden;border-radius:4px}.links em{display:block;height:100%;background:var(--ink-part)}
.production .summary{padding:.68em 0}
.production .steps button{padding:.62em .85em;margin-bottom:.45em}
.production .steps .bar{margin:.45em 0;height:5px}
.production .method{line-height:1.5}
@container(min-width:1001px){.production .summary>div{gap:.15em}.production .panes{min-height:295px}
 .production .steps p{font-size:.8em}.production .steps button>div{gap:.3em}.production .steps .route{min-height:125px}}
@media(max-height:850px){.production .links button{gap:.24em;padding:.45em .8em}.production .steps p{display:none}
 .production .steps button{padding:.43em .75em}.production .summary strong{font-size:1.55em}.production .summary span{font-size:.88em}
 .production .panes{min-height:270px}.production .row{padding-block:.32em}.production .trend{min-height:98px}.production .trend :deep(.trace){min-height:75px}}
@container(max-width:620px){.links{grid-template-columns:1fr}.production .links button{gap:.2em}}
.links.five{grid-template-columns:repeat(5,minmax(0,1fr))}
.production .links.five button{padding-inline:.8em}
.links.five .contribution b{font-size:1.08em}
@container(max-width:1180px){.production .links.five button{padding-inline:.52em;font-size:.92em}.links.five span{gap:.1em}}
@container(max-width:1000px){.links.five{grid-template-columns:repeat(3,minmax(0,1fr))}}
@container(max-width:670px){.links.five{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container(max-width:420px){.links.five{grid-template-columns:1fr}}
.production button[data-open-intensity]{background:#e4edf6;color:#102a43;border-color:#4febd0}
.production button[data-open-report]{background:#e4edf6;color:#007462;border-color:#28b9a9}
.production button[data-open-report]:hover{background:#006b66;color:#fff}
</style>
