<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {capacityFields as inputField,manualIntakeValues,manualAreaConflict,validManualCapacity} from '../application/intakeCapacity';
import {Exact} from '../application/economicDecimal';
import {canConfirmPvProject,pvRecommendedAreaConflict,needsChargingCount,type PvProjectIntake,type PvIntakeState} from '../application/pvAssistantIntake';
import type {ModelCode} from '../application/couplingTypes';
import {modelLabel} from '../application/couplingProjection';
import AiWorkflowQuestionCard,{type AiQuestionAnswer,type AiQuestionField} from './AiWorkflowQuestionCard.vue';
import {projectConversationMessage as notice} from '../application/projectConversationPresentation';
const props=defineProps<{cardId?:string;intake:PvProjectIntake;resolved:boolean;directoryUnavailable?:boolean;phase:'CHOICE'|'CAPACITY';auto?:'EXPORT'|'PROPOSAL'|null;areaConfirmed?:boolean;limit?:boolean;state?:PvIntakeState|null;busy?:boolean;message?:string|undefined}>();
const emit=defineEmits<{answer:[text:string];branch:[kind:'EXPORT'|'CREATE'];confirm:[choices:Partial<Record<ModelCode,string>>,manual:Partial<Record<ModelCode,string>>,areaApplied?:boolean];prerequisite:[pvTiltDeg:string];area:[areaM2:string,applied:(ok:boolean)=>void,tier?:string];retry:[];review:[];back:[];cancel:[]}>();
const error=ref(''),areaTier=ref('');
const capacityDraft=ref<AiQuestionAnswer|null>(null),areaConflict=ref<ReturnType<typeof pvRecommendedAreaConflict>>(null),areaRevision=ref(0);
function submitArea(answer:AiQuestionAnswer){
 const conflict=areaFacts.value;if(!conflict||busy.value)return;
 const target=selectedAreaTier.value;
 if(!target?.available){error.value='所选档位已变化，请重新读取推荐。';return;}
 const area=answer.choice==='REQUIRED'?conflict.requiredAreaM2:answer.choice==='KEEP'?conflict.availableAreaM2:(answer.values.areaM2??'').trim();
 if(!area||!/^\d{1,12}(?:\.\d{1,4})?$/.test(area)||Number(area)<=0){error.value='请填写大于 0 的可用面积。';return;}
 emit('area',area,ok=>{
  if(!ok){error.value='可用面积暂未更新，请核对后重试。';return;}
  const draft=capacityDraft.value;
  const refreshed=pvGroup.value?.options.find(option=>option.value===target.value),area=pvGroup.value?.options.find(option=>option.value==='AREA');
  const choice=refreshed?.available&&refreshed.fitsAvailableArea!==false?target.value:refreshed?.available&&area?.available&&area.fitsAvailableArea===true?'AREA':target.value;
  if(draft)capacityDraft.value={...draft,values:{...draft.values,PV:choice}};
  areaConflict.value=null;areaRevision.value++;error.value='';
  if(capacityDraft.value)confirm(capacityDraft.value,true);
 },target.value);
}
const requested=computed(()=>manualIntakeValues(props.intake.models,props.intake.settings?.modelInputs));
const areaLimit=computed(()=>manualAreaConflict(props.state?.capacityGroups??[],requested.value));
const proposedAreaConflict=computed(()=>areaConflict.value??(props.auto==='PROPOSAL'&&!props.areaConfirmed?pvRecommendedAreaConflict(props.state?.capacityGroups??[],{},requested.value):null));
const pvGroup=computed(()=>props.state?.capacityGroups?.find(group=>group.model==='PV'));
const selectedAreaTier=computed(()=>pvGroup.value?.options.find(option=>option.value===(areaTier.value||capacityDraft.value?.values.PV||pvGroup.value?.selected)));
const areaFacts=computed(()=>{
 if(!proposedAreaConflict.value)return null;
 const option=selectedAreaTier.value,available=pvGroup.value?.availableAreaM2??proposedAreaConflict.value.availableAreaM2;
 const required=option?.requiredAreaM2??(option?.value===pvGroup.value?.selected?proposedAreaConflict.value.requiredAreaM2:null);
 let difference:string|null=null;try{if(required!==null)difference=Exact.of(required).sub(available).compare('0')>0?Exact.of(required).sub(available).text():'0';}catch{}
 return {availableAreaM2:available,requiredAreaM2:required,differenceM2:difference};
});
const percent=(value:string|null|undefined)=>{try{return value==null?'未记录':Exact.of(value).mul('100').text(2).replace(/(\.\d*?[1-9])0+$|\.0+$/u,'$1')+'%';}catch{return '未记录';}};

