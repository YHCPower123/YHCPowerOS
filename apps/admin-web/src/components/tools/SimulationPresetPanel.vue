<script setup lang="ts">
import SourceNotes from './SourceNotes.vue';
import ModelEconomicDefaultsEditor from './ModelEconomicDefaultsEditor.vue';
import CoupledParameterSuiteEditor from './CoupledParameterSuiteEditor.vue';
import {computed,onBeforeUnmount,onMounted,ref,useId,watch} from 'vue';
import {acceptanceProfile,acceptanceSession} from '../../lib/acceptanceSession';
import {fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,parseEconomicProfiles,mergeEconomicProfile,
 type SimulationPreviewDefaults,type EconomicProfiles,type EconomicProjectType,type PreviewModel} from '../../api/systemSettings';
import {emptyPreset,presetFields,presetOptionLabels,projectTypes,presetPercentFields,referenceLossFields,referenceLossPercentToRatio,referenceLossRatioToPercent,simulationPresetsApi,
 type PresetCategory,type PresetConfiguration,type PresetField,type PresetRelease,type PresetState} from '../../api/simulationPresets';

const props=defineProps<{initialCategory?:PresetCategory}>();
const country=ref('CN'),category=ref<PresetCategory>(props.initialCategory??'CABLE_LOSS_PROFILE');
const rows=ref<PresetState[]>([]),total=ref(0),offset=ref(0);
const newProjectType=ref('COMMERCIAL_INDUSTRIAL');
const current=ref<PresetState|null>(null),editor=ref<PresetConfiguration|null>(null),sourceText=ref('[]');
const busy=ref(false),error=ref(''),message=ref(''),confirmStop=ref(false),confirmLeave=ref(false);
const baseline=ref('');let generation=0,alive=true;
const economicCurrent=ref<SimulationPreviewDefaults|null>(null),economicDraft=ref<EconomicProfiles>({});
const economicType=ref<EconomicProjectType>('COMMERCIAL_INDUSTRIAL'),economicReading=ref(false),economicError=ref('');
const economicTouched=ref<Partial<Record<EconomicProjectType,Set<string>>>>({});
const partialSave=ref(false);
const householdVoltageV=ref(''),householdVoltageEdited=ref(false);
const coupledModel=ref<PreviewModel|null>(null),coupledDefaults=ref<SimulationPreviewDefaults|null>(null),coupledDraft=ref<EconomicProfiles>({}),coupledBusy=ref(false),coupledError=ref(''),coupledMessage=ref('');
const coupledTouched=ref<Partial<Record<EconomicProjectType,Set<string>>>>({});
const coupledDirty=computed(()=>Object.values(coupledTouched.value).some(paths=>paths.size>0));
let coupledGeneration=0;
function resetCoupled(){coupledGeneration++;coupledModel.value=null;coupledDefaults.value=null;coupledDraft.value={};coupledTouched.value={};coupledBusy.value=false;coupledError.value='';coupledMessage.value='';}
function touchCoupled(type:EconomicProjectType,path:string){(coupledTouched.value[type]??=new Set()).add(path);coupledMessage.value='';}
async function chooseCoupledModel(event:Event){
 const value=(event.target as HTMLSelectElement).value;
 if(coupledBusy.value||coupledDirty.value){(event.target as HTMLSelectElement).value=coupledModel.value??'';coupledError.value='请先保存当前模型的修改，再切换模型。';return;}
 if(!['PV','WIND','STORAGE','CHARGING','DIESEL'].includes(value)){resetCoupled();return;}
 coupledModel.value=value as PreviewModel;coupledDefaults.value=null;coupledDraft.value={};await reloadCoupled();
}
async function reloadCoupled(){
 const model=coupledModel.value;if(!model||coupledBusy.value||coupledDirty.value)return;
 const token=++coupledGeneration;coupledBusy.value=true;coupledError.value='';coupledMessage.value='';
 try{const row=await fetchSimulationPreviewDefaults(model);if(alive&&token===coupledGeneration){coupledDefaults.value=row;coupledDraft.value=parseEconomicProfiles(row.defaults.economicProfiles??null)??{};}}
 catch(reason){if(alive&&token===coupledGeneration)coupledError.value=reason instanceof Error?reason.message:'模型默认参数读取未完成。';}
 finally{if(token===coupledGeneration)coupledBusy.value=false;}
}
async function saveCoupledModel(){
 const model=coupledModel.value;if(!model||!coupledDefaults.value||coupledBusy.value||busy.value)return;
 const token=++coupledGeneration;coupledBusy.value=true;coupledError.value='';coupledMessage.value='';
 try{
  parseEconomicProfiles(coupledDraft.value);
  const latest=await fetchSimulationPreviewDefaults(model);if(!alive||token!==coupledGeneration)return;
  const profiles=parseEconomicProfiles(latest.defaults.economicProfiles??null)??{};
  for(const [type,paths] of Object.entries(coupledTouched.value))profiles[type as EconomicProjectType]=mergeEconomicProfile(profiles[type as EconomicProjectType]??{},coupledDraft.value[type as EconomicProjectType]??{},paths!);
  parseEconomicProfiles(profiles);
  const saved=await saveSimulationPreviewDefaults(latest,{...latest.defaults,economicProfiles:profiles});if(!alive||token!==coupledGeneration)return;
  coupledDefaults.value=saved;coupledDraft.value=parseEconomicProfiles(saved.defaults.economicProfiles??null)??{};coupledTouched.value={};coupledMessage.value='模型默认参数已保存；耦合规则的草稿及发布状态保持原状。';
 }catch(reason){if(alive&&token===coupledGeneration)coupledError.value=(reason instanceof Error?reason.message:'模型默认参数保存未完成。')+' 输入已保留。';}
 finally{if(token===coupledGeneration)coupledBusy.value=false;}
}
const householdVoltageDirty=computed(()=>!!economicCurrent.value&&!!editor.value?.projectTypes.includes('RESIDENTIAL')&&householdVoltageV.value!==(economicCurrent.value.defaults.householdVoltageV??''));
let economicGeneration=0,savedConfiguration='',uncertainRevision:number|null=null;
const economicDirty=computed(()=>Object.values(economicTouched.value).some(paths=>paths.size>0));
const saving=computed(()=>busy.value||economicReading.value||coupledBusy.value);
function touchEconomic(type:EconomicProjectType,path:string){(economicTouched.value[type]??=new Set()).add(path);message.value='';}
function resetEconomics(){
 resetCoupled();
 economicGeneration++;economicCurrent.value=null;economicDraft.value={};economicTouched.value={};
 economicReading.value=false;economicError.value='';partialSave.value=false;savedConfiguration='';uncertainRevision=null;
 householdVoltageV.value='';householdVoltageEdited.value=false;
}
function acceptEconomics(row:SimulationPreviewDefaults){
 if(!householdVoltageEdited.value)householdVoltageV.value=String(row.defaults.householdVoltageV??'220');
 const profiles=parseEconomicProfiles(row.defaults.economicProfiles??null)??{};
 for(const type of Object.keys(economicTouched.value) as EconomicProjectType[]){
  profiles[type]=mergeEconomicProfile(profiles[type]??{},economicDraft.value[type]??{},economicTouched.value[type]!);
 }
 economicCurrent.value=row;economicDraft.value=profiles;economicError.value='';
}
async function reloadEconomics(){
 if(category.value!=='PV_FORMAL_DEFAULTS'||!editor.value||economicReading.value)return;
 const token=++economicGeneration;economicReading.value=true;economicError.value='';
 try{const row=await fetchSimulationPreviewDefaults('PV');if(alive&&token===economicGeneration)acceptEconomics(row);}
 catch(reason){if(alive&&token===economicGeneration)economicError.value=reason instanceof Error?reason.message:'经济参数读取失败。';}
 finally{if(alive&&token===economicGeneration)economicReading.value=false;}
}
const referencePercentInputs=ref<Record<string,string>>({});
const referencePercentEdited=ref<Record<string,boolean>>({});
const cableReferences=ref<PresetRelease[]>([]),referencesLoading=ref(false),referencesError=ref('');
let referenceGeneration=0;
const referenceSegment=(key:string)=>key==='baselineDcProfileReleaseId'?'DC':key==='baselineAcProfileReleaseId'?'AC':null;
const fieldLabel=(field:PresetField)=>referenceSegment(field.key)==='DC'?'基准直流线损工况':referenceSegment(field.key)==='AC'?'基准交流线损工况':field.label;
function referenceOptions(key:string){
 const types=editor.value?.projectTypes??[];
 return cableReferences.value.filter(record=>record.configuration.parameters.currentKind===referenceSegment(key)
  &&types.length>0&&types.every(type=>record.configuration.projectTypes.includes(type)));
}
function unavailableReference(key:string){
 const value=editor.value?.parameters[key];
 return typeof value==='string'&&value!==''&&!referenceOptions(key).some(record=>record.releaseId===value);
}
function clearReferences(){referenceGeneration++;cableReferences.value=[];referencesLoading.value=false;referencesError.value='';}
async function loadReferences(){
 if(!editor.value||category.value!=='PV_FORMAL_DEFAULTS')return;
 const token=++referenceGeneration,c=country.value;referencesLoading.value=true;referencesError.value='';cableReferences.value=[];
 const active=()=>alive&&token===referenceGeneration&&!!editor.value&&country.value===c&&category.value==='PV_FORMAL_DEFAULTS';
 try{
  const records:PresetRelease[]=[];let offset=0,total:number|undefined;
  do{
   const page=await simulationPresetsApi(c,'CABLE_LOSS_PROFILE').list(50,offset);
   if(!active())return;
   if(total!==undefined&&page.total!==total||page.total>10050||!page.items.length&&offset<page.total)throw Error('线损工况列表已变化，请重新读取线损工况。');
   total=page.total;
   for(const row of page.items)if(row.status==='PUBLISHED'&&row.current?.status==='PUBLISHED')records.push(row.current);
   offset+=page.items.length;
  }while(offset<total);
  if(active())cableReferences.value=records;
 }catch(reason){if(active())referencesError.value=reason instanceof Error?reason.message:'线损工况读取失败，请重试。';}
 finally{if(active())referencesLoading.value=false;}
}
const formId=useId();
const lifetimeFields=['firstYearLidRatio','annualDegradationRatio','confidenceRatio'];
const fields=computed(()=>presetFields[category.value].filter(field=>field.key!=='financeMethodVersion'&&!(lifetimeFields.includes(field.key)&&!['1.1.0','1.2.0'].includes(editor.value?.contractVersion??''))&&!(category.value==='PV_FORMAL_DEFAULTS'&&field.key==='operatingYears'&&editor.value?.contractVersion!=='1.2.0')&&!(field.key==='tiltDeg'&&editor.value?.parameters.tiltStrategy==='RESOURCE_REFERENCE')));
const allowsOne=(key:string)=>!referenceLossFields.some(field=>field===key)&&!['firstYearLidRatio','annualDegradationRatio'].includes(key);
const dirty=computed(()=>!!editor.value&&(JSON.stringify([editor.value,sourceText.value])!==baseline.value||economicDirty.value||householdVoltageDirty.value||partialSave.value||coupledDirty.value));
const mayPublish=computed(()=>!saving.value&&!dirty.value&&(category.value!=='PV_FORMAL_DEFAULTS'||!!economicCurrent.value&&!economicError.value)&&current.value?.draft!==null&&current.value?.draft!==undefined);
const statusLabel=(status:string)=>({MISSING:'尚未保存',DRAFT:'草稿',PUBLISHED:'已发布',STOPPED:'已停用'}[status]??status);
function clone<T>(value:T):T{return JSON.parse(JSON.stringify(value)) as T;}
function loadEditor(state:PresetState){
 current.value=state;editor.value=clone(state.draft?.configuration??state.current?.configuration??emptyPreset(country.value,category.value,state.presetKey));
 if(state.status==='MISSING'&&category.value==='PV_FORMAL_DEFAULTS')editor.value.projectTypes=[newProjectType.value];
 referencePercentInputs.value=Object.fromEntries(presetPercentFields.map(key=>[key,referenceLossRatioToPercent(editor.value?.parameters[key],!referenceLossFields.some(field=>field===key))]));
 referencePercentEdited.value={};
 sourceText.value=JSON.stringify(editor.value.sourceRefs,null,2);baseline.value=JSON.stringify([editor.value,sourceText.value]);
 confirmStop.value=false;confirmLeave.value=false;
 void loadReferences();
}
async function execute(action:()=>Promise<void>){
 if(busy.value)return;const token=generation;busy.value=true;error.value='';message.value='';
 try{await action();}catch(reason){if(alive&&token===generation)error.value=reason instanceof Error?reason.message:'操作失败，请重试。';}
 finally{if(alive&&token===generation)busy.value=false;}
}
async function refresh(){
 if(category.value==='COUPLED_SIMULATION_PROFILE')return;
 const token=++generation,c=country.value,k=category.value;busy.value=false;
 await execute(async()=>{const value=await simulationPresetsApi(c,k).list(50,offset.value);
  if(alive&&token===generation){rows.value=value.items;total.value=value.total;}});
}
async function edit(key:string){
 if(busy.value||editor.value)return;const token=generation,c=country.value,k=category.value;
 await execute(async()=>{const value=await simulationPresetsApi(c,k).read(key);if(alive&&token===generation){resetEconomics();loadEditor(value);void reloadEconomics();}});
}
function create(){
 if(busy.value||editor.value)return;
 // Staff only name the preset; the internal key is generated and is read first, so nothing existing is overwritten.
 void edit(`custom-${crypto.randomUUID()}`);
}
function valueText(field:PresetField):string{
 if(presetPercentFields.some(key=>key===field.key))return referencePercentInputs.value[field.key]??'';
 const value=editor.value?.parameters[field.key];
 if(value===null||value===undefined)return '';
 return field.type==='json'&&typeof value!=='string'?JSON.stringify(value,null,2):String(value);
}
function updateField(field:PresetField,event:Event){
 if(!editor.value||busy.value)return;const text=(event.target as HTMLInputElement).value;
 if(presetPercentFields.some(key=>key===field.key)){
  referencePercentInputs.value[field.key]=text;
  referencePercentEdited.value[field.key]=true;
  try{editor.value.parameters[field.key]=referenceLossPercentToRatio(text,allowsOne(field.key));}catch{editor.value.parameters[field.key]='!INVALID_PERCENT';}
  message.value='';return;
 }
 editor.value.parameters[field.key]=text===''?null:field.type==='boolean'?text==='true':text;
 message.value='';
}
function enableLifetime(){
 if(!editor.value||busy.value||editor.value.category!=='PV_FORMAL_DEFAULTS'||editor.value.contractVersion!=='1.0.0')return;
 editor.value.contractVersion='1.1.0';editor.value.parameters.annualDegradationRatio=null;editor.value.parameters.confidenceRatio=null;
 if(!Object.hasOwn(editor.value.parameters,'firstYearLidRatio'))editor.value.parameters.firstYearLidRatio=null;
 message.value='';
}
function enableYears(){
 if(!editor.value||busy.value||editor.value.category!=='PV_FORMAL_DEFAULTS'||editor.value.contractVersion!=='1.1.0')return;
 // Explicit Admin draft initialization, not a backfill or a Desktop default.
 editor.value.contractVersion='1.2.0';editor.value.parameters.operatingYears=25;message.value='';
}
function fillCommonDefaults(){
 if(!editor.value||busy.value||editor.value.category!=='PV_FORMAL_DEFAULTS')return;
 const parameters=editor.value.parameters;
 for(const [key,value] of Object.entries({baselineEfficiencyRatio:'0.82',operatingYears:25,firstYearLidRatio:'0.015',annualDegradationRatio:'0.007',confidenceRatio:'0.95',baselineIncludesFirstYearLid:true,tiltStrategy:'RESOURCE_REFERENCE',azimuthDeg:'0',groundAlbedoRatio:'0.2'})){
  if(parameters[key]==null){parameters[key]=value;if(presetPercentFields.some(field=>field===key))referencePercentInputs.value[key]=referenceLossRatioToPercent(value,true);}
 }
 editor.value.contractVersion='1.2.0';
 message.value='已补上空着的通用参数，请核对线缆参数和来源后发布。';
}
function segmentChecked(segment:string){const value=editor.value?.parameters.includedCableSegments;return Array.isArray(value)&&value.includes(segment);}
function updateSegment(segment:string,event:Event){
 if(!editor.value||busy.value)return;const previous=editor.value.parameters.includedCableSegments;
 const values=Array.isArray(previous)?previous.filter(v=>v!==segment):[];
 editor.value.parameters.includedCableSegments=(event.target as HTMLInputElement).checked?[...values,segment]:values;message.value='';
}
function requestConfiguration():PresetConfiguration{
 if(!editor.value)throw Error('请先打开预设。');
 const result=clone(editor.value);
 if(result.category==='PV_FORMAL_DEFAULTS'||result.category==='COUPLED_SIMULATION_PROFILE')for(const key of presetPercentFields)if(referencePercentEdited.value[key])result.parameters[key]=referenceLossPercentToRatio(referencePercentInputs.value[key]??'',allowsOne(key));
 if(result.category==='COUPLED_SIMULATION_PROFILE')result.parameters.financeMethodVersion='MODEL_FINANCIAL_STATEMENTS_V1';
 if(!result.name.trim()||!result.projectTypes.length)throw Error('请填写名称并选择适用项目类型。');
 try{const value:unknown=JSON.parse(sourceText.value);if(!Array.isArray(value))throw Error();result.sourceRefs=value;}
 catch{throw Error('请核对数据来源。');}
 for(const field of fields.value){const value=result.parameters[field.key];
  if(field.type==='json'&&typeof value==='string'){
   try{const parsed:unknown=JSON.parse(value);if(!Array.isArray(parsed))throw Error();result.parameters[field.key]=parsed;}
   catch{throw Error('请核对“'+field.label+'”。');}
  }
  if(field.type==='count'&&value!==null&&value!==undefined){
   if(!/^[1-9][0-9]*$/.test(String(value))||!Number.isSafeInteger(Number(value)))throw Error(field.label+'必须是正整数。');
   result.parameters[field.key]=Number(value);
  }
 }
 return result;
}
async function save(){
 if(!editor.value||!current.value||saving.value)return;
 const token=generation,c=country.value,k=category.value,key=current.value.presetKey,type=economicType.value;
 const active=()=>alive&&token===generation;
 await execute(async()=>{
  // Validate both sections before the first write. Empty fields remain empty.
  const configuration=requestConfiguration(),configurationKey=JSON.stringify(configuration),pv=k==='PV_FORMAL_DEFAULTS';
  if(pv){
   if(!configuration.projectTypes.includes(type))throw Error('请选择当前预设的适用项目类型。');
   parseEconomicProfiles({[type]:economicDraft.value[type]??{}});
  }
  let row:SimulationPreviewDefaults|null=null,profiles:EconomicProfiles|null=null,writeEconomics=false;
  if(pv){
   // Refresh the revision and untouched types. Never resend a stale whole-model record.
   try{row=await fetchSimulationPreviewDefaults('PV');}
   catch(reason){if(active())economicError.value='经济参数读取失败，尚未开始保存；手动输入已保留。';throw reason;}
   if(!active())return;
   const original=parseEconomicProfiles(row.defaults.economicProfiles??null)??{};
   acceptEconomics(row);
   profiles={...original};
   if(economicTouched.value[type]?.size)profiles[type]=economicDraft.value[type]??{};
   parseEconomicProfiles(profiles);
   writeEconomics=JSON.stringify(profiles)!==JSON.stringify(original)||configuration.projectTypes.includes('RESIDENTIAL')&&householdVoltageDirty.value;
  }
  let physicsSaved=false;
  try{
   if(uncertainRevision!==null){
    const latest=await simulationPresetsApi(c,k).read(key);if(!active())return;
    if(latest.revision>uncertainRevision&&JSON.stringify(latest.draft?.configuration)===configurationKey){
     current.value=latest;savedConfiguration=configurationKey;
     baseline.value=JSON.stringify([editor.value,sourceText.value]);
    }
    // Otherwise retain expectedRevision: a conflict must not silently overwrite another editor.
    uncertainRevision=null;
   }
   if(savedConfiguration!==configurationKey){
    const revision=current.value!.revision;uncertainRevision=revision;
    const result=await simulationPresetsApi(c,k).save(key,revision,configuration);if(!active())return;
    loadEditor(result);savedConfiguration=configurationKey;uncertainRevision=null;
   }
   physicsSaved=true;
   if(pv&&row){
    if(writeEconomics){row=await saveSimulationPreviewDefaults(row,{...row.defaults,economicProfiles:profiles,...(configuration.projectTypes.includes('RESIDENTIAL')?{householdVoltageV:householdVoltageV.value}:{})});if(!active())return;}
    if(configuration.projectTypes.includes('RESIDENTIAL'))householdVoltageEdited.value=false;
    delete economicTouched.value[type];acceptEconomics(row);
   }
   partialSave.value=false;
   message.value=pv?'当前类型全部参数已保存：工况草稿尚未发布；经济参数已保存，桌面更新默认参数后读取。'+(economicDirty.value?' 其他类型仍有未保存输入，请切换后保存。':''):'草稿已保存，尚未发布。';
  }catch(reason){
   if(active()){
    partialSave.value=true;
    message.value=physicsSaved?'部分保存：工况草稿已保存，经济参数未确认保存；输入已保留，再次保存仅重试未完成部分。':'工况草稿未确认保存，经济参数未提交；输入已保留。';
   }
   throw reason;
  }
 });
}
async function publish(){
 if(!mayPublish.value||!current.value)return;const token=generation,c=country.value,k=category.value,key=current.value.presetKey,revision=current.value.revision;
 await execute(async()=>{const result=await simulationPresetsApi(c,k).publish(key,revision);
  if(alive&&token===generation){loadEditor(result);savedConfiguration='';message.value='参数已发布。';}});
}
async function stop(){
 if(!confirmStop.value||!current.value||busy.value)return;const token=generation,c=country.value,k=category.value,key=current.value.presetKey,revision=current.value.revision;
 await execute(async()=>{const result=await simulationPresetsApi(c,k).stop(key,revision);
  if(alive&&token===generation){loadEditor(result);message.value='参数已停用，已保存的项目不变。';}});
}
function leave(force=false){
 if(saving.value)return;if(dirty.value&&!force){confirmLeave.value=true;return;}
 resetEconomics();clearReferences();editor.value=null;current.value=null;confirmLeave.value=false;confirmStop.value=false;void refresh();
}
watch([country,category],()=>{clearReferences();rows.value=[];total.value=0;offset.value=0;error.value='';message.value='';void refresh();});
watch(dirty,value=>{if(value)message.value='';});
watch(acceptanceSession,(value,previous)=>{
 if(acceptanceProfile.value&&previous&&value!==previous){resetEconomics();clearReferences();generation++;busy.value=false;confirmStop.value=false;error.value='登录状态已变化，请重新登录并读取参数后再操作。';editor.value=null;current.value=null;rows.value=[];}
});
onBeforeUnmount(()=>{alive=false;generation++;economicGeneration++;coupledGeneration++;clearReferences();});
onMounted(refresh);
</script>

