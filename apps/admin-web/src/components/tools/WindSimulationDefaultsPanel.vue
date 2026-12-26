<script setup lang="ts">
import ModelEconomicDefaultsEditor from './ModelEconomicDefaultsEditor.vue';
import PageCards from '../PageCards.vue';
import {usePageParts} from '../../lib/pageParts';
const {part,parts,openPart}=usePageParts([
 {key:'basis',title:'工况与计算参数',icon:'wind',text:'发电利用率、每年衰减、运营年限和置信系数'},
 {key:'finance',title:'运营与财务参数',icon:'finance',text:'收入、运维支出、贷款和税收'},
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
const profiles=[{key:'RESIDENTIAL',label:'户用',degradation:'0.7'},{key:'COMMERCIAL_INDUSTRIAL',label:'工商业',degradation:'0.5'},{key:'UTILITY_SCALE',label:'集中式',degradation:'0.5'}];
const fields=[{key:'generationUtilizationRatio',label:'综合发电利用率',unit:'%'},{key:'operatingYears',label:'运营年限',unit:'年'},{key:'annualDegradationRatio',label:'年衰减',unit:'%'},{key:'confidenceRatio',label:'置信系数',unit:'%'}];
function percent(value:unknown){
 if(value==null)return '';const [whole,fraction='']=String(value).split('.');
 const digits=fraction.padEnd(2,'0'),tail=digits.slice(2).replace(/0+$/,'');
 return (BigInt(whole!)*100n+BigInt(digits.slice(0,2))).toString()+(tail?'.'+tail:'');
}
function load(row:SimulationPreviewDefaults){
 economic.value=row.defaults.economicProfiles;
 const values=(row.defaults.formalProfiles??{}) as Record<string,Record<string,unknown>>,next:Record<string,string>={};
 for(const profile of profiles)for(const field of fields){const value=values[profile.key]?.[field.key];next[profile.key+'.'+field.key]=field.unit==='%'?percent(value):String(value??'');}
 current.value=row;inputs.value=next;edited.clear();confirmReload.value=false;
}
function edit(key:string,event:Event){inputs.value[key]=(event.target as HTMLInputElement).value;edited.add(key);message.value='';}
async function reload(force=false){
 if(busy.value)return;if(edited.size&&!force){confirmReload.value=true;return;}
 const ticket=++generation;busy.value=true;error.value='';message.value='';
 try{const row=await fetchSimulationPreviewDefaults('WIND');if(alive&&ticket===generation)load(row);}
 catch(reason){if(alive&&ticket===generation)error.value=reason instanceof Error?reason.message:'读取失败，请重试。';}
 finally{if(alive&&ticket===generation)busy.value=false;}
}
function initialize(){
 if(busy.value||!current.value)return;
 for(const profile of profiles)for(const [field,value] of Object.entries({generationUtilizationRatio:'80',operatingYears:'25',annualDegradationRatio:profile.degradation,confidenceRatio:'95'})){
  const key=profile.key+'.'+field;if(!inputs.value[key]){inputs.value[key]=value;edited.add(key);}
 }
 message.value='仅补齐尚未填写的已批准参数，请保存后生效。';
}
async function save(){
 if(busy.value||!current.value)return;const ticket=generation;busy.value=true;error.value='';message.value='';
 try{
  const defaults=JSON.parse(JSON.stringify(current.value.defaults)) as Record<string,any>;
  defaults.formalProfiles??={};
  if(economic.value!==undefined)defaults.economicProfiles=economic.value;
  for(const key of edited){if(key==='economicProfiles')continue;const [profile,field]=key.split('.') as [string,string],text=inputs.value[key]??'';
   defaults.formalProfiles[profile]??={};defaults.formalProfiles[profile][field]=field==='operatingYears'?(text||null):referenceLossPercentToRatio(text,true);
  }
  const row=await saveSimulationPreviewDefaults(current.value,defaults);
  if(alive&&ticket===generation){load(row);message.value='已保存。用户更新默认参数后生效，已保存的项目不变。';}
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
 <section v-show="part" class="wind-defaults" data-wind-default-panel :aria-busy="busy">
  <p>综合利用率已包含损耗，不再另扣线损。</p>
  <p v-if="busy" role="status">正在处理…</p><p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <div class="list-toolbar"><button type="button" :disabled="busy" data-wind-default-reload @click="reload()">重新读取</button><button v-if="current" type="button" :disabled="busy" data-wind-default-initialize @click="initialize">补上空着的通用参数</button></div>
  <div v-if="confirmReload" role="group" aria-label="确认放弃未保存修改"><p>重新读取将放弃当前未保存修改。</p><button type="button" @click="reload(true)">放弃修改并读取</button><button type="button" @click="confirmReload=false">继续编辑</button></div>
  <form v-if="current" @submit.prevent="save">
   <div v-show="part==='basis'">
   <fieldset v-for="profile in profiles" :key="profile.key" :disabled="busy"><legend>{{profile.label}}</legend><div class="fields">
    <div v-for="field in fields" :key="field.key"><label :for="id+profile.key+field.key">{{field.label}}</label><div class="control">
     <input :id="id+profile.key+field.key" :data-wind-default="profile.key+'.'+field.key" :value="inputs[profile.key+'.'+field.key]" :inputmode="field.unit==='年'?'numeric':'decimal'" :aria-describedby="id+profile.key+field.key+'unit'" @input="edit(profile.key+'.'+field.key,$event)">
     <span :id="id+profile.key+field.key+'unit'">{{field.unit}}</span>
    </div></div>
   </div></fieldset>
   <p>从第 2 年起按首年的比例逐年衰减，用户可以修改。</p>
   </div>
   <div v-show="part==='finance'"><ModelEconomicDefaultsEditor model="WIND" embedded untitled :model-value="economic" :disabled="busy" @update:model-value="editEconomic"/>
   </div>
   <div class="save-bar"><button type="submit" class="primary" :disabled="busy">保存为默认设置</button></div>
  </form>
 </section>
 </div>
</template>
<style scoped>
.wind-defaults{background:var(--yhc-surface);color:var(--yhc-text);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);padding:1rem;margin-block:1rem}
.fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem}fieldset{min-width:0;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);margin-block:1rem;padding:1rem}label{display:block;margin-bottom:.4rem}.control{display:flex;align-items:center;gap:.5rem}.control span{white-space:nowrap}.control input{min-width:0;flex:1;width:100%}input,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.5rem .75rem;min-height:var(--yhc-control-height);box-sizing:border-box}button{cursor:pointer;color:var(--yhc-blue-action)}button:disabled{opacity:.55;cursor:not-allowed}p{line-height:1.6}[role=alert]{color:var(--yhc-danger)}:is(input,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}@media(max-width:60rem){.fields{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:40rem){.fields{grid-template-columns:1fr}}
</style>

