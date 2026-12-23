<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import AiWorkflowQuestionCard,{type AiQuestionAnswer,type AiQuestionField} from './AiWorkflowQuestionCard.vue';
import {parameterText,type ProjectParameterQuestion} from '../application/projectParameterEdit';
import {reviewAnnualSettlementInput,type AnnualSettlementKey} from '../application/couplingAnnualSettlement';
const props=defineProps<{question:ProjectParameterQuestion;busy?:boolean;error?:string}>();
const emit=defineEmits<{answer:[value:{key:string;inputText:string}];cancel:[]}>();
const search=ref('');watch(()=>props.question,()=>{search.value='';});
const annualFrom=ref(''),annualTo=ref(''),annualInput=ref(''),annualKey=ref('');
watch(()=>props.question,q=>{annualFrom.value=q.annual?.fromYear?.toString()??'';annualTo.value=q.annual?.toYear?.toString()??'';annualInput.value=q.annual?.input??'';annualKey.value=q.annual?.selectedKey??(q.annual?.fields.length===1?q.annual.fields[0]!.key:'');},{immediate:true});
const annualRequest=computed(()=>({key:annualKey.value as AnnualSettlementKey,fromYear:Number(annualFrom.value),...(annualTo.value?{toYear:Number(annualTo.value)}:{}),input:annualInput.value}));
const annualReview=computed(()=>{const q=props.question.annual;if(!q||!/^\d+$/.test(annualFrom.value)||annualTo.value!==''&&!/^\d+$/.test(annualTo.value)||annualInput.value==='')return null;try{return reviewAnnualSettlementInput(q.profile,q.model,q.years,annualRequest.value,q.electricityFromBill);}catch{return null;}});
const annualField=computed(()=>props.question.annual?.fields.find(row=>row.key===annualKey.value));
const options=computed(()=>{
 const all=props.question.field.options??[],filter=search.value.normalize('NFKC').trim().toLocaleLowerCase();
 const found=all.filter(row=>!filter||row.label.normalize('NFKC').toLocaleLowerCase().includes(filter)).slice(0,20);
 const current=all.find(row=>row.label===props.question.current);
 return current&&!found.some(row=>row.value===current.value)?[current,...found]:found;
});
const fields=computed<AiQuestionField[]>(()=>{
 const q=props.question,f=q.field;
 if(q.annual)return [];
 if(f.kind==='enum')return [{id:'parameterValue',label:'选择'+q.label,kind:'radio',required:true,options:options.value}];
 if(f.kind==='bool')return [{id:'parameterValue',label:q.label,kind:'radio',required:true,options:[{value:'true',label:'是'},{value:'false',label:'否'}]}];
 if(q.recommendations?.length){
  let current:string|undefined;try{current=parameterText(q.current,f.unit,f.kind);}catch{/* No current numeric value. */}
  const rows=[...(current!==undefined?[{value:current,label:'保留当前 '+q.current}]:[]),...q.recommendations.filter(row=>row.value!==current)];
  return [{id:'parameterValue',label:q.label,kind:'radio',required:true,options:rows,manual:{unit:f.unit,placeholder:'输入新值'}}];
 }
 return [{id:'parameterValue',label:q.label+(f.unit?'（'+f.unit+'）':''),kind:f.kind==='text'?'text':'decimal',required:true,placeholder:'输入要采用的新值'}];
});
function submit(answer:AiQuestionAnswer){
 if(props.question.annual){if(annualReview.value?.changedYears.length)emit('answer',{key:props.question.key,inputText:JSON.stringify(annualRequest.value)});return;}
 const inputText=answer.values.parameterValue==='OTHER'?answer.values['parameterValue-manual']:answer.values.parameterValue;
 if(inputText===undefined||inputText.trim()==='')return;
 emit('answer',{key:props.question.key,inputText:inputText.trim()});
}
</script>
<template>
 <div data-parameter-question>
  <label v-if="question.field.kind==='enum'&&(question.field.options?.length??0)>20" class="parameter-search">查找型号或选项<input v-model="search" type="search" placeholder="输入名称或型号" :disabled="busy" /></label>
  <AiWorkflowQuestionCard :card-id="question.key+':'+question.current" :title="question.label" mode="form" :fields="fields" :busy="busy===true" :submit-disabled="!!question.annual&&!annualReview?.changedYears.length" :error="error??''" submit-label="采用并更新测算" @submit="submit" @cancel="emit('cancel')">
   <template #body><p class="parameter-current">当前：{{question.current}}</p><p v-if="question.field.kind==='enum'&&!options.length">没有匹配的可用选项，请换个名称查找。</p>
    <div v-if="question.annual" class="annual-inputs">
     <fieldset v-if="question.annual.fields.length>1"><legend>调整哪项</legend><label v-for="row in question.annual.fields" :key="row.key"><input v-model="annualKey" type="radio" :value="row.key" :disabled="busy" />{{row.label}}</label></fieldset>
     <label>起始运营年<input v-model="annualFrom" data-annual-from inputmode="numeric" :disabled="busy" /></label><label>结束运营年（可选）<input v-model="annualTo" data-annual-to inputmode="numeric" :disabled="busy" /></label>
     <label>{{annualField?.label??'新值'}}{{annualField?'（'+annualField.unit+'）':''}}<input v-model="annualInput" data-annual-input inputmode="decimal" :disabled="busy" /></label>
     <p>填写结束年份时只改该区间，其他年份保持不变；不填写则从起始年延续，保留后续已单独设置的年份。</p>
     <div v-if="annualReview" class="annual-preview" data-annual-preview><table><thead><tr><th>运营年</th><th>修改前</th><th>修改后</th></tr></thead><tbody><tr v-for="row in annualReview.changedYears" :key="row.year"><th>第{{row.year}}年</th><td>{{row.before}}</td><td>{{row.after}}</td></tr></tbody></table><p v-if="!annualReview.changedYears.length">已是这些数值，无需修改。</p><p v-else>仅更新表中年份，其余年度及其他参数保持不变。</p></div>
     <p v-else>请填写有效的运营年份和数值，确认前会显示实际变化。</p>
    </div>
   </template>
  </AiWorkflowQuestionCard>
 </div>
</template>
<style scoped>
.parameter-search{display:grid;gap:.4rem;margin-bottom:.5rem;color:var(--yhc-text,#17394f)}.parameter-search input{font:inherit;color:inherit;padding:.6rem .75rem;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;min-height:2.75rem}.parameter-current{margin:.35rem 0 .65rem;color:var(--yhc-text-muted,#526d80)}
.annual-inputs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.65rem}.annual-inputs label{display:grid;gap:.35rem}.annual-inputs input:not([type=radio]){font:inherit;min-width:0;width:100%;box-sizing:border-box;border:1px solid var(--yhc-line,#cadce8);border-radius:.45rem;padding:.6rem}.annual-inputs p,.annual-inputs fieldset,.annual-preview{grid-column:1/-1}.annual-preview{max-height:16rem;overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}td,th{padding:.4rem;border-bottom:1px solid var(--yhc-line,#cadce8);text-align:center;white-space:nowrap}@media(max-width:720px){.annual-inputs{grid-template-columns:1fr}}
</style>
