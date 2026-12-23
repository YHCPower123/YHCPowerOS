<script setup lang="ts">
// Scoped modal overrides below deliberately avoid global editor/control selectors.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import LoadPreview from "./LoadPreview.vue";
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../api/energyUnit';
import { rollingLoadWindow, getLoadPolicy, getDeletePreview, mutateLoadPolicy, listLoadConfigurations, getCalendarPreset, previewLoadPolicy, validDraft, parameterKeys, approvedMonthlyProfile, parseProductionCalendarFile,
  type AdminPolicyState, type DeletePreview, type PolicyDraft, type ParameterKey } from "../../api/loadPolicy";

const country=ref("CN"), state=ref<AdminPolicyState|null>(null), busy=ref(false);
const editor=ref<PolicyDraft|null>(null), error=ref(""), message=ref("");
const nonProductionPercent=ref('');
const dailyParameterKeys=parameterKeys.filter(key=>key!=='nonProductionLoadRatio');
// UI percentage projection only; the existing schedule ratio remains the saved truth.
function shiftPercent(value:string,places:number):string{
 const raw=value.trim();if(!raw)return '';
 if(!/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(raw)||raw.length>64)return '!invalid-percent';
 const [whole='',fraction='']=raw.split('.');let digits=whole+fraction,point=whole.length+places;
 if(point<=0){digits='0'.repeat(1-point)+digits;point=1;}
 if(point>=digits.length)digits+='0'.repeat(point-digits.length);
 const integer=digits.slice(0,point).replace(/^0+(?=\d)/,'')||'0',decimal=digits.slice(point).replace(/0+$/,'');
 return integer+(decimal?'.'+decimal:'');
}
watch(()=>editor.value?.defaultParameters.productionSchedule,schedule=>{nonProductionPercent.value=schedule?shiftPercent(schedule.nonProductionLoadRatio,2):'';});
function updateNonProduction(event:Event){
 nonProductionPercent.value=(event.target as HTMLInputElement).value;
 if(editor.value)editor.value.defaultParameters.productionSchedule.nonProductionLoadRatio=shiftPercent(nonProductionPercent.value,-2);
}
const configurations=ref<Awaited<ReturnType<typeof listLoadConfigurations>>['items']>([]), selectedId=ref('');
const confirmation=ref<"stop"|"delete"|null>(null), preview=ref<DeletePreview|null>(null);
const confirmationTarget=ref<{country:string;expectedPolicyId:string;expectedRevision:number}|null>(null),confirmationTrigger=ref<HTMLElement|null>(null),confirmationDialog=ref<HTMLElement|null>(null);
const confirmButton=ref<HTMLButtonElement|null>(null), createButton=ref<HTMLButtonElement|null>(null);
const labels:Record<ParameterKey,string>={normalDailyVariation:"正常日 · 日随机比例",normalHourlyVariation:"正常日 · 小时随机比例",
  holidayDailyVariation:"节假日 · 日随机比例",holidayHourlyVariation:"节假日 · 小时随机比例",nonProductionLoadRatio:"停工负荷比例"};
const formal=computed(()=>state.value?.current.status==="PUBLISHED"?state.value.current:null);
const shiftFilter=ref('');
const categories=['正常白班','白班+晚班','晚班+夜班','三班两倒','其他排班'];
// This iteration has one confirmed industry. Existing records are displayed
// consistently without rewriting their drafts, releases or project snapshots.
const generalIndustry='通用行业',industryFilter=ref(generalIndustry);
const shown=computed(()=>industryFilter.value!==generalIndustry?[]:configurations.value.filter(row=>!shiftFilter.value||((row.draft?.defaultParameters.configurationInfo??row.current.defaultParameters?.configurationInfo)?.shiftCategory??'其他排班')===shiftFilter.value));
const periodWindow=ref(rollingLoadWindow());
const previewView=ref(false),previewYear=ref(new Date().getFullYear()),previewEnergy=ref(''),previewMode=ref<'ANNUAL_ENERGY'|'MONTHLY_ENERGY'>('ANNUAL_ENERGY'),previewMonth=ref(new Date().getMonth()||12);
const previewResult=ref<{monthlyTargets:{period:string;energyKwh:string}[];hours:unknown[][]}|null>(null);
const energyUnit=ref<EnergyUnit>(readEnergyUnit());
watch(energyUnit,(unit,previous)=>{saveEnergyUnit(unit);try{previewEnergy.value=convertEnergy(previewEnergy.value,previous,unit);}catch{error.value='请输入有效的电量数值。';}previewResult.value=null;});
const modal=ref<HTMLElement|null>(null),previousFocus=ref<HTMLElement|null>(null),list=ref<HTMLElement|null>(null);
async function editRow(id:string,event?:Event){if(busy.value||confirmation.value||editor.value)return;const trigger=event?.currentTarget as HTMLElement|null;selectedId.value=id;await refresh();if(state.value?.policyId===id&&!error.value)await start(trigger??undefined);}
function focusDialog(trigger?:HTMLElement){previousFocus.value=trigger??document.activeElement as HTMLElement;void nextTick(()=>modal.value?.focus());previewView.value=false;previewResult.value=null;}
function trap(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();if(!busy.value)cancelEdit();return;}if(event.key!=='Tab')return;
 const nodes=Array.from(modal.value?.querySelectorAll<HTMLElement>('button,input,select,textarea,summary')??[]).filter(node=>{
  if(node.matches(':disabled'))return false;for(let parent:HTMLElement|null=node;parent&&parent!==modal.value;parent=parent.parentElement){if(parent.hidden||parent.style.display==='none')return false;if(parent.tagName==='DETAILS'&&!parent.hasAttribute('open')&&node.tagName!=='SUMMARY')return false;}return true;
 });
 if(!nodes?.length)return;const first=nodes[0]!,last=nodes[nodes.length-1]!;
 if(event.shiftKey&&(document.activeElement===first||document.activeElement===modal.value)){event.preventDefault();last.focus();}
 else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
}
async function generatePreview(){
 if(!editor.value||busy.value)return;
 const target=editor.value;
 await execute(async()=>{previewResult.value=null;periodWindow.value=rollingLoadWindow();const {periods,...window}=periodWindow.value;const result=await previewLoadPolicy(country.value,{draft:cloneDraft(target),year:previewYear.value,...window,inputMode:previewMode.value,energy:convertEnergy(previewEnergy.value,energyUnit.value,'kWh'),billingMonth:previewMode.value==='MONTHLY_ENERGY'?periods.find(period=>Number(period.slice(5))===previewMonth.value)??null:null});if(editor.value===target)previewResult.value=result;});
}
watch([previewYear,previewEnergy,previewMode,previewMonth],()=>{previewResult.value=null;});
function chooseHoliday(id:string,rest:boolean){const settings=editor.value?.defaultParameters.productionSettings;if(!settings||busy.value)return;settings.holidaySelections={...settings.holidaySelections,[id]:rest};previewResult.value=null;}
function holidayRest(id:string){const settings=editor.value?.defaultParameters.productionSettings;return settings?.holidaySelections?.[id]??settings?.statutoryHolidayEnabled??true;}

