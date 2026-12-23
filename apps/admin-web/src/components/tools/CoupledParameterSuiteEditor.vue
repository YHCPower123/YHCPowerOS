<script setup lang="ts">
import SourceNotes from './SourceNotes.vue';
import {computed,nextTick,onBeforeUnmount,ref,watch} from 'vue';
import CoupledModelParameterEditor from './CoupledModelParameterEditor.vue';
import schema from '../../../../../contracts/coupled-parameter-suite/v1/schema.json';
import {emptyPreset,presetFields,presetOptionLabels,presetPercentFields,referenceLossRatioToPercent,referenceLossPercentToRatio,projectTypes} from '../../api/simulationPresets';
import {fetchSuiteList,fetchSuiteState,saveSuiteDraft,validateSuite,publishSuite,stopSuite,removeSuite,suiteDraft,suiteModels,suiteModelLabels,suiteGroups,copySuiteValue,type SuiteState,type SuiteDraft,type SuiteGroup,type SuiteModel} from '../../api/coupledParameterSuites';
import {economicInput,economicDisplay,type EconomicProjectType,type PreviewModel} from '../../api/systemSettings';
const props=defineProps<{countryCode:string}>();
const rows=ref<SuiteState[]>([]),current=ref<SuiteState|null>(null),draft=ref<SuiteDraft|null>(null),busy=ref(false),error=ref(''),message=ref(''),sourceText=ref('[]'),key=ref(''),model=ref<PreviewModel>('PV'),group=ref<SuiteGroup>('SCENE'),fingerprint=ref<string|null>(null),errorBox=ref<HTMLElement|null>(null);
const ownerView=ref<Partial<Record<PreviewModel,Omit<SuiteModel,'changes'>>>>({});
let generation=0,alive=true,baseline='';
const dirty=computed(()=>draft.value!==null&&JSON.stringify([draft.value,sourceText.value])!==baseline);
const label=(kind:string)=>projectTypes.find(v=>v[0]===kind)?.[1]??'未设置';
const status=(r:SuiteState)=>r.status==='PUBLISHED'&&!r.current?'公共规则已发布，整套待完善':({MISSING:'未保存',DRAFT:'草稿',PUBLISHED:'已发布',STOPPED:'已停用',REMOVED:'已移除'}[r.status]);
const fields=presetFields.COUPLED_SIMULATION_PROFILE.filter(f=>f.key!=='financeMethodVersion');
const commonNames:Record<string,string>={'expense.insuranceRatio':'公共投资年保险费率（%）','expense.managementRatio':'公共投资年管理费率（%）','investment.grossCny':'公共投资额（元）','investment.inputVatCny':'建设进项税（元）','annualOperatingCostCny':'公共年度支出（元/年）','disposalCny':'公共最终处置费（元）','asset.depreciationYears':'公共资产折旧年限（年）','asset.residualRatio':'残值比例','financing.loanRatio':'贷款比例','financing.loanYears':'贷款期限（年）','financing.annualInterestRate':'年利率','financing.repaymentMode':'还款方式','taxes.smallEnterprise':'小微企业','cashTurnoverDays':'现金周转天数','receivableTurnoverDays':'应收账款周转天数','inventoryTurnoverDays':'存货周转天数','payableTurnoverDays':'应付账款周转天数','workingCapitalDaysPerYear':'年度基准天数','cashCny':'现金基数（元）','receivableCny':'应收账款基数（元）','inventoryCny':'存货基数（元）','payableCny':'应付账款基数（元）','vatRatio':'增值税率','localEducationRatio':'地方教育附加','cityConstructionRatio':'城建税率','educationRatio':'教育附加','propertyRatio':'房产税率','landUseRatio':'土地使用税率','incomeTaxRatio':'所得税率'};
const commonFields=Object.entries(schema.$defs.CommonFinance.properties.values.properties).filter(([path])=>!path.startsWith('taxes.tiers.')).map(([path,s])=>({path,schema:(s as any).anyOf[0],label:commonNames[path]??(path.startsWith('taxes.tiers.')?({LOW:'低档',MIDDLE:'中档',HIGH:'高档'}[path.split('.')[2] as 'LOW']+' · '):'')+(commonNames[path.split('.').at(-1)!]??path)}));
watch(()=>JSON.stringify([draft.value,sourceText.value]),()=>fingerprint.value=null);
async function operation(task:()=>Promise<void>){
 if(busy.value)return;const ticket=++generation;busy.value=true;error.value='';message.value='';
 try{await task();}catch(e){if(alive&&ticket===generation){error.value=(e instanceof Error?e.message:'操作未完成。')+' 本次输入保留。';await nextTick();errorBox.value?.focus();}}
 finally{if(alive&&ticket===generation)busy.value=false;}
}
async function reload(){rows.value=(await fetchSuiteList(props.countryCode)).items;}
function apply(row:SuiteState){
 current.value=row;key.value=row.presetKey;
 const kind=row.draft?.payload.projectType??row.current?.payload.projectType??row.legacyProfile?.configuration.projectTypes[0] as EconomicProjectType|undefined;
 draft.value=suiteDraft(row,kind??'COMMERCIAL_INDUSTRIAL');sourceText.value=JSON.stringify(draft.value.profile.sourceRefs,null,2);
 const payload=row.draft?.payload??row.current?.payload;ownerView.value=payload?.models??row.owners??{};
 baseline=JSON.stringify([draft.value,sourceText.value]);fingerprint.value=null;
}
async function open(row:SuiteState){
 if(dirty.value&&!window.confirm('当前整套草稿尚未保存，确定离开本次编辑？'))return;
 await operation(async()=>apply(await fetchSuiteState(props.countryCode,row.presetKey)));
}
function back(){if(dirty.value&&!window.confirm('放弃本次未保存修改？'))return;draft.value=null;current.value=null;}
async function create(){
 if(dirty.value&&!window.confirm('当前整套草稿尚未保存，确定新建？'))return;
 const id=`custom-${crypto.randomUUID()}`;key.value=id;
 await operation(async()=>{
  const row=await fetchSuiteState(props.countryCode,id);
  if(row.revision>0){apply(row);return;}
  const profile=emptyPreset(props.countryCode,'COUPLED_SIMULATION_PROFILE',id);profile.projectTypes=['COMMERCIAL_INDUSTRIAL'];profile.parameters.financeMethodVersion='MODEL_FINANCIAL_STATEMENTS_V1';
  current.value=row;draft.value={contractVersion:'1.0.0',projectType:'COMMERCIAL_INDUSTRIAL',profile,models:Object.fromEntries(suiteModels.map(m=>[m,{sourceRevision:row.owners?.[m].owner.revision??0,changes:{}}])) as SuiteDraft['models'],commonFinance:{enabled:false,values:{}}};
  ownerView.value=row.owners??{};sourceText.value='[]';baseline=JSON.stringify([draft.value,sourceText.value]);
 });
}
async function save(){
 if(!draft.value||!current.value)return;
 await operation(async()=>{
  const refs:unknown=JSON.parse(sourceText.value);if(!Array.isArray(refs))throw Error('请核对数据来源。');
  const value=copySuiteValue(draft.value!);value.profile.projectTypes=[value.projectType];value.profile.sourceRefs=refs;
  const saved=await saveSuiteDraft(current.value!,value);const state=await fetchSuiteState(saved.countryCode,saved.presetKey);apply(state);await reload();message.value='草稿已保存，发布后才会生效。';
 });
}
async function validate(){
 if(!current.value)return;
 if(dirty.value){error.value='请先保存修改，再核对和发布。';return;}
 await operation(async()=>{const result=await validateSuite(current.value!);if(result.issues.length)throw Error('请补充公共参数或来源后重新核对。');fingerprint.value=result.validationFingerprint;message.value='核对通过，可以发布。';});
}
async function publish(){
 if(!current.value||!fingerprint.value||dirty.value)return;const identity=fingerprint.value;
 await operation(async()=>{const row=await publishSuite(current.value!,identity);apply(await fetchSuiteState(row.countryCode,row.presetKey));await reload();message.value='本分类整套参数已发布，桌面更新后可主动采用。';});
}
async function stop(){
 if(!current.value||!window.confirm('确定停用这套参数？已保存的项目不受影响。'))return;
 await operation(async()=>{const row=await stopSuite(current.value!);apply(await fetchSuiteState(row.countryCode,row.presetKey));await reload();message.value='已停用；历史资料保留。';});
}
async function remove(){
 if(!current.value||!window.confirm('确定从列表中移除？已保存的项目不受影响。'))return;
 await operation(async()=>{await removeSuite(current.value!);current.value=null;draft.value=null;await reload();message.value='已从列表中移除，已保存的项目不受影响。';});
}
async function refreshSources(selected?:PreviewModel){
 if(!current.value||!draft.value)return;
 await operation(async()=>{
  const fresh=await fetchSuiteState(props.countryCode,current.value!.presetKey,draft.value!.projectType);
  if(fresh.revision!==current.value!.revision)throw Error('其他人刚刚改过，请记下您的修改后重新读取。');
  const selectedModels=selected?[selected]:suiteModels;
  ownerView.value={...ownerView.value,...Object.fromEntries(selectedModels.map(m=>[m,fresh.owners?.[m]]))};
  for(const m of selectedModels)draft.value!.models[m].sourceRevision=fresh.owners?.[m].owner.revision??0;
  message.value='已读取原参数；本分类差异保留，保存并发布后才生效。';
 });
}
function inheritDieselNulls(){
 if(!draft.value||busy.value||model.value!=='DIESEL')return;
 let count=0;
 function clean(node:Record<string,unknown>){
  const result:Record<string,unknown>={};
  for(const [key,value] of Object.entries(node)){
   if(value===null){count++;continue;}
   if(value&&typeof value==='object'&&!Array.isArray(value)){
    const child=clean(value as Record<string,unknown>);
    if(Object.keys(child).length||!Object.keys(value).length)result[key]=child;
   }else result[key]=value;
  }
  return result;
 }
 draft.value.models.DIESEL.changes=clean(draft.value.models.DIESEL.changes);
 message.value=`已把柴油的 ${count} 个空项恢复为默认参数，请保存后发布。`;
}
function fieldText(f:typeof fields[number]){const v=draft.value?.profile.parameters[f.key];return presetPercentFields.includes(f.key as any)?referenceLossRatioToPercent(v,true):v==null?'':String(v);}
function fieldEdit(f:typeof fields[number],event:Event){
 if(!draft.value)return;const text=(event.target as HTMLInputElement).value;
 try{draft.value.profile.parameters[f.key]=text===''?null:f.type==='count'?Number(text):presetPercentFields.includes(f.key as any)?referenceLossPercentToRatio(text,true):text;error.value='';}catch(e){error.value=e instanceof Error?e.message:'请核对输入。';}
}
function commonEdit(field:typeof commonFields[number],event:Event){
 if(!draft.value)return;const text=(event.target as HTMLInputElement).value;
 draft.value.commonFinance.values[field.path]=text===''?null:field.schema.type==='boolean'?text==='true':field.schema.type==='integer'?Number(text):field.path==='expense.insuranceRatio'||field.path==='expense.managementRatio'?economicInput(text,{kind:'ratio'} as any):text;
}
async function changeClass(){
 if(!draft.value||!current.value||current.value.revision>0)return;
 draft.value.profile.projectTypes=[draft.value.projectType];
 for(const m of suiteModels)draft.value.models[m].changes={};
 await refreshSources();
}
watch(()=>props.countryCode,()=>{generation++;current.value=null;draft.value=null;void operation(reload);},{immediate:true});
onBeforeUnmount(()=>{alive=false;generation++;});
</script>
<template>
 <section class="suite-editor" :aria-busy="busy" aria-label="耦合测算整套默认参数">
  <p>户用、工商业、集中式各一套。只需要填写与默认参数不同的项目。</p>
  <p v-if="error" ref="errorBox" role="alert" tabindex="-1">{{error}}</p><p v-if="message" role="status">{{message}}</p><p v-if="busy" role="status">正在处理整套参数…</p>
  <template v-if="!draft">
   <div class="actions"><button type="button" class="primary" :disabled="busy" @click="create">新增整套参数</button><button type="button" :disabled="busy" @click="operation(reload)">刷新列表</button></div>
   <div class="table-scroll"><table><thead><tr><th>名称</th><th>项目分类</th><th>状态</th><th>操作</th></tr></thead><tbody>
    <tr v-for="row in rows" :key="row.presetKey"><td>{{(row.draft?.profile??row.current?.profile??row.legacyProfile)?.configuration.name?.replace(/^CN/,'')??row.presetKey}}</td><td>{{label(row.draft?.payload.projectType??row.current?.payload.projectType??row.legacyProfile?.configuration.projectTypes[0]??'')}}</td><td>{{status(row)}}</td><td><button type="button" data-suite-open :disabled="busy" @click="open(row)">编辑</button></td></tr>
   </tbody></table></div><p v-if="!rows.length&&!busy">当前没有可维护记录。</p>
  </template>
  <template v-else>
   <div class="actions"><button type="button" :disabled="busy" @click="back">返回列表</button><span>{{draft.profile.name?.replace(/^CN/,'')||'新增整套参数'}} · {{current?status(current):'草稿'}}</span></div>
   <fieldset :disabled="busy"><legend>本分类公共设置</legend><div class="fields">
    <label>名称<input v-model="draft.profile.name"></label><label>项目分类<select v-model="draft.projectType" data-suite-project-type :disabled="!!current?.revision" @change="changeClass"><option v-for="[id,name] in projectTypes" :key="id" :value="id">{{name}}</option></select></label>
    <label v-for="field in fields" :key="field.key" :id="'suite-'+field.key">{{field.label}} <span>{{field.unit}}</span><select v-if="field.options" :value="fieldText(field)" @change="fieldEdit(field,$event)"><option value="">未设置</option><option v-for="v in field.options" :key="v" :value="v">{{presetOptionLabels[v]??v}}</option></select><input v-else :value="fieldText(field)" @input="fieldEdit(field,$event)"></label>
   </div></fieldset>
   <nav class="tabs" role="tablist" aria-label="模型"><button v-for="m in suiteModels" :key="m" type="button" role="tab" :aria-selected="model===m" :disabled="busy" @click="model=m">{{suiteModelLabels[m]}}</button></nav>
   <nav class="tabs" role="tablist" aria-label="参数分类"><button v-for="[id,name] in suiteGroups" :key="id" type="button" role="tab" :data-suite-group="id" :aria-selected="group===id" :disabled="busy" @click="group=id">{{name}}</button></nav>
   <button v-if="model==='DIESEL'" type="button" data-suite-inherit-diesel-nulls :disabled="busy" @click="inheritDieselNulls">柴油空覆盖恢复继承</button>
   <CoupledModelParameterEditor v-if="group!=='COMMON'" :key="model+group" :model="model" :group="group" :project-type="draft.projectType" :source="ownerView[model]?.source.defaults??{}" v-model:changes="draft.models[model].changes" :disabled="busy"/>
   <fieldset v-else :disabled="busy"><legend>项目公共费用（仅综合计一次）</legend><label><input v-model="draft.commonFinance.enabled" type="checkbox">计入公共费用</label>
    <div v-if="draft.commonFinance.enabled" class="fields"><label v-for="field in commonFields" :key="field.path">{{field.label}}<select v-if="field.schema.enum||field.schema.type==='boolean'" :value="String(draft.commonFinance.values[field.path]??'')" @change="commonEdit(field,$event)"><option value="">未填写</option><template v-if="field.schema.type==='boolean'"><option value="true">是</option><option value="false">否</option></template><template v-else><option value="EQUAL_PRINCIPAL">等额本金</option><option value="ANNUITY">等额本息</option></template></select><input v-else :value="field.path==='expense.insuranceRatio'||field.path==='expense.managementRatio'?economicDisplay(draft.commonFinance.values[field.path],true):draft.commonFinance.values[field.path]??''" @input="commonEdit(field,$event)"></label></div>
    <p>公共费用只计入综合报表。比例填写 0 到 1 之间的小数。</p>
   </fieldset>
   <div class="actions"><button type="button" :disabled="busy" @click="refreshSources()">重新读取原参数</button><button type="button" data-suite-refresh-current :disabled="busy" @click="refreshSources(model)">重新读取当前模型原参数</button><span>设备数量和项目费用请按实际填写。</span></div>
   <SourceNotes v-model="sourceText" :disabled="busy"/>
   <div class="actions"><button type="button" class="primary" data-suite-save :disabled="busy" @click="save">保存整套草稿</button><button type="button" :disabled="busy||dirty||!current?.draft" @click="validate">核对</button><button type="button" class="primary" :disabled="busy||dirty||!fingerprint" @click="publish">发布整套</button><button type="button" :disabled="busy||current?.status!=='PUBLISHED'" @click="stop">停用</button><button type="button" class="danger" data-suite-remove :disabled="busy||!current?.revision" @click="remove">删除</button></div>
  </template>
 </section>
</template>
<style scoped>
.suite-editor{color:var(--yhc-text)}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem}label{display:grid;gap:.4rem}fieldset{border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);padding:1rem;margin-block:1rem}.actions,.tabs{display:flex;gap:.65rem;align-items:center;flex-wrap:wrap;margin-block:1rem}.tabs{gap:0}.tabs button{border-radius:0;background:var(--yhc-paper);border:1px solid transparent}.tabs button[aria-selected=true]{background:var(--yhc-surface);border-color:var(--yhc-control-line)}input,select,textarea,button{font:inherit;color:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);min-height:2.75rem;padding:.55rem;box-sizing:border-box}input,select,textarea{width:100%}input[type=checkbox]{width:auto;min-height:auto}.primary{background:var(--yhc-blue-action,#176197);color:var(--yhc-on-action,#fff)}button{cursor:pointer}.danger,[role=alert]{color:var(--yhc-danger)}button:disabled{opacity:.55;cursor:default}:is(button,input,select,textarea):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}p{line-height:1.6;color:var(--yhc-text-muted)}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse}td,th{padding:.75rem;text-align:left;border-bottom:1px solid var(--yhc-line)}
</style>
