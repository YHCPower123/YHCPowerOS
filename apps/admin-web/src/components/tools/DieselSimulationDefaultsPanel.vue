<script setup lang="ts">
import ModelEconomicDefaultsEditor from './ModelEconomicDefaultsEditor.vue';
import PageCards from '../PageCards.vue';
import {usePageParts} from '../../lib/pageParts';
const {part,parts,openPart}=usePageParts([
 {key:'strategy',title:'运行策略',icon:'diesel',text:'默认按应急备用还是削峰运行'},
 {key:'equipment',title:'机组参数',icon:'product',text:'每个柴油机组的负荷范围和油耗'},
 {key:'scenes',title:'场景参数',icon:'scene',text:'每个场景的停电假设、关键负荷和削峰上限'},
 {key:'finance',title:'运营与财务参数',icon:'finance',text:'售电价、油价、运维支出、贷款和税收'},
]);
const economic=ref<unknown>(undefined);
function editEconomic(value:unknown){economic.value=value;dirty.value=true;message.value='';}
import {onBeforeUnmount,onMounted,reactive,ref,watch} from 'vue';
import {acceptanceProfile,acceptanceSession} from '../../lib/acceptanceSession';
import {fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type SimulationPreviewDefaults} from '../../api/systemSettings';
import {productApi,type SceneFullReference,type ProductRecord} from '../../api/products';
const current=ref<SimulationPreviewDefaults|null>(null),busy=ref(false),error=ref(''),message=ref(''),dirty=ref(false),confirmReload=ref(false);
const scenes=ref<SceneFullReference[]>([]),products=ref<ProductRecord[]>([]),sceneId=ref(''),productId=ref(''),strategy=ref('EMERGENCY_BACKUP');
const sceneInputs=reactive<Record<string,Record<string,string>>>({}),equipmentInputs=reactive<Record<string,Record<string,string>>>({});
const sceneFields=[['noOutageAssumption','无停电模拟假设'],['criticalLoadRatio','关键负荷比例（0–1）'],['peakShavingLimitKw','削峰进口上限（kW）'],['initialOnlineUnits','初始在线台数'],['source','场景参数来源']] as const;
const equipmentFields=[['ratedPowerKw','模拟额定功率 kW（非厂家PRP）'],['configurationVersion','对应产品'],['minStableLoadRatio','最低稳定负荷比例（0–1）'],['maxOutputRatio','最大输出比例（0–1）'],['capacityDerateFactor','容量降额系数（0–1）'],['availabilityFactor','可用率（0–1）'],['reserveRatio','备用比例（0–1）'],['fuelSlopeLPerKwh','油耗斜率（L/kWh）'],['fuelInterceptLPerHourPerOnlineUnit','单台在线固定油耗（L/台·h）'],['startupFuelLPerStart','启动耗油（L/次）'],['source','设备参数来源']] as const;
let alive=true,epoch=0;
function selectScene(){if(sceneId.value&&!sceneInputs[sceneId.value])sceneInputs[sceneId.value]=Object.fromEntries(sceneFields.map(([k])=>[k,'']));}
function selectProduct(){if(productId.value&&!equipmentInputs[productId.value])equipmentInputs[productId.value]=Object.fromEntries(equipmentFields.map(([k])=>[k,k==='configurationVersion'?products.value.find(p=>p.productId===productId.value)?.configurationVersion??'':'']));}
function rebindProductVersion(){const p=products.value.find(p=>p.productId===productId.value),values=equipmentInputs[productId.value];if(p&&values){values.configurationVersion=p.configurationVersion;dirty.value=true;message.value='已换成当前产品，保存后生效。';}}
function load(row:SimulationPreviewDefaults){current.value=row;strategy.value=String(row.defaults.strategy??'EMERGENCY_BACKUP');
 economic.value=row.defaults.economicProfiles;
 for(const map of [sceneInputs,equipmentInputs])for(const key of Object.keys(map))delete map[key];
 for(const [name,map,fields] of [['sceneProfiles',sceneInputs,sceneFields],['equipmentProfiles',equipmentInputs,equipmentFields]] as const)
  for(const [id,p] of Object.entries((row.defaults[name]??{}) as Record<string,Record<string,unknown>>))map[id]=Object.fromEntries(fields.map(([k])=>[k,String(p[k]??'')]));
 selectScene();selectProduct();dirty.value=false;confirmReload.value=false;
}
async function references(){
 const api=productApi('CN'),sceneRows:SceneFullReference[]=[],productRows:ProductRecord[]=[];
 await Promise.all([(async()=>{let offset=0,total=-1;while(true){const page=await api.sceneReferences({modelCode:'DIESEL',limit:200,offset});if(!Array.isArray(page.items)||!Number.isSafeInteger(page.total)||page.total<0||total>=0&&total!==page.total||!page.items.length&&offset<page.total)throw Error('场景列表已变化，请重新读取。');total=page.total;sceneRows.push(...page.items.filter(p=>p.modelCode==='DIESEL'));offset+=page.items.length;if(offset>=total)break;}})(),
 (async()=>{let offset=0,total=-1;while(true){const page=await api.list({category:'DIESEL',status:'PUBLISHED',limit:200,offset});if(!Array.isArray(page.items)||!Number.isSafeInteger(page.total)||page.total<0||total>=0&&total!==page.total||!page.items.length&&offset<page.total)throw Error('产品列表已变化，请重新读取。');total=page.total;productRows.push(...page.items.filter(p=>p.draft.category==='DIESEL'&&p.status==='PUBLISHED'));offset+=page.items.length;if(offset>=total)break;}})()]);
 return {sceneRows,productRows};
}
async function reload(force=false){if(busy.value)return;if(dirty.value&&!force){confirmReload.value=true;return;}const ticket=++epoch;busy.value=true;error.value='';message.value='';
 try{const [row,items]=await Promise.all([fetchSimulationPreviewDefaults('DIESEL'),references()]);if(!alive||ticket!==epoch)return;scenes.value=items.sceneRows;products.value=items.productRows;load(row);}catch(e){if(alive&&ticket===epoch)error.value=e instanceof Error?e.message:'读取失败。';}finally{if(alive&&ticket===epoch)busy.value=false;}}