const calendarYear=ref(2026),newCalendarYear=ref(2026);
const activeCalendarYear=computed(()=>editor.value?.defaultParameters.productionCalendar?.years.find(row=>row.year===calendarYear.value));
const calendarView=computed(()=>state.value?.draft?.defaultParameters.productionCalendar??formal.value?.defaultParameters?.productionCalendar);
function markCalendarManual(){
 const source=editor.value?.defaultParameters.productionCalendar,row=activeCalendarYear.value;
 if(!source||!row)return;
 row.sourceKind='MANUAL';source.calendarVersion='USER_PRODUCTION_CALENDAR_V1';
}
function syncHolidayDates(){
 const row=activeCalendarYear.value;if(!row)return;
 for(const group of row.holidayGroups){const dates=group.dates.filter(Boolean).sort();group.startDate=dates[0]??'';group.endDate=dates.at(-1)??'';}
 row.holidays=row.holidayGroups.flatMap(group=>group.dates);markCalendarManual();
}
async function addCalendarYear(){
 if(!editor.value||busy.value)return;
 const year=newCalendarYear.value;
 if(!Number.isInteger(year)||year<1||year>9999){error.value='请输入有效年份。';return;}
 const source=editor.value.defaultParameters.productionCalendar??{countryCode:country.value,calendarVersion:'USER_PRODUCTION_CALENDAR_V1',years:[]};
 if(source.years.some(row=>row.year===year)){calendarYear.value=year;error.value='该年份已经存在，请直接编辑。';return;}
 const target=editor.value;
 await execute(async()=>{
  const preset=await getCalendarPreset(country.value,year);if(editor.value!==target)return;
  source.years.push(preset?.years[0]??{year,sourceKind:'MANUAL',documentNumber:'',publishedDate:null,sourceUrl:null,evidenceUrl:null,coverageStatus:'COMPLETE',holidays:[],adjustedWorkdays:[],holidayGroups:[]});
  source.calendarVersion='USER_PRODUCTION_CALENDAR_V1';target.defaultParameters.productionCalendar=source;calendarYear.value=year;error.value='';
 });
}
function deleteCalendarYear(){
 const source=editor.value?.defaultParameters.productionCalendar;if(!source)return;
 source.years=source.years.filter(row=>row.year!==calendarYear.value);
 if(!source.years.length){delete editor.value!.defaultParameters.productionCalendar;return;}
 source.calendarVersion='USER_PRODUCTION_CALENDAR_V1';calendarYear.value=source.years[0]!.year;
}
function addHoliday(){
 const row=activeCalendarYear.value;if(!row)return;
 row.holidayGroups.push({id:country.value+'-'+row.year+'-'+crypto.randomUUID(),name:'',year:row.year,startDate:'',endDate:'',dates:['']});
 syncHolidayDates();
}
function deleteHoliday(index:number){activeCalendarYear.value?.holidayGroups.splice(index,1);syncHolidayDates();}
function addHolidayDate(index:number){activeCalendarYear.value?.holidayGroups[index]?.dates.push('');syncHolidayDates();}
function deleteHolidayDate(index:number,dateIndex:number){
 const row=activeCalendarYear.value;if(!row)return;
 const group=row.holidayGroups[index];if(!group)return;group.dates.splice(dateIndex,1);
 if(!group.dates.length)row.holidayGroups.splice(index,1);syncHolidayDates();
}
function addWorkday(){activeCalendarYear.value?.adjustedWorkdays.push('');markCalendarManual();}
function deleteWorkday(index:number){activeCalendarYear.value?.adjustedWorkdays.splice(index,1);markCalendarManual();}


