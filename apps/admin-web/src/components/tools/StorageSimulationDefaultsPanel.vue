<script setup lang="ts">
import ModelEconomicDefaultsEditor from './ModelEconomicDefaultsEditor.vue';
import PageCards from '../PageCards.vue';
import {usePageParts} from '../../lib/pageParts';
const {part,parts,openPart}=usePageParts([
 {key:'basis',title:'工况与计算参数',icon:'storage',text:'充放电效率、电量上下限、运营年限和电芯更换'},
 {key:'finance',title:'运营与财务参数',icon:'finance',text:'收益分成、运维支出、贷款和税收'},
]);
const economic=ref<unknown>(undefined);
function editEconomic(value:unknown){economic.value=value;edited.add('economicProfiles');message.value='';}
import {onBeforeUnmount,onMounted,ref,useId,watch} from 'vue';
import {acceptanceProfile,acceptanceSession} from '../../lib/acceptanceSession';
import {fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type SimulationPreviewDefaults} from '../../api/systemSettings';
import {referenceLossPercentToRatio} from '../../api/simulationPresets';

const current=ref<SimulationPreviewDefaults|null>(null),inputs=ref<Record<string,string>>({});
const busy=ref(false),error=ref(''),message=ref(''),confirmReload=ref(false);
const edited=new Set<string>();let alive=true,generation=0;const id=useId();
const fields=[
 {key:'operatingYears',label:'运营年限',unit:'年'},
 {key:'sohThreshold',label:'更换电芯时的电池健康度',unit:'%'},
 {key:'confidenceRatio',label:'置信系数',unit:'%'},
 {key:'soh',label:'首年电池健康度',unit:'%'},
 {key:'ratedCapacityKva',label:'变压器容量',unit:'kVA'},
 {key:'safetyRatio',label:'变压器可用比例',unit:'%'},
 {key:'minSoc',label:'最低电量',unit:'%'},
 {key:'maxSoc',label:'最高电量',unit:'%'},
 {key:'initialSoc',label:'初始电量',unit:'%'},
 {key:'chargeEfficiency',label:'充电效率',unit:'%'},
 {key:'dischargeEfficiency',label:'放电效率',unit:'%'},
 {key:'dischargeLoadReserveKw',label:'放电负荷余量',unit:'kW'},
 {key:'minimumSpreadCnyPerKwh',label:'有效最低套利价差',unit:'元/kWh'},
];
function displayPercent(value:unknown){
 if(value==null)return '';const [whole,fraction='']=String(value).split('.');
 const digits=fraction.padEnd(2,'0'),tail=digits.slice(2).replace(/0+$/,'');
 return (BigInt(whole!)*100n+BigInt(digits.slice(0,2))).toString()+(tail?'.'+tail:'');
}
function load(row:SimulationPreviewDefaults){
 economic.value=row.defaults.economicProfiles;
 const next=Object.fromEntries(fields.map(field=>[field.key,field.unit==='%'?displayPercent(row.defaults[field.key]):String(row.defaults[field.key]??'')]));
 current.value=row;inputs.value=next;
 inputs.value.replacementMode=String(row.defaults.replacementMode??'');edited.clear();confirmReload.value=false;
}
function edit(key:string,event:Event){inputs.value[key]=(event.target as HTMLInputElement).value;edited.add(key);message.value='';}
async function reload(force=false){
 if(busy.value)return;if(edited.size&&!force){confirmReload.value=true;return;}
 const ticket=++generation;busy.value=true;error.value='';message.value='';
 try{const value=await fetchSimulationPreviewDefaults('STORAGE');if(alive&&ticket===generation)load(value);}
 catch(reason){if(alive&&ticket===generation)error.value=reason instanceof Error?reason.message:'读取失败，请重试。';}
 finally{if(alive&&ticket===generation)busy.value=false;}
}
function initialize(){
 if(busy.value||!current.value)return;
 // Explicit Admin initialization of already-approved values, never a Desktop fallback.
 for(const [key,value] of Object.entries({operatingYears:'25',replacementMode:'CUMULATIVE_EFC',sohThreshold:'80',confidenceRatio:'95'})){
  if(current.value.defaults[key]==null&&!inputs.value[key]){inputs.value[key]=value;edited.add(key);}
 }
 message.value='仅补齐尚未填写的通用参数，请保存后生效。';
}
async function save(){
 if(busy.value||!current.value)return;const ticket=generation;busy.value=true;error.value='';message.value='';
 try{
  const defaults=JSON.parse(JSON.stringify(current.value.defaults)) as Record<string,unknown>;
  if(economic.value!==undefined)defaults.economicProfiles=economic.value;
  for(const key of edited){if(key==='economicProfiles')continue;const field=fields.find(item=>item.key===key),text=inputs.value[key]??'';
   defaults[key]=field?.unit==='%'?referenceLossPercentToRatio(text,true):text===''?null:text;
  }
  const value=await saveSimulationPreviewDefaults(current.value,defaults);
  if(alive&&ticket===generation){load(value);message.value='已保存。用户更新默认参数后生效，已保存的项目不变。';}
 }catch(reason){if(alive&&ticket===generation)error.value=reason instanceof Error?reason.message:'保存失败，请重试。';}
 finally{if(alive&&ticket===generation)busy.value=false;}
}
watch(acceptanceSession,(value,previous)=>{if(acceptanceProfile.value&&previous&&value!==previous){generation++;busy.value=false;current.value=null;inputs.value={};edited.clear();error.value='登录状态已变化，请重新登录并读取。';}});
// The parts are read and saved together. Leaving one takes back what was typed and not saved, so that another part never saves it unseen.
watch(part,()=>{if(current.value&&!busy.value)load(current.value);message.value='';error.value='';});
onMounted(()=>reload());onBeforeUnmount(()=>{alive=false;generation++;});
</script>

