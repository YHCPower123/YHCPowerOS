<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { catalogAction, createCatalogDraft, fetchPublishedGeoOptions, getAdminCatalog, getCatalogValidation,
  listAdminCatalog, updateCatalogDraft, type CatalogIssue, type CatalogRecord, type PublishedGeoOptions } from '../api/catalog';
import { projectTouMatrix, type TouMinutePeriod } from '../lib/touMatrixProjection';
import { parseTouAreaPlanImport } from '../lib/touAreaPlanImport';
import TouReviewMatrix from './catalog-import/TouReviewMatrix.vue';

const props=defineProps<{actorId:string;embedded?:boolean}>();
const emit=defineEmits<{changed:[]}>();
type Source={sourceId:string;sourceTypeCode:string;locator:string;version?:string;sha256?:string};
type Form={objectId:string;releaseId:string;predecessor:CatalogRecord|null;name:string;start:string;end:string;
  cities:string[];categories:string[];types:string[];sources:Source[];periods:TouMinutePeriod[]};
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
function stable(value:unknown):string {
  const ordered=(item:unknown):unknown=>Array.isArray(item)?item.map(ordered):item&&typeof item==='object'
    ?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b)).map(([key,next])=>[key,ordered(next)])):item;
  return JSON.stringify(ordered(value));
}
const month=(value:string)=>/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value)&&value.slice(0,4)!=='0000';
const actorValid=computed(()=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(props.actorId));
const country=ref('CN'),selectedArea=ref('');
const areas=ref<PublishedGeoOptions['priceAreas']>([]),records=ref<readonly CatalogRecord[]>([]);
const recordsReady=ref(false);
const optionsCountry=ref('');
const importedOriginal=ref<{periods:string;sources:string}|null>(null);
const form=ref<Form|null>(null),saved=ref<CatalogRecord|null>(null),savedSignature=ref('');
const editSource=ref<CatalogRecord|null>(null);
function inclusiveEnd(value:string){if(!month(value))return value;const [year,number]=value.split('-').map(Number);return `${number===1?year!-1:year}-${String(number===1?12:number!-1).padStart(2,'0')}`;}
const busy=ref(false),message=ref(''),issues=ref<readonly CatalogIssue[]>([]);
const confirmation=ref<string|null>(null);
const successorInvalid=ref(false);
const dialog=ref<HTMLElement|null>(null);let opener:HTMLElement|null=null;
watch(()=>Boolean(form.value),async opened=>{
  if(opened){opener=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();dialog.value?.querySelector<HTMLElement>('button,input,select')?.focus();}
  else{await nextTick();opener?.focus();opener=null;}
});
function closeEditor(){if(busy.value)return;resetEditor();message.value='';}
function dialogKey(event:KeyboardEvent){
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeEditor();return;}
  if(event.key!=='Tab'||!dialog.value)return;
  const controls=[...dialog.value.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')];
  const first=controls[0],last=controls.at(-1);if(!first||!last){event.preventDefault();return;}
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
}
let generation=0;
const area=computed(()=>areas.value.find(row=>row.priceAreaObjectId===selectedArea.value));
const regional=(row:CatalogRecord)=>row.release.schemaVersion==='3.0.0'&&row.release.categoryCode==='TOU_PLAN'
  &&row.release.scopeType==='GLOBAL'&&row.release.ownerOemId===null&&row.data.priceAreaObjectId===selectedArea.value;
const signature=computed(()=>stable({country:country.value,area:selectedArea.value,form:form.value&&{
  objectId:form.value.objectId,name:form.value.name,start:form.value.start,end:form.value.end,
  cities:form.value.cities,categories:form.value.categories,types:form.value.types,sources:form.value.sources,periods:form.value.periods}}));