function newDraft():PolicyDraft{
  // Editing convenience only: this function is called by an explicit new action, never GET/mount.
  return {name:"系统默认配置",systemDefault:configurations.value.length===0,policy:{loadAlgorithmVersion:"5.0.0",initializationAlgorithm:"SHA256_TRIANGLE_V1",distribution:"SYMMETRIC_TRIANGLE",
    ratioDecimalPlaces:6,afternoon:{low:"0.9",high:"1.1"},evening:{low:"0.7",high:"0.9"},night:{low:"0.6",high:"0.8"},monthly:{low:"0.9",high:"1.1"}},
    defaultParameters:{configurationInfo:{description:'',shiftCategory:'其他排班'},monthlyProfile:approvedMonthlyProfile(),
      productionSettings:{shiftType:'白班',restLoadRatio:'0.7',weekendRatio:'0.6',statutoryHolidayRatio:'0.3',statutoryHolidayEnabled:true,weeklyRestType:'双休',
        shifts:[{id:'morning',enabled:true,startHour:8,endHour:12,baseLoadRatioPercent:'100',newProjectRandomAmplitudePercent:'0'},{id:'afternoon',enabled:true,startHour:13,endHour:18,baseLoadRatioPercent:'100',newProjectRandomAmplitudePercent:'10'},{id:'evening',enabled:false,startHour:19,endHour:23,baseLoadRatioPercent:'80',newProjectRandomAmplitudePercent:'10'},{id:'night',enabled:false,startHour:0,endHour:6,baseLoadRatioPercent:'70',newProjectRandomAmplitudePercent:'10'}]},
      productionSchedule:{normalDailyVariation:"0.2",normalHourlyVariation:"0.2",
      holidayDailyVariation:"0.2",holidayHourlyVariation:"0.2",nonProductionLoadRatio:"0.1"}}};
}
function expected(){
  if(!state.value?.policyId)throw new Error("LOAD_POLICY_NOT_FOUND");
  return {expectedPolicyId:state.value.policyId,expectedRevision:state.value.revision};
}
function friendly(reason:unknown):string{
  const code=reason instanceof Error?reason.message:"LOAD_POLICY_REQUEST_FAILED";
  if(code==="LOAD_POLICY_REVISION_CONFLICT"||code==="LOAD_POLICY_DELETE_PREVIEW_CHANGED")
    return "其他人刚刚改过。您没保存的内容还在，请刷新核对后再操作。";
  if(code==="LOAD_POLICY_RESPONSE_INVALID")return "负荷规则读取不完整，请刷新后重试。";
  if(code==="LOAD_POLICY_STORAGE_UNAVAILABLE")return "负荷规则存储暂不可用，请重试。";
  if(code.startsWith("DENIED_"))return "当前账号没有修改负荷规则的权限。";
  return "操作未完成："+code+"。";
}
async function execute(action:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;error.value="";message.value="";
  try{await action();}catch(reason){error.value=friendly(reason);}finally{busy.value=false;}
}
async function refresh(){
  await execute(async()=>{state.value=null;const catalog=await listLoadConfigurations(country.value);configurations.value=catalog.items;
    if(selectedId.value&&!catalog.items.some(row=>row.policyId===selectedId.value))selectedId.value='';
    selectedId.value=selectedId.value||catalog.systemDefaultId||'';
    state.value=await getLoadPolicy(country.value,selectedId.value||undefined);calendarYear.value=calendarView.value?.years.at(-1)?.year??newCalendarYear.value;});
}
async function countryChanged(){selectedId.value='';await refresh();}
async function prepareCalendar(){
 const target=editor.value;if(!target||target.defaultParameters.productionCalendar)return;
 await execute(async()=>{const source=await getCalendarPreset(country.value,newCalendarYear.value);if(editor.value===target&&source){target.defaultParameters.productionCalendar=source;calendarYear.value=newCalendarYear.value;}});
}
async function createNamed(){state.value=null;selectedId.value='';editor.value=newDraft();editor.value.name='';editor.value.systemDefault=false;focusDialog();await prepareCalendar();}
async function start(trigger?:HTMLElement){
  error.value="";message.value="";
  const source=state.value?.draft;
  const metadata=configurations.value.find(row=>row.policyId===state.value?.policyId);
  if(source)editor.value=cloneDraft({...source,name:source.name??metadata?.name??'系统默认配置',systemDefault:source.systemDefault??metadata?.systemDefault??false});
  else if(formal.value?.policySnapshot&&formal.value.defaultParameters){
    const {policyId:_,policyVersion:__,...policy}=formal.value.policySnapshot;
    editor.value=cloneDraft({policy,defaultParameters:formal.value.defaultParameters,name:state.value?.name??metadata?.name??'系统默认配置',systemDefault:state.value?.systemDefault??metadata?.systemDefault??false});
  }else editor.value=newDraft();
  editor.value.defaultParameters.configurationInfo??={description:'',shiftCategory:'其他排班'};
  const parameters=editor.value.defaultParameters;
  if(parameters.monthlyProfile)parameters.monthlyProfile.newProjectRandomAmplitudePercent??=Array(12).fill('10');
  const bases={morning:'100',afternoon:'100',evening:'80',night:'70'};
  for(const shift of parameters.productionSettings?.shifts??[]){
    if(shift.baseLoadRatioPercent===undefined&&shift.newProjectRandomAmplitudePercent===undefined){shift.baseLoadRatioPercent=bases[shift.id];shift.newProjectRandomAmplitudePercent=shift.id==='morning'?'0':'10';}
  }
  focusDialog(trigger);
  calendarYear.value=editor.value.defaultParameters.productionCalendar?.years.at(-1)?.year??newCalendarYear.value;
  await prepareCalendar();
}
function cloneDraft(value:PolicyDraft):PolicyDraft{
  // Validated JSON DTOs contain only strings/numbers; detach Vue proxies without numeric conversion.
  return JSON.parse(JSON.stringify(value)) as PolicyDraft;
}
function restoreListFocus(){
 const retained=previousFocus.value;
 const row=Array.from(list.value?.querySelectorAll<HTMLTableRowElement>('tbody tr[data-policy-id]')??[]).find(row=>row.dataset.policyId===selectedId.value);
 (retained?.isConnected?retained:row?.querySelector<HTMLButtonElement>('button')??createButton.value)?.focus();
}
function cancelEdit(){editor.value=null;error.value="";message.value="未保存的修改已取消。";void nextTick(restoreListFocus);}
async function loadCalendar(event:Event){
  const input=event.target as HTMLInputElement,file=input.files?.[0],target=editor.value;
  if(!file||!target||busy.value)return;
  await execute(async()=>{
    if(file.size>262144)throw new Error('LOAD_CALENDAR_INPUT_INVALID');
    const source=parseProductionCalendarFile(JSON.parse(await file.text()),country.value);
    if(editor.value!==target)return;
    target.defaultParameters.productionCalendar=source;
    calendarYear.value=source.years.at(-1)!.year;
    message.value='节假日已放入草稿，请保存并发布。';
  });
  input.value='';
}
async function save(){
  if(!editor.value)return;
  if(!validDraft(editor.value,country.value)){
    error.value="非生产班次负荷比例须为 0–100%，最多四位小数。四个随机比例须为 0–0.5、月份权重须为正数，最多六位小数。日历日期须合法、与所选年份一致，假期与补班不能重叠或重复。";
    return;
  }
  const body=cloneDraft(editor.value);
  await execute(async()=>{
    state.value=await mutateLoadPolicy(country.value,state.value?.policyId?"save":"create",
      state.value?.policyId?{...body,...expected()}:body);
    selectedId.value=state.value.policyId??'';configurations.value=(await listLoadConfigurations(country.value)).items;
    editor.value=null;message.value="草稿已保存，发布后才会生效。";
  });
  if(!editor.value){await nextTick();restoreListFocus();}
}
async function publish(){
  await execute(async()=>{
    state.value=await mutateLoadPolicy(country.value,"publish",expected());
    configurations.value=(await listLoadConfigurations(country.value)).items;
    message.value="已发布，新的测算会使用，已保存的项目不变。";
  });
}
async function publishEditor(){await save();if(!editor.value&&state.value?.draft&&!error.value)await publish();}
async function confirmStop(){
  confirmationTarget.value={country:country.value,...expected()};confirmationTrigger.value=document.activeElement as HTMLElement;
  confirmation.value="stop";await nextTick();confirmButton.value?.focus();
}
async function prepareDelete(){
  const target={country:country.value,...expected()};confirmationTrigger.value=document.activeElement as HTMLElement;
  await execute(async()=>{preview.value=await getDeletePreview(target.country,target.expectedPolicyId);if(preview.value.policyId!==target.expectedPolicyId)throw new Error('LOAD_POLICY_RESPONSE_INVALID');confirmationTarget.value={country:target.country,expectedPolicyId:target.expectedPolicyId,expectedRevision:preview.value.revision};confirmation.value="delete";
    await nextTick();confirmButton.value?.focus();});
}
async function dismiss(){
  confirmation.value=null;preview.value=null;confirmationTarget.value=null;await nextTick();
  (confirmationTrigger.value?.isConnected?confirmationTrigger.value:modal.value)?.focus();
}
function trapConfirmation(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!busy.value)void dismiss();return;}
 if(event.key!=='Tab')return;
 const nodes=Array.from(confirmationDialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]),first=nodes[0],last=nodes.at(-1);
 if(!first||!last)return;if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
}
async function confirm(){
  const action=confirmation.value,target=confirmationTarget.value;
  if(!action||!target)return;
  let succeeded=false;
  await execute(async()=>{
    const expectedTarget={expectedPolicyId:target.expectedPolicyId,expectedRevision:target.expectedRevision};
    const body=action==="delete"?{...expectedTarget,previewDigest:preview.value!.previewDigest}:expectedTarget;
    state.value=await mutateLoadPolicy(target.country,action,body);
    configurations.value=(await listLoadConfigurations(target.country)).items;
    confirmation.value=null;preview.value=null;confirmationTarget.value=null;editor.value=null;
    message.value=action==="delete"?"已永久删除。":"已停用。";
    succeeded=true;
  });
  if(succeeded){await nextTick();restoreListFocus();}
}
onMounted(refresh);
</script>
<style scoped>
.configuration-dialog.configuration-dialog{font-size:.875rem;line-height:1.45;padding:1.1rem;--yhc-control-height:2.35em;--yhc-control-height-mobile:2.35em}
.configuration-dialog h3{font-size:1.1em;margin:0 0 .6em}
.configuration-dialog h4{font-size:1em}
.configuration-dialog label{min-width:0;gap:.3em;align-content:start}
.configuration-dialog small,.configuration-dialog .hint{font-size:.9em}
.configuration-dialog input,.configuration-dialog select,.configuration-dialog button{min-height:2.35em;padding:.35em .55em;box-sizing:border-box;font:inherit}
.configuration-dialog textarea{min-width:0;width:100%;box-sizing:border-box;font:inherit}
.configuration-dialog input[type=checkbox]{width:1.1em;height:1.1em;min-height:0;min-width:0;padding:0;flex:none;accent-color:var(--yhc-blue-action)}
.configuration-dialog label:has(>input[type=checkbox]){display:flex;align-items:center;gap:.5em}
.load-configuration-editor{display:grid;grid-template-columns:minmax(0,1fr);gap:1rem}
.load-configuration-editor>.configuration-columns{margin:0;gap:1rem;align-items:start}
.configuration-dialog .configuration-columns>section{padding:.8rem}
.configuration-dialog .configuration-columns label{margin-bottom:.25em}
.configuration-dialog .configuration-columns .shift-edit-grid{grid-template-columns:repeat(2,minmax(0,1fr));padding:.6em 0;border-bottom:1px solid var(--yhc-line)}
.configuration-dialog .shift-edit-grid>label:first-child{grid-column:1/-1}
.configuration-dialog .month-edit-grid{grid-template-columns:repeat(6,minmax(0,1fr));gap:.8rem}
.configuration-dialog .month-edit-grid>div{min-width:0}
@media(max-width:65rem){.configuration-dialog .month-edit-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:40rem){.modal-backdrop{padding:.5rem}.configuration-dialog{padding:.8rem;max-height:calc(100vh - 1rem)}.configuration-dialog .month-edit-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>

<template>
  <section class="policy-panel" data-load-policy-panel :aria-busy="busy">
    <header class="list-toolbar">
      <label>国家
        <select aria-label="规则国家" v-model="country" :disabled="busy || !!editor || !!confirmation" @change="countryChanged"><option value="CN">中国</option><option value="VN">越南</option></select>
        <datalist id="load-policy-countries"><option value="CN">中国</option><option value="VN">越南</option></datalist>
      </label>
      <label>行业<select aria-label="行业筛选" v-model="industryFilter"><option :value="generalIndustry">{{generalIndustry}}</option></select></label>
      <label>排班分类<select v-model="shiftFilter"><option value="">全部</option><option v-for="category in categories" :key="category">{{category}}</option></select></label>
      <button ref="createButton" type="button" class="primary list-toolbar-end" :disabled="busy||!!editor||!!confirmation" @click="createNamed">新增配置</button>
    </header>
    <div ref="list" class="table-scroll"><table aria-label="负荷配置列表"><thead><tr><th>配置名称</th><th>行业</th><th>排班分类</th><th>配置简介</th><th>状态</th><th>操作</th></tr></thead><tbody>
     <tr v-for="row in shown" :key="row.policyId" :data-policy-id="row.policyId"><td>{{row.name}}</td><td>{{generalIndustry}}</td><td>{{(row.draft?.defaultParameters.configurationInfo??row.current.defaultParameters?.configurationInfo)?.shiftCategory??'其他排班'}}</td><td>{{(row.draft?.defaultParameters.configurationInfo??row.current.defaultParameters?.configurationInfo)?.description||'-'}}</td><td>{{row.current.status==='PUBLISHED'?'已发布':row.current.revision>0?'已停用':'草稿'}}{{row.draft?' · 草稿':''}}</td><td><button type="button" :disabled="busy||!!editor||!!confirmation" @click="editRow(row.policyId,$event)">编辑</button></td></tr>
     <tr v-if="!shown.length"><td colspan="6">暂无符合条件的配置。</td></tr></tbody></table></div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="message" class="success" role="status">{{ message }}</p>
    <div v-if="editor" class="modal-backdrop"><section ref="modal" class="configuration-dialog" role="dialog" aria-modal="true" aria-label="负荷配置编辑" tabindex="-1" @keydown="trap">
     <header><h3>{{editor.name||'新增配置'}}</h3><div class="actions"><button type="button" :disabled="busy" @click="previewView=!previewView">{{previewView?'返回参数编辑':'负荷预览'}}</button><button type="button" :disabled="busy" @click="cancelEdit">关闭</button></div></header>
    <form v-show="!previewView" class="load-configuration-editor" @submit.prevent="save" @input="previewResult=null" @change="previewResult=null">
      <p class="hint">比例 0.2 就是 20%。保存草稿后再发布。</p>
      <div class="parameter-grid">
        <label>配置名称<input aria-label="配置名称" v-model.trim="editor.name" maxlength="120" :disabled="busy"></label>
        <label>配置简介<textarea aria-label="配置简介" v-model="editor.defaultParameters.configurationInfo!.description" maxlength="1000" :disabled="busy"></textarea></label>
        <label>排班分类<select aria-label="配置排班分类" v-model="editor.defaultParameters.configurationInfo!.shiftCategory" :disabled="busy"><option v-for="category in categories" :key="category">{{category}}</option></select></label>
        <label><input type="checkbox" aria-label="设为系统默认" v-model="editor.systemDefault" :disabled="busy">发布后设为系统默认</label>
      </div>
      <fieldset :disabled="busy" class="configuration-columns">
      <section data-configuration-column>
        <h3>生产排班</h3>
        <label>非生产班次负荷比例（%）<input name="nonProductionLoadRatio" aria-label="非生产班次负荷比例（%）" inputmode="decimal" :value="nonProductionPercent" @input="updateNonProduction" aria-describedby="nonproduction-help"></label>
        <small id="nonproduction-help">用于未启用班次与未安排生产的时段。0–100%，最多四位小数。</small>
        <template v-if="editor.defaultParameters.productionSettings">
        <label>排班名称<input v-model="editor.defaultParameters.productionSettings.shiftType"></label>
        <div v-for="shift in editor.defaultParameters.productionSettings.shifts" :key="shift.id" class="parameter-grid shift-edit-grid">
          <label><input type="checkbox" v-model="shift.enabled">{{{morning:'上午',afternoon:'下午',evening:'晚上',night:'夜间'}[shift.id]}}</label>
          <label>开始<input type="number" min="0" max="24" v-model.number="shift.startHour"></label>
          <label>结束<input type="number" min="0" max="24" v-model.number="shift.endHour"></label>
          <label>基础负荷比例（%）<input :aria-label="{morning:'上午',afternoon:'下午',evening:'晚上',night:'夜间'}[shift.id]+'基础负荷比例'" inputmode="decimal" v-model="shift.baseLoadRatioPercent"></label>
          <label>新项目随机幅度（±百分点）<input data-shift-amplitude :aria-label="{morning:'上午',afternoon:'下午',evening:'晚上',night:'夜间'}[shift.id]+'新项目随机幅度'" inputmode="decimal" v-model="shift.newProjectRandomAmplitudePercent"></label>
        </div>
        <div class="parameter-grid">
          <label>休息负荷比例<input v-model="editor.defaultParameters.productionSettings.restLoadRatio"></label>
        </div>
        </template>
      </section>
      <section data-configuration-column aria-labelledby="load-calendar-title">
        <h3 id="load-calendar-title">节假日日历</h3>
        <template v-if="editor.defaultParameters.productionSettings">
          <label>周休<select v-model="editor.defaultParameters.productionSettings.weeklyRestType"><option>无休</option><option>单休</option><option>双休</option></select></label>
          <label>周休负荷比例<input v-model="editor.defaultParameters.productionSettings.weekendRatio"></label>
          <label><input type="checkbox" v-model="editor.defaultParameters.productionSettings.statutoryHolidayEnabled">采用法定节假日</label>
          <label>节假日负荷比例<input v-model="editor.defaultParameters.productionSettings.statutoryHolidayRatio"></label>
        </template>
        <div v-for="group in activeCalendarYear?.holidayGroups??[]" :key="group.id" class="holiday-choice" data-holiday-choice>
          <strong>{{group.name}}</strong><small>{{group.startDate}} 至 {{group.endDate}}</small>
          <div class="actions"><button type="button" :aria-pressed="!holidayRest(group.id)" @click="chooseHoliday(group.id,false)">开工</button><button type="button" :aria-pressed="holidayRest(group.id)" @click="chooseHoliday(group.id,true)">休假</button></div>
        </div>
        <p v-if="activeCalendarYear?.sourceKind==='SIMULATED'">模拟节假日安排，非官方放假通知</p>
        <details><summary>日历资料维护</summary>
        <div class="parameter-grid">
          <label>载入日历资料<input type="file" accept=".json,application/json" aria-label="载入节假日日历" :disabled="busy" @change="loadCalendar"></label>
          <label>新增年份<input type="number" min="1" max="9999" step="1" aria-label="新增日历年份" v-model.number="newCalendarYear" :disabled="busy"></label>
        </div>
        <button type="button" :disabled="busy" @click="addCalendarYear">新增年份</button>
        <template v-if="editor.defaultParameters.productionCalendar">
          <label>查看年份<select aria-label="日历年份" v-model.number="calendarYear" :disabled="busy">
            <option v-for="row in editor.defaultParameters.productionCalendar.years" :key="row.year" :value="row.year">{{row.year}}年</option>
          </select></label>
          <template v-if="activeCalendarYear">
            <button type="button" :disabled="busy" @click="deleteCalendarYear">删除当前年份</button>
            <h4>放假日期</h4>
            <fieldset v-for="(group,index) in activeCalendarYear.holidayGroups" :key="group.id" :disabled="busy">
              <legend>节假日 {{index+1}}</legend>
              <label>假日名称<input v-model="group.name" :name="'holiday-name-'+index" @input="markCalendarManual"></label>
              <div class="parameter-grid">
                <label v-for="(_,dateIndex) in group.dates" :key="dateIndex">放假日期
                  <input type="date" v-model="group.dates[dateIndex]" :name="'holiday-date-'+index+'-'+dateIndex" @input="syncHolidayDates">
                  <button type="button" :data-action="'delete-holiday-date-'+index+'-'+dateIndex" @click="deleteHolidayDate(index,dateIndex)">删除日期</button>
                </label>
              </div>
              <button type="button" @click="addHolidayDate(index)">新增假期日期</button>
              <button type="button" :data-action="'delete-holiday-'+index" @click="deleteHoliday(index)">删除假日</button>
            </fieldset>
            <button type="button" :disabled="busy" @click="addHoliday">新增节假日</button>
            <h4>调休补班日期</h4>
            <div class="parameter-grid">
              <label v-for="(_,index) in activeCalendarYear.adjustedWorkdays" :key="index">补班日期
                <input type="date" v-model="activeCalendarYear.adjustedWorkdays[index]" :name="'workday-'+index" :disabled="busy" @input="markCalendarManual">
                <button type="button" :data-action="'delete-workday-'+index" :disabled="busy" @click="deleteWorkday(index)">删除补班日期</button>
              </label>
            </div>
            <button type="button" :disabled="busy" @click="addWorkday">新增补班日期</button>
            <p class="hint">修改后请保存并发布。</p>
          </template>
        </template>
        </details>
      </section>
      <section data-configuration-column><h3>日与小时参数</h3><div class="parameter-stack">
        <label v-for="key in dailyParameterKeys" :key="key">{{ labels[key] }}
          <input v-model="editor.defaultParameters.productionSchedule[key]" :name="key" type="text" inputmode="decimal"
            :disabled="busy" :aria-describedby="'load-policy-help-'+key">
          <small :id="'load-policy-help-'+key">0–0.5，最多六位小数</small>
        </label>
      </div>
      </section></fieldset>
      <section aria-labelledby="load-month-weights-title">
        <h3 id="load-month-weights-title">月份分配权重</h3>
        <div v-if="editor.defaultParameters.monthlyProfile" class="parameter-grid month-edit-grid">
          <div v-for="(_,index) in editor.defaultParameters.monthlyProfile.baseRatiosPercent" :key="index"><label>{{ index+1 }}月权重（%）
            <input v-model="editor.defaultParameters.monthlyProfile.baseRatiosPercent[index]" :name="'monthlyWeight-'+(index+1)" data-month-weight type="text" inputmode="decimal" :disabled="busy" aria-describedby="load-month-weights-help">
          </label><label v-if="editor.defaultParameters.monthlyProfile.newProjectRandomAmplitudePercent">新项目随机幅度（±百分点）<input data-month-amplitude :aria-label="(index+1)+'月新项目随机幅度'" v-model="editor.defaultParameters.monthlyProfile.newProjectRandomAmplitudePercent[index]" inputmode="decimal" :disabled="busy"></label></div>
        </div>
        <button v-else type="button" :disabled="busy" @click="editor.defaultParameters.monthlyProfile=approvedMonthlyProfile()">载入已确认月份预设</button>
        <p id="load-month-weights-help" class="hint">按 1–12 月填写正数；月份权重只影响各月之间的电量分配。</p>
      </section>
      <div class="actions"><button class="primary" type="submit" :disabled="busy">保存草稿</button>
        <button type="button" :disabled="busy" @click="publishEditor">保存并发布</button>
        <button v-if="formal" type="button" :disabled="busy" @click="confirmStop">停用</button>
        <button v-if="state?.policyId" type="button" class="danger" :disabled="busy" @click="prepareDelete">永久删除</button>
        <button type="button" :disabled="busy" @click="cancelEdit">取消修改</button></div>
    </form>
    <section v-show="previewView" aria-label="负荷预览设置"><div class="parameter-grid">
     <label>模拟期间<span aria-label="模拟期间">{{periodWindow.periods[0]}} — {{periodWindow.periods.at(-1)}}</span></label><label>用电量方式<select v-model="previewMode" :disabled="busy"><option value="ANNUAL_ENERGY">全年用电量</option><option value="MONTHLY_ENERGY">单月用电量</option></select></label><label>用电量<input aria-label="预览用电量" v-model="previewEnergy" :disabled="busy"></label><label>单位<select aria-label="电量单位" v-model="energyUnit" :disabled="busy"><option value="kWh">kWh</option><option value="万kWh">万kWh</option></select></label>
     <label v-if="previewMode==='MONTHLY_ENERGY'">锚点月份<select v-model.number="previewMonth" :disabled="busy"><option v-for="period in periodWindow.periods" :key="period" :value="Number(period.slice(5))">{{period}}</option></select></label>
    </div><button type="button" :disabled="busy||!previewEnergy.trim()" @click="generatePreview">{{previewResult?'重新生成':'生成预览'}}</button><LoadPreview v-if="previewResult" :result="previewResult"/></section>
    <p v-if="error" role="alert" class="error">{{error}}</p>
    </section></div>
    <div v-if="confirmation" class="confirmation-backdrop">
    <section ref="confirmationDialog" class="confirmation" role="alertdialog" aria-modal="true" :aria-label="confirmation === 'delete' ? '确认永久删除规则' : '确认停用规则'" @keydown="trapConfirmation">
      <h3>{{ confirmation === "delete" ? "永久删除" : "停用" }} · {{ confirmationTarget?.country }}</h3>
      <p>{{ confirmation === "delete" ? "将永久删除这个国家的草稿和已发布的规则。" : "停用后，这个国家没有可用的负荷规则。" }}已保存的项目不变。</p>
      <p v-if="preview" class="hint">确认对象：{{ preview.policyId }}</p>
      <div class="actions"><button ref="confirmButton" class="danger" type="button" :disabled="busy" @click="confirm">{{ confirmation === "delete" ? "确认永久删除" : "确认停用" }}</button>
        <button type="button" :disabled="busy" @click="dismiss">取消</button></div>
    </section>
    </div>

  </section>
</template>

<style scoped>
.policy-panel { margin-top: 1.5rem; padding: 1.25rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); background: var(--yhc-surface); color: var(--yhc-text); box-shadow: var(--yhc-shadow-card); }
header { display: flex; justify-content: space-between; gap: 1rem; align-items: start; }
h2 { margin: .2rem 0 .6rem; font-size: 1.25rem; } h3 { margin: 0 0 .5rem; }
.eyebrow { margin: 0; color: var(--yhc-blue-700); font: 700 .72rem var(--yhc-font-mono); letter-spacing: .08em; }
.hint, small, dt { color: var(--yhc-text-muted); line-height: 1.55; } small { font-size: .8rem; }
label { display: grid; gap: .4rem; }
.parameter-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 1rem; }
.actions { display: flex; gap: .65rem; flex-wrap: wrap; margin-top: 1.1rem; }
button, input, select { min-height: var(--yhc-control-height); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); padding: .5rem .85rem; color: var(--yhc-text); background: var(--yhc-surface); font: inherit; }
input { width: 100%; box-sizing: border-box; min-width: 0; } button { cursor: pointer; } .primary { background: var(--yhc-blue-action); color: var(--yhc-surface); }
.danger, .error { color: var(--yhc-danger); } .success { color: var(--yhc-success); }
button:disabled { opacity: .65; cursor: not-allowed; } button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 3px solid var(--yhc-focus-color); outline-offset: 2px; }
.confirmation { margin-top: 1rem; padding: 1rem; border: 1px solid var(--yhc-danger); border-radius: var(--yhc-radius-control); }
.confirmation-backdrop{position:fixed;inset:0;z-index:200;background:#08243d99}
@media(max-width:60rem) { .parameter-grid { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media(max-width:40rem) { header { flex-direction: column; } .parameter-grid { grid-template-columns:1fr; } }
</style>
<style scoped>
.configuration-columns{border:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1.5rem;margin:1.5rem 0}.configuration-columns>section{min-width:0;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);padding:1rem}.configuration-columns .parameter-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem}.configuration-columns label,.parameter-stack{margin-bottom:.8rem}.holiday-choice{padding:.8rem 0;border-bottom:1px solid var(--yhc-line)}.holiday-choice small{display:block}.range{display:flex;align-items:center;gap:.5rem}.range input{min-width:0}.confirmation{position:fixed;z-index:200;top:50%;left:50%;transform:translate(-50%,-50%);width:min(34rem,85vw);background:var(--yhc-surface);box-shadow:0 0 0 100vmax #08243d99}button[aria-pressed=true]{background:var(--yhc-blue-action);color:var(--yhc-surface)}@media(max-width:65rem){.configuration-columns{grid-template-columns:1fr}}
</style>
<style scoped>
.table-scroll{overflow:auto;margin:1rem 0}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.8rem;border-bottom:1px solid var(--yhc-line)}th{background:var(--yhc-paper)}.modal-backdrop{position:fixed;inset:0;background:#08243d99;z-index:100;display:flex;align-items:center;justify-content:center;padding:1.5rem}.configuration-dialog{width:min(82rem,100%);max-height:calc(100vh - 3rem);overflow:auto;background:var(--yhc-surface);border-radius:var(--yhc-radius-card);padding:1.5rem;box-sizing:border-box}.configuration-dialog:focus{outline:none}textarea{font:inherit;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);min-height:4rem;resize:vertical}
</style>