async function save(){if(!current.value||busy.value)return;const ticket=epoch;busy.value=true;error.value='';message.value='';
 try{const defaults={...current.value.defaults,strategy:strategy.value,fuelSupplyMode:'CONTINUOUS',
   sceneProfiles:Object.fromEntries(Object.entries(sceneInputs).map(([id,p])=>[id,Object.fromEntries(sceneFields.map(([k])=>[k,!p[k]?.trim()?null:k==='initialOnlineUnits'?(/^\d+$/.test(p[k]!)?Number(p[k]):NaN):k==='noOutageAssumption'?(p[k]==='true'?true:p[k]==='false'?false:p[k]):p[k]]))])),
   equipmentProfiles:Object.fromEntries(Object.entries(equipmentInputs).map(([id,p])=>[id,Object.fromEntries(equipmentFields.map(([k])=>[k,p[k]?.trim()||null]))]))};
  if(economic.value!==undefined)(defaults as Record<string,unknown>).economicProfiles=economic.value;
  const row=await saveSimulationPreviewDefaults(current.value,defaults);if(alive&&ticket===epoch){load(row);message.value='柴油默认参数已保存；桌面更新默认参数后读取，保留手动输入。';}
 }catch(e){if(alive&&ticket===epoch)error.value=e instanceof Error?e.message:'保存失败。';}finally{if(alive&&ticket===epoch)busy.value=false;}}
