<script setup lang="ts">
import {computed} from 'vue';
import type {LifeResult} from './productLife';
const props=defineProps<{life:LifeResult;retire:boolean;unit:string}>();
const fmt=(n:number|null,d=5)=>n==null?'—':Number(n.toFixed(d)).toString();
const ring=computed(()=>{
 let start=0;
 const arcs=props.life.paths.map(p=>{
  const before=start;start+=p.share;
  return p.color+' '+before+'% '+start+'%';
 });
 return 'conic-gradient('+arcs.join(',')+')';
});
</script>
<template>
 <div class="downstream" :class="{retire}" data-life-details>
  <article class="graphic">
   <h3>{{retire?'报废重量分配':'预计累计使用排放'}}<small>每{{unit}}产品</small></h3>
   <template v-if="retire">
    <div class="donut" :style="{background:ring}"><div><b>{{life.mass}}</b><small>kg/{{unit}}</small></div></div>
    <div class="legend"><span v-for="p in life.paths" :key="p.kind"><i :style="{background:p.color}"/>{{p.label}} {{p.share}}%</span></div>
   </template>
   <template v-else>
    <div class="timeline" v-if="life.usePerUnit">
     <div v-for="n in [1,2,3,4]" :key="n">
      <span>{{fmt(life.years*n/4,3)}} 年</span>
      <div><i :style="{width:n*25+'%'}"/></div><b>{{fmt(life.usePerUnit*n/4)}}</b>
     </div>
    </div>
    <div class="passive" v-else>{{life.energy.length?'按配置因子折算为零':'已配置使用时不耗能'}}</div>
    <small>按每年用量不变估算 · kg CO₂/{{unit}}</small>
   </template>
  </article>
  <article class="ledger">
   <h3>{{retire?'报废回收明细':'产品使用明细'}}<small>{{retire?'本批报废 '+fmt(life.batchMass)+' kg':'预计使用 '+life.years+' 年'}} · 参考因子</small></h3>
   <div class="scroll">
    <div class="item head"><span>{{retire?'处理方式':'项目 / 能源'}}</span><span>{{retire?'重量占比':'年用量 / '+unit}}</span>
     <span>{{retire?'本批处理量':'本批寿命用量'}}</span><span>排放因子</span><span>排放 kg CO₂</span></div>
    <template v-if="retire">
     <div class="item" v-for="p in life.paths" :key="p.kind" data-path-row>
      <b><i :style="{background:p.color}"/>{{p.label}}</b><span>{{p.share}}%</span><span>{{fmt(p.mass)}} kg</span>
      <span>{{p.factor}}<small>kg CO₂/kg</small></span><b>{{fmt(p.kg,6)}}</b>
     </div>
    </template>
    <template v-else>
     <div class="item" v-for="e in life.energy" :key="e.name" data-energy-row>
      <b>{{e.name}}<small>{{e.carrier}}</small></b><span>{{e.annual}} {{e.unit}}</span><span>{{fmt(e.amount)}} {{e.unit}}</span>
      <span>{{e.factor}}<small>kg CO₂/{{e.unit}}</small></span><b>{{fmt(e.kg,6)}}</b>
     </div>
     <p v-if="!life.energy.length">该产品已明确使用期间不耗能。报废回收排放仍单独计算。</p>
    </template>
   </div>
   <div class="math">{{retire?'合格产量 × 单位报废重量 × 各方式占比 × 处理因子。仅处置一次，不抵扣回收收益。':'合格产量 × 每单位年用量 × 使用年数 × 能源因子。预计用能不计入园区当期电量或燃料。'}}</div>
   <div class="sum"><span>单位排放　<b>{{fmt(retire?life.endPerUnit:life.usePerUnit,6)}}</b> kg CO₂/{{unit}}</span>
    <span>本批合计　<b>{{fmt(retire?life.endKg:life.useKg,6)}}</b> kg CO₂</span></div>
  </article>
 </div>
</template>
<style scoped>
.downstream{--tone:#c1a6ff;display:grid;grid-template-columns:minmax(0,32fr) minmax(0,68fr);min-height:270px;flex:1;gap:var(--g)}
.downstream.retire{--tone:#92e79f}
.downstream article{display:flex;flex-direction:column;gap:var(--g);padding:var(--p);min-width:0;min-height:0;border-radius:10px;border:1px solid #264962;background:linear-gradient(140deg,#102a42,#0a1c31)}
.downstream h3{display:flex;align-items:center;gap:.5em;margin:0;color:#f0f7ff;font-size:1.08em;flex-wrap:wrap}
.downstream h3:before{content:'';width:4px;height:1em;transform:skew(-15deg);background:var(--tone)}
.downstream h3 small{margin-left:auto}
.donut{display:grid;place-items:center;margin:auto;aspect-ratio:1;width:clamp(115px,min(20cqw,23vh),270px);border-radius:50%}
.donut>div{border-radius:50%;background:#0d253d;display:grid;align-content:center;text-align:center;width:77%;height:77%}
.donut b{font-size:1.75em}
.legend,.sum{display:flex;flex-wrap:wrap;align-items:center;gap:1em;justify-content:space-between}
.legend{justify-content:center;font-size:.88em}
.legend i,.item i{display:inline-block;width:.58em;height:.58em;margin-right:.4em;border-radius:50%;vertical-align:middle}
.scroll{overflow:auto;flex:1;scrollbar-width:thin;min-height:94px}
.item{display:grid;grid-template-columns:1.1fr 1fr 1.15fr 1fr 1fr;align-items:center;gap:.55em;text-align:right;padding:.9em .75em;min-width:570px;border-bottom:1px solid #294259;font-variant-numeric:tabular-nums}
.item>:first-child{text-align:left}.item>*{overflow-wrap:anywhere}.item small{display:block;margin-top:.15em}
.item>b:last-child,.sum b{color:var(--tone);font-size:1.17em}.head{color:#bad4e8;background:#112e48;position:sticky;top:0;padding-block:.63em}
.sum{border-top:1px solid #31506a;padding-top:.65em}.math,.downstream p{font-size:.88em;color:#b2cee0;line-height:1.5}.downstream p{padding:1.5em}
.timeline,.passive{display:grid;align-content:space-evenly;flex:1;min-height:125px}
.timeline>div{display:grid;grid-template-columns:4em 1fr 5em;align-items:center;gap:.6em;font-variant-numeric:tabular-nums}
.timeline>div>div{height:.74em;background:#1f3856;border-radius:4px;overflow:hidden}
.timeline b{text-align:right;color:var(--tone)}
.timeline i{height:100%;display:block;background:linear-gradient(90deg,#5994e1,var(--tone));border-radius:4px}
.passive{justify-items:center;color:var(--tone)}
@media(max-height:850px){.downstream{font-size:.92em}.item{padding-block:.5em}.sum{padding-top:.4em}}
@container(max-width:1000px){.downstream{grid-template-columns:1fr;flex:none}.scroll{max-height:360px}.graphic{min-height:220px!important}}
</style>