const busy=computed(()=>props.busy||props.state?.busy||props.state?.recommendation?.busy);
const fields=computed<AiQuestionField[]>(()=>[
 ...(props.intake.capacityQuestions??[]).map(model=>{
   const {key,label,unit}=inputField[model];
   return {id:key,label:'请确认'+label+'（'+unit+'）',kind:'decimal' as const,required:true};
 }),
 ...(needsChargingCount(props.intake)?[{id:'chargingCount',label:'充电设备数量（台）',kind:'decimal' as const,required:true}]:[]),
 ...(!props.intake.models.length?[{id:'model',label:'采用模型',kind:'radio' as const,required:true,options:[{value:'PV',label:'光伏'},{value:'PV_STORAGE',label:'光伏与储能'},{value:'PV_STORAGE_CHARGING',label:'光伏、储能与充电桩'},{value:'WIND_PV_STORAGE_CHARGING',label:'风电、光伏、储能与充电桩'}]}]:[]),
 ...(!props.intake.location?[{id:'address',label:'项目省、市／区',kind:'text' as const,required:true,placeholder:'可自行填写，例如广东东莞南城'}]:[]),
 ...(!props.intake.energy?[{id:'energy',label:'用电量',kind:'decimal' as const,required:true},{id:'unit',label:'电量单位',kind:'select' as const,required:true,value:'kWh',options:[{value:'kWh',label:'kWh／度'},{value:'万度',label:'万度'},{value:'MWh',label:'MWh'}]}]:[]),
 ...(!props.intake.energy?.period?[{id:'period',label:'电量周期',kind:'select' as const,required:true,options:[{value:'MONTHLY',label:'典型月'},{value:'ANNUAL',label:'全年'}]}]:[]),
]);
function answer(value:AiQuestionAnswer){
 const parts:string[]=[],v=value.values;
 for(const model of props.intake.capacityQuestions??[]){
  const {key,label,unit}=inputField[model],capacity=(v[key]??'').trim();
  if(!validManualCapacity(capacity)){error.value='请按标注单位填写大于零的容量，最多四位小数。';return;}
  parts.push(label+capacity+unit);
 }
 if(v.chargingCount){if(!/^\d+$/u.test(v.chargingCount)||!Number.isSafeInteger(Number(v.chargingCount))){error.value='请填写非负整数台数。';return;}parts.push('充电设备数量为'+v.chargingCount+'台');}
 if(v.model)parts.push(({PV:'想装光伏',PV_STORAGE:'想装光伏和储能',PV_STORAGE_CHARGING:'想装光储充',WIND_PV_STORAGE_CHARGING:'想装风光储充'} as Record<string,string>)[v.model]??'');
 if(v.address)parts.push('项目在'+v.address);
 if(v.energy)parts.push((v.period==='ANNUAL'?'年用电':v.period==='MONTHLY'?'每月用电':'用电')+v.energy+(v.unit??'kWh'));
 else if(v.period&&props.intake.energy)parts.push((v.period==='ANNUAL'?'年用电':'每月用电')+props.intake.energy.kwh+' kWh');
 if(value.comment)parts.push(value.comment);
 if(parts.length)emit('answer',parts.join('，'));
}
const capacityFields=computed<AiQuestionField[]>(()=>props.intake.models.filter(model=>model!=='CHARGING').map(model=>({id:model,label:modelLabel(model)+'推荐容量',kind:'select',manual:{unit:model==='STORAGE'?'kWh':model==='PV'?'kWp':'kW',value:capacityDraft.value?.values[model+'-manual']??requested.value[model]??'',...((model==='PV'||model==='STORAGE')?{quantity:{model,facts:props.state?.capacitySizing?.[model]??{}}}:{})},required:true,value:capacityDraft.value?.values[model]??(requested.value[model]?'OTHER':props.state?.capacityGroups?.find(g=>g.model===model)?.selected??''),options:(props.state?.capacityGroups?.find(g=>g.model===model)?.options??[]).map(o=>({...o,label:!o.available&&!o.label.includes('不可用')?o.label+'（暂不可用）':o.label,disabled:!o.available}))})));
const capacityReady=computed(()=>(props.state?.ready||props.state?.capacityChoiceReady)&&props.intake.models.every(m=>m==='CHARGING'?props.state?.preparedNonCapacityModels?.includes(m):props.state?.capacityGroups?.find(g=>g.model===m)?.options.some(o=>o.available)));
function completePrerequisite(answer:AiQuestionAnswer){
 const value=(answer.values.pvTiltDeg??'').trim();error.value='';
 if(!/^\d{1,3}(?:\.\d{1,4})?$/.test(value)||Number(value)>180){error.value='请填写 0–180 度范围内的实际光伏倾角。';return;}
 emit('prerequisite',value);
}
function confirm(answer:AiQuestionAnswer,areaApplied=false){
 error.value='';const choices:Partial<Record<ModelCode,string>>={},manual:Partial<Record<ModelCode,string>>={};
 for(const model of props.intake.models){if(answer.values[model]==='OTHER')manual[model]=(answer.values[model+'-manual']??'').trim();else if(answer.values[model]!==undefined)choices[model]=answer.values[model]!;}
 const limit=manualAreaConflict(props.state?.capacityGroups??[],manual);
 if(limit){error.value='当前可用面积对应的光伏装机上限为 '+limit+' kW，请调整光伏容量或核对可用面积。';return;}
 const conflict=pvRecommendedAreaConflict(props.state?.capacityGroups??[],choices,manual);
 if(conflict){capacityDraft.value={...answer,values:{...answer.values}};areaConflict.value=conflict;return;}
 if(!capacityReady.value||!canConfirmPvProject(props.intake.models,props.state?.capacityGroups??[],choices,manual,props.state?.preparedNonCapacityModels)){error.value='当前推荐或资料尚不能采用，请核对后重试。';return;}
 if(areaApplied)emit('confirm',choices,manual,true);else emit('confirm',choices,manual);
}
const localCardId=crypto.randomUUID();
const identity=computed(()=>props.cardId??localCardId);
watch(proposedAreaConflict,conflict=>{if(!conflict)areaTier.value='';else if(!areaTier.value)areaTier.value=capacityDraft.value?.values.PV??pvGroup.value?.selected??'';},{immediate:true});
watch(()=>[identity.value,props.intake],()=>{capacityDraft.value=null;areaConflict.value=null;areaTier.value='';error.value='';});
</script>
<template>
 <div data-pv-intake-card>
  <p v-if="intake.settings?.name">项目名称：{{intake.settings.name}}</p><p v-if="intake.settings?.transformerKva">已提供变压器：{{intake.settings.transformerKva}} kVA</p>
  <p v-if="intake.energy">已提供：{{intake.energy.kwh}} kWh{{intake.energy.period==='MONTHLY'?'／典型月':intake.energy.period==='ANNUAL'?'／年':'（周期待确认）'}}</p>
  <p v-if="intake.energy?.period==='MONTHLY'" class="note">沿用系统典型月用电与排班模拟，不作为实测负荷。</p>
  <template v-if="directoryUnavailable">
    <p role="status">暂时查不到地区信息，已提供的资料不会丢失。请重试，不用重新填写。</p>
    <button type="button" :disabled="busy" data-retry-region @click="emit('retry')">重试读取地区</button>
  </template>
  <template v-else-if="limit">
    <p role="status">资料暂不足，无法继续出方案。已提供的信息仍在，可以补齐后重新提交。</p>
    <button v-if="resolved" type="button" :disabled="busy" @click="emit('branch','EXPORT')">导出基础数据</button>
  </template>
  <AiWorkflowQuestionCard v-else-if="!resolved"  :card-id="identity+'-missing'" title="补充项目资料" mode="form" :fields="fields" allow-other :busy="busy===true" :error="notice(error||message||'')" @submit="answer" @cancel="emit('cancel')" />
  <AiWorkflowQuestionCard v-else-if="phase==='CHOICE'&&!auto" :card-id="identity+'-choice'" title="资料已就绪" mode="actions" :options="[{value:'EXPORT',label:'导出基础数据'},{value:'CREATE',label:'按默认推荐容量创建项目'}]" :busy="busy===true" :error="notice(message??'')" @submit="answer=>emit('branch',answer.choice as 'EXPORT'|'CREATE')"><template #body><button type="button" class="capacity-review-link" data-review-pv-capacity :disabled="busy" @click="emit('review')">查看/调整推荐档位</button></template></AiWorkflowQuestionCard>
  <AiWorkflowQuestionCard v-else-if="state?.requiredPvTilt" :card-id="identity+'-tilt'" title="补充光伏安装条件" mode="form" :fields="[{id:'pvTiltDeg',label:'光伏倾角（°）',kind:'decimal',required:true,placeholder:'填写实际安装倾角，0 表示水平安装'}]" :busy="busy===true" submit-label="继续测算" :error="notice(error||message||'')" description="请填写实际安装倾角。" @submit="completePrerequisite" @cancel="emit('back')" />
  <AiWorkflowQuestionCard v-else-if="proposedAreaConflict" :card-id="identity+'-area'" title="面积需要核对" mode="single" :options="[{value:'REQUIRED',label:areaFacts?.requiredAreaM2?'改为 '+areaFacts.requiredAreaM2+' m²':'推荐面积未记录',disabled:!areaFacts?.requiredAreaM2||!selectedAreaTier?.available},{value:'KEEP',label:'保持 '+areaFacts?.availableAreaM2+' m²'},{value:'CUSTOM_AREA',label:'输入其他面积'}]" :fields="[{id:'areaM2',label:'其他可用面积（m²）',kind:'decimal'}]" :busy="busy===true" :error="notice(error)" description="确认后作为测算假设，并重新推荐当前面积能放下的容量。" @submit="submitArea" @cancel="areaConflict=null;error=''">
   <template #before-fields><div class="area-target"><label>光伏推荐档位 <select :value="selectedAreaTier?.value??''" @change="areaTier=($event.target as HTMLSelectElement).value" data-pv-area-tier :disabled="busy"><option v-for="option in pvGroup?.options??[]" :key="option.value" :value="option.value" :disabled="!option.available">{{option.label}}</option></select></label><dl data-pv-area-tier-facts><div><dt>档位目标消纳率</dt><dd>{{selectedAreaTier?.consumptionTarget==null&&['AREA','TRANSFORMER'].includes(selectedAreaTier?.value??'')?'不设目标':percent(selectedAreaTier?.consumptionTarget)}}</dd></div><div><dt>推荐装机</dt><dd>{{selectedAreaTier?.installedCapacityKw??'未记录'}}<template v-if="selectedAreaTier?.installedCapacityKw!=null"> kWp</template></dd></div><div><dt>该档测算消纳率</dt><dd>{{percent(selectedAreaTier?.actualConsumptionRatio)}}</dd></div></dl><p class="note">以下为目标档位；保持或自填面积后，将按实际可用面积采用可行容量。</p></div></template>
   <template #body><dl><div><dt>现有可用面积</dt><dd>{{areaFacts?.availableAreaM2}} m²</dd></div><div><dt>所选容量需要</dt><dd>{{areaFacts?.requiredAreaM2??'未记录'}}<template v-if="areaFacts?.requiredAreaM2!=null"> m²</template></dd></div><div><dt>还需面积</dt><dd>{{areaFacts?.differenceM2??'未记录'}}<template v-if="areaFacts?.differenceM2!=null"> m²</template></dd></div></dl></template>
  </AiWorkflowQuestionCard>
  <template v-else-if="auto&&!areaLimit">
   <p role="status">{{ notice(message||state?.status||state?.issues?.[0]|| (auto==='EXPORT'?'正在准备基础数据。':'正在准备测算和方案。')) }}</p>
   <button v-if="!busy&&message&&auto==='PROPOSAL'" type="button" data-retry-proposal @click="emit('retry')">重试生成方案</button>
   <button v-if="!busy&&(message||state?.issues?.length)"  type="button" @click="emit('branch','EXPORT')">导出基础数据</button>
  </template>
  <AiWorkflowQuestionCard v-else :card-id="identity+'-capacity-'+areaRevision"  title="核对推荐容量与假设" mode="confirm" :fields="capacityFields" :busy="busy===true" :submit-disabled="!capacityReady" submit-label="确认容量并创建、测算" :error="notice(error||message||'')" :description="areaLimit?'指定的光伏容量超过当前可用面积对应的 '+areaLimit+' kW，请核对容量。':'选择推荐容量或自行填写，确认后创建项目并测算。'" @submit="confirm" @cancel="emit('back')">
   <template #body><dl><div v-for="[label,value] in (state?.defaultValues??[]).filter(row=>!['光伏装机容量','储能容量','风电装机容量'].includes(row[0]))" :key="label"><dt>{{label}}</dt><dd>{{value}}</dd></div></dl><p v-if="state?.status||state?.recommendation?.message" role="status">{{notice(state?.status||state?.recommendation?.message||'')}}</p><ul v-if="!busy&&state?.issues?.length"><li v-for="issue in state.issues" :key="issue">{{notice(issue)}}</li></ul><button type="button" :disabled="busy" @click="emit('retry')">重新读取推荐</button></template>
  </AiWorkflowQuestionCard>
 </div>
</template>
<style scoped>.note{font-size:.85em;color:#516779}dl{display:flex;gap:1rem;flex-wrap:wrap}dl div{display:flex;gap:.4rem}dt{color:#516779}dd{margin:0}.area-target{margin:.6rem 0 .9rem}.area-target label{display:flex;align-items:center;flex-wrap:wrap;gap:.6rem}.area-target select{font:inherit;min-height:2.6rem;max-width:100%;padding:.4rem .6rem;border:1px solid #cadce8;border-radius:.45rem;color:inherit;background:white}.area-target dl{gap:.65rem 1.3rem}.capacity-review-link{font:inherit;min-height:2.65rem;padding:.35rem 0;border:0;background:transparent;color:var(--approved-blue,#165b91);text-decoration:underline;cursor:pointer}.capacity-review-link:focus-visible{outline:3px solid #5b9ac8;outline-offset:2px}.capacity-review-link:disabled{opacity:.5;cursor:default}</style>
