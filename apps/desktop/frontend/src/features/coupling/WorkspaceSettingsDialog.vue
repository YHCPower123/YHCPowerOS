<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref,useId,watch} from 'vue';
import {copyFormal,presetProjectTypes} from '../../application/simulationPresets';
import {couplingModelLabels,couplingImportPower,estimateGridCapacity} from '../../application/couplingProjection';
import {adoptCapacityRule,changeProjectType,gridCapacityWording,ruleSafetyRatio,stationLineText,type ProjectCapacityRule} from '../../application/gridCapacity';
import {Exact} from '../../application/economicDecimal';
import type {CouplingCommon,ModelCode} from '../../application/couplingTypes';
import type {WeatherRegion} from '../../application/weatherResourceWorkflow';
import type {CurrentLoadPolicy} from '../../application/loadPolicy';
import type {CouplingLoadSchedules} from '../../application/couplingCatalog';
import {resolveProjectAiRegion,type ProjectAiSeed} from '../../application/projectAi';
const props=withDefaults(defineProps<{open:boolean;common:CouplingCommon;models:readonly ModelCode[];countries:readonly {code:string;label:string}[];regions:readonly WeatherRegion[];mode?:'PROJECT'|'MODELS'|'METER';factoryScope?:boolean|undefined;meterOrdinal?:number|undefined;sharedProject?:boolean|undefined;locationLocked?:boolean;readRegions?:((country:string,month:string)=>Promise<WeatherRegion[]>)|undefined;projectMode?:boolean;busy?:boolean;saveError?:string;projectAddress?:string;createdAt?:string|undefined;energyLocked?:boolean;billAnnualEnergy?:string|null;simulatedBillAnnualEnergy?:string|null;hideRemove?:boolean;loadPolicy?:CurrentLoadPolicy|null|undefined;loadSchedules?:((country:string,year:number)=>Promise<CouplingLoadSchedules>)|undefined;singleModel?:ModelCode|undefined;assistantSeed?:ProjectAiSeed|null;currentRule?:ProjectCapacityRule|null;freshRule?:boolean;installedKw?:string|null}>(),{mode:'PROJECT'});
const emit=defineEmits<{cancel:[];remove:[];refresh:[];confirm:[value:{common:CouplingCommon;models:ModelCode[];projectAddress?:string;loadPolicy?:CurrentLoadPolicy}]}>();
const address=ref(''),annualUnit=ref<'KWH'|'WAN_KWH'>('WAN_KWH'),openedAt=new Date().toISOString();
watch(()=>props.open,open=>{
 if(!open)return;
},{immediate:true});
const moreModelsOpen=ref(false),moreDieselSelected=ref(false),morePanel=ref<HTMLElement>(),moreTrigger=ref<HTMLElement>();
const moreTitleId=useId(),moreDialogId=useId();
const customModelLabels=['冷热源','压缩空气','照明节能','生物质发电'] as const;
const removeConfirmationOpen=ref(false),removePanel=ref<HTMLElement>(),removeTrigger=ref<HTMLButtonElement>(),removeCancel=ref<HTMLButtonElement>();
const removeTitleId=useId(),removeDescriptionId=useId();
watch(()=>props.open,()=>{moreModelsOpen.value=false;removeConfirmationOpen.value=false;});
const draft=ref(copyFormal(props.common)),selected=ref<ModelCode[]>([]),safetyPercent=ref('90'),error=ref(''),panel=ref<HTMLElement>();const titleId=useId();let returnFocus:HTMLElement|null=null;
watch(()=>props.open,async open=>{if(open){address.value=props.projectAddress??'';annualUnit.value='WAN_KWH';draft.value=props.mode==='MODELS'?copyFormal(props.common):{transformerSafetyRatio:ruleSafetyRatio(props.common),basicChargeMethod:'CAPACITY',contractDemandKw:null,...copyFormal(props.common)};showSafetyRatio();selected.value=props.singleModel?[props.singleModel]:[...props.models];error.value='';returnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();panel.value?.focus();}else returnFocus?.focus();},{immediate:true});
function showSafetyRatio(){try{safetyPercent.value=Exact.of(draft.value.transformerSafetyRatio??ruleSafetyRatio(draft.value)).mul('100').text();}catch{safetyPercent.value='';}}
function adoptRule(rule:ProjectCapacityRule){draft.value=adoptCapacityRule(draft.value,copyFormal(rule));showSafetyRatio();}
function selectProjectType(event:Event){draft.value=changeProjectType(draft.value,(event.target as HTMLSelectElement).value as CouplingCommon['projectType']);showSafetyRatio();}
// A project without energy data starts with the published rule. Any other project keeps its own until the user asks.
watch(()=>[props.open,props.freshRule,props.currentRule] as const,([open,fresh,rule])=>{
 if(open&&fresh&&rule&&props.mode!=='MODELS'&&!draft.value.capacityRule)adoptRule(rule);
},{immediate:true});
const ruleOffer=computed(()=>props.mode==='PROJECT'&&!props.freshRule&&props.currentRule&&props.currentRule.revision>(props.common.capacityRule?.revision??0)?props.currentRule:null);
const ruleAdopted=computed(()=>!!ruleOffer.value&&draft.value.capacityRule?.revision===ruleOffer.value.revision);
const seedLocation = ref('');
watch(()=>props.open,open=>{
 seedLocation.value='';
 const seed=props.assistantSeed;
 if(!open||!seed||props.mode!=='PROJECT'||props.models.length)return;
 if(seed.name)draft.value.projectName=seed.name;
 if(seed.businessMonth)draft.value.businessMonth=seed.businessMonth;
 if(seed.transformerKva)draft.value.transformerCapacityKva=seed.transformerKva;
 if(seed.meteringPoint&&!draft.value.meteringPoint)draft.value.meteringPoint=seed.meteringPoint;
 if(seed.annualKwh&&!props.energyLocked){draft.value.energyInputMode='ANNUAL_ENERGY';draft.value.annualEnergyKwh=seed.annualKwh;}
 else if(seed.monthlyKwh&&!props.energyLocked){draft.value.energyInputMode='MONTHLY_ENERGY';draft.value.monthlyReferenceEnergyKwh=seed.monthlyKwh;}
 if(seed.models)selected.value=[...seed.models];
 seedLocation.value=seed.locationText??'';
},{immediate:true});
watch([seedLocation,()=>props.regions],([location,regions])=>{
 if(!location||!regions.length||!props.open)return;
 seedLocation.value='';
 const region=resolveProjectAiRegion(location,regions);
 if(!draft.value.provinceObjectId&&region)Object.assign(draft.value,region);
},{immediate:true});
const schedules=ref<CouplingLoadSchedules['items']>([]),scheduleKey=ref(''),schedulesBusy=ref(false),scheduleError=ref('');let scheduleEpoch=0;
watch(()=>[props.open,props.mode,draft.value.countryCode,draft.value.businessMonth.slice(0,4)] as const,async([open,mode,country,year])=>{
 const ticket=++scheduleEpoch;schedules.value=[];scheduleKey.value='';scheduleError.value='';schedulesBusy.value=false;
 if(!open||mode==='MODELS')return;
 const projectPolicy=props.loadPolicy?.countryCode===country?props.loadPolicy:null;
 if(projectPolicy){schedules.value=[{key:'CURRENT',name:'当前项目排班',current:copyFormal(projectPolicy)}];scheduleKey.value='CURRENT';}
 if(!props.loadSchedules)return;
 schedulesBusy.value=true;
 try{
  const result=await props.loadSchedules(country,Number(year));if(ticket!==scheduleEpoch)return;
  const current=projectPolicy?[{key:'CURRENT',name:result.items.find(row=>row.current.policySnapshot?.policyId===projectPolicy.policySnapshot?.policyId)?.name??'当前项目排班',current:copyFormal(projectPolicy)}]:[];
  schedules.value=[...current,...copyFormal(result.items)];scheduleKey.value=projectPolicy?'CURRENT':result.defaultKey??'';
 }catch{if(ticket===scheduleEpoch)scheduleError.value='排班配置暂时无法读取';}
 finally{if(ticket===scheduleEpoch)schedulesBusy.value=false;}
},{immediate:true});
onBeforeUnmount(()=>{scheduleEpoch++;returnFocus?.focus();});
function cancel(){if(props.busy||moreModelsOpen.value||removeConfirmationOpen.value)return;emit('cancel');returnFocus?.focus();}
function keydown(e:KeyboardEvent){
 if(moreModelsOpen.value||removeConfirmationOpen.value)return;
 if(e.key==='Escape'){e.preventDefault();cancel();return;}if(e.key!=='Tab')return;
 trapFocus(panel.value,e);
}
function trapFocus(target:HTMLElement|undefined,e:KeyboardEvent){
 const nodes=Array.from(target?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')??[]),first=nodes[0],last=nodes[nodes.length-1];
 if(e.shiftKey&&(document.activeElement===first||document.activeElement===target)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
}
const modelChoices=computed<ModelCode[]>(()=>props.singleModel?(props.singleModel==='DIESEL'?[]:[props.singleModel]):(Object.keys(couplingModelLabels) as ModelCode[]).filter(model=>model!=='DIESEL'));
async function openMoreModels(){if(props.busy)return;moreDieselSelected.value=selected.value.includes('DIESEL');moreModelsOpen.value=true;await nextTick();morePanel.value?.focus();}
async function closeMoreModels(apply=false){
 if(props.busy)return;
 if(apply&&!props.singleModel&&moreDieselSelected.value!==selected.value.includes('DIESEL'))selected.value=moreDieselSelected.value?[...selected.value,'DIESEL']:selected.value.filter(model=>model!=='DIESEL');
 moreModelsOpen.value=false;await nextTick();moreTrigger.value?.focus();
}
function moreKeydown(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();void closeMoreModels();}else if(e.key==='Tab')trapFocus(morePanel.value,e);}
async function openRemoveConfirmation(){
 if(props.busy)return;
 removeConfirmationOpen.value=true;
 await nextTick();
 removeCancel.value?.focus();
}
async function closeRemoveConfirmation(confirmed=false){
 if(!removeConfirmationOpen.value||(confirmed&&props.busy))return;
 removeConfirmationOpen.value=false;
 if(confirmed){emit('remove');return;}
 await nextTick();
 removeTrigger.value?.focus();
}
function removeKeydown(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();void closeRemoveConfirmation();}
 else if(event.key==='Tab')trapFocus(removePanel.value,event);
}
const regionRows=ref<readonly WeatherRegion[]>([]),regionError=ref(''),regionLoading=ref(false),regionRetry=ref(0);
watch(()=>[props.open,props.mode,draft.value.countryCode,draft.value.businessMonth,regionRetry.value] as const,
 async([open,mode,country,month],_previous,onCleanup)=>{
  let current=true;onCleanup(()=>{current=false;});
  regionRows.value=[];regionError.value='';regionLoading.value=false;
  if(!open||mode!=='PROJECT'||!props.readRegions||props.locationLocked)return;
  regionLoading.value=true;
  try{const rows=await props.readRegions(country,month);if(current)regionRows.value=rows;}
  catch{if(current)regionError.value='地区读取失败，请重试。';}
  finally{if(current)regionLoading.value=false;}
 },{immediate:true});
