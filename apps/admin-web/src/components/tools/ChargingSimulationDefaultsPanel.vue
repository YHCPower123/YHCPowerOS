<script setup lang="ts">
import ModelEconomicDefaultsEditor from './ModelEconomicDefaultsEditor.vue';
import PageCards from '../PageCards.vue';
import {usePageParts} from '../../lib/pageParts';
const {part,parts,openPart}=usePageParts([
 {key:'station',title:'站点与充电策略',icon:'charging',text:'默认的充电策略、功率上限和辅助负荷'},
 {key:'demand',title:'场景需求与时段',icon:'clock',text:'每个场景每天充多少次、什么时候可以充'},
 {key:'equipment',title:'设备能力',icon:'product',text:'超充、快充、慢充的效率和可用率'},
 {key:'finance',title:'运营与财务参数',icon:'finance',text:'电费、服务费、运维支出、贷款和税收'},
]);
const economic=ref<unknown>(undefined);
function editEconomic(value:unknown){economic.value=value;dirty.value=true;message.value='';}
import {onBeforeUnmount,onMounted,reactive,ref,watch} from 'vue';
import {acceptanceProfile,acceptanceSession} from '../../lib/acceptanceSession';
import {fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type SimulationPreviewDefaults} from '../../api/systemSettings';
import {productApi,type SceneFullReference} from '../../api/products';
const current=ref<SimulationPreviewDefaults|null>(null),busy=ref(false),error=ref(''),message=ref(''),dirty=ref(false),confirmReload=ref(false);
const scenes=ref<SceneFullReference[]>([]),sceneId=ref('');
const inputs=reactive<Record<string,string>>({}),sceneInputs=reactive<Record<string,Record<string,string>>>({}),equipment=reactive<Record<string,Record<string,string>>>({});
const kinds=[['SUPER','超充'],['FAST','快充'],['SLOW','慢充']] as const;
const sceneFields=[['averageDailySessionsPerPile','日均单桩充电次数','次/日/桩'],['averageRequestedEnergyKwhPerSession','单车平均充电量','kWh/车'],['weekdayDemandWeights','工作日需求权重','24值，和为1'],['weekendDemandWeights','周末需求权重','24值，和为1'],['weekdayAvailability','工作日可充电系数','24值，0–1'],['weekendAvailability','周末可充电系数','24值，0–1'],['source','场景参数来源','']] as const;
const equipmentFields=[['equivalentEfficiency','等效充电效率'],['effectivePowerRatio','有效功率比例'],['availability','设备可用率'],['source','设备参数来源']] as const;
const allSceneFields=[['areaPerEquipmentM2','单台场站面积假设','平方米/台，按功率单元台数计算'],['kind','默认设备类型','SUPER / FAST / SLOW'],['count','默认功率单元台数','台，共享枪口不重复计数'],['ratedPowerKw','单台总功率假设','kW，优先采用产品库实际值'],['powerSide','功率侧别','GRID / BATTERY'],...sceneFields] as const;
let alive=true,epoch=0;
function load(row:SimulationPreviewDefaults){
 economic.value=row.defaults.economicProfiles;
 current.value=row;for(const key of Object.keys(inputs))delete inputs[key];for(const key of Object.keys(sceneInputs))delete sceneInputs[key];
 for(const key of ['importLimitKw','auxiliaryPowerKw','connectionSource'])inputs[key]=String(row.defaults[key]??'');
 inputs.strategy=String(row.defaults.strategy??'IMMEDIATE');inputs.auxiliaryEnabled=row.defaults.auxiliaryEnabled===true?'true':'false';
 const profiles=(row.defaults.sceneProfiles??{}) as Record<string,Record<string,unknown>>;
 for(const [key,profile] of Object.entries(profiles))sceneInputs[key]=Object.fromEntries(allSceneFields.map(([field])=>[field,Array.isArray(profile[field])?(profile[field] as string[]).join(', '):String(profile[field]??'')]));
 const groups=(row.defaults.equipmentProfiles??{}) as Record<string,Record<string,unknown>>;
 for(const [key] of kinds)equipment[key]=Object.fromEntries(equipmentFields.map(([field])=>[field,String(groups[key]?.[field]??'')]));
 selectScene();dirty.value=false;confirmReload.value=false;
}
function selectScene(){if(sceneId.value&&!sceneInputs[sceneId.value])sceneInputs[sceneId.value]=Object.fromEntries(allSceneFields.map(([field])=>[field,'']));}
async function readScenes(){
 const rows:SceneFullReference[]=[];let offset=0,total=-1;
 while(true){const page=await productApi('CN').sceneReferences({modelCode:'CHARGING',limit:200,offset});
  if(!Array.isArray(page.items)||!Number.isSafeInteger(page.total)||page.total<0||total>=0&&total!==page.total||!page.items.length&&offset<page.total)throw Error('场景列表已变化，请重新读取。');
  total=page.total;rows.push(...page.items.filter(r=>r.modelCode==='CHARGING'));offset+=page.items.length;if(offset>=total)break;
 }return rows;
}
async function reload(force=false){
 if(busy.value)return;if(dirty.value&&!force){confirmReload.value=true;return;}
 const ticket=++epoch;busy.value=true;error.value='';message.value='';
 try{const [row,items]=await Promise.all([fetchSimulationPreviewDefaults('CHARGING'),readScenes()]);if(!alive||ticket!==epoch)return;scenes.value=items;load(row);}
 catch(reason){if(alive&&ticket===epoch)error.value=reason instanceof Error?reason.message:'读取失败。';}
 finally{if(alive&&ticket===epoch)busy.value=false;}
}
async function save(){
 if(!current.value||busy.value)return;const ticket=epoch;busy.value=true;error.value='';message.value='';
 try{
  const defaults:Record<string,unknown>={...current.value.defaults,strategy:inputs.strategy,auxiliaryEnabled:inputs.auxiliaryEnabled==='true'};
  for(const key of ['importLimitKw','auxiliaryPowerKw','connectionSource'])defaults[key]=inputs[key]||null;
  defaults.sceneProfiles=Object.fromEntries(Object.entries(sceneInputs).map(([id,p])=>[id,{...((current.value!.defaults.sceneProfiles as Record<string,Record<string,unknown>>|undefined)?.[id]??{}),...Object.fromEntries(allSceneFields.map(([field])=>[field,!p[field]?.trim()?null:field.startsWith('weekday')||field.startsWith('weekend')?p[field]!.trim().split(/[，,;；\s]+/):field==='count'?Number(p[field]):p[field]]))}]));
  defaults.equipmentProfiles=Object.fromEntries(kinds.map(([key])=>[key,Object.fromEntries(equipmentFields.map(([field])=>[field,equipment[key]?.[field]||null]))]));
  if(economic.value!==undefined)(defaults as Record<string,unknown>).economicProfiles=economic.value;
  const row=await saveSimulationPreviewDefaults(current.value,defaults);
  if(alive&&ticket===epoch){load(row);message.value='充电默认参数已保存；桌面更新默认参数后读取，保留手动输入。';}
 }catch(reason){if(alive&&ticket===epoch)error.value=reason instanceof Error?reason.message:'保存失败。';}
 finally{if(alive&&ticket===epoch)busy.value=false;}
}
watch(acceptanceSession,(value,previous)=>{if(acceptanceProfile.value&&previous&&value!==previous){epoch++;current.value=null;busy.value=false;error.value='登录状态已变化，请重新登录并读取。';}});
// The parts are read and saved together. Leaving one takes back what was typed and not saved, so that another part never saves it unseen.
watch(part,()=>{if(current.value&&!busy.value)load(current.value);message.value='';error.value='';});
onMounted(()=>reload());onBeforeUnmount(()=>{alive=false;epoch++;});
</script>
<template>
 <div>
 <PageCards v-if="!part" :parts="parts" @open="openPart"/>
 <section v-show="part" class="charging-defaults" data-charging-default-panel :aria-busy="busy">
  
  <p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p><p v-if="busy" role="status">正在处理…</p>
  <button type="button" data-charging-reload :disabled="busy" @click="reload()">重新读取</button>
  <div v-if="confirmReload" role="group" aria-label="确认放弃未保存修改"><p>重新读取将放弃当前未保存修改。</p><button @click="reload(true)">放弃修改并读取</button><button @click="confirmReload=false">继续编辑</button></div>
  <form v-if="current" @submit.prevent="save" @input="dirty=true" @change="dirty=true">
   <fieldset v-show="part==='station'" :disabled="busy"><div class="fields">
    <label>默认策略<select v-model="inputs.strategy" aria-label="默认策略"><option value="IMMEDIATE">即时充电</option><option value="LOW_PRICE_FIRST">低价优先</option><option value="PEAK_SHAVING">削峰充电</option></select></label>
    <label>进口有功功率上限<span class="unit"><input v-model="inputs.importLimitKw" aria-label="进口有功功率上限" inputmode="decimal"><span>kW</span></span></label>
    <label>辅助负荷<select v-model="inputs.auxiliaryEnabled"><option value="false">关闭</option><option value="true">启用</option></select></label>
    <label>辅助负荷功率<span class="unit"><input v-model="inputs.auxiliaryPowerKw" inputmode="decimal"><span>kW</span></span></label>
    <label>接入参数来源<input v-model="inputs.connectionSource" maxlength="1000"></label>
   </div></fieldset>
   <fieldset v-show="part==='demand'" :disabled="busy">
    <label>应用场景<select v-model="sceneId" aria-label="应用场景" @change="selectScene"><option value="">请选择场景</option><option v-for="s in scenes" :key="s.sceneId" :value="s.sceneId">{{s.name}}</option></select></label>
    <div v-if="sceneId&&sceneInputs[sceneId]" class="fields"><label v-for="[key,label,unit] in allSceneFields" :key="key">{{label}}<textarea v-if="key.startsWith('weekday')||key.startsWith('weekend')" v-model="sceneInputs[sceneId]![key]" :aria-label="label" rows="3"/><select v-else-if="key==='kind'" v-model="sceneInputs[sceneId]![key]" :aria-label="label"><option value="">未设置</option><option v-for="[value,name] in kinds" :key="value" :value="value">{{name}}</option></select><select v-else-if="key==='powerSide'" v-model="sceneInputs[sceneId]![key]" :aria-label="label"><option value="">未设置</option><option value="GRID">电网侧输入</option><option value="BATTERY">电池侧输出</option></select><input v-else v-model="sceneInputs[sceneId]![key]" :aria-label="label"><small>{{unit}}</small></label></div>
    <p>依次填写 0 至 23 时的 24 个数，用逗号隔开。权重合计为 1，可充电系数在 0 到 1 之间。</p>
   </fieldset>
   <fieldset v-for="[kind,label] in kinds" v-show="part==='equipment'" :key="kind" :disabled="busy"><legend>{{label}}</legend><div class="fields"><label v-for="[key,name] in equipmentFields" :key="key">{{name}}<input v-model="equipment[kind]![key]" :aria-label="label+name"><small v-if="key!=='source'">填写 0 到 1 之间的小数</small></label></div></fieldset>
   <div v-show="part==='finance'"><ModelEconomicDefaultsEditor model="CHARGING" embedded untitled :model-value="economic" :disabled="busy" @update:model-value="editEconomic"/>
   </div>
   <div class="save-bar"><button type="submit" class="primary" :disabled="busy">保存为默认设置</button></div>
  </form>
 </section>
 </div>
</template>
<style scoped>
.charging-defaults{padding:1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface);color:var(--yhc-text)}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:1rem}fieldset{margin-block:1rem;padding:1rem;min-width:0;border:1px solid var(--yhc-line)}label{display:grid;gap:.4rem}.unit{display:flex;align-items:center;gap:.5rem}.unit input{flex:1;width:0}input,select,textarea,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.6rem;min-width:0;box-sizing:border-box}button{cursor:pointer;min-height:44px}button:disabled{opacity:.55;cursor:default}p{line-height:1.6}[role=alert]{color:var(--yhc-danger)}:is(input,select,textarea,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
</style>