<template>
 <div>
 <PageCards v-if="!part" :parts="parts" @open="openPart"/>
 <section v-show="part" class="storage-defaults" data-storage-default-panel :aria-busy="busy">
  
  <p>容量、功率和循环寿命按所选产品，不在这里设置。</p>
  <p v-if="busy" role="status">正在处理…</p><p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <div class="list-toolbar"><button type="button" :disabled="busy" data-storage-default-reload @click="reload()">重新读取</button><button v-if="current" type="button" :disabled="busy" data-storage-default-initialize @click="initialize">补上空着的通用参数</button></div>
  <div v-if="confirmReload" role="group" aria-label="确认放弃未保存修改"><p>重新读取将放弃当前未保存修改。</p><button type="button" data-storage-default-discard @click="reload(true)">放弃修改并读取</button><button type="button" @click="confirmReload=false">继续编辑</button></div>
  <form v-if="current" @submit.prevent="save">
   <div v-show="part==='basis'"><fieldset :disabled="busy"><div class="fields">
    <div v-for="field in fields" :key="field.key">
     <label :for="id+'-'+field.key">{{field.label}}</label><div class="control">
      <input :id="id+'-'+field.key" :data-storage-default="field.key" :value="inputs[field.key]" :aria-describedby="id+'-'+field.key+'-unit'" :disabled="field.key==='minimumSpreadCnyPerKwh'&&current.defaults.minimumSpreadMode!=='EXPLICIT_AMOUNT'" :inputmode="field.key==='operatingYears'?'numeric':'decimal'" @input="edit(field.key,$event)">
      <span :id="id+'-'+field.key+'-unit'">{{field.unit}}</span>
     </div>
    </div>
    <label>电芯更换方式<select :value="inputs.replacementMode" data-storage-default="replacementMode" @change="edit('replacementMode',$event)"><option value="">未设置</option><option value="SOH_THRESHOLD">电池健康度低于设定值时更换</option><option value="CUMULATIVE_EFC">循环寿命到期更换</option></select></label>
   </div></fieldset>
   <p>循环寿命从所选产品带入，首年电池健康度可以由用户调整。</p></div>
   <div v-show="part==='finance'"><ModelEconomicDefaultsEditor model="STORAGE" embedded untitled :model-value="economic" :disabled="busy" @update:model-value="editEconomic"/>
   </div>
   <div class="save-bar"><button type="submit" class="primary" :disabled="busy">保存为默认设置</button></div>
  </form>
 </section>
 </div>
</template>

<style scoped>
.storage-defaults{background:var(--yhc-surface);color:var(--yhc-text);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);padding:1rem;margin-block:1rem;font-family:var(--yhc-font-ui)}
.fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}fieldset{min-width:0;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);margin-block:1rem;padding:1rem}label{display:block;margin-bottom:.4rem}.control{display:flex;align-items:center;gap:.5rem}.control span{white-space:nowrap}.control input{min-width:0;flex:1;width:100%}input,select,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.5rem .75rem;min-height:var(--yhc-control-height);box-sizing:border-box}select{width:100%}button{cursor:pointer;color:var(--yhc-blue-action)}button.primary{background:var(--yhc-blue-action);color:var(--yhc-on-primary,#fff)}button:disabled{opacity:.55;cursor:not-allowed}p{line-height:1.6}[role=alert]{color:var(--yhc-danger)}:is(input,select,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}@media(max-width:60rem){.fields{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:40rem){.fields{grid-template-columns:1fr}}
</style>
