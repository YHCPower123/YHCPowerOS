<script setup lang="ts">
import HelpTip from '../../components/HelpTip.vue';
import {computed,ref,watch} from 'vue';
import type {Book} from './deviceAccess';
import {rules,type Rule} from './processMeters';
import {installEnergyMeters,energyOptions,installCounters,outputOptions} from './parkSources';
import {sameCounter} from './outputLines';
import LifeSetup from './LifeSetup.vue';
import SupplySetup from './SupplySetup.vue';
import type {Config} from './energyLab';
import {cumulative,media,productionError,stepsOf,pointsOf,newStage,newPoint,type Point,type Product} from './production';

const model=defineModel<Config>({required:true});
const routes=computed(()=>model.value.production!);
const plant=computed(()=>routes.value.plants[routes.value.active]!);
const props=defineProps<{initialProduct?:number;book?:Book;locked?:boolean;running?:boolean}>();
const productNo=ref(plant.value.products[props.initialProduct??0]?props.initialProduct??0:0),stepNo=ref(0);
const tab=ref<'process'|'supply'|'life'>('process');
const product=computed(()=>plant.value.products[productNo.value]??plant.value.products[0]!);
const stage=computed(()=>product.value.stages[stepNo.value]??product.value.stages[0]!);
const options=computed(()=>props.book?.park?outputOptions(props.book):[]);
const stageOptions=computed(()=>options.value.filter(o=>o.ref.unit===product.value.unit));
const missing=computed(()=>stage.value.counter&&!stageOptions.value.some(o=>sameCounter(o.ref,stage.value.counter!)));
const enrolled=computed(()=>product.value.stages.some(s=>s.counter!==undefined));
const taken=(id:string)=>stepsOf(plant.value).some(s=>s!==stage.value&&s.counter?.id===id);
const bound=computed(()=>stepsOf(plant.value).filter(s=>s.counter&&options.value.some(o=>sameCounter(o.ref,s.counter!))).length);
function bindOutput(event:Event){
 const id=(event.target as HTMLSelectElement).value;
 if(id&&taken(id))return;
 stage.value.counter=stageOptions.value.find(o=>o.ref.id===id)?.ref??null;
}
function addCounters(){
 if(!props.locked&&props.book?.park)installCounters(props.book,routes.value,model.value.seconds);
}
const warning=computed(()=>productionError(routes.value));
watch(plant,()=>{productNo.value=0;stepNo.value=0},{flush:'sync'});
watch(product,()=>{stepNo.value=0},{flush:'sync'});
function nextNumber(){
 const used=new Set([...pointsOf(plant.value).map(pt=>pt.code),...stepsOf(plant.value).map(s=>s.meter)].map(v=>v.trim().toUpperCase()));
 let n=1;
 while(used.has('Q-'+n)||used.has('E-'+n))n++;
 return String(n);
}
function createProduct(n:number):Product{
 return {name:'产品 '+n,unit:'件',target:.25,stages:[{...newStage('工序 1',nextNumber(),'设备 1'),counter:null}]};
}
function addPlant(){
 const n=routes.value.plants.length+1;
 routes.value.plants.push({name:'企业 '+n,products:[createProduct(1)]});
 routes.value.active=n-1;
}
function addProduct(){
 const n=plant.value.products.length+1;
 plant.value.products.push(createProduct(n));productNo.value=n-1;
}
function addStage(){
 const list=product.value.stages;
 list.push({...newStage('工序 '+(list.length+1),nextNumber(),'设备 1'),counter:null});
 stepNo.value=list.length-1;
}
function move(d:number){
 const next=stepNo.value+d,arr=product.value.stages;
 if(next<0||next>=arr.length)return;
 const item=arr.splice(stepNo.value,1)[0]!;
 arr.splice(next,0,item);stepNo.value=next;
}
function addMachine(){
 const arr=stage.value.machines;
 arr.push({name:'设备 '+(arr.length+1),points:[newPoint('E-'+nextNumber())]});
}
const meters=computed(()=>props.book?.park?energyOptions(props.book):[]);
const allPoints=computed(()=>pointsOf(plant.value));
const assignedMeters=computed(()=>allPoints.value.filter(pt=>pt.source==='direct'));
const shared=computed(()=>allPoints.value.filter(pt=>pt.source==='branch'));
const meterUsed=(id:string,pt:Point)=>assignedMeters.value.some(x=>x!==pt&&x.meter?.id===id);
const choices=(pt:Point)=>meters.value.filter(o=>o.tag.medium===pt.kind);
const stale=(pt:Point)=>!pt.meter||!choices(pt).some(o=>sameCounter(o.ref,pt.meter!));
const rule=(pt:Point)=>plant.value.allocation?.[pt.kind]??'rating';
const siblings=(pt:Point)=>shared.value.filter(x=>x.kind===pt.kind);
function setRule(pt:Point,event:Event){
 const selected=(event.target as HTMLSelectElement).value as Rule;
 (plant.value.allocation??={})[pt.kind]=selected;
 if(selected==='weight')for(const sibling of siblings(pt))sibling.weight??=1;
}
function changeSource(pt:Point){
 delete pt.meter;
 plant.value.allocation??={};
 if(pt.source==='branch'&&rule(pt)==='weight')pt.weight??=1;
}
function sourceChange(pt:Point){
 pt.rating=media[pt.kind].rating;
 changeSource(pt);
}
function bindEnergy(pt:Point,event:Event){
 const id=(event.target as HTMLSelectElement).value;
 const o=choices(pt).find(item=>item.ref.id===id);
 if(o&&!meterUsed(id,pt))pt.meter=o.ref;
 else delete pt.meter;
}
function addMeters(){
 if(!props.locked&&props.book?.park)installEnergyMeters(props.book,routes.value,model.value.seconds);
}
function valueOf(pt:Point){return rule(pt)==='weight'?(pt.weight??1):pt.rating}
function previewShare(pt:Point){
 const total=siblings(pt).reduce((n,s)=>n+valueOf(s),0);
 return total>0&&valueOf(pt)>0?Number((100*valueOf(pt)/total).toFixed(2))+'%':'—';
}
function remove(kind:'plant'|'product'|'stage'){
 if(kind==='plant'&&routes.value.plants.length>1){
  const n=routes.value.active;routes.value.active=0;routes.value.plants.splice(n,1);
 }
 if(kind==='product'&&plant.value.products.length>1){
  const n=productNo.value;productNo.value=0;plant.value.products.splice(n,1);
 }
 if(kind==='stage'&&product.value.stages.length>1){
  const n=stepNo.value;stepNo.value=0;product.value.stages.splice(n,1);
 }
}
</script>
<template>
 <section class="recipe" data-production-setup>
  <div class="scope">
   <div class="line">
    <label>启用企业<select data-plant v-model.number="routes.active"><option v-for="(v,i) in routes.plants" :key="i" :value="i">{{v.name}}</option></select></label>
    <label>企业名称<input v-model.trim="plant.name" maxlength="40" /></label>
    <button type="button" data-add-plant @click="addPlant">＋ 新增企业</button>
    <button v-if="routes.plants.length>1" class="minor" type="button" @click="remove('plant')">移除企业</button>
   </div>
   <div class="line">
    <label>生产产品<select data-product v-model.number="productNo"><option v-for="(p,i) in plant.products" :key="i" :value="i">{{p.name}}</option></select></label>
    <label>产品名称<input data-product-name v-model.trim="product.name" maxlength="40"/></label>
    <button type="button" data-add-product @click="addProduct">＋ 新增产品</button>
    <button v-if="plant.products.length>1" class="minor" type="button" @click="remove('product')">移除产品</button>
   </div>
   <div class="line">
    <label>产量单位<input data-unit v-model.trim="product.unit" maxlength="8" placeholder="件、套、米、kg"/></label>
    <label>工序强度目标<input v-model.number="product.target" type="number" step="any" min=".000001" /></label>
    <span>kg CO₂ / {{product.unit}}</span>
   </div>
  </div>
  <div v-if="warning||model.processEnabled===false" class="warn" role="alert">{{warning||'请在设备接入中开启气汽与工艺统计，并启动采集。'}}</div>
  <nav class="supply-tabs" aria-label="产品核算配置">
   <button type="button" :aria-pressed="tab==='process'" @click="tab='process'">工序与设备</button>
   <button type="button" :aria-pressed="tab==='supply'" data-supply-tab @click="tab='supply'">原材料与运输</button>
   <button type="button" :aria-pressed="tab==='life'" data-life-tab @click="tab='life'">使用与报废回收</button>
  </nav>
  <LifeSetup v-if="tab==='life'" :key="routes.active+'-'+productNo" :product="product"/>
  <SupplySetup v-else-if="tab==='supply'" :product="product"/>
  <template v-else>
  <div class="counter-header" v-if="book">
   <div><b>合格产量采集</b>　当前企业 {{bound}} / {{stepsOf(plant).length}} 道工序已绑定
    <p v-if="!book.park">请先在「设备接入」选择园区的设备。</p>
    <p v-else>按计数器两次读数的差值统计产量，最后一道工序计为成品。{{running?'变更工艺前请先到设备接入停止采集。':''}}</p>
   </div>
   <button type="button" v-if="book.park" :disabled="locked" data-install-counters @click="addCounters">接入产量点</button>
  </div>
  <div class="counter-header energy-header" v-if="book?.park">
   <div><b>工序用能</b>　独立计量 {{assignedMeters.length}} · 共享分摊 {{shared.length}} · 独占总表 {{allPoints.length-assignedMeters.length-shared.length}}
    <p>在下方选择用能设备和计量方式。有独立分表的先扣除，剩余用量再分摊。</p>
   </div>
   <button type="button" :disabled="locked" data-install-energy @click="addMeters">接入用能分表</button>
  </div>
  <div class="builder">
   <aside>
    <h3>工序路线 <small>{{product.stages.length}} 道</small></h3>
    <button v-for="(s,i) in product.stages" :key="i" type="button" :data-step="i" :aria-pressed="stepNo===i" @click="stepNo=i">
     <i>{{i+1}}</i><span>{{s.name}}<small>{{s.machines.length}} 台设备 · {{s.machines.reduce((n,d)=>n+d.points.length,0)}} 个用能点</small></span>
    </button>
    <button type="button" data-add-stage @click="addStage">＋ 添加工序</button>
    <p>最后一道工序的合格产量作为成品数量。每个用能点在当前企业只能绑定一次。</p>
   </aside>
   <div class="detail">
    <header><h3>工序 {{stepNo+1}} <small v-if="stepNo===product.stages.length-1">成品出口</small></h3>
     <button type="button" :disabled="!stepNo" @click="move(-1)">↑ 上移</button>
     <button type="button" :disabled="stepNo===product.stages.length-1" @click="move(1)">↓ 下移</button>
     <button v-if="product.stages.length>1" type="button" class="minor" @click="remove('stage')">移除工序</button>
    </header>
    <div class="metrics" :class="{linked:enrolled}">
     <label>工序名称<input data-stage-name v-model.trim="stage.name" maxlength="40"/></label>
     <label>合格产量点编号<input data-output-id v-model.trim="stage.meter" maxlength="40"/></label>
     <label v-if="!enrolled">生产节拍（秒）<input data-cycle v-model.number="stage.cycle" min="1" step="1" type="number"/></label>
     <label v-if="!enrolled">每周期产量（{{product.unit}}）<input data-yield type="number" step="any" min=".001" v-model.number="stage.yield"/></label>
    </div>
    <div v-if="book" class="counter-box">
     <label>产量采集点 · 累计合格量（{{product.unit}}）
      <select data-counter :value="stage.counter?.id??''" :disabled="locked||!book.park" @change="bindOutput">
       <option value="">{{enrolled?'未绑定 · 不计产量':'未接入计数器，按生产节拍估算'}}</option>
       <option v-if="missing" :value="stage.counter?.id" disabled>原绑定已失效，请检查设备、点位或单位</option>
       <option v-for="o in stageOptions" :key="o.ref.id" :value="o.ref.id" :disabled="taken(o.ref.id)">{{o.label}}{{taken(o.ref.id)?' · 已占用':''}}</option>
      </select>
     </label>
     <p v-if="missing||enrolled&&!stage.counter" class="warn">缺少产量读数，暂时无法计算该产品的单位足迹，也不会用估算产量代替。</p>
     <p v-else-if="stage.counter">本机 MQTT · {{stage.counter.field}}　倍率、单位和启停请到点位管理修改。</p>
     <p v-else>请为每道工序选择产量计数器，已选择的不变。</p>
    </div>
    <div class="machine" v-for="(d,j) in stage.machines" :key="j">
     <header>
      <label>用能设备 {{j+1}}<input data-machine-name v-model.trim="d.name" maxlength="40"/></label>
      <button type="button" data-add-point @click="d.points.push(newPoint('E-'+nextNumber()))">＋ 计量点</button>
      <button type="button" class="minor" v-if="stage.machines.length>1" @click="stage.machines.splice(j,1)">移除设备</button>
     </header>
     <section class="binding" v-for="(pt,k) in d.points" :key="k">
      <div class="bind-row">
       <label>用能点编号<input data-point-code v-model.trim="pt.code" maxlength="40"/></label>
       <label>介质<select v-model="pt.kind" data-kind @change="sourceChange(pt)"><option v-for="(item,key) in media" :key="key" :value="key">{{item.name}}</option></select></label>
       <label>计量方式<select v-model="pt.source" data-source @change="changeSource(pt)"><option value="direct" v-if="book?.park||pt.source==='direct'">独立计量</option><option value="branch">{{book?.park?'共享分摊':'工序分表'}}</option><option value="main">独占总表</option></select></label>
       <button type="button" v-if="d.points.length>1" class="minor" @click="d.points.splice(k,1)">移除</button>
      </div>
      <template v-if="pt.source==='direct'">
       <label>独立用能采集点
        <select data-energy-meter :value="pt.meter?.id??''" :disabled="locked||!book?.park" @change="bindEnergy(pt,$event)">
         <option value="">请选择{{media[pt.kind].name}}分表</option>
         <option v-if="pt.meter&&stale(pt)" :value="pt.meter.id" disabled>原绑定失效，请重新选择</option>
         <option v-for="o in choices(pt)" :key="o.ref.id" :value="o.ref.id" :disabled="meterUsed(o.ref.id,pt)">{{o.label}}{{meterUsed(o.ref.id,pt)?' · 已占用':''}}</option>
        </select>
       </label>
       <p v-if="stale(pt)" class="warn">请先在点位管理启用同类、同单位的分表，再选择。</p>
       <p v-else>按{{cumulative(pt)?'两次读数的差值':'平均功率或流量 × 时长'}}计算{{media[pt.kind].unit}}，并从总用量中扣除。</p>
      </template>
      <template v-else-if="pt.source==='branch'">
       <div class="rule-row">
        <label v-if="book?.park">本企业 · {{media[pt.kind].name}}分摊规则
         <select data-allocation :value="rule(pt)" @change="setRule(pt,$event)">
          <option v-for="(name,key) in rules" :key="key" :value="key">{{name}}</option>
         </select>
        </label>
        <label v-if="rule(pt)==='rating'">额定值（{{media[pt.kind].rate}}）<input data-rating type="number" min=".0001" step="any" v-model.number="pt.rating"/></label>
        <label v-else-if="rule(pt)==='weight'">分摊权重<input data-weight type="number" min=".0001" step="any" :value="pt.weight??1" @input="pt.weight=Number(($event.target as HTMLInputElement).value)"/></label>
        <b v-if="book?.park">{{rule(pt)==='quantity'?'按区间产量计算':previewShare(pt)}}</b>
       </div>
       <p v-if="book?.park">{{media[pt.kind].main}}扣除独立用量后，由 {{siblings(pt).length}} 个点分摊。{{rule(pt)==='quantity'?'按各工序当期合格增量分配，单位须相同。':'当前组 '+siblings(pt).map(s=>s.code+' × '+valueOf(s)).join('、')}}。修改后，同类用能的其他分摊点一起更新。</p>
      </template>
      <p v-else>使用{{media[pt.kind].main}}的全部用量，不能再与同类其他点一起使用。</p>
     </section>
    </div>
    <button type="button" data-add-machine @click="addMachine">＋ 添加设备</button>
    <HelpTip label="核算说明">接入产量计数后，按同一时段的合格品数量核算；没有接入时按分表估算。空压机用电从车间电量中扣除，锅炉用气计入蒸汽。</HelpTip>
   </div>
  </div>
  </template>
 </section>
