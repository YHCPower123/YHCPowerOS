<script setup lang="ts">
import {computed} from 'vue';
import type {SupplyResult} from './productSupply';
const props=defineProps<{supply:SupplyResult;transport:boolean;unit:string}>();
const fmt=(v:number|null,d=4)=>v==null?'—':Number(v.toFixed(d)).toString();
const rows=computed(()=>props.transport?props.supply.legs.map(l=>({
 name:l.name,desc:(l.outbound?'出厂':'进厂')+' · 第 '+l.segment+' 段 · '+l.modeName,
 basis:fmt(l.km)+' km',work:fmt(l.tonKm,6)+' t·km',mass:l.mass,factor:l.factor,kg:l.kg
})):props.supply.materials.map(m=>({
 name:m.name,desc:m.route,basis:fmt(m.kgPerUnit,6)+' kg/'+props.unit,work:null,mass:m.mass,factor:m.factor,kg:m.kg
})));
const subtotal=computed(()=>props.transport?props.supply.transportKg:props.supply.materialKg);
const share=(kg:number|null)=>kg!=null&&subtotal.value?kg*100/subtotal.value:null;
</script>
<template>
 <article class="breakdown" :class="{transport}" data-supply-details>
  <h3>{{transport?'运输路线与周转量':'原材料投入明细'}}
   <small>{{transport?'每段按实际货重折算吨公里，分段相加':'按末道合格产量折算区间投入，含损耗'}} · 示例因子</small>
  </h3>
  <div class="lines">
   <div class="item head"><span>{{transport?'货物 / 区段':'原料 / 进厂方式'}}</span><span>{{transport?'里程':'单位用量'}}</span>
    <span>{{transport?'货重 / 周转量':'区间投入'}}</span><span>因子 <small>kg CO₂/{{transport?'(t·km)':'kg'}}</small></span><span>排放 kg CO₂</span><span>环节占比</span></div>
   <div v-for="(row,i) in rows" :key="i" class="item" data-input-detail>
    <div><b>{{row.name}}</b><small>{{row.desc}}</small></div>
    <span>{{row.basis}}</span><div>{{fmt(row.mass,5)}} kg<small v-if="row.work">{{row.work}}</small></div>
    <span>{{row.factor}}</span><b>{{fmt(row.kg,6)}}</b>
    <div>{{fmt(share(row.kg),1)}} %<div class="track"><i :style="{width:(share(row.kg)??0)+'%'}"/></div></div>
   </div>
   <p v-if="!rows.length">全部原料同址供料，未配置成品配送。</p>
  </div>
  <div class="explain">
   <span>{{transport?'货重 kg ÷ 1,000 × 里程 km × 运输因子':'每单位原料用量 × 末道合格产量 × 原料因子'}}</span>
   <b>合计　{{fmt(subtotal,6)}} kg CO₂</b>
  </div>
 </article>
</template>
<style scoped>
.breakdown{--t:#1d63b2;flex:1;min-height:240px!important}
.breakdown.transport{--t:#7b5105}
.breakdown h3{display:flex;align-items:center;flex-wrap:wrap;gap:.6em;font-size:1.08em;color:#102a43;margin:0}
.breakdown h3:before{content:'';height:1em;width:4px;background:var(--t);transform:skew(-15deg)}
.breakdown h3 small{margin-left:auto}
.lines{min-height:138px;flex:1;overflow:auto;scrollbar-width:thin}
.item{display:grid;grid-template-columns:1.35fr 1fr 1fr 1fr 1fr 1fr;align-items:center;text-align:right;min-width:725px;gap:1em;padding:1.05em 1.3em;border-bottom:1px solid #dbe5ee;font-variant-numeric:tabular-nums}
.item>*{min-width:0;overflow-wrap:anywhere}.item>:first-child{text-align:left}
.item small{display:block;margin-top:.25em}.item>b,.explain b{color:var(--t);font-size:1.15em}
.head{position:sticky;top:0;background:#f3f6fa;color:#2b465f;font-size:.9em;padding-block:.6em}
.track{height:5px;margin-top:.35em;border-radius:4px;background:#e4edf6;overflow:hidden}.track i{display:block;height:100%;background:var(--t)}
.explain{margin-top:auto;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;color:#566f86}
@container(max-width:1000px){.lines{max-height:400px}}
</style>