const locationRegions=computed(()=>props.readRegions&&!props.locationLocked?regionRows.value:props.regions);
const provinces=computed(()=>locationRegions.value.filter(r=>r.level==='PROVINCE'));
const cities=computed(()=>locationRegions.value.filter(r=>r.level==='CITY'&&r.parentRegionObjectId===draft.value.provinceObjectId));
const counties=computed(()=>locationRegions.value.filter(r=>r.level==='COUNTY'&&r.parentRegionObjectId===draft.value.cityObjectId));
watch(safetyPercent,v=>{try{draft.value.transformerSafetyRatio=/^\d+(?:\.\d{1,4})?$/.test(v)?Exact.of(v).div('100').text():'';}catch{draft.value.transformerSafetyRatio='';}});
const createdLabel=computed(()=>{const value=props.createdAt??(props.projectMode?null:openedAt);if(!value||!Number.isFinite(Date.parse(value)))return '未记录';return new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value));});
const energyLabel=computed(()=>props.energyLocked?(props.simulatedBillAnnualEnergy==null?'年用电量':'模拟年用电量'):draft.value.energyInputMode==='ANNUAL_ENERGY'?'年用电量':/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.value.businessMonth)?Number(draft.value.businessMonth.slice(5))+'月用电量':'本月用电量');
function changeEnergyMode(event:Event){if(props.energyLocked)return;draft.value.energyInputMode=(event.target as HTMLSelectElement).value as CouplingCommon['energyInputMode'];if(draft.value.energyInputMode==='MONTHLY_ENERGY'&&draft.value.monthlyReferenceEnergyKwh===undefined)draft.value.monthlyReferenceEnergyKwh=draft.value.monthlyEnergyKwh[0]??null;}
function setEnergy(value:string|null){if(props.energyLocked)return;if(draft.value.energyInputMode==='ANNUAL_ENERGY')draft.value.annualEnergyKwh=value;else draft.value.monthlyReferenceEnergyKwh=value;}
const annualDisplay=computed({get(){const value=props.energyLocked?(props.billAnnualEnergy??props.simulatedBillAnnualEnergy??null):draft.value.energyInputMode==='ANNUAL_ENERGY'?draft.value.annualEnergyKwh:draft.value.monthlyReferenceEnergyKwh!==undefined?draft.value.monthlyReferenceEnergyKwh:draft.value.monthlyEnergyKwh[0]??null;if(value===null)return '';try{return annualUnit.value==='WAN_KWH'?Exact.of(value).div('10000').text():value;}catch{return value;}},set(value:string){if(!value.trim()){setEnergy(null);return;}try{setEnergy(/^\d+(?:\.\d{1,4})?$/.test(value)?Exact.of(value).mul(annualUnit.value==='WAN_KWH'?'10000':'1').text():value);}catch{setEnergy(value);}}});
const wording=computed(()=>gridCapacityWording(draft.value));
const gridEstimate=computed(()=>estimateGridCapacity(draft.value,props.billAnnualEnergy??props.simulatedBillAnnualEnergy,props.installedKw));
const transformerEstimate=computed(()=>draft.value.transformerCapacityKva?null:gridEstimate.value?.size??null);
const defaultExportLimit=computed(()=>couplingImportPower(draft.value.transformerCapacityKva||transformerEstimate.value,draft.value.transformerSafetyRatio));
function choose(model:ModelCode,event:Event){if(props.singleModel)return;selected.value=(event.target as HTMLInputElement).checked?[...selected.value,model]:selected.value.filter(m=>m!==model);}
function parentChanged(level:'COUNTRY'|'PROVINCE'|'CITY'){
 if(level==='COUNTRY')draft.value.provinceObjectId=null;
 if(level!=='CITY')draft.value.cityObjectId=null;draft.value.countyObjectId=null;
}
function confirm(){
 if(props.busy||moreModelsOpen.value||removeConfirmationOpen.value)return;
 const next=copyFormal(draft.value);
 if(props.mode==='MODELS'){emit('confirm',{common:next,models:[...selected.value]});return;}
 if(props.mode!=='METER'&&!next.projectName.trim()){error.value='请填写本次测算名称。';return;}
 const normalize=(value:string|null)=>{if(value===null||value.trim()==='')return null;if(!/^\d+(?:\.\d{1,4})?$/.test(value))throw Error();return value;};
 try{
  for(const key of ['annualEnergyKwh','transformerCapacityKva','gridImportLimitKw','gridExportLimitKw'] as const)next[key]=normalize(next[key]);
  const safety=Exact.of(next.transformerSafetyRatio??ruleSafetyRatio(next));if(safety.compare('0')<=0||safety.compare('1')>0)throw Error();
  next.transformerSafetyRatio=safety.text();
  if(next.transformerCapacityKva!==null||props.common.transformerCapacityKva!==null){
   next.gridImportLimitKw=couplingImportPower(next.transformerCapacityKva,next.transformerSafetyRatio);
  }
  next.contractDemandKw=normalize(next.contractDemandKw??null);
  if(!['CAPACITY','DEMAND'].includes(next.basicChargeMethod??''))throw Error();
  next.monthlyEnergyKwh=next.monthlyEnergyKwh.map(normalize);if(next.monthlyReferenceEnergyKwh!==undefined)next.monthlyReferenceEnergyKwh=normalize(next.monthlyReferenceEnergyKwh);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(next.businessMonth)||next.monthlyEnergyKwh.length!==12)throw Error();
 }catch{error.value='请核对用电量、容量和业务月份；数值使用非负数，最多4位小数。';return;}
 const schedule=schedules.value.find(row=>row.key===scheduleKey.value);
 emit('confirm',{common:next,models:[...selected.value],projectAddress:address.value.trim(),...(schedule&&schedule.key!=='CURRENT'?{loadPolicy:copyFormal(schedule.current)}:{})});
}
</script>
<template>
 <div v-if="open" class="dialog-veil">
  <section ref="panel" class="settings-dialog" role="dialog" aria-modal="true" :aria-labelledby="titleId" :inert="moreModelsOpen||removeConfirmationOpen||undefined" :aria-hidden="moreModelsOpen||removeConfirmationOpen?'true':undefined" tabindex="-1" @keydown="keydown">
   <header><h2 :id="titleId">{{mode==='MODELS'?'模拟内容选择':mode==='METER'?'新增计量点':'项目设置'}}</h2><button type="button" aria-label="关闭" @click="cancel">关闭</button></header>
   <p v-if="mode!=='METER'">{{projectMode?'项目设置保存后生效，后续修改自动保存。':'仅用于本次测算，地区、用电资料和分类由所选模型共用，不建立实际项目。'}}</p>
   <form @submit.prevent="confirm"><fieldset class="save-lock" :disabled="busy">
    <p v-if="mode==='PROJECT'&&sharedProject" class="shared-project-note">项目名称、地点和业务起点月份由各计量点共用。{{locationLocked?' 地点请在计量点1修改。':''}}</p>
    <div v-if="mode==='PROJECT'" class="fields" data-settings-grid>
     <label class="name-field">项目名称<input v-model="draft.projectName" data-project-name :disabled="sharedProject" maxlength="160"></label>
     <label class="country-field">国家/地区<select data-project-country :disabled="sharedProject" v-model="draft.countryCode" @change="parentChanged('COUNTRY')"><option v-for="c in countries" :key="c.code" :value="c.code">{{c.label}}</option></select></label>
     <label>省份<select v-model="draft.provinceObjectId" data-project-province :disabled="locationLocked||regionLoading" @change="parentChanged('PROVINCE')"><option :value="null">请选择省份</option><option v-for="r in provinces" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
     <label>城市<select v-model="draft.cityObjectId" data-project-city :disabled="locationLocked||regionLoading||!draft.provinceObjectId" @change="parentChanged('CITY')"><option :value="null">不选择城市</option><option v-for="r in cities" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
     <label>区县<select v-model="draft.countyObjectId" :disabled="locationLocked||regionLoading||!draft.cityObjectId"><option :value="null">不选择区县</option><option v-for="r in counties" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
     <label>详细地址<input v-model="address" data-project-address :disabled="locationLocked" maxlength="500" autocomplete="street-address"></label>
     <label>项目分类<select :value="draft.projectType" data-project-type @change="selectProjectType"><option v-for="[key,label] in presetProjectTypes" :key="key" :value="key">{{label}}</option></select></label>
     <label>业务起点月份<input v-model="draft.businessMonth" type="month" :disabled="sharedProject"></label>
     <label class="created-field">创建时间<input :value="createdLabel" data-created-at readonly></label>
    </div>
    <p v-if="regionLoading" role="status">正在读取地区…</p>
    <p v-if="regionError" role="alert">{{regionError}} <button type="button" @click="regionRetry++">重试</button></p>
    <fieldset><legend>采用模型</legend><p>选择顺序只排列模型切换按钮，不改变供电与用电关系。</p><div class="model-cards"><label v-for="model in modelChoices" :key="model" class="model-card" :class="{selected:selected.includes(model)}"><input class="model-check" type="checkbox" :disabled="!!singleModel" :checked="selected.includes(model)" :data-project-model="model" @change="choose(model,$event)"><span class="model-title">{{couplingModelLabels[model]}}</span><span class="model-order" :data-model-order="model" :aria-label="selected.includes(model)?'第'+(selected.indexOf(model)+1)+'项':'未选择'">{{selected.includes(model)?selected.indexOf(model)+1:''}}</span></label><button v-if="!singleModel||singleModel==='DIESEL'" ref="moreTrigger" type="button" class="model-card more-models-trigger" :class="{selected:selected.includes('DIESEL')}" data-more-models aria-haspopup="dialog" :aria-expanded="moreModelsOpen" :aria-controls="moreDialogId" :disabled="busy" @click="openMoreModels"><span class="model-title">更多模型</span><span v-if="selected.includes('DIESEL')" class="model-order" data-model-order="DIESEL" :aria-label="'柴油发电，第'+(selected.indexOf('DIESEL')+1)+'项'">{{selected.indexOf('DIESEL')+1}}</span></button></div></fieldset>
    <fieldset v-if="mode!=='MODELS'"><legend class="energy-heading"><span><span><strong v-if="factoryScope">全厂光储</strong><strong v-else-if="meterOrdinal">计量点{{meterOrdinal}}</strong> 用能起点</span><small v-if="energyLocked">用电量已采用电费单录入，后续请在电费单中修改。</small></span></legend><div class="fields">
     <label>用电量口径<select :value="energyLocked?'ANNUAL_ENERGY':draft.energyInputMode" data-energy-mode :disabled="energyLocked" @change="changeEnergyMode($event)"><option value="ANNUAL_ENERGY">年用电量</option><option value="MONTHLY_ENERGY">月用电量</option></select></label>
     <label class="annual-field"><span data-energy-label>{{energyLabel}}</span><span class="energy-entry"><input v-model="annualDisplay" data-annual-energy data-energy-value :readonly="energyLocked" inputmode="decimal"><select v-model="annualUnit" data-annual-unit :aria-label="energyLabel+'单位'"><option value="KWH">kWh</option><option value="WAN_KWH">万kWh</option></select></span></label>
     <label>{{wording.total}}（{{wording.unit}}）<small v-if="transformerEstimate!==null"> · 估算</small><input v-model="draft.transformerCapacityKva" data-transformer-capacity inputmode="decimal" :placeholder="transformerEstimate??(wording.name==='升压站'?'填写装机容量后推算':undefined)"><small v-if="gridEstimate?.line" data-station-voltage>接入电压 {{stationLineText(gridEstimate.line)}}</small></label>
     <label>{{wording.ratio}}（%）<input v-model="safetyPercent" data-transformer-safety inputmode="decimal"></label>
     <label>允许上网功率（kW）<input v-model="draft.gridExportLimitKw" data-export-power inputmode="decimal" :placeholder="defaultExportLimit===null?'等待'+wording.size:'默认 '+defaultExportLimit"><small>留空按{{wording.ratio}}计算，禁止上网填 0。</small></label>
     <label>生产排班<select v-model="scheduleKey" data-production-schedule :disabled="schedulesBusy||!schedules.length"><option v-if="!scheduleKey" value="" disabled>{{schedulesBusy?'加载中…':'暂无可用排班'}}</option><option v-for="row in schedules" :key="row.key" :value="row.key">{{row.name}}</option></select></label>
    </div><p v-if="scheduleError" role="status">{{scheduleError}}</p>
    <p v-if="ruleOffer" role="status" data-rule-offer>{{ruleAdopted?'已选用新的测算规则，保存后按新规则推算。':'测算规则有更新。本项目仍按原规则测算，已有结果不变。'}} <button v-if="!ruleAdopted" type="button" data-adopt-rule @click="adoptRule(ruleOffer)">采用新规则</button></p></fieldset>
    <p v-if="error||saveError" role="alert">{{error||saveError}}</p><footer><button v-if="projectMode&&mode==='PROJECT'" v-show="!hideRemove" ref="removeTrigger" type="button" class="remove-project" aria-haspopup="dialog" :disabled="busy" @click="openRemoveConfirmation">删除项目</button><button v-if="projectMode&&mode==='PROJECT'" type="button" :disabled="busy" @click="emit('refresh')">更新采用参数</button><button type="button" data-cancel :disabled="busy" @click="cancel">取消</button><button class="primary" type="submit" :disabled="busy">{{busy?'保存中…':mode==='METER'?'新增':projectMode?'保存':'采用本次设置'}}</button></footer>
   </fieldset></form>
  </section>
  <div v-if="removeConfirmationOpen" class="dialog-veil remove-confirmation-veil">
   <section ref="removePanel" class="settings-dialog remove-confirmation-dialog" role="alertdialog" aria-modal="true" :aria-labelledby="removeTitleId" :aria-describedby="removeDescriptionId" tabindex="-1" @keydown.stop="removeKeydown">
    <h2 :id="removeTitleId">删除项目</h2>
    <p :id="removeDescriptionId">确定从项目列表移除该项目？</p>
    <footer>
     <button ref="removeCancel" type="button" data-remove-cancel @click="closeRemoveConfirmation()">取消</button>
     <button type="button" class="confirm-remove" :disabled="busy" data-remove-confirm @click="closeRemoveConfirmation(true)">确认删除</button>
    </footer>
   </section>
  </div>
  <div v-if="moreModelsOpen" class="dialog-veil more-models-veil">
   <section :id="moreDialogId" ref="morePanel" class="settings-dialog more-models-dialog" role="dialog" aria-modal="true" :aria-labelledby="moreTitleId" tabindex="-1" data-more-models-dialog @keydown.stop="moreKeydown">
    <header><h2 :id="moreTitleId">更多模型</h2><button type="button" :disabled="busy" aria-label="关闭更多模型" @click="closeMoreModels()">关闭</button></header>
    <div class="model-cards additional-model-cards">
     <label class="model-card additional-model-card" :class="{selected:moreDieselSelected}"><input v-model="moreDieselSelected" class="model-check" type="checkbox" :disabled="busy||!!singleModel" data-project-model="DIESEL"><span class="model-title">柴油发电</span><span class="model-badge beta-badge">测试版</span></label>
     <button v-for="label in customModelLabels" :key="label" type="button" class="model-card additional-model-card custom-model" data-custom-model disabled><span class="model-title">{{label}}</span><span class="model-badge">定制</span></button>
    </div>
    <footer><button type="button" :disabled="busy" data-more-models-cancel @click="closeMoreModels()">取消</button><button type="button" class="primary" :disabled="busy" data-more-models-confirm @click="closeMoreModels(true)">确定</button></footer>
   </section>
  </div>
 </div>