const dirty=computed(()=>!saved.value||signature.value!==savedSignature.value);
const published=computed(()=>saved.value?.release.status==='PUBLISHED');
const coverage=computed(()=>{
  const projection=projectTouMatrix({periods:form.value?.periods??[]});
  return {issue:projection.issue,complete:projection.slots.filter(row=>row.every(tier=>tier!==null)).length};
});
watch(signature,()=>{confirmation.value=null;issues.value=[];},{flush:'sync'});
function resetEditor(){form.value=null;editSource.value=null;saved.value=null;savedSignature.value='';confirmation.value=null;issues.value=[];successorInvalid.value=false;importedOriginal.value=null;}
watch(()=>[props.actorId,country.value],()=>{generation++;busy.value=false;areas.value=[];selectedArea.value='';records.value=[];recordsReady.value=false;resetEditor();message.value='';},{flush:'sync'});
watch(selectedArea,()=>{generation++;busy.value=false;records.value=[];recordsReady.value=false;resetEditor();message.value='';},{flush:'sync'});
onBeforeUnmount(()=>{generation++;});
async function act(work:(current:()=>boolean)=>Promise<void>){
  if(busy.value||!actorValid.value)return;
  const token=++generation;const current=()=>token===generation;
  busy.value=true;message.value='';issues.value=[];
  try{await work(current);}catch(error){if(current())message.value=error instanceof Error?error.message:'操作失败，请重新读取。';}
  finally{if(current())busy.value=false;}
}
async function loadAreas(){await act(async current=>{
  const value=await fetchPublishedGeoOptions(country.value);
  if(current()){areas.value=value.priceAreas;optionsCountry.value=value.countryCode;}
});}
async function readRecords(){
  return await listAdminCatalog('tou-plans',props.actorId,undefined,undefined,{countryCode:country.value,
    priceAreaObjectId:selectedArea.value,schemaVersion:'3.0.0',fromMonth:'2023-01',toMonthExclusive:'9999-12'});
}
async function loadRecords(){if(!area.value||busy.value)return;recordsReady.value=false;await act(async current=>{
  confirmation.value=null;
  const value=await readRecords();if(!current())return;
  records.value=value.filter(regional);recordsReady.value=true;checkSuccessor();
});}
function checkSuccessor(){
  const value=form.value;
  if(!value?.predecessor||published.value)return;
  const previous=value.predecessor;
  const formal=records.value.filter(row=>regional(row)&&row.release.status==='PUBLISHED');
  const matching=formal.filter(row=>row.release.releaseId===previous.release.releaseId);
  if(editSource.value){
    if(matching.length!==1||stable(matching[0])!==stable(editSource.value))throw new Error('原政策已变化，请重新读取并核对；当前草稿保留，未发布。');
    return;
  }
  // Protect this explicit "new successor" intent, not the backend's legitimate
  // same-month correction action. Do not silently rebase the user's local edits.
  const changed=matching.length!==1||stable(matching[0])!==stable(previous);
  const occupied=month(value.start)&&formal.some(row=>row.release.businessMonth===value.start);
  const uncovered=month(value.start)&&['businessEndMonth','stoppedFromMonth'].some(key=>
    typeof matching[0]?.release[key]==='string'&&value.start>=String(matching[0]!.release[key]));
  if(successorInvalid.value||changed||occupied||uncovered){
    successorInvalid.value=true;confirmation.value=null;
    throw new Error('时段刚刚有变化，请重新选择要修改的时段。您填写的内容还在，没有发布。');
  }
}
function fromRecord(record:CatalogRecord,successor:boolean):Form {
  const release=record.release,data=record.data;
  return {objectId:String(release.objectId),releaseId:successor?'':String(release.releaseId),predecessor:successor?clone(record):null,
    name:String(data.displayName??''),start:successor?'':String(release.businessMonth??''),end:successor?'':String(release.businessEndMonth??''),
    cities:clone(data.applicableCities as string[]),categories:clone(data.applicableUserCategories as string[]),types:clone(data.applicableUserTypes as string[]),
    sources:successor?[{sourceId:crypto.randomUUID(),sourceTypeCode:'ADMIN_CONFIRMED',locator:''}]:clone(release.sourceRefs as Source[]),
    periods:clone(data.periods as TouMinutePeriod[])};
}
function compactPeriods(periods:readonly TouMinutePeriod[]):TouMinutePeriod[]{
  // Matrix slots are a UI projection. Adjacent equal slots have one exact
  // minute interval in a newly saved draft; no published input is mutated.
  const result:TouMinutePeriod[]=[];
  for(const period of clone([...periods]).sort((a,b)=>a.month-b.month||a.startMinute-b.startMinute)){
    const last=result.at(-1);
    if(last&&last.month===period.month&&last.dayTypeCode===period.dayTypeCode
      &&last.endMinute===period.startMinute&&last.tierCode===period.tierCode)last.endMinute=period.endMinute;
    else result.push({...period,order:result.length+1});
  }
  return result;
}
function follow(record:CatalogRecord){
  if(busy.value||!regional(record)||record.release.status!=='PUBLISHED')return;
  resetEditor();form.value=fromRecord(record,true);message.value='请填写新的生效月份和来源。原来的时段不会改变。';
}
function beginNew(){
  if(busy.value||!area.value||!recordsReady.value)return;
  const prior=records.value.filter(row=>regional(row)&&row.release.status==='PUBLISHED').sort((a,b)=>String(b.release.businessMonth).localeCompare(String(a.release.businessMonth)))[0];
  if(prior){follow(prior);return;}
  resetEditor();form.value={objectId:'',releaseId:'',predecessor:null,name:'',start:'',end:'',cities:[],categories:[],types:[],
    sources:[{sourceId:crypto.randomUUID(),sourceTypeCode:'ADMIN_CONFIRMED',locator:''}],periods:[]};
}
function readFile(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(new Error('文件读取失败，请重新选择；原编辑未改变。'));
    reader.onabort=()=>reject(new Error('文件读取已取消；原编辑未改变。'));reader.readAsText(file);
  });
}
async function importFile(event:Event){
  const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';
  if(!file||!form.value||!area.value||published.value||editSource.value)return;
  await act(async current=>{
    confirmation.value=null;const expected=signature.value,prior=form.value!.predecessor;
    const text=await readFile(file);
    if(!current())return;
    const rows=await readRecords();
    if(!current())return;
    if(signature.value!==expected)throw new Error('读取文件期间本地编辑已变化，请重新选择文件；当前编辑已保留。');
    if(successorInvalid.value||prior&&rows.filter(row=>row.release.releaseId===prior.release.releaseId&&stable(row)===stable(prior)).length!==1)
      throw new Error('时段刚刚有变化，请重新选择。您填写的内容还在。');
    const draft=parseTouAreaPlanImport(text,{countryCode:country.value,optionsCountryCode:optionsCountry.value,
      area:area.value!,predecessor:prior,published:rows.filter(regional)});
    const data=draft.data;
    // Decode and verify everything before replacing any field. File load is not Save.
    form.value={...form.value!,name:data.displayName,start:draft.businessMonth,end:draft.businessEndMonth??'',
      cities:clone(data.applicableCities),categories:clone(data.applicableUserCategories),types:clone(data.applicableUserTypes),
      sources:clone(draft.sourceRefs),periods:clone(data.periods)};
    importedOriginal.value={periods:stable(form.value.periods),sources:stable(form.value.sources)};
    records.value=rows.filter(regional);
    message.value='文件已读取，请核对来源、生效月份和时段，然后保存。';
  });
}
async function edit(record:CatalogRecord){
  if(!regional(record)||!['DRAFT','PUBLISHED'].includes(String(record.release.status)))return;
  await act(async current=>{
    let fresh=await getAdminCatalog('tou-plans',String(record.release.releaseId),props.actorId);
    if(!current())return;
    let original:CatalogRecord|null=null;
    if(record.release.status==='PUBLISHED'){
      if(stable(fresh)!==stable(record))throw new Error('原政策已变化，请重新读取。');
      original=clone(fresh);fresh=await catalogAction('tou-plans',String(record.release.releaseId),'copy',props.actorId);if(!current())return;
    }
    if(!regional(fresh)||fresh.release.status!=='DRAFT')throw new Error('草稿刚刚有变化，请重新读取。');
    const start=String(fresh.release.businessMonth??'');
    const same=formalSources(fresh).filter(row=>row.release.businessMonth===start);
    if(!original&&same.length===1)original=clone(same[0]!);
    const predecessors=records.value.filter(row=>regional(row)&&row.release.status==='PUBLISHED'
      &&row.release.objectId===fresh.release.objectId&&month(String(row.release.businessMonth??''))
      &&String(row.release.businessMonth)<start
      &&['businessEndMonth','stoppedFromMonth'].every(key=>!row.release[key]||start<String(row.release[key])));
    if(!original&&predecessors.length!==1)throw new Error('这份草稿对应的原时段不明确，请重新读取。');
    resetEditor();editSource.value=original;form.value=fromRecord(fresh,false);form.value.predecessor=clone(original??predecessors[0]!);
    // Reopened values are the exact originals too. An unrelated name edit must
    // not compact untouched intervals or trim untouched source text.
    importedOriginal.value={periods:stable(form.value.periods),sources:stable(form.value.sources)};
    saved.value=clone(fresh);savedSignature.value=signature.value;
  });
}
function formalSources(record:CatalogRecord){return records.value.filter(row=>regional(row)&&row.release.status==='PUBLISHED'&&row.release.objectId===record.release.objectId);}
function payload(){
  const value=form.value;
  if(!value||!area.value)throw new Error('请选择已发布的实际电价区域。');
  if(!month(value.start))throw new Error('请填写有效的生效月份。');
  if(!value.releaseId&&value.end)throw new Error('新政策截止固定为至今，请重新核对。');
  if(value.end&&(!month(value.end)||value.end<=value.start))throw new Error('截止月份必须晚于生效月份，且不含该月。');
  if(value.predecessor){
    const prior=value.predecessor.release;
    if(editSource.value){if(value.start!==prior.businessMonth||value.end!==(prior.businessEndMonth??''))throw new Error('历史政策起止日期只读，请重新载入草稿。');}
    else if(!month(String(prior.businessMonth??''))||value.start<=String(prior.businessMonth))throw new Error('新的生效月份要晚于原时段的生效月份。');
    if(!editSource.value&&['businessEndMonth','stoppedFromMonth'].some(key=>typeof prior[key]==='string'&&value.start>=String(prior[key])))
      throw new Error('所选时段在新的生效月份已经不适用，请选择前一段。');
  }
  if(!value.name.trim())throw new Error('请填写时段名称。');
  if(!value.sources.length||value.sources.some(source=>!source.locator.trim()||!source.sourceTypeCode.trim()))throw new Error('请填写来源。');
  if(value.sources.some(source=>source.sha256&&!/^[0-9a-f]{64}$/i.test(source.sha256)))throw new Error('文件校验码格式不对，可以留空。');
  if(coverage.value.issue)throw new Error(coverage.value.issue+'；原始区间保留，不能用当前矩阵修改。');
  return {categoryCode:'TOU_PLAN',objectId:value.objectId||null,scopeType:'GLOBAL',ownerOemId:null,
    validFrom:`${value.start}-01T00:00:00Z`,validTo:value.end?`${value.end}-01T00:00:00Z`:null,
    businessMonth:value.start,businessEndMonth:value.end||null,
    sourceRefs:importedOriginal.value?.sources===stable(value.sources)?clone(value.sources):value.sources.map(source=>({sourceId:source.sourceId,sourceTypeCode:source.sourceTypeCode.trim(),locator:source.locator.trim(),
      ...(source.version?.trim()?{version:source.version.trim()}:{}),...(source.sha256?{sha256:source.sha256}:{})})),
    data:{priceAreaObjectId:area.value.priceAreaObjectId,priceAreaReleaseId:area.value.priceAreaReleaseId,
      displayName:value.name.trim(),applicableCities:clone(value.cities),applicableUserCategories:clone(value.categories),
      applicableUserTypes:clone(value.types),periods:importedOriginal.value?.periods===stable(value.periods)?clone(value.periods):compactPeriods(value.periods)}};
}
async function save(){if(!form.value||published.value)return;await act(async current=>{
  confirmation.value=null;const value=payload();const expected=signature.value;
  const result=form.value!.releaseId
    ?await updateCatalogDraft('tou-plans',form.value!.releaseId,value,props.actorId)
    :await createCatalogDraft('tou-plans',value,props.actorId,'3.0.0');
  if(!current())return;
  if(!regional(result)||result.release.status!=='DRAFT')throw new Error('保存结果不明确，请重新读取。');
  form.value!.releaseId=String(result.release.releaseId);form.value!.objectId=String(result.release.objectId);
  saved.value=clone(result);savedSignature.value=expected;message.value='草稿已保存，发布后才会生效。';
});}
async function validateSaved(current:()=>boolean){
  confirmation.value=null;
  if(!saved.value||dirty.value||published.value)throw new Error('请先保存当前草稿。');
  const expected=clone(saved.value),expectedSignature=signature.value;
  const fresh=await getAdminCatalog('tou-plans',String(expected.release.releaseId),props.actorId);
  if(!current())return false;
  if(fresh.release.status==='PUBLISHED'){
    saved.value=clone(fresh);confirmation.value=null;message.value='这份时段已经发布，请重新读取。';return false;
  }
  // The save producer may omit this optional field; formal GET hydrates it as
  // null. Only this proven equivalent representation is normalized, not data,
  // versions, non-null stop months or any other release fields.
  const draftIdentity=(row:CatalogRecord)=>stable({...row,release:{...row.release,stoppedFromMonth:row.release.stoppedFromMonth??null}});
  if(!regional(fresh)||draftIdentity(fresh)!==draftIdentity(expected))throw new Error('服务端草稿已变化，请重新读取并核对，未发布。');
  const validation=await getCatalogValidation('tou-plans',String(fresh.release.releaseId),props.actorId);
  if(!current())return false;
  issues.value=validation;
  if(signature.value!==expectedSignature||dirty.value)throw new Error('本地草稿已变化，请保存后重新核对。');
  if(validation.some(issue=>issue.severity==='BLOCK')){confirmation.value=null;message.value='存在阻断项，未发布。';return false;}
  const rows=await readRecords();if(!current())return false;
  records.value=rows.filter(regional);checkSuccessor();
  if(signature.value!==expectedSignature||dirty.value)throw new Error('本地草稿已变化，请保存后重新核对。');
  return true;
}
async function prepare(){await act(async current=>{
  confirmation.value=null;if(await validateSaved(current)&&current())confirmation.value=signature.value;
});}
async function publish(){
  if(!confirmation.value||confirmation.value!==signature.value||dirty.value)return;
  await act(async current=>{
    if(!await validateSaved(current)||!current())return;
    confirmation.value=null;
    let result:CatalogRecord;
    try{result=await catalogAction('tou-plans',String(saved.value!.release.releaseId),'publish',props.actorId,undefined,
      {countryCode:country.value,operation:editSource.value?'CORRECTION':'NEW',expectedSource:clone(form.value!.predecessor)});}
    catch{throw new Error('发布结果不明确，请重新读取后核对，不要重复发布。');}
    if(!current())return;
    if(!regional(result)||result.release.status!=='PUBLISHED')throw new Error('发布结果不明确，请重新读取后核对。');
    saved.value=clone(result);message.value='区域通用时段已发布，已保存的项目不变。';emit('changed');
    try{const rows=await readRecords();if(current())records.value=rows.filter(regional);}
    catch{if(current())message.value='时段已发布，但列表没有刷新，请重新读取。';}
  });
}
async function openPolicy(record:CatalogRecord,selectedCountry:string,intent:'NEW'|'EDIT'){
  if(busy.value)return;country.value=selectedCountry;await loadAreas();
  if(optionsCountry.value!==selectedCountry||!areas.value.some(row=>row.priceAreaObjectId===record.data.priceAreaObjectId)){message.value='所选政策区域已变化，请重新读取。';return;}
  selectedArea.value=String(record.data.priceAreaObjectId);await loadRecords();
  if(!recordsReady.value)return;
  const current=records.value.find(row=>row.release.releaseId===record.release.releaseId);
  if(!current||stable(current)!==stable(record)){message.value='原政策已变化，请重新读取。';return;}
  if(intent==='NEW')follow(current);else await edit(current);
}
async function openNew(selectedCountry:string,areaId:string){
  if(busy.value)return;country.value=selectedCountry;await loadAreas();
  if(optionsCountry.value!==selectedCountry||!areas.value.some(row=>row.priceAreaObjectId===areaId)){message.value='请选择已发布的政策适用区域。';return;}
  selectedArea.value=areaId;await loadRecords();beginNew();
}
defineExpose({openPolicy,openNew});
</script>

