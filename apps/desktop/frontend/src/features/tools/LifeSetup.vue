<script setup lang="ts">
import {computed} from 'vue';
import type {Product} from './production';
import {carriers,treatments,energyItem,treatment,calculateLife,lifeError,type Energy,type EndPath} from './productLife';
const props=defineProps<{product:Product}>();
const life=computed(()=>props.product.life);
const trial=computed(()=>life.value&&!lifeError(life.value)?calculateLife(life.value,1,null):null);
const share=computed(()=>life.value?.paths.reduce((s,p)=>s+Number(p.share),0)??0);
const next=computed(()=>(Object.keys(treatments) as EndPath['kind'][]).find(k=>!life.value?.paths.some(p=>p.kind===k)));
function start(){
 props.product.life={years:0,mass:0,target:props.product.supply?.target??props.product.target,
  energy:[energyItem('使用用电')],paths:[treatment('recycle',100)]};
}
function addPath(){
 if(life.value&&next.value)life.value.paths.push(treatment(next.value,Math.max(0,Number((100-share.value).toFixed(8)))));
}
function setEnergy(e:Energy){e.factor=carriers[e.kind].factor;e.annual=0}
function setPath(p:EndPath){p.factor=treatments[p.kind].factor}
</script>
<template>
 <section class="cycle" data-life-setup>
  <div class="intro">
   <div><h3>使用与报废回收 · {{product.name}}</h3>
    <p>以 1 {{product.unit}}合格品为单位，估算整段寿命的用能和一次报废处理。与园区当前用能分开统计。</p></div>
   <button v-if="life" class="del" type="button" @click="delete product.life">移除本产品使用与报废配置</button>
  </div>
  <p v-if="!product.supply" class="note">请在「原材料与运输」补齐前两项。可先保存此处设置，资料齐全后才计算全生命周期合计。</p>
  <template v-if="life">
   <div class="base">
    <label>使用寿命（年）<input data-years type="number" step="any" min="0" v-model.number="life.years"/></label>
    <label>报废重量（kg/{{product.unit}}）<input data-retire-mass type="number" min="0" step="any" v-model.number="life.mass"/></label>
    <label>全生命周期目标（kg CO₂/{{product.unit}}）<input data-life-target type="number" min="0" step="any" v-model.number="life.target"/></label>
   </div>
   <div class="amounts">
    <span>使用　<b>{{trial?.usePerUnit.toFixed(5)??'—'}}</b> kg CO₂/{{product.unit}}</span>
    <span>报废回收　<b>{{trial?.endPerUnit.toFixed(5)??'—'}}</b> kg CO₂/{{product.unit}}</span>
    <span>两项合计　<b>{{trial?((trial.usePerUnit+trial.endPerUnit).toFixed(5)):'—'}}</b> kg CO₂/{{product.unit}}</span>
   </div>
   <article>
    <div class="intro"><h4>01　使用阶段</h4>
     <button type="button" data-add-energy @click="life.energy.push(energyItem())">＋ 添加能耗项目</button></div>
    <p>填写每{{product.unit}}产品一年的用量。更换能源会切换单位并重置用量。示例因子可修改。</p>
    <div class="line" v-for="(e,i) in life.energy" :key="i">
     <label>用能项目<input v-model.trim="e.name" data-life-name maxlength="40" placeholder="如运行、清洗"/></label>
     <label>能源类型<select data-life-carrier v-model="e.kind" @change="setEnergy(e)">
      <option v-for="(c,key) in carriers" :key="key" :value="key">{{c.name}}</option>
     </select></label>
     <label>年能耗（{{carriers[e.kind].unit}}）<input data-annual type="number" step="any" min="0" v-model.number="e.annual"/></label>
     <label>因子（kg CO₂/{{carriers[e.kind].unit}}）<input type="number" data-energy-factor min="0" step="any" v-model.number="e.factor"/></label>
     <button type="button" class="del" @click="life.energy.splice(i,1)">{{life.energy.length===1?'设为不耗能':'移除'}}</button>
    </div>
    <p v-if="!life.energy.length" class="passive" data-no-energy>已明确使用时不耗能，使用排放按 0 计算。</p>
   </article>
   <article>
    <div class="intro"><h4>02　报废回收</h4>
     <span :class="{bad:Math.abs(share-100)>1e-8}">已分配 {{Number(share.toFixed(8))}}%</span>
     <button type="button" data-add-end :disabled="!next" @click="addPath">＋ 添加方式</button></div>
    <p>按报废重量分配，所有方式合计 100%。因子为每 kg 废弃产品的处理排放，不抵扣再利用收益。</p>
    <div class="bar"><i v-for="(item,i) in life.paths" :key="i" :style="{width:Math.max(0,Number(item.share))+'%',background:treatments[item.kind].color}"/></div>
    <div class="line route" v-for="(item,i) in life.paths" :key="i">
     <label>处理方式<select data-end-kind v-model="item.kind" @change="setPath(item)">
      <option v-for="(v,key) in treatments" :key="key" :value="key" :disabled="life.paths.some(r=>r!==item&&r.kind===key)">{{v.name}}</option>
     </select></label>
     <label>重量占比（%）<input data-end-share type="number" min="0" max="100" step="any" v-model.number="item.share"/></label>
     <label>因子（kg CO₂/kg）<input data-end-factor type="number" min="0" step="any" v-model.number="item.factor"/></label>
     <span>{{trial?.paths[i]?.massPerUnit.toFixed(5)??'—'}} kg/{{product.unit}}</span>
     <button type="button" class="del" v-if="life.paths.length>1" @click="life.paths.splice(i,1)">移除</button>
    </div>
   </article>
   <p>使用和报废按填写的情况估算。更改产量单位后，请核对用量、重量和目标。</p>
  </template>
  <div class="intro" v-else>
   <p>尚未设置。</p>
   <button type="button" data-enable-life @click="start">＋ 配置使用与报废回收</button>
  </div>
 </section>
