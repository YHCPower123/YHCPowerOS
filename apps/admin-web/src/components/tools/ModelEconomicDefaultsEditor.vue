<script setup lang="ts">
import {computed,onBeforeUnmount,ref,useId,watch} from 'vue';
import {acceptanceSession} from '../../lib/acceptanceSession';
import {currentFinancialCapability} from '../../api/financialCapability';
import {economicFields,coupledEconomicFields,economicUnit,investmentFieldVisible,economicGet,economicSet,economicDisplay,economicInput,parseEconomicProfiles,
 fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type EconomicProfiles,type EconomicField,
 type EconomicProjectType,type PreviewModel,type SimulationPreviewDefaults} from '../../api/systemSettings';
const props=defineProps<{model:PreviewModel;countryCode?:string;modelValue?:unknown;embedded?:boolean;untitled?:boolean;preserveInput?:boolean;disabled?:boolean;projectTypes?:readonly string[];groups?:readonly string[];coupled?:boolean}>();
const emit=defineEmits<{(e:'update:modelValue',value:EconomicProfiles):void;(e:'type-change',value:EconomicProjectType):void;(e:'field-edit',type:EconomicProjectType,path:string):void}>();
const current=ref<SimulationPreviewDefaults|null>(null),profiles=ref<EconomicProfiles>({}),financialRuleName=ref('尚未发布或暂不可读取');
let financialEpoch=0;watch(()=>props.countryCode??'CN',async country=>{const e=++financialEpoch;financialRuleName.value='正在读取';try{const v=await currentFinancialCapability(country);if(e===financialEpoch)financialRuleName.value=v.status==='PUBLISHED'&&v.items.length===1?v.items[0]!.configuration.name:'本国家尚未发布';}catch{if(e===financialEpoch)financialRuleName.value='暂不可读取';}},{immediate:true});
const selected=ref<EconomicProjectType>('COMMERCIAL_INDUSTRIAL'),busy=ref(false),error=ref(''),message=ref(''),dirty=ref(false);
const raw=ref<Record<string,string>>({}),id=useId();let epoch=0,alive=true;
const typeLabels={RESIDENTIAL:'户用',COMMERCIAL_INDUSTRIAL:'工商业',UTILITY_SCALE:'集中式'};
const sections=[{title:'运营、运维参数',groups:['projection','income','expense','carbon']},{title:'贷款、税收参数',groups:['financing','taxParameters']}];
const groupLabels:Record<string,string>={projection:'财务测算期限',income:'收入',expense:'支出与运维',carbon:'碳参数（潜在收入参考，未设值留空）',financing:'贷款参数（仅供后续财务计算）',taxParameters:'税收参数'};
const optionLabels:Record<string,string>={ACTUAL:'计算为实际收益',POTENTIAL:'计算为潜在收益',PROVINCE:'省级有效参考',EXPLICIT:'明确指定',LEGACY_TOTAL:'旧综合投资单价',THREE_PART:'主材＋工程＋设计/服务',FIXED_PRICE:'固定结算价',EMC:'EMC分成',SELF_INVESTMENT:'自投',RENEWABLE_PAIRING:'新能源配套',AUTO:'按项目自动选择',FIRST_YEAR:'使用首年税率档',EQUAL_PRINCIPAL:'等额本金',ANNUITY:'等额本息'};
const allowedTypes=computed(()=>(props.projectTypes??Object.keys(typeLabels)).filter((key):key is EconomicProjectType=>Object.hasOwn(typeLabels,key)));
watch(allowedTypes,types=>{if(types.length&&!types.includes(selected.value))selected.value=types[0]!;},{immediate:true});
watch(selected,type=>emit('type-change',type),{immediate:true});
const disabled=computed(()=>props.disabled||busy.value||!allowedTypes.value.length);
function fields(group:string){return (props.coupled?coupledEconomicFields:economicFields).filter(f=>{
 if(props.groups&&!props.groups.includes(group))return false;
 if(f.group==='projection'&&!['CHARGING','DIESEL'].includes(props.model))return false;
 if(f.group==='carbon'&&['CHARGING','DIESEL'].includes(props.model))return false;
 if(!investmentFieldVisible(f,profiles.value[selected.value]??{}))return false;
 if(f.group!==group||f.key.startsWith('tiers.'))return false;
 if(group==='income'){
  if(props.model==='CHARGING')return f.key==='electricityChargeCnyPerKwh'||f.key.startsWith('serviceFee');
  if(props.model==='DIESEL')return f.key.startsWith('diesel');
  if(props.model==='STORAGE')return ['storageCooperationMode','fixedPriceCnyPerKwh','emcOwnerRatio','demandResponseAnnualCount','auxiliaryIncomeTreatment','capacityIncomeTreatment'].includes(f.key);
  return !['storageCooperationMode','demandResponseAnnualCount','auxiliaryIncomeTreatment','capacityIncomeTreatment'].includes(f.key)&&!f.key.startsWith('diesel')&&!f.key.startsWith('serviceFee')&&f.key!=='electricityChargeCnyPerKwh';
 }
 if(f.key==='fuelPriceCnyPerL')return props.model==='DIESEL';
 if(f.key==='replacementCny')return props.model==='STORAGE';
 return true;
});}
function editSource(event:Event){
 const candidate=JSON.parse(JSON.stringify(profiles.value)) as EconomicProfiles;candidate[selected.value]??={};candidate[selected.value]!.source=(event.target as HTMLTextAreaElement).value;
 profiles.value=candidate;dirty.value=true;emit('update:modelValue',candidate);
}
function setProfiles(value:unknown){profiles.value=parseEconomicProfiles(value??null)??{};raw.value={};dirty.value=false;}
watch(()=>props.modelValue,value=>{
 if(!props.embedded||value===profiles.value)return;
 // Unified parent merges authority data with touched fields, including invalid/empty input.
 // Keep its raw presentation until the user explicitly leaves this editor.
 if(props.preserveInput)profiles.value=JSON.parse(JSON.stringify(value??{})) as EconomicProfiles;
 else setProfiles(value);
},{immediate:true});
function text(field:EconomicField){
 const path=field.group+'.'+field.key,key=selected.value+'.'+path;
 return raw.value[key]??economicDisplay(economicGet(profiles.value[selected.value]??{},path),field.kind==='ratio');
}
function edit(field:EconomicField,event:Event){
 const value=(event.target as HTMLInputElement).value,path=field.group+'.'+field.key;
 const candidate=JSON.parse(JSON.stringify(profiles.value)) as EconomicProfiles;candidate[selected.value]??={};
 raw.value[selected.value+'.'+path]=value;error.value='';message.value='';
 try{economicSet(candidate[selected.value]!,path,economicInput(value,field));}
 catch{economicSet(candidate[selected.value]!,path,value);}
 profiles.value=candidate;dirty.value=true;emit('update:modelValue',candidate);emit('field-edit',selected.value,path);
 try{parseEconomicProfiles(candidate);}catch(e){error.value=e instanceof Error?e.message:'请检查经济参数。';}
}
async function reload(){
 if(disabled.value||dirty.value)return;const token=++epoch;busy.value=true;error.value='';
 try{const row=await fetchSimulationPreviewDefaults(props.model);if(alive&&token===epoch){current.value=row;setProfiles(row.defaults.economicProfiles);}}
 catch(e){if(alive&&token===epoch)error.value=e instanceof Error?e.message:'读取失败。';}
 finally{if(alive&&token===epoch)busy.value=false;}
}
async function save(){
 if(disabled.value||!current.value)return;const token=epoch;busy.value=true;error.value='';
 try{
  const values=parseEconomicProfiles(profiles.value);
  const row=await saveSimulationPreviewDefaults(current.value,{...current.value.defaults,economicProfiles:values});
  if(alive&&token===epoch){current.value=row;setProfiles(row.defaults.economicProfiles);message.value='已保存。用户更新默认参数后生效，已保存的项目不变。';}
 }catch(e){if(alive&&token===epoch)error.value=e instanceof Error?e.message:'保存失败。';}
 finally{if(alive&&token===epoch)busy.value=false;}
}
watch(acceptanceSession,()=>{if(!props.embedded){epoch++;current.value=null;busy.value=false;error.value='登录状态已变化，请重新读取。';}});
// The PV editor is mounted while its preset/type is still unavailable.
// Retry only when the external prerequisites become ready, never on busy/error changes.
watch(()=>!props.embedded&&!props.disabled&&allowedTypes.value.length>0,ready=>{
 if(ready&&!current.value&&!busy.value&&!dirty.value&&!error.value)void reload();
},{immediate:true});
onBeforeUnmount(()=>{alive=false;epoch++;financialEpoch++;});
</script>
<template>
 <section class="economic-defaults" :aria-busy="busy" data-economic-editor>
  <h3 v-if="!untitled">运营与财务默认参数</h3>
  <p>采用税率：{{financialRuleName.replace(/^CN/,'')}}，在“财务税率”里修改。</p>
  <p v-if="model==='CHARGING'">从第 2 年起按首年的电量、购电价、电费和服务费计算。没有填写运营年限时只计算首年。</p>
  <p v-if="model==='DIESEL'">从第 2 年起按首年的电量、耗油量、售电价和油价计算。没有填写运营年限时只计算首年。避免的停电损失只作参考，不计入现金收入。</p>
  <p>户用、工商业、集中式各一套。没有确定的数字请留空。</p>
  <p>投资分为主材、工程、设计和服务三部分。主材用所选产品的报价，工程、设计和服务费按容量计算。也可以只填一个综合单价，两种方式选一种。</p>
  <p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <label>适用项目类型<select v-model="selected" data-economic-type :disabled="disabled||allowedTypes.length===1"><option v-for="key in allowedTypes" :key="key" :value="key">{{typeLabels[key]}}</option></select></label>
  <p v-if="projectTypes">{{embedded?'保存时会同时保存运营、运维、贷款和税收参数，发布后生效。':'对应当前光伏预设的适用类型；运营与财务默认参数单独保存，不替代上方工况草稿的保存或发布。'}}</p>
  <p v-if="!allowedTypes.length">请先选择项目类型。</p>
  <section v-if="(model==='PV'||model==='WIND')" class="reference-summary" aria-label="项目地区引用规则">
   <h4>机制电价与碳参数</h4>
   <p>机制电价和碳参数按项目所在地区自动读取。</p>
   <p>各省的数据在“碳排放与绿电价格”里修改。</p>
  </section>
  <details v-for="section in sections.filter(s=>!groups||s.groups.some(g=>groups!.includes(g)))" :key="section.title" open>
   <summary>{{section.title}}</summary>
   <div v-for="group in section.groups" :key="group"><h4>{{groupLabels[group]}}</h4><p v-if="group==='income'&&model==='STORAGE'">合作模式按储能净收益分成。</p>
   <div class="fields"><label v-for="field in fields(group)" :key="field.key" :for="id+selected+field.group+field.key">{{(model==='PV'||model==='WIND')&&field.group==='income'&&field.key==='mechanismEnabled'?'计入上网收益':field.label}}
    <span class="control">
     <select v-if="field.kind==='enum'||field.kind==='bool'" :id="id+selected+field.group+field.key" :value="text(field)" :data-economic="field.group+'.'+field.key" :disabled="disabled" @change="edit(field,$event)">
      <option value="">未设置</option><template v-if="field.kind==='bool'"><option value="true">是</option><option value="false">否</option></template>
      <template v-else><option v-for="value in field.options" :key="value" :value="value">{{optionLabels[value]??value}}</option></template>
     </select>
     <input v-else :id="id+selected+field.group+field.key" :value="text(field)" :data-economic="field.group+'.'+field.key" inputmode="decimal" :disabled="disabled" @input="edit(field,$event)">
     <span v-if="field.unit">{{economicUnit(field,model)}}</span>
    </span>
   </label></div></div>
  </details>
  <label v-if="model==='CHARGING'&&!coupled" class="charging-default-source">参数依据<textarea aria-label="充电桩参数依据" :value="String(profiles[selected]?.source??'')" :disabled="disabled" rows="4" maxlength="1000" @input="editSource"/></label><p v-else-if="profiles[selected]?.source">参数依据：{{profiles[selected]?.source}}</p>
  <template v-if="!embedded"><button type="button" :disabled="disabled||dirty" @click="reload">重新读取经济默认</button>
   <button type="button" data-economic-save :disabled="disabled||!current||!!error" @click="save">保存运营与财务参数</button></template>
 </section>
</template>
<style scoped>
.economic-defaults{margin-block:1rem;padding:1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);color:var(--yhc-text);background:var(--yhc-surface)}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:1rem;margin-block:1rem}
.reference-summary{border:1px solid var(--yhc-line,#d9e3ec);border-radius:9px;padding:1rem;margin-block:1rem}.reference-summary dd{margin-inline-start:0;line-height:1.6;overflow-wrap:anywhere}
label{display:grid;gap:.4rem}.control{display:flex;align-items:center;gap:.5rem}.control>span{font-size:.9em}.control input,.control select{width:100%;min-width:0;flex:1}
.charging-default-source textarea{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.5rem;width:100%;box-sizing:border-box;resize:vertical}.charging-default-source textarea:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
input,select,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);min-height:44px;padding:.5rem;box-sizing:border-box}button{cursor:pointer;margin-inline-end:.5rem}button:disabled{opacity:.55;cursor:default}details{margin-block:1rem}summary{cursor:pointer;font-weight:600}p{line-height:1.6}[role=alert]{color:var(--yhc-danger)}:is(input,select,button,summary):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
</style>