<template>
 <section class="preset-panel" data-simulation-preset-panel :aria-busy="busy">
  
  <div class="filters">
   <label>国家/地区<select v-model="country" :disabled="busy||!!editor" data-preset-country><option value="CN">中国</option><option value="VN">越南</option></select></label>
   <button v-if="!editor&&category!=='COUPLED_SIMULATION_PROFILE'" type="button" :disabled="busy" @click="refresh">重新读取</button>
  </div>
  <CoupledParameterSuiteEditor v-if="category==='COUPLED_SIMULATION_PROFILE'" :key="country" :country-code="country"/>
  <template v-else>
  <p v-if="busy" role="status">正在处理…</p><p v-if="error" class="error" role="alert" data-preset-error>{{error}}</p><p v-if="message" role="status">{{message}}</p>
  <template v-if="!editor">
   <form class="filters" @submit.prevent="create"><label v-if="category==='PV_FORMAL_DEFAULTS'">新增时适用于<select v-model="newProjectType" :disabled="busy" data-preset-new-project><option v-for="[key,label] in projectTypes" :key="key" :value="key">{{label}}</option></select></label><button type="submit" class="primary" :disabled="busy" data-preset-new>新增参数</button></form>
   <p v-if="!busy&&!rows.length">暂无此类参数，可新建草稿。</p>
   <div v-if="rows.length" class="table-scroll"><table><thead><tr><th>预设名称</th><th>适用项目类型</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="row in rows" :key="row.presetKey"><td>{{(row.draft??row.current)?.configuration.name?.replace(/^CN/,'')??row.presetKey}}</td><td>{{((row.draft??row.current)?.configuration.projectTypes??[]).map(type=>projectTypes.find(item=>item[0]===type)?.[1]??type).join('、')}}</td><td>{{statusLabel(row.status)}}</td><td><button type="button" :disabled="busy" @click="edit(row.presetKey)">编辑</button></td></tr></tbody></table></div>
   <nav v-if="total>50" class="actions" aria-label="参数列表分页"><button type="button" :disabled="busy||offset===0" @click="offset-=50;refresh()">上一页</button><span>{{offset+1}}–{{Math.min(total,offset+50)}} / {{total}}</span><button type="button" :disabled="busy||offset+50>=total" @click="offset+=50;refresh()">下一页</button></nav>
  </template>
  <form v-else data-preset-form @submit.prevent="save">
   <div class="actions"><strong>{{editor.name?.replace(/^CN/,'')||'新增参数'}} · {{statusLabel(current?.status??'MISSING')}}</strong><button type="button" :disabled="busy" @click="leave()">返回列表</button></div>
   <button v-if="category==='PV_FORMAL_DEFAULTS'" type="button" :disabled="busy" data-preset-common-defaults @click="fillCommonDefaults">补上空着的通用参数</button>
   <div v-if="confirmLeave" class="confirmation" role="group" aria-label="放弃未保存修改"><p>放弃尚未保存的修改并返回列表？</p><button type="button" @click="leave(true)">放弃修改</button><button type="button" @click="confirmLeave=false">继续编辑</button></div>
   <fieldset :disabled="busy"><legend>适用范围</legend><div class="fields"><label>预设名称<input v-model="editor.name" data-preset-name></label>
    <fieldset><legend>适用项目类型</legend><label v-for="[key,label] in projectTypes" :key="key" class="check"><input v-model="editor.projectTypes" type="checkbox" :value="key" :data-preset-project="key">{{label}}</label></fieldset></div>
   </fieldset>
   <fieldset :disabled="busy"><legend>工况与计算参数</legend><button v-if="category==='PV_FORMAL_DEFAULTS'&&editor.contractVersion==='1.0.0'" type="button" data-preset-enable-lifetime @click="enableLifetime">配置运营参数</button><button v-if="category==='PV_FORMAL_DEFAULTS'&&editor.contractVersion==='1.1.0'" type="button" data-preset-enable-years @click="enableYears">设置运营年限</button><div class="fields">
    <div v-for="field in fields" :key="field.key" class="field" :class="{'wide':field.type==='json'}">
     <span v-if="field.type==='segments'||field.key==='baselineIncludesFirstYearLid'" :id="formId+'-'+field.key+'-label'">{{fieldLabel(field)}}</span><label v-else :for="formId+'-'+field.key">{{fieldLabel(field)}}</label>
     <div class="control">
     <span v-if="field.key==='baselineIncludesFirstYearLid'" :id="formId+'-'+field.key" role="note" :aria-labelledby="formId+'-'+field.key+'-label'" :data-preset-field="field.key"><template v-if="editor.parameters.baselineIncludesFirstYearLid===true">已包含首年衰减，不再另外扣减。</template><template v-else>与本轮已确认口径不符。<button type="button" @click="editor.parameters.baselineIncludesFirstYearLid=true">采用已确认口径</button></template></span>
     <select v-else-if="referenceSegment(field.key)" :id="formId+'-'+field.key" :value="valueText(field)" :data-preset-field="field.key" :disabled="referencesLoading||!!referencesError" :aria-describedby="unavailableReference(field.key)?formId+'-'+field.key+'-warning':undefined" @change="updateField(field,$event)">
      <option value="">请选择线损工况</option>
      <option v-if="unavailableReference(field.key)" :value="valueText(field)" disabled>原引用 · {{valueText(field)}}</option>
      <option v-for="record in referenceOptions(field.key)" :key="record.releaseId" :value="record.releaseId">{{record.configuration.name}}</option>
     </select>
     <select v-else-if="field.options" :id="formId+'-'+field.key" :value="valueText(field)" :data-preset-field="field.key" @change="updateField(field,$event)"><option value="">未确定</option><option v-for="option in field.options" :key="option" :value="option">{{presetOptionLabels[option]??option}}</option></select>
     <select v-else-if="field.type==='boolean'" :id="formId+'-'+field.key" :value="valueText(field)" :data-preset-field="field.key" @change="updateField(field,$event)"><option value="">未确定</option><option value="true">已包含</option><option value="false">未包含，另按明确比例处理</option></select>
     <span v-else-if="field.type==='segments'" class="checks" role="group" :aria-labelledby="formId+'-'+field.key+'-label'"><label v-for="segment in ['DC','AC']" :key="segment" class="check"><input type="checkbox" :checked="segmentChecked(segment)" @change="updateSegment(segment,$event)">{{presetOptionLabels[segment]}}</label></span>
     <details v-else-if="field.type==='json'"><summary>查看和修改</summary><textarea :id="formId+'-'+field.key" :value="valueText(field)" :data-preset-field="field.key" rows="5" spellcheck="false" @input="updateField(field,$event)" /></details>
     <input v-else :id="formId+'-'+field.key" :aria-describedby="field.unit?formId+'-'+field.key+'-unit':undefined" :value="valueText(field)" :data-preset-field="field.key" :inputmode="field.type==='decimal'?'decimal':field.type==='count'?'numeric':'text'" @input="updateField(field,$event)"><span v-if="field.unit" class="unit" :id="formId+'-'+field.key+'-unit'">{{field.unit}}</span>
     </div>
     <p v-if="referenceSegment(field.key)&&unavailableReference(field.key)" :id="formId+'-'+field.key+'-warning'" :data-reference-warning="field.key" role="status">{{referencesLoading||referencesError?'原引用已保留，待读取有效工况后核对。':'原引用已失效或不适用，请重新选择线损工况；其他参数保持不变。'}}</p>
     <p v-else-if="referenceSegment(field.key)&&!referencesLoading&&!referencesError&&!referenceOptions(field.key).length" role="status">还没有已发布的线损参数，请先在“线损参数”里发布。</p>
    </div>
   </div><p v-if="referencesLoading" role="status">正在读取线损工况…</p><p v-if="referencesError" class="error" role="alert" data-reference-error>{{referencesError}} 原引用及手动输入已保留。</p><button v-if="category==='PV_FORMAL_DEFAULTS'" type="button" :disabled="referencesLoading" @click="loadReferences">重新读取线损工况</button><p v-if="editor.parameters.tiltStrategy==='RESOURCE_REFERENCE'">项目填写了倾角时用项目的，否则用当地的参考倾角。</p></fieldset>
   <fieldset :disabled="busy"><SourceNotes v-model="sourceText" :disabled="busy" data-preset-sources/></fieldset>
   <dl v-if="current?.draft||current?.current" class="identity"><div><dt>修订</dt><dd>{{current?.revision}}</dd></div><div><dt>发布记录</dt><dd>{{(current?.draft??current?.current)?.releaseId}}</dd></div><div><dt>内容校验码</dt><dd>{{(current?.draft??current?.current)?.contentSha256}}</dd></div></dl>
   <template v-if="category==='PV_FORMAL_DEFAULTS'">
    <label v-if="editor.projectTypes.includes('RESIDENTIAL')">户用电压等级<select v-model="householdVoltageV" aria-label="户用电压等级" :disabled="saving" @change="householdVoltageEdited=true"><option value="110">110V</option><option value="220">220V</option><option value="380">380V</option></select></label>
    <p v-if="economicReading" role="status">正在读取运营与财务默认参数…</p>
    <p v-if="economicError" role="alert" class="error">{{economicError}} 手动输入已保留。</p>
    <button v-if="economicError" type="button" data-economic-retry :disabled="saving" @click="reloadEconomics">重试读取参数（保留输入）</button>
    <ModelEconomicDefaultsEditor :key="editor.presetKey" model="PV" :country-code="country" embedded preserve-input v-model="economicDraft" :project-types="editor.projectTypes" :disabled="busy"
     @type-change="economicType=$event" @field-edit="touchEconomic"/>
   </template>
   <div class="actions"><button class="primary" type="submit" :disabled="saving" data-preset-save>{{category==='PV_FORMAL_DEFAULTS'?'保存全部参数':'保存草稿'}}</button><button type="button" :disabled="!mayPublish" data-preset-publish @click="publish">发布</button><button type="button" :disabled="saving||dirty||current?.status!=='PUBLISHED'" data-preset-stop @click="confirmStop=true">停用</button></div>
   <section v-if="confirmStop" class="confirmation" role="group" aria-label="确认停用"><p>停用后，新的测算不再使用。已保存的项目不变。</p><button type="button" :disabled="busy" data-preset-stop-confirm @click="stop">确认停用</button><button type="button" :disabled="busy" data-preset-stop-cancel @click="confirmStop=false">取消</button></section>
  </form>
  </template>
 </section>