</template>
<style scoped>
.dialog-veil{position:fixed;inset:0;z-index:1200;display:grid;place-items:center;background:rgb(9 31 49 / 35%);padding:1rem}.settings-dialog{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card,1rem);box-shadow:var(--yhc-shadow-card);padding:1.5rem;width:min(58rem,100%);max-height:90vh;overflow:auto;box-sizing:border-box}header,footer{display:flex;align-items:center;justify-content:space-between;gap:1rem}h2{margin:0}p{color:var(--yhc-text-muted);line-height:1.6}fieldset{border:1px solid var(--yhc-line);border-radius:.7rem;margin:1rem 0;padding:1rem;min-width:0}.fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem}label{display:grid;gap:.4rem}.name-field{grid-column:span 3}.created-field{grid-column:4;justify-self:stretch;width:100%}.created-field input{text-align:right;background:var(--yhc-surface-tint,#f4f8fb)}.annual-field{min-width:0}.energy-entry{display:flex;align-items:stretch;gap:0;border:1px solid var(--yhc-control-line,#cddce8);border-radius:var(--yhc-radius-control,.5rem);background:var(--yhc-surface,#fff);overflow:hidden}.energy-entry input{flex:1;width:0;border:0;border-radius:0;background:transparent}.energy-entry select{width:33.333333%;flex:0 0 33.333333%;padding-inline:0;border:0;border-left:1px solid var(--yhc-line,#e8f2fa);border-radius:0;background:transparent}.energy-entry:focus-within{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}.energy-entry :is(input,select){min-height:calc(2.75rem - 2px)}.energy-entry :is(input,select):focus-visible{outline:none}.model-cards{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:.75rem}.model-card{position:relative;display:flex;align-items:center;justify-content:center;gap:.5rem;min-height:4.5rem;padding:.75rem 2.1rem;border:1px solid var(--yhc-line,#cddce8);border-radius:.65rem;background:var(--yhc-surface,#fff);cursor:pointer}.model-card.selected{border-color:var(--yhc-blue-action,#176197);background:var(--yhc-surface-tint,#e8f2fa)}.model-check{position:absolute;opacity:0;width:1px;min-height:1px;padding:0}.model-card:has(input:focus-visible){outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}.model-title{display:block;width:100%;text-align:center;font-size:calc(1em + 2px);font-weight:700}.model-order{position:absolute;left:.55rem;top:50%;transform:translateY(-50%);display:grid;place-items:center;width:1.6rem;height:1.6rem;flex-shrink:0;border-radius:50%;color:var(--yhc-blue-action,#176197);font-weight:700}.selected .model-order{background:var(--yhc-blue-action,#176197);color:#fff}.check{display:inline-flex;align-items:center;gap:.4rem;margin:.5rem 1rem .5rem 0}.check input{width:auto}input,select,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line,#cddce8);border-radius:var(--yhc-radius-control,.5rem);padding:.6rem;min-height:2.75rem;min-width:0;box-sizing:border-box}button{cursor:pointer}button.primary{background:var(--yhc-blue-action,#176197);color:var(--yhc-on-primary,#fff)}footer{justify-content:flex-end;margin-top:1rem}[role=alert]{color:var(--yhc-danger)}:is(button,input,select):focus-visible{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}@media(max-width:52rem){.fields{grid-template-columns:repeat(2,minmax(0,1fr))}.name-field{grid-column:span 1}.created-field{grid-column:2}.model-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:40rem){.fields{grid-template-columns:1fr}.name-field,.created-field,.annual-field{grid-column:span 1}.created-field{justify-self:stretch;width:100%}.model-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.settings-dialog{padding:1rem}footer{flex-wrap:wrap}}
</style>
<style scoped>
.energy-heading{width:100%;padding:0;box-sizing:border-box}.energy-heading>span{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.3rem 1rem}.energy-heading strong{margin-right:.2rem}.energy-heading small{margin-left:auto;color:var(--yhc-text-muted);font-size:.9em;text-align:right}.shared-project-note{margin-bottom:.5rem}
.save-lock{border:0;padding:0;margin:0}.remove-project{margin-right:auto;color:var(--yhc-danger,#b42332)}button:disabled{opacity:.6;cursor:default}
.remove-confirmation-veil,.more-models-veil{z-index:1201}
.remove-confirmation-dialog{width:min(27rem,100%)}
.remove-confirmation-dialog .confirm-remove{border-color:var(--yhc-danger,#b42332);background:var(--yhc-danger,#b42332);color:var(--yhc-on-primary,#fff)}
.more-models-dialog{width:min(42rem,100%)}.additional-model-cards{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:1.25rem}.additional-model-card{min-height:6rem;padding:1.75rem .75rem 1rem}.model-badge{position:absolute;top:.45rem;right:.5rem;border:1px solid var(--yhc-line,#cddce8);border-radius:.35rem;padding:.1rem .4rem;font-size:.75em;color:var(--yhc-text-muted);background:var(--yhc-surface,#fff)}.beta-badge{color:var(--yhc-blue-action,#176197);border-color:currentColor}.custom-model:disabled{opacity:1;background:var(--yhc-surface-tint,#f4f8fb);color:var(--yhc-text-muted);cursor:not-allowed}@media(max-width:40rem){.additional-model-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
