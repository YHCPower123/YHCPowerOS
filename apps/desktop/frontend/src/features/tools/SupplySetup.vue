<script setup lang="ts">
import {computed} from 'vue';
import type {Product} from './production';
import {modes,newLeg,newMaterial,calculateSupply,supplyError,type Leg} from './productSupply';
const props=defineProps<{product:Product}>();
const s=computed(()=>props.product.supply);
const rows=computed(()=>{
 const v=s.value;
 if(!v)return [];
 const rows=v.materials.map((cargo,i)=>({cargo,material:cargo,i}));
 if(!v.dispatch)return rows;
 return [...rows,{cargo:v.dispatch,material:null,i:-1}];
});
const trial=computed(()=>s.value&&!supplyError(s.value)?calculateSupply(s.value,1,null):null);
function start(){
 props.product.supply={target:props.product.target,materials:[newMaterial()]};
}
function changeMode(l:Leg){l.factor=modes[l.mode].factor}
function remove(i:number){
 const v=s.value!;
 if(i<0)delete v.dispatch;
 else if(v.materials.length>1)v.materials.splice(i,1);
 else delete props.product.supply;
}
</script>
<template>
 <section class="sup" data-supply-setup>
  <header class="intro">
   <div><h3>原材料与运输 · {{product.name}}</h3>
    <p>按每{{product.unit}}合格品填写实际投入，含生产损耗。原料因子不含单列的运输排放，运输因子按吨公里计算。</p>
   </div>
   <label v-if="s">前三环节目标（kg CO₂/{{product.unit}}）<input type="number" min="0" step="any" v-model.number="s.target" data-supply-target/></label>
  </header>
  <div v-if="!s" class="empty">当前只核算工序，未配置原料和运输。<button type="button" data-add-material @click="start">＋ 添加原材料</button></div>
  <template v-else>
   <div class="calc">
    <span>每{{product.unit}}原材料　<b>{{trial?.materialKg?.toFixed(5)??'—'}}</b> kg CO₂</span>
    <span>每{{product.unit}}运输　<b>{{trial?.transportKg?.toFixed(5)??'—'}}</b> kg CO₂</span>
    <span>工序部分随采集计算</span>
   </div>
   <p>切换运输方式会填入参考因子，可以修改。没有进厂运输时，请移除所有进厂段。</p>
   <article v-for="row in rows" :key="row.i">
    <header>
     <h4>{{row.material?'原材料 '+(row.i+1)+' · 进厂':'成品 · 出厂配送'}}</h4>
     <button type="button" class="remove" @click="remove(row.i)">{{!row.material?'取消配送':s.materials.length===1?'移除原料清单':'移除原料'}}</button>
    </header>
    <div class="fields">
     <label v-if="row.material">原材料名称<input v-model.trim="row.material.name" maxlength="40" data-material-name placeholder="填写名称"/></label>
     <label>{{row.material?'单位用量':'发运重量'}}（kg/{{product.unit}}）<input v-model.number="row.cargo.kgPerUnit" data-kg-per-unit type="number" step="any" min="0"/></label>
     <label v-if="row.material">原料因子（kg CO₂/kg）<input v-model.number="row.material.factor" data-material-factor type="number" step="any" min="0"/></label>
    </div>
    <div v-for="(l,j) in row.cargo.legs" :key="j" class="fields leg">
     <label>第 {{j+1}} 段运输方式<select v-model="l.mode" data-transport-mode @change="changeMode(l)">
      <option v-for="(mode,k) in modes" :key="k" :value="k">{{mode.name}}</option>
     </select></label>
     <label>运输距离（km）<input data-distance type="number" min="0" step="any" v-model.number="l.km"/></label>
     <label>运输因子（kg CO₂/(t·km)）<input data-leg-factor type="number" min="0" step="any" v-model.number="l.factor"/></label>
     <button type="button" class="remove" v-if="row.material||row.cargo.legs.length>1" @click="row.cargo.legs.splice(j,1)">移除段</button>
    </div>
    <footer><button type="button" data-add-leg @click="row.cargo.legs.push(newLeg())">＋ 添加运输段</button>
     <span v-if="!row.cargo.legs.length">同址供料 · 无进厂运输</span>
     <span v-else>{{row.cargo.legs.map(l=>modes[l.mode].name).join(' → ')}}　{{row.cargo.legs.reduce((n,l)=>n+Number(l.km),0)}} km</span>
    </footer>
   </article>
   <footer><button type="button" data-add-material @click="s.materials.push(newMaterial())">＋ 添加原材料</button>
    <button type="button" data-dispatch v-if="!s.dispatch" @click="s.dispatch={kgPerUnit:0,legs:[newLeg()]}">＋ 添加成品配送</button>
    <span>{{s.dispatch?'已计出厂配送，发运重量独立填写':'未计成品配送，核算至出厂'}}</span>
   </footer>
  </template>
 </section>
</template>
<style scoped>
.sup{border:1px solid #d7e3ef;border-radius:12px;background:white;padding:16px 20px;display:grid;gap:12px}
.sup header,.sup footer,.calc,.empty{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.sup h3,.sup h4,.sup p{margin:0}.sup h3{font-size:16px}.sup h4{font-size:14px;color:#175980}
.sup p,.sup footer span,.empty{font-size:13px;color:#526e85;line-height:1.65}.intro>div{flex:1 1 300px}.intro p{margin-top:5px}
.sup article{padding:10px 15px 14px;border-radius:8px;border:1px solid #d8e5ef;background:#f7fafd;display:grid;gap:9px;min-width:0}
.sup label{display:grid;min-width:0;gap:5px;font-size:13px;color:#425e77}
.sup input,.sup select{min-width:0;border:1px solid #b9cfe0;border-radius:6px;font-size:14px;padding:6px 9px;background:#fff;color:#122e45;height:34px}
.sup button{min-height:32px;background:#f1f8ff;border:1px solid #bbd6e8;color:#096aa1;cursor:pointer;padding:5px 10px;font:inherit;border-radius:6px}
.sup button.remove{background:transparent;color:#9a4540;border-color:transparent;font-size:13px}.sup button:hover{background:#e2eff9}
.sup .fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) 74px;gap:12px;align-items:end}
.leg{padding:10px 0 0;border-top:1px dashed #d2dfeb}.sup footer{justify-content:flex-start}
.calc{padding:12px;background:#e7f6f6;border-radius:7px;color:#18575f;font-size:13px}.calc b{font-size:17px;font-variant-numeric:tabular-nums}
@container(max-width:800px){.sup .fields{grid-template-columns:1fr 1fr}.sup{padding:12px}}
@container(max-width:470px){.sup .fields{grid-template-columns:1fr}}
</style>
