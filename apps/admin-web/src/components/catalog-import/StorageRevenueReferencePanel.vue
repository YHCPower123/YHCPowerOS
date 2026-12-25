<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {acceptanceSession} from '../../lib/acceptanceSession';
import {catalogAction,createCatalogDraft,getCatalogValidation,restoreCatalogRecord,stopCatalogRecord,stopErrorText,updateCatalogDraft,type CatalogRecord} from '../../api/catalog';
import {listStorageRevenueReferences,storageRevenueFields,storageRuleFields,storageRevenuePayload,
 previewStorageRevenueMaintenance,confirmStorageRevenueMaintenance,type StorageMaintenancePreview} from '../../api/storageRevenueReference';
const props=defineProps<{countryCode:string;actorId:string;provinceObjectId:string;businessMonth:string;provinceLabel?:string}>();
const emit=defineEmits<{(e:'guard-change',value:boolean):void}>();
const rows=ref<CatalogRecord[]>([]),form=ref<Record<string,string>|null>(null),saved=ref<CatalogRecord|null>(null);
const busy=ref(false),dirty=ref(false),message=ref(''),ready=ref(false),publishReady=ref(false);
const maintenance=ref<{row:CatalogRecord;operation:'STOP'|'RESTORE'|'DELETE'}|null>(null),stopMonth=ref(''),unlock=ref('');
const maintenancePreview=ref<StorageMaintenancePreview|null>(null);
const scope=computed(()=>[props.countryCode,props.provinceObjectId,props.businessMonth].join(':'));
let epoch=0,alive=true,formScope='',sourceId='';
const staleForm=computed(()=>!!form.value&&formScope!==scope.value);
watch([busy,dirty,maintenance],()=>emit('guard-change',busy.value||dirty.value||!!maintenance.value),{flush:'sync'});
const price=(v:unknown)=>v===null||v===undefined||v===''?'待补':Number(v).toFixed(4);
function edited(){dirty.value=true;publishReady.value=false;message.value='';}
async function action(work:(current:()=>boolean)=>Promise<void>){
 if(busy.value)return;const ticket=epoch;busy.value=true;message.value='';
 try{await work(()=>alive&&ticket===epoch);}catch(e){if(alive&&ticket===epoch)message.value=e instanceof Error?e.message:'操作失败，输入已保留。';}
 finally{if(alive&&ticket===epoch)busy.value=false;}
}
async function read(current:()=>boolean){
 const value=await listStorageRevenueReferences(props.countryCode,props.provinceObjectId,props.businessMonth,props.actorId);
 if(current()){rows.value=value.records;ready.value=true;}
}
async function reload(){
 if(dirty.value||maintenance.value||!props.provinceObjectId)return;
 await action(async current=>{ready.value=false;await read(current);});
}
function begin(){
 if(busy.value||dirty.value||!props.provinceObjectId)return;
 sourceId=crypto.randomUUID();formScope=scope.value;saved.value=null;publishReady.value=false;
 form.value={countryCode:props.countryCode,regionObjectId:props.provinceObjectId,effectiveFromMonth:props.businessMonth,
  displayName:'',effectiveToMonthExclusive:'',sourceLocator:'',sourceVersion:'',sourceTypeCode:'USER_PROVIDED_REFERENCE'};
 dirty.value=true;message.value='';
}
function load(row:CatalogRecord){
 saved.value=row;formScope=scope.value;
 form.value=Object.fromEntries(Object.entries(row.data).map(([key,value])=>[key,value==null?'':String(value)]));
 const sources=row.release.sourceRefs as {sourceId?:string;locator?:string;version?:string;sourceTypeCode?:string}[]|undefined;
 sourceId=sources?.[0]?.sourceId??crypto.randomUUID();
 form.value.sourceLocator=sources?.[0]?.locator??'';form.value.sourceVersion=sources?.[0]?.version??'';form.value.sourceTypeCode=sources?.[0]?.sourceTypeCode??'USER_PROVIDED_REFERENCE';
 dirty.value=false;publishReady.value=false;
}
async function open(row:CatalogRecord){
 if(dirty.value||maintenance.value)return;
 await action(async current=>{const draft=row.release.status==='PUBLISHED'
  ?await catalogAction('storage-revenue-references',String(row.release.releaseId),'copy',props.actorId):row;
  if(current())load(draft);});
}
async function save(){
 if(!form.value||staleForm.value)return;
 await action(async current=>{
  const payload=storageRevenuePayload(form.value!,sourceId,saved.value??undefined);
  const result=saved.value?await updateCatalogDraft('storage-revenue-references',String(saved.value.release.releaseId),payload,props.actorId)
   :await createCatalogDraft('storage-revenue-references',payload,props.actorId);
  if(!current())return;load(result);message.value='储能收益参数草稿已保存，尚未发布。';
  try{await read(current);}catch{if(current())message.value+=' 列表未刷新，请重新读取核对。';}
 });
}
async function prepare(){
 if(!saved.value||dirty.value||staleForm.value)return;
 await action(async current=>{const issues=await getCatalogValidation('storage-revenue-references',String(saved.value!.release.releaseId),props.actorId);
  if(current()){publishReady.value=!issues.some(i=>i.severity==='BLOCK');message.value=issues.map(i=>i.message).join('；')||'请核对省份、生效月份和计价规则，然后发布。';}});
}
async function publish(){
 if(!saved.value||dirty.value||!publishReady.value||staleForm.value)return;
 await action(async current=>{
  publishReady.value=false;const result=await catalogAction('storage-revenue-references',String(saved.value!.release.releaseId),'publish',props.actorId);
  if(!current())return;form.value=null;saved.value=null;message.value='已发布，已保存的项目和用户手动填写的内容不变。';
  try{await read(current);}catch{if(current())message.value+=' 列表未刷新，请重新读取核对，不要重复发布。';}
 });
}
function startMaintenance(row:CatalogRecord,operation:'STOP'|'RESTORE'|'DELETE'){
 if(busy.value||dirty.value)return;maintenance.value={row,operation};stopMonth.value=props.businessMonth;unlock.value='';maintenancePreview.value=null;
}
function closeMaintenance(){maintenance.value=null;maintenancePreview.value=null;unlock.value='';}
async function changeStop(){
 const target=maintenance.value;if(!target||target.operation==='DELETE'||target.operation==='STOP'&&!stopMonth.value)return;
 const id=String(target.row.release.releaseId),stop=target.operation==='STOP';
 await action(async current=>{
  try{if(stop)await stopCatalogRecord('storage-revenue-references',id,stopMonth.value,props.actorId);else await restoreCatalogRecord('storage-revenue-references',id,props.actorId);}
  catch(cause){throw Error(stopErrorText(cause,stop?'没有停用成功，请刷新后重试。':'没有恢复成功，请刷新后重试。'));}
  if(!current())return;closeMaintenance();message.value=stop?'已从所选月份起停用，以前的月份保留。':'已恢复，新的测算会重新使用。';
  try{await read(current);}catch{if(current())message.value+=' 列表未刷新，请重新读取核对。';}
 });
}
async function previewMaintenance(){
 const target=maintenance.value;if(!target||target.operation!=='DELETE')return;
 await action(async current=>{const value=await previewStorageRevenueMaintenance(String(target.row.release.releaseId),'DELETE',
  null,props.actorId,unlock.value);if(current())maintenancePreview.value=value;});
}
async function confirmMaintenance(){
 const preview=maintenancePreview.value;if(!preview||preview.blockingReferences.length)return;
 await action(async current=>{
  maintenancePreview.value=null;
  await confirmStorageRevenueMaintenance(preview,props.actorId,unlock.value);
  if(!current())return;closeMaintenance();form.value=null;saved.value=null;message.value='规则已删除。';
  try{await read(current);}catch{if(current())message.value+=' 列表未刷新，请重新读取核对，不要重复操作。';}
 });
}
watch(scope,()=>{
 epoch++;busy.value=false;rows.value=[];ready.value=false;publishReady.value=false;closeMaintenance();
 if(dirty.value){message.value='地区或月份已变化，未保存输入已保留；请先返回原筛选保存或关闭编辑。';return;}
 form.value=null;saved.value=null;message.value='';void reload();
},{immediate:true});
watch(acceptanceSession,()=>{epoch++;busy.value=false;publishReady.value=false;closeMaintenance();message.value='登录状态已变化，输入已保留；请重新读取后核对。';});
onBeforeUnmount(()=>{alive=false;epoch++;unlock.value='';emit('guard-change',false);});
</script>
<template><section class="storage-rules" data-storage-rule-panel :aria-busy="busy">
<h2>储能收益参考</h2><p>没有确定的数字请留空，项目的服务量由用户填写。</p>
<p role="status">{{message||(!provinceObjectId?'请选择省份。':busy?'正在处理…':'')}}</p>
<div class="actions"><button type="button" :disabled="busy||dirty||!!maintenance||!provinceObjectId" @click="reload">重新读取储能收益参数</button>
<button type="button" data-storage-rule-new :disabled="busy||dirty||!!maintenance||!provinceObjectId" @click="begin">新增储能收益参考</button></div>
<div class="table-scroll"><table><caption>{{provinceLabel||'所选省份'}} · 储能收益参考</caption><thead><tr><th>名称</th><th>生效月份</th><th>截止 / 停用月份</th><th>容量基准<br>元/kW·年</th><th>基准时长<br>小时</th><th>调峰服务价<br>元/kWh</th><th>调频里程价<br>元/kW里程</th><th>状态</th><th>操作</th></tr></thead><tbody>
<tr v-for="row in rows" :key="String(row.release.releaseId)"><th>{{row.data.displayName}}</th><td>{{row.data.effectiveFromMonth}}</td><td>{{(row.release.stoppedFromMonth?`${row.release.stoppedFromMonth} 起停用`:'')||row.release.businessEndMonth||row.data.effectiveToMonthExclusive||'未设截止'}}</td>
<td>{{price(row.data.capacityPriceCnyPerKwYear)}}</td><td>{{row.data.peakReferenceDurationHours??'待补'}}</td><td>{{price(row.data.peakServicePriceCnyPerKwh)}}</td><td>{{price(row.data.frequencyMileagePriceCnyPerKw)}}</td><td>{{row.release.status==='DRAFT'?'草稿':'已发布'}}</td>
<td><div class="actions"><button type="button" :disabled="busy||dirty||!!maintenance" @click="open(row)">{{row.release.status==='DRAFT'?'编辑':'修改'}}</button>
<button v-if="row.release.status==='PUBLISHED'" type="button" :disabled="busy||dirty||!!maintenance" @click="startMaintenance(row,row.release.stoppedFromMonth?'RESTORE':'STOP')" :class="{danger:!row.release.stoppedFromMonth}">{{row.release.stoppedFromMonth?'恢复':'停用'}}</button>
<button type="button" :disabled="busy||dirty||!!maintenance" @click="startMaintenance(row,'DELETE')" class="danger">删除</button></div></td></tr>
<tr v-if="!rows.length"><td colspan="9">{{ready?'这个省还没有储能收益参考。':'读取失败，请重新读取。'}}</td></tr>
</tbody></table></div>
<form v-if="form" @submit.prevent="save" @input="edited" @change="edited">
<fieldset :disabled="busy||staleForm"><legend>储能收益参数草稿</legend><div class="fields">
<label>规则名称<input v-model="form.displayName" data-storage-rule="displayName" required></label>
<label>生效月份<input v-model="form.effectiveFromMonth" data-storage-rule="effectiveFromMonth" type="month" required></label>
<label>截止月份（不含，可留空）<input v-model="form.effectiveToMonthExclusive" type="month"></label>
<label v-for="[key,label] in storageRevenueFields" :key="key">{{label}}<input v-model="form[key]" :data-storage-rule="key" inputmode="decimal"></label>
<label v-for="[key,label,choices] in storageRuleFields" :key="key">{{label}}<select v-model="form[key]" :data-storage-rule="key"><option value="">未明确，留空</option><option v-for="[value,text] in choices" :key="value" :value="value">{{text}}</option></select></label>
<label>来源类型<select v-model="form.sourceTypeCode"><option value="USER_PROVIDED_REFERENCE">人工提供参考</option><option value="OFFICIAL_DOCUMENT">已核清官方文件</option></select></label><label>来源和说明<input v-model="form.sourceLocator" data-storage-rule="sourceLocator" required></label><label>版本或日期<input v-model="form.sourceVersion"></label>
</div></fieldset><div class="actions"><button type="submit" :disabled="busy||staleForm">保存草稿</button><button type="button" :disabled="busy||dirty||!saved||staleForm" @click="prepare">核对并准备发布</button>
<button type="button" :disabled="busy" @click="form=null;saved=null;dirty=false;publishReady=false">关闭编辑（放弃未保存输入）</button></div></form>
<aside v-if="publishReady"><p>确认发布 {{form?.displayName}}？已保存的项目不变。</p><button type="button" :disabled="busy" @click="publish">确认发布</button><button type="button" :disabled="busy" @click="publishReady=false">取消</button></aside>
<aside v-if="maintenance&&maintenance.operation!=='DELETE'" data-storage-rule-stop><h3>{{maintenance.operation==='STOP'?'停用':'恢复'}}：{{maintenance.row.data.displayName}}</h3>
<p>{{maintenance.operation==='STOP'?'从所选月份起停用，以前的月份和已保存的项目不变，停用后可以恢复。':'恢复后，新的测算会重新使用，已保存的项目不变。'}}</p>
<label v-if="maintenance.operation==='STOP'">从哪个月开始停用<input v-model="stopMonth" type="month" :disabled="busy"></label>
<div class="actions"><button type="button" :disabled="busy||maintenance.operation==='STOP'&&!stopMonth" @click="changeStop">{{maintenance.operation==='STOP'?'确认停用':'确认恢复'}}</button><button type="button" :disabled="busy" @click="closeMaintenance">取消</button></div></aside>
<aside v-else-if="maintenance"><h3>删除：{{maintenance.row.data.displayName}}</h3>
<label>删除密码<input v-model="unlock" type="password" autocomplete="off" :disabled="busy" @input="maintenancePreview=null"></label>
<div class="actions"><button type="button" :disabled="busy||!unlock" @click="previewMaintenance">预览影响</button><button type="button" :disabled="busy" @click="closeMaintenance">取消</button></div>
<template v-if="maintenancePreview"><p>{{maintenancePreview.blockingReferences.length?'还有其他数据在使用，不能删除。':'可以删除。'}}</p>
<button type="button" :disabled="busy||maintenancePreview.blockingReferences.length>0" @click="confirmMaintenance">确认永久删除此条规则</button></template></aside>
</section></template>
<style scoped>
:is(th,td):nth-last-child(2){white-space:nowrap}
.storage-rules{padding:1rem;margin-block:1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface);color:var(--yhc-text)}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:1rem}label{display:grid;gap:.4rem;min-width:0}input,select,button{font:inherit;min-height:44px;padding:.5rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:inherit;box-sizing:border-box;min-width:0}button{cursor:pointer}button:disabled{opacity:.55;cursor:default}.actions{display:flex;gap:.6rem;flex-wrap:wrap;margin-block:.6rem}fieldset{min-width:0;border:1px solid var(--yhc-line)}p{line-height:1.6}aside{border:2px solid var(--yhc-blue-action);padding:1rem;margin-block:1rem}.table-scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{border:1px solid var(--yhc-line);padding:.6rem;text-align:left}caption{text-align:left;font-weight:700;padding:.5rem}:is(input,select,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
</style>