</template>

<style scoped>
.preset-panel{color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);padding:1rem;margin-block:1rem;box-shadow:var(--yhc-shadow-card);font-family:var(--yhc-font-ui)}
h2{font-size:1.25rem;margin:.25rem 0}.preset-panel p{line-height:1.6}.filters,.actions,.checks{display:flex;align-items:end;flex-wrap:wrap;gap:.75rem;margin-block:1rem}.actions{align-items:center}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.fields>.wide{grid-column:1/-1}
label,.field{display:grid;gap:.4rem;min-width:0;align-content:start}.check{display:inline-flex;align-items:center;margin-right:.75rem}.check input{min-height:auto;width:auto}fieldset{min-width:0;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);padding:1rem;margin-block:1rem}legend{padding-inline:.4rem;font-weight:600}
.control{display:flex;align-items:center;gap:.5rem;min-width:0}.unit{white-space:nowrap;color:var(--yhc-text-muted)}
input,select,textarea,button{font:inherit;color:inherit;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);padding:.5rem .75rem;box-sizing:border-box;min-height:var(--yhc-control-height)}input,select,textarea{width:100%;min-width:0}textarea{resize:vertical;line-height:1.5;font-family:var(--yhc-font-mono)}button{cursor:pointer;color:var(--yhc-blue-action)}button.primary{background:var(--yhc-blue-action);color:var(--yhc-on-primary,#fff)}button:disabled{opacity:.55;cursor:not-allowed}button:not(:disabled):hover{box-shadow:var(--yhc-shadow-card)}:is(input,select,textarea,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}.error{color:var(--yhc-danger)}.confirmation{padding:1rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}.confirmation button{margin-right:.75rem}
.identity{display:grid;gap:.5rem}.identity div{display:grid;grid-template-columns:5rem minmax(0,1fr);gap:.5rem}.identity dd{margin:0;overflow-wrap:anywhere}.identity dt{color:var(--yhc-text-muted)}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse}th,td{padding:.75rem;text-align:left;border-bottom:1px solid var(--yhc-line);overflow-wrap:anywhere}th{background:var(--yhc-paper)}@media(max-width:48rem){.fields{grid-template-columns:1fr}.filters>*{width:100%}}
</style>