<template>
  <section v-if="!embedded||form||message" class="boundary area-plan-editor" aria-label="区域通用分时时段维护">
    <template v-if="!embedded">
    <h3>区域通用时段</h3>
    <p>在原来的时段后面新增一段。新的生效月份之前仍用原时段，已保存的项目不变。</p>
    <div class="area-toolbar">
      <label>国家／地区<select v-model="country" data-area-country :disabled="busy"><option value="CN">中国</option><option value="VN">越南</option></select></label>
      <button type="button" :disabled="busy||!actorValid" @click="loadAreas">读取已发布电价区域</button>
      <label>实际电价区域<select v-model="selectedArea" data-area-select :disabled="busy"><option value="">请选择</option><option v-for="option in areas" :key="option.priceAreaObjectId" :value="option.priceAreaObjectId">{{ option.displayName }}</option></select></label>
      <button type="button" :disabled="busy||!actorValid||!area" @click="loadRecords">读取时段</button>
      <button type="button" data-area-new :disabled="busy||!actorValid||!area||!recordsReady" @click="beginNew">新增分时时段</button>
    </div>
    <p v-if="busy" role="status">正在处理，请稍候…</p>
    <p v-if="message" role="status">{{ message }}</p>
    <div class="area-versions">
      <article v-for="record in records" :key="String(record.release.releaseId)">
        <strong>{{ record.data.displayName }}</strong>
        <span>{{ record.release.businessMonth }} → {{ record.release.businessEndMonth || '持续有效' }}（截止月不含）{{ record.release.status === 'DRAFT' ? ' · 草稿' : '' }}</span>
        <code>{{ record.release.releaseId }}</code>
        <button v-if="record.release.status==='PUBLISHED'" data-area-follow type="button" :disabled="busy" @click="follow(record)">新增后续生效段</button>
        <button v-if="record.release.status==='PUBLISHED'" data-area-edit type="button" :disabled="busy" @click="edit(record)">编辑政策内容</button>
        <button v-if="record.release.status==='DRAFT'" type="button" :disabled="busy" @click="edit(record)">编辑区域通用草稿</button>
      </article>
    </div>
    </template>
    <p v-if="embedded&&!form&&message" role="alert">{{message}}</p>
    <div v-if="form" class="policy-modal">
    <section ref="dialog" class="policy-dialog" role="dialog" aria-modal="true" aria-labelledby="policy-dialog-title" @keydown="dialogKey">
    <header class="area-toolbar"><h4 id="policy-dialog-title">{{ form.releaseId ? '编辑分时时段' : '新增分时时段' }}</h4><button type="button" data-area-close :disabled="busy" @click="closeEditor">关闭</button></header>
    <p v-if="message" role="status">{{ message }}</p>
    <ul v-if="issues.length" aria-label="核对"><li v-for="issue in issues" :key="`${issue.code}:${issue.fieldPath}`">{{ issue.severity }} · {{ issue.message }}</li></ul>
    <form @submit.prevent="save">
      <fieldset :disabled="busy||published">
        <legend>{{ form.releaseId ? '区域通用草稿' : '新增后续生效段' }}</legend>
        <label v-if="!editSource">从文件读取时段<input type="file" accept=".json,application/json" data-area-import @change="importFile" /></label>
        <div class="area-fields">
          <label>时段名称<input v-model="form.name" data-area-name /></label>
          <label>生效月份<output v-if="editSource" data-area-start-label>{{ form.start }}</output><input v-else v-model="form.start" type="month" data-area-start /></label>
          <label>截止<output data-area-end-label>{{ form.end ? inclusiveEnd(form.end) : '至今' }}</output></label>
        </div>
        <p v-if="editSource">修改当前时段，起止月份不变。</p>
        <p v-else-if="form.predecessor">基于 {{ form.predecessor.data.displayName }} 新增；从 {{ form.start || '新的生效月份' }} 起使用，以前的月份不变。</p>
        <div v-for="source in form.sources" :key="source.sourceId" class="area-fields">
          <label>来源类型<input v-model="source.sourceTypeCode" /></label>
          <label>来源定位<input v-model="source.locator" data-area-source-locator /></label>
          <label>版本或日期<input v-model="source.version" data-area-source-version /></label>
          <label>文件校验码（可留空）<input v-model="source.sha256" /></label>
        </div>
        <p>已填完整的月份：{{ coverage.complete }}/12。</p>
        <p v-if="coverage.complete<12" class="coverage-warning">有月份没有填满 24 小时。</p>
        <TouReviewMatrix :periods="form.periods" :editable="!busy&&!published" @update:periods="form.periods=$event" />
      </fieldset>
      <div class="area-actions">
        <button type="submit" :disabled="busy||published||!actorValid">保存区域通用草稿</button>
        <button type="button" :disabled="busy||published||dirty||!actorValid" @click="prepare">核对并准备发布</button>
      </div>
    </form>
    <aside v-if="confirmation" class="area-confirm" aria-label="确认区域通用时段发布">
      <strong>确认发布 {{ form?.name }}</strong>
      <p>{{ form?.start }} 起生效，{{ form?.end ? `截至${form.end}（不含）` : '持续有效' }}。原来的时段和已保存的项目不变，也不改变电价。</p>
      <button type="button" :disabled="busy" @click="confirmation=null">取消发布</button>
      <button type="button" data-area-confirm :disabled="busy||dirty" @click="publish">确认发布区域通用时段</button>
    </aside>
    </section>
    </div>
  </section>