</template>
<style scoped>
.recipe{container-type:inline-size;font-size:14px;color:#19334c;line-height:1.45}
.recipe *{box-sizing:border-box}
.scope,.builder{background:white;border:1px solid #d9e4ee;border-radius:12px;overflow:hidden}
.scope{padding:15px 20px;display:grid;gap:10px}
.recipe .line,.recipe header{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.line label,.recipe header label{display:flex;align-items:center;gap:10px;white-space:nowrap}
.line label{flex:1 1 225px;max-width:340px}
.line input,.line select,.recipe header input{flex:1;min-width:74px;width:120px}
.line label:nth-child(2){margin-left:7px}
.recipe input,.recipe select{background:#fff;color:#173753;border:1px solid #b9cadb;font:inherit;height:34px;border-radius:6px;padding:5px 8px;min-width:0}
.recipe select{cursor:pointer}
.recipe input:focus,.recipe select:focus{outline:2px solid #147dba;outline-offset:1px}
.recipe button{cursor:pointer;padding:6px 10px;border:1px solid #bfd7ec;border-radius:6px;color:#0666a3;background:#f5faff;font:inherit;min-height:32px}
.recipe button:disabled{cursor:default;opacity:.38}
.recipe button:enabled:hover{background:#def1ff}
.recipe button.minor{background:transparent;color:#8f5151;border-color:transparent;font-size:13px}
.recipe .warn{padding:10px;color:#8f4604;background:#fff6e5;border-radius:8px;margin-top:12px}
.supply-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 10px}
.recipe .supply-tabs button[aria-pressed=true]{background:#075d99;color:white;border-color:#075d99}
.builder{display:grid;grid-template-columns:210px minmax(0,1fr)}
.recipe aside,.detail{min-width:0;padding:18px}
.recipe aside{background:#f2f7fc;border-right:1px solid #dce6ee}
.recipe aside button{width:100%;display:flex;align-items:center;gap:10px;text-align:left;background:transparent;border-color:transparent;color:#23405e;margin-bottom:6px;padding:9px}
.recipe aside button[aria-pressed=true]{background:white;border-color:#b9cadb;color:#07559a;box-shadow:0 2px 6px #102a4322}
.recipe i{font:600 13px 'Segoe UI';color:white;background:#2278b9;border-radius:50%;padding:4px;min-width:26px;text-align:center}
.recipe aside button:last-of-type{color:#086bb2;justify-content:center;border:1px dashed #b9cadb}
.recipe aside span{overflow-wrap:anywhere}
.recipe aside small{display:block;margin-top:3px}
.recipe h3{margin:0 auto 0 0;font-size:16px}
.recipe aside h3{margin-bottom:14px;display:flex;align-items:center;justify-content:space-between}
.recipe p,.recipe small,.line span,.binding span{font-weight:400;font-size:12px;color:#55718b}
.recipe p{margin:12px 0 0;line-height:1.7}
.metrics,.binding{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}
.metrics label,.binding label{display:grid;gap:6px;min-width:0;color:#4d657b;font-size:13px;overflow-wrap:anywhere}
.binding{display:flex;flex-direction:column;gap:9px;padding:12px;border:1px solid #d7e4ee;background:#fff;border-radius:8px;margin:10px 0 0}
.bind-row,.rule-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;align-items:end;gap:10px}
.rule-row{grid-template-columns:minmax(150px,1.2fr) minmax(120px,1fr) auto}
.rule-row b{background:#e1f6ef;color:#07614e;font-size:14px;padding:6px 10px;border-radius:6px;text-align:center}
.binding input,.binding select{width:100%}
.recipe .binding p{margin:0;overflow-wrap:anywhere}
.energy-header{background:#f0f9f6;border-color:#cae4db;color:#135d50}
.recipe .energy-header button{background:#087466;border-color:#087466;color:#fff}
@container(max-width:830px){.bind-row,.rule-row{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container(max-width:440px){.bind-row,.rule-row{grid-template-columns:1fr}}
.counter-header,.counter-box{background:#eff8fb;border:1px solid #c6e2ef;color:#1b546c;border-radius:9px;padding:12px 15px;margin:10px 0}
.counter-header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.recipe .counter-header p,.recipe .counter-box p{margin:4px 0 0}
.recipe .counter-header button{background:#08658a;color:white;border-color:#08658a}
.recipe .counter-header button:enabled:hover{background:#e4edf6}
.counter-box label{display:grid;gap:6px;font-size:13px}
.metrics.linked{grid-template-columns:repeat(2,minmax(0,1fr))}
.machine{background:#f4f8fb;border:1px solid #d9e6ef;border-radius:9px;padding:12px;margin:12px 0}
.machine header label{margin-right:auto;font-weight:600;flex:1}
@container(max-width:860px){.binding,.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.builder{grid-template-columns:175px minmax(0,1fr)}.recipe aside,.detail{padding:12px}.line label:nth-child(2){margin:0}}
@container(max-width:620px){.builder{grid-template-columns:1fr}.line label{max-width:none}.recipe aside{border:none}.scope{padding:12px}.recipe aside button{margin-bottom:1px;padding:6px}.recipe aside p{display:none}}
</style>
