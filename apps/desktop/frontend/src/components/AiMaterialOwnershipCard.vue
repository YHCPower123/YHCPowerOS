<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import AiWorkflowQuestionCard,{type AiQuestionAnswer} from './AiWorkflowQuestionCard.vue';
import {materialProjectMatches,type AiMaterialProject} from '../application/pvAssistantIntake';
const props=defineProps<{cardId:string;source?:AiMaterialProject|null;projects:readonly AiMaterialProject[];text:string;files?:readonly string[];preferred?:'CURRENT'|'NEW'|undefined;busy?:boolean;hintsLoading?:boolean;hintsMessage?:string;message?:string}>();
const emit=defineEmits<{confirm:[destination:{kind:'CURRENT'|'EXISTING'|'NEW';projectId?:string}];cancel:[]}>();
const selected=ref(''),error=ref(''),search=ref('');
watch(()=>props.cardId,()=>{selected.value='';error.value='';search.value='';});
const suggestions=computed(()=>new Set(materialProjectMatches(props.text,props.projects)));
const options=computed(()=>[...(props.source?[{value:'CURRENT',label:'补充当前项目',detail:props.source.name}]:[]),{value:'EXISTING',label:'补充其他已建项目',detail:'搜索并实际选择一个项目'},{value:'NEW',label:'新建项目',detail:'先整理独立素材，不采用其他项目的数据'}]);
function targets(search:string){const query=search.trim().toLocaleLowerCase();return props.projects.filter(p=>p.id!==props.source?.id&&(!query||[p.name,p.region,p.address??'',p.meterNumber??'',p.id].some(s=>s.toLocaleLowerCase().includes(query)))).sort((a,b)=>Number(suggestions.value.has(b.id))-Number(suggestions.value.has(a.id)));}
function submit(answer:AiQuestionAnswer){
 if(props.busy)return;error.value='';
 if(answer.choice==='CURRENT'&&props.source&&props.projects.some(p=>p.id===props.source!.id)){emit('confirm',{kind:'CURRENT',projectId:props.source.id});return;}
 if(answer.choice==='NEW'){emit('confirm',{kind:'NEW'});return;}
 if(answer.choice==='EXISTING'&&targets(search.value).some(p=>p.id===selected.value)){emit('confirm',{kind:'EXISTING',projectId:selected.value});return;}
 error.value='请选择一个项目。';
}
</script>
<template>
 <AiWorkflowQuestionCard :card-id="cardId" title="这份资料用到哪里？" mode="single" :options="options" :initial-choice="preferred??''" :busy="busy===true" :error="error||message||''" submit-label="继续" @submit="submit" @cancel="emit('cancel')">
  <template #body="{choice}">
   <p class="material-preview" :data-attachment-preview="files?.some(name=>/\.zip$/iu.test(name))?true:undefined">{{text}}</p><ul v-if="files?.length"><li v-for="name in files" :key="name">{{name}}</li></ul>
   <p v-if="hintsLoading" role="status">正在读取项目…</p><p v-else-if="hintsMessage" role="status">{{hintsMessage}}</p>
   <label v-if="choice==='EXISTING'" class="project-search">搜索项目<input v-model="search" data-field="search" :disabled="busy" placeholder="输入项目名称或地址" /></label>
   <div v-if="choice==='EXISTING'" class="target-list" role="group" aria-label="选择已有项目">
    <label v-for="project in targets(search)" :key="project.id"><input v-model="selected" type="radio" :name="cardId+'-target'" :value="project.id" :data-material-target="project.id" :disabled="busy"><span><strong>{{project.name}}</strong><small>{{project.region||'地区未提供'}}{{project.address?' · '+project.address:''}}{{project.meterNumber?' · 计量点 '+project.meterNumber:''}}<em v-if="suggestions.has(project.id)">可能相关</em></small></span></label>
    <p v-if="!hintsLoading&&!targets(search).length">未找到项目，请换个名称或地址搜索，也可选择新建。</p>
   </div>
  </template>
 </AiWorkflowQuestionCard>
</template>
<style scoped>
.material-preview{white-space:pre-wrap;max-height:7rem;overflow:auto;overflow-wrap:anywhere}.project-search{display:grid;gap:.4rem;margin:.75rem 0}.project-search input{font:inherit;border:1px solid #cadce8;border-radius:8px;padding:.65rem}.target-list{max-height:15rem;overflow:auto;border:1px solid #cadce8;border-radius:.5rem;padding:.5rem}.target-list label{display:flex;gap:.5rem;align-items:flex-start;padding:.55rem;cursor:pointer}.target-list small{display:block;color:#516779}.target-list em{font-style:normal;margin-left:.5rem;color:#165b91}
</style>
