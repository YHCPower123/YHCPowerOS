<script setup lang="ts">
import {computed,inject,onMounted,ref,watch} from 'vue';
import PageCards from '../PageCards.vue';
import {usePageParts} from '../../lib/pageParts';
import {recognitionApi,type RecognitionConfiguration,type RecognitionState} from '../../api/dataRecognition';
const openPage=inject<(key:string,part?:string)=>void>('openAdminPage',()=>undefined);
const country=ref('CN'),group=ref('FIELDS'),state=ref<RecognitionState|null>(null),draft=ref<RecognitionConfiguration|null>(null),busy=ref(false),message=ref(''),failed=ref(false),proof=ref(''),history=ref<{version:number;name:string}[]>([]);
const {part,parts,openPart}=usePageParts(()=>[
 {key:'load',title:'负荷数据识别',icon:'load',text:'从用户上传的负荷表里读取哪些内容，怎样换算和检查',...(draft.value?{state:draft.value.parameters.load.enabled?'已启用':'没有启用'}:{})},
 {key:'bill',title:'电费单识别',icon:'recognition',text:'从电费单里读取哪些内容',...(draft.value?{state:draft.value.parameters.bill.enabled?'已启用':'没有启用'}:{})},
 {key:'about',title:'名称和数据来源',icon:'proposal',text:'这套识别规则的名称和依据，发布前要填好来源'},
]);
const capability=computed<'LOAD'|'BILL'>(()=>part.value==='bill'?'BILL':'LOAD');
const groups=[['FIELDS','识别内容'],['CONVERSION','单位与转换'],['CHECKS','检查规则'],['AI','AI识别设置']];
const fields=computed(()=>capability.value==='LOAD'?draft.value?.parameters.load.fields:draft.value?.parameters.bill.fields);
const status=computed(()=>({MISSING:'尚未发布',DRAFT:'已有草稿',PUBLISHED:'已发布',STOPPED:'已停用',REMOVED:'已从当前列表移除'}[state.value?.status??'MISSING']));
watch(draft,()=>proof.value='',{deep:true});
function accept(s:RecognitionState){state.value=s;draft.value=structuredClone(s.draft?.configuration??s.current?.configuration??s.template??null);proof.value='';}
async function action(work:()=>Promise<void>,success=''){if(busy.value)return;busy.value=true;message.value='';failed.value=false;try{await work();message.value=success;}catch(e){failed.value=true;message.value=e instanceof Error?e.message:'操作未完成，请重试。';}finally{busy.value=false;}}
async function refresh(){await action(async()=>{accept(await recognitionApi(country.value).read());},'');}
function addSource(){if(draft.value)draft.value.sourceRefs.push({sourceId:crypto.randomUUID(),sourceTypeCode:'SYSTEM_CONTRACT',locator:'',version:null,sha256:null});}
function aliases(field:{aliases:string[]},e:Event){field.aliases=(e.target as HTMLInputElement).value.split(/[,，]/).map(v=>v.trim()).filter(Boolean);}
function save(){void action(async()=>{if(!state.value||!draft.value)return;accept(await recognitionApi(country.value).save(state.value.revision,draft.value));},'草稿已保存，请核对后发布。');}
function validate(){void action(async()=>{if(!state.value)return;proof.value=await recognitionApi(country.value).validate(state.value.revision);},'核对通过，可以发布。');}
function publish(){void action(async()=>{if(!state.value||!proof.value)return;accept(await recognitionApi(country.value).publish(state.value.revision,proof.value));},'识别规则已发布。');}
function stop(){void action(async()=>{if(!state.value)return;accept(await recognitionApi(country.value).stop(state.value.revision,state.value.current?.releaseId??null));},'能力包已停用，项目历史资料保留。');}
function remove(){void action(async()=>{if(!state.value)return;accept(await recognitionApi(country.value).remove(state.value.revision,state.value.current?.releaseId??null));},'已从列表中移除，已保存的项目不受影响。');}
async function readHistory(){await action(async()=>{const r=state.value?.current;if(!r)return;const value=await recognitionApi(country.value).history(r.releaseId);history.value=[{version:value.version,name:value.configuration.name}];},'历史发布已读取。');}
onMounted(refresh);
</script>
<template><section class="rule-panel"><div class="filter-card"><div class="filter-fields"><label>国家／地区<select v-model="country" :disabled="busy" @change="refresh"><option value="CN">中国</option><option value="VN">越南</option></select></label><div class="end"><button type="button" class="quiet" :disabled="busy" @click="refresh">重新读取</button></div></div></div>
<p v-if="message" class="notice" :class="{error:failed}" :role="failed?'alert':'status'">{{message}}</p>
<template v-if="draft&&state?.status!=='REMOVED'"><PageCards v-if="!part" :parts="parts" @open="openPart"/>
<section class="card"><p v-if="!part" class="status-line" role="status">{{busy?'正在处理…':status}}</p>
<nav v-if="part==='load'" class="page-tabs" aria-label="规则分类"><button v-for="[key,label] in groups" :key="key" :aria-pressed="group===key" @click="group=key!">{{label}}</button></nav>
<fieldset v-if="part==='load'||part==='bill'" class="plain" :disabled="busy"><label class="check"><input v-if="capability==='LOAD'" v-model="draft.parameters.load.enabled" type="checkbox"/><input v-else v-model="draft.parameters.bill.enabled" type="checkbox"/>启用手动处理能力</label>
<div v-if="capability==='BILL'||group==='FIELDS'" class="field-list"><div v-for="f in fields" :key="f.key" class="field-row"><label>内容名称<input v-model="f.label"/></label><label>识别别名（逗号分隔）<input :value="f.aliases.join('，')" @change="aliases(f,$event)"/></label><label class="check"><input v-model="f.required" type="checkbox"/>需核对</label></div><p>识别结果先给用户核对，确认后才会使用。</p></div>
<div v-else-if="group==='CONVERSION'" class="fields"><label>默认数据类型<select v-model="draft.parameters.load.defaultType"><option v-for="t in draft.parameters.load.inputTypes" :key="t" :value="t">{{{POWER:'实时功率',ENERGY:'实时用电量',CUMULATIVE:'累计电量读数'}[t]}}</option></select></label><label>默认格式<select v-model="draft.parameters.load.defaultFormat"><option v-for="f in draft.parameters.load.formats" :key="f" :value="f">{{f==='WIDE'?'横排格式':'竖排格式'}}</option></select></label><label>默认采样时间<select v-model="draft.parameters.load.defaultInterval"><option v-for="t in draft.parameters.load.intervals" :key="t" :value="t">{{t}}分钟</option></select></label>
<div><span>启用数据类型</span><label v-for="[t,label] in [['CUMULATIVE','累计电量读数'],['POWER','实时功率'],['ENERGY','实时用电量']]" :key="t" class="check"><input v-model="draft.parameters.load.inputTypes" type="checkbox" :value="t"/>{{label}}</label></div><div><span>启用格式</span><label v-for="f in ['WIDE','LONG']" :key="f" class="check"><input v-model="draft.parameters.load.formats" type="checkbox" :value="f"/>{{f==='WIDE'?'横排格式':'竖排格式'}}</label></div><div><span>启用采样时间</span><label v-for="t in [15,30,60]" :key="t" class="check"><input v-model="draft.parameters.load.intervals" type="checkbox" :value="t"/>{{t}}分钟</label></div><p>功率按倍率和采样时间换算成电量，累计读数按前后两次的差计算。</p></div>
<div v-else-if="group==='CHECKS'" class="fields"><label>文件大小上限（字节）<input v-model.number="draft.parameters.load.maxFileBytes" type="number" min="1" max="33554432"/></label><label>行数上限<input v-model.number="draft.parameters.load.maxRows" type="number" min="2" max="100000"/></label><label>列数上限<input v-model.number="draft.parameters.load.maxColumns" type="number" min="2" max="128"/></label><label>单元格上限<input v-model.number="draft.parameters.load.maxCells" type="number" min="4" max="2000000"/></label><label>展开大小上限（字节）<input v-model.number="draft.parameters.load.maxExpandedBytes" type="number" min="1" max="268435456"/></label><p>数据有缺失或电表读数变小时会提醒用户，不改动原文件。</p></div>
<div v-else class="fields"><p>负荷表的 AI 识别还没有开通。</p><label>千问模型版本（可留空）<input v-model="draft.parameters.ai.stages[0]!.modelVersion"/></label><label>DS模型版本（可留空）<input v-model="draft.parameters.ai.stages[1]!.modelVersion"/></label><label>负荷识别要求<textarea v-model="draft.parameters.ai.loadPrompt" maxlength="16000"/></label></div>
<p v-if="capability==='BILL'">AI 怎样阅读电费单，在“AI 问答规则”里设置。<button data-recognition-ai-rules class="link" type="button" @click="openPage('ai-rules','bill')">去设置</button></p></fieldset>
<fieldset v-if="part==='about'" class="plain" :disabled="busy"><div class="fields"><label>名称<input v-model="draft.name"/></label></div><h3 class="sources">数据来源</h3><div v-for="(source,i) in (draft.sourceRefs as any[])" :key="source.sourceId" class="field-row source-row"><label>文件名称、文号或网址<input v-model="source.locator"/></label><label>版本或日期<input v-model="source.version"/></label><button type="button" class="danger quiet" @click="draft.sourceRefs.splice(i,1)">移除此来源</button></div><button type="button" class="quiet" @click="addSource">增加来源</button><p>发布前请填好来源。</p></fieldset>
<div class="actions"><button type="button" class="primary" :disabled="busy" @click="save">保存草稿</button><button type="button" class="quiet" :disabled="busy||!state?.draft" @click="validate">核对草稿</button><button type="button" :class="proof?'primary':'quiet'" :disabled="busy||!proof" @click="publish">发布</button><button type="button" class="danger quiet" :disabled="busy||state?.status!=='PUBLISHED'" @click="stop">停用</button><button type="button" class="danger quiet" :disabled="busy||!state?.objectId" @click="remove">删除</button><button type="button" class="quiet" :disabled="busy||!state?.current" @click="readHistory">查看历史发布</button></div>
<ul v-if="history.length"><li v-for="h in history" :key="h.version">版本{{h.version}} · {{h.name}}</li></ul></section></template><p v-else-if="state?.status==='REMOVED'" class="card">已删除，已保存的项目不变。</p>
</section></template>
<style scoped>
.plain{margin:0 0 1rem;padding:0;border:0}.sources{margin-top:1rem}.plain>.check{margin-bottom:1rem}.field-list{display:grid;gap:.75rem}.field-row{display:grid;grid-template-columns:1fr 2fr 1fr auto;gap:.75rem;align-items:end;margin:0 0 .75rem}.source-row{grid-template-columns:3fr 1fr auto}.field-row>.check{min-height:var(--yhc-control-height)}.fields>div{display:grid;gap:.4rem}@media(max-width:55rem){.field-row{grid-template-columns:1fr 1fr}}
</style>