</template>
<style scoped>
.cycle{display:grid;gap:14px;padding:18px;background:white;border-radius:12px;border:1px solid #d4e1ee;min-width:0}
.cycle *{box-sizing:border-box}.cycle h3,.cycle h4,.cycle p{margin:0}.cycle h3{font-size:16px;overflow-wrap:anywhere}.cycle h4{color:#175b88;font-size:15px;margin-right:auto}
.cycle p{color:#506e84;font-size:13px;line-height:1.65}.cycle .note,.cycle .bad{color:#924613}
.intro,.amounts{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.base,.line{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:end;gap:10px}
.line{grid-template-columns:1fr .72fr 1fr 1fr 96px}.line.route{grid-template-columns:1fr .85fr 1fr .85fr 68px}
.line span{padding:6px 2px;color:#466077;font-size:13px}
.cycle article{min-width:0;display:grid;gap:10px;border-radius:9px;padding:14px;background:#f6faff;border:1px solid #d8e6f1}
.cycle label{display:grid;min-width:0;gap:5px;font-size:13px;color:#425e77}
.cycle input,.cycle select{min-width:0;border:1px solid #b9cfe0;border-radius:6px;font-size:14px;padding:5px 9px;background:white;color:#122e45;height:34px}
.cycle button{min-height:32px;background:#eff8ff;border:1px solid #bbd6e8;color:#096aa1;cursor:pointer;padding:5px 10px;font:inherit;border-radius:6px}
.cycle .del{background:transparent;color:#9a4540;border-color:transparent;font-size:13px}.cycle button:hover{background:#e2eff9}.cycle button:disabled{opacity:.45;cursor:default}
.amounts,.cycle .passive{padding:12px;background:#e7f6f6;border-radius:7px;color:#18575f;font-size:13px}.amounts b{font-size:16px}
.bar{background:#dce7f2;display:flex;gap:1px;height:6px;border-radius:5px;overflow:hidden}.bar i{flex-shrink:0}
@container(max-width:800px){.cycle .base,.cycle .line{grid-template-columns:1fr 1fr}.cycle{padding:12px}}
@container(max-width:460px){.cycle .base,.cycle .line{grid-template-columns:1fr}}
</style>