</template>

<style scoped>
.area-plan-editor{display:block;margin-top:1rem;padding:1rem;color:var(--yhc-text);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface)}
.policy-modal{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:1rem;background:rgb(10 31 53 / .4)}.policy-dialog{box-sizing:border-box;width:min(96vw,96rem);max-height:90vh;overflow:auto;padding:1.25rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);box-shadow:0 1rem 3rem rgb(10 31 53 / .2)}.policy-dialog h4{margin:0;flex:1;font-size:1.15rem}
.area-toolbar,.area-actions{display:flex;align-items:end;flex-wrap:wrap;gap:.75rem;margin:.75rem 0}.area-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(16rem,1fr));gap:.75rem;margin:.75rem 0}
label{display:grid;gap:.35rem}input,select,button{font:inherit;min-height:2.75rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);padding:.45rem .7rem;background:var(--yhc-paper);color:var(--yhc-text)}
input,select{min-width:0;max-width:100%}button{cursor:pointer}button:disabled{cursor:not-allowed;opacity:.6}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--yhc-primary);outline-offset:2px}
.area-versions article{display:grid;gap:.4rem;padding:.75rem 0;border-bottom:1px solid var(--yhc-line)}.area-versions button{justify-self:start}.area-versions code{overflow-wrap:anywhere}fieldset{min-width:0;border:1px solid var(--yhc-line)}.area-confirm{padding:1rem;border:2px solid var(--yhc-primary);border-radius:var(--yhc-radius-card)}.area-confirm button{margin:.5rem .75rem 0 0}.coverage-warning{color:var(--yhc-muted)}
</style>