watch(acceptanceSession,(v,p)=>{if(acceptanceProfile.value&&p&&v!==p){epoch++;current.value=null;busy.value=false;error.value='登录状态已变化，请重新登录并读取。';}});
// The parts are read and saved together. Leaving one takes back what was typed and not saved, so that another part never saves it unseen.
watch(part,()=>{if(current.value&&!busy.value)load(current.value);message.value='';error.value='';});
onMounted(()=>reload());onBeforeUnmount(()=>{alive=false;epoch++;});
</script>
<template>
 <div>
 <PageCards v-if="!part" :parts="parts" @open="openPart"/>
 <section v-show="part" class="diesel-defaults" data-diesel-default-panel :aria-busy="busy"><p>按燃油持续供应计算。没有把握的参数请留空，停电时间由用户填写。</p>
  <p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p><button type="button" :disabled="busy" @click="reload()">重新读取</button>
  <div v-if="confirmReload"><p>重新读取将放弃未保存修改。</p><button @click="reload(true)">放弃修改并读取</button><button @click="confirmReload=false">继续编辑</button></div>
  <form v-if="current" @submit.prevent="save" @input="dirty=true" @change="dirty=true">
   <fieldset v-show="part==='strategy'" :disabled="busy"><label>默认策略<select v-model="strategy" aria-label="默认策略"><option value="EMERGENCY_BACKUP">应急备用</option><option value="PEAK_SHAVING">削峰运行</option></select></label></fieldset>
   <fieldset v-show="part==='equipment'" :disabled="busy"><label>柴油机组<select v-model="productId" aria-label="柴油机组" @change="selectProduct"><option value="">请选择产品</option><option v-for="p in products" :key="p.productId" :value="p.productId">{{p.draft.name}} · {{p.draft.model}}</option></select></label>
    <button v-if="productId&amp;&amp;equipmentInputs[productId]&amp;&amp;equipmentInputs[productId]!.configurationVersion!==products.find(p=>p.productId===productId)?.configurationVersion" type="button" data-rebind-diesel-product :disabled="busy" @click="rebindProductVersion">使用当前产品的参数</button><div v-if="productId&&equipmentInputs[productId]" class="fields"><label v-for="[k,label] in equipmentFields" :key="k">{{label}}<input v-model="equipmentInputs[productId]![k]" :aria-label="label" :readonly="k==='configurationVersion'"></label></div><p>只对所选产品生效。</p>
   </fieldset>
   <fieldset v-show="part==='scenes'" :disabled="busy"><p>默认按不停电计算，用户可以修改。</p><label>应用场景<select v-model="sceneId" aria-label="应用场景" @change="selectScene"><option value="">请选择场景</option><option v-for="s in scenes" :key="s.sceneId" :value="s.sceneId">{{s.name}}</option></select></label>
    <div v-if="sceneId&&sceneInputs[sceneId]" class="fields"><label v-for="[k,label] in sceneFields" :key="k">{{label}}<select v-if="k==='noOutageAssumption'" v-model="sceneInputs[sceneId]![k]" :aria-label="label"><option value="">未设置</option><option value="true">无停电（可编辑模拟假设）</option><option value="false">有停电，项目填写区间</option></select><input v-else v-model="sceneInputs[sceneId]![k]" :aria-label="label"></label></div>
   </fieldset>
   <div v-show="part==='finance'"><ModelEconomicDefaultsEditor model="DIESEL" embedded untitled :model-value="economic" :disabled="busy" @update:model-value="editEconomic"/>
   </div>
   <div class="save-bar"><button type="submit" class="primary" :disabled="busy">保存为默认设置</button></div>
  </form>
 </section>
 </div>
</template>
<style scoped>
.diesel-defaults{padding:1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface);color:var(--yhc-text)}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:1rem}fieldset{margin-block:1rem;padding:1rem;min-width:0;border:1px solid var(--yhc-line)}label{display:grid;gap:.4rem}input,select,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.6rem;min-width:0;box-sizing:border-box}button{cursor:pointer;min-height:44px}button:disabled{opacity:.55;cursor:default}p{line-height:1.6}[role=alert]{color:var(--yhc-danger)}:is(input,select,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
</style>
