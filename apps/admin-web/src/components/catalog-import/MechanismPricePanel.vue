<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {acceptanceSession} from '../../lib/acceptanceSession';
import {catalogAction,createCatalogDraft,fetchPublishedGeoOptions,getCatalogValidation,updateCatalogDraft,type CatalogRecord,type PublishedGeoOptions} from '../../api/catalog';
import {listMechanismPrices,mechanismFields,mechanismPayload} from '../../api/mechanismPrice';
import {currentPolicyRecords,selectEffectivePolicy} from '../../api/modelEconomicReferences';
const props=defineProps<{countryCode:string;actorId:string;provinceObjectId?:string;provinceLabel?:string;cityObjectId?:string;countyObjectId?:string;businessMonth?:string;regionOptions?:PublishedGeoOptions['regions'];priceAreaOptions?:PublishedGeoOptions['priceAreas'];marketReferences?:readonly CatalogRecord[]}>();
const controlled=computed(()=>props.provinceObjectId!==undefined);
const emit=defineEmits<{(e:'guard-change',value:boolean):void}>();
const provinces=ref<PublishedGeoOptions['regions']>([]),region=ref(''),rows=ref<CatalogRecord[]>([]),saved=ref<CatalogRecord|null>(null);
const form=ref<Record<string,string>|null>(null),busy=ref(false),dirty=ref(false),confirmation=ref(false),message=ref('');
let epoch=0,alive=true,sourceId='';let controller:AbortController|null=null;
const readState=ref<'UNREAD'|'READY'|'ERROR'>('UNREAD');
const locked=computed(()=>busy.value||saved.value?.release.status==='PUBLISHED');
const coverageRegions=computed(()=>(props.regionOptions??provinces.value).filter(r=>{let id:string|null=r.regionObjectId;const seen=new Set<string>();while(id&&!seen.has(id)){if(id===region.value)return true;seen.add(id);id=props.regionOptions?.find(p=>p.regionObjectId===id)?.parentRegionObjectId??null;}return false;}));
const coverageSelection=computed({get:()=>form.value?.applicabilityRegions?.split(/[\s,]+/).filter(Boolean)??[],set:(v:string[])=>{if(form.value)form.value.applicabilityRegions=v.join(',');}});
const simpleFields=mechanismFields.filter(([key])=>!['projectBatch','applicableCondition','marketReferenceCnyPerKwh','eligibleLimitKwh','executionStartRule'].includes(key));
watch([busy,dirty],()=>emit('guard-change',busy.value||dirty.value),{flush:'sync'});

const show=(v:unknown)=>v===null||v===undefined||v===''?'待补':String(v);
const ratio=(v:unknown)=>v===null||v===undefined||v===''?'待补':(Number(v)*100).toFixed(2)+'%';
function sourceLabel(row:CatalogRecord){
 const path=[props.countyObjectId,props.cityObjectId,region.value].filter((id):id is string=>!!id),ids=row.data.applicableRegionObjectIds;
 const id=Array.isArray(ids)?path.find(id=>ids.includes(id))??row.data.regionObjectId:row.data.regionObjectId;if(id===null)return '全国参考';
 const r=props.regionOptions?.find(r=>r.regionObjectId===id);
 if(r)return r.displayName+(r.level==='PROVINCE'?'（省级适用）':r.level==='CITY'?'（市级适用）':'（区县适用）');
 return id===region.value?(props.provinceLabel||provinces.value.find(p=>p.regionObjectId===id)?.displayName||'地区待核对')+'（省级适用）':'地区待核对';
}
const sources=(row:CatalogRecord)=>(row.release.sourceRefs as {locator?:string}[]|undefined)?.map(s=>s.locator).filter(Boolean).join('；')||'待补充来源';
const visibleRows=computed(()=>{const inPeriod=[...currentPolicyRecords(rows.value).filter(r=>r.release.status==='PUBLISHED'),...rows.value.filter(r=>r.release.status==='DRAFT')].filter(row=>{
 if(props.businessMonth===undefined)return true;const m=props.businessMonth;if(!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(m))return false;
 const start=row.data.effectiveFromMonth,end=row.data.effectiveToMonthExclusive;return typeof start==='string'&&start?start<=m&&(end==null||typeof end==='string'&&m<end):row.release.status==='DRAFT';
});
 const simple=inPeriod.filter(row=>row.release.status==='PUBLISHED'&&row.release.schemaVersion==='5.0.0');
 if(!simple.length||!props.businessMonth)return inPeriod;
 const selected=new Set<string>();
 for(const model of ['PV','WIND'])for(const type of ['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE']){
  const current=selectEffectivePolicy(simple,model,type,props.businessMonth??'',{regionPath:[props.countyObjectId,props.cityObjectId,region.value].filter((id):id is string=>!!id)}).record;
  if(current)selected.add(String(current.release.releaseId));
 }
 return inPeriod.filter(row=>row.release.status==='DRAFT'||selected.has(String(row.release.releaseId))||!simple.some(s=>s.data.modelCode===row.data.modelCode&&s.data.projectType===row.data.projectType));
});
function exportPrice(row:CatalogRecord){
 const prices=(props.marketReferences??[]).filter(r=>r.release.status==='PUBLISHED'&&r.data.referenceKind==='EXPORT_POWER'&&r.data.regionObjectId===region.value&&r.data.modelCode===row.data.modelCode&&typeof r.data.referenceMonth==='string'&&r.data.referenceMonth<=(props.businessMonth??''));
 const latest=prices.reduce((v,r)=>String(r.data.referenceMonth)>v?String(r.data.referenceMonth):v,'');const current=prices.filter(r=>r.data.referenceMonth===latest);
 return current.length===1?show(current[0]!.data.price):current.length?'匹配冲突':'待补';
}
watch(()=>props.provinceObjectId,value=>{
 if(value===undefined||value===region.value)return;if(dirty.value){message.value='请先保存或关闭当前草稿；已保留输入。';return;}region.value=value;
},{flush:'sync'});
watch(()=>props.regionOptions,value=>{if(value)provinces.value=value.filter(r=>r.level==='PROVINCE');},{immediate:true});

function edit(){dirty.value=true;confirmation.value=false;message.value='';}
async function act(work:(current:()=>boolean)=>Promise<void>){
 if(busy.value)return;const ticket=epoch;busy.value=true;message.value='';
 try{await work(()=>alive&&ticket===epoch);}catch(e){if(alive&&ticket===epoch)message.value=e instanceof Error?e.message:'操作失败，请重新读取核对。';}
 finally{if(alive&&ticket===epoch)busy.value=false;}
}
async function reload(){if(dirty.value)return;readState.value='UNREAD';rows.value=[];await act(async current=>{
 try{const result=await listMechanismPrices(props.countryCode,region.value,props.actorId);
 if(current()){rows.value=result.records;readState.value='READY';}}
 catch(e){if(current())readState.value='ERROR';throw e;}
});}
function begin(){
 if(busy.value||dirty.value||!region.value)return;saved.value=null;sourceId=crypto.randomUUID();
 form.value={countryCode:props.countryCode,regionObjectId:region.value,modelCode:'PV',projectType:'COMMERCIAL_INDUSTRIAL',taxIncluded:'',sourceTypeCode:'OFFICIAL_DOCUMENT',simpleMode:'true',applicabilityRegions:props.countyObjectId||props.cityObjectId||region.value,notes:''};
 confirmation.value=false;dirty.value=true;message.value='';
}
function load(row:CatalogRecord){
 saved.value=row;form.value=Object.fromEntries(Object.entries(row.data).map(([k,v])=>[k,v==null?'':String(v)]));
 const source=(row.release.sourceRefs as any[])?.[0];sourceId=source?.sourceId??crypto.randomUUID();
 form.value.sourceLocator=source?.locator??'';form.value.sourceVersion=source?.version??'';
 form.value.sourceTypeCode=source?.sourceTypeCode??'OFFICIAL_DOCUMENT';
 const app=row.data.applicability as any;
 form.value.simpleMode='true';
 form.value.applicabilityRegions=Array.isArray(row.data.applicableRegionObjectIds)?row.data.applicableRegionObjectIds.join(','):app?.regionObjectIds?.join(',')??String(row.data.regionObjectId);
 form.value.notes=typeof row.data.notes==='string'?row.data.notes:[row.data.projectBatch,row.data.applicableCondition,row.data.executionStartRule,app?JSON.stringify(app):null].filter(v=>v!==null&&v!==undefined&&v!=='').join('\n');
 dirty.value=false;confirmation.value=false;
}
async function open(row:CatalogRecord){
 if(dirty.value||busy.value)return;await act(async current=>{
 const result=row.release.status==='PUBLISHED'?await catalogAction('mechanism-prices',String(row.release.releaseId),'copy',props.actorId):row;
 if(current())load(result);
 });
}
async function save(){if(!form.value||locked.value)return;await act(async current=>{
 const payload=mechanismPayload(form.value!,sourceId,saved.value??undefined);
 const row=saved.value?await updateCatalogDraft('mechanism-prices',String(saved.value.release.releaseId),payload,props.actorId)
 :await createCatalogDraft('mechanism-prices',payload,props.actorId,'5.0.0');
 if(current()){load(row);message.value='草稿已保存，尚未发布。';}
});}
async function prepare(){if(!saved.value||dirty.value||locked.value)return;await act(async current=>{
 const issues=await getCatalogValidation('mechanism-prices',String(saved.value!.release.releaseId),props.actorId);
 if(current()){confirmation.value=!issues.some(i=>i.severity==='BLOCK');message.value=issues.map(i=>i.message).join('；')||'请核对适用条件，然后确认发布。';}
});}
async function publish(){if(!saved.value||dirty.value||!confirmation.value)return;await act(async current=>{
 confirmation.value=false;
 try{const row=await catalogAction('mechanism-prices',String(saved.value!.release.releaseId),'publish',props.actorId);
 if(current()){load(row);message.value='已发布，用于新的测算，已保存的项目不变。';}}
 catch{if(current())message.value='发布结果未确认，请重新读取核对，不要重复发布。';}
});}
watch(region,()=>{epoch++;busy.value=false;rows.value=[];readState.value='UNREAD';form.value=null;saved.value=null;confirmation.value=false;message.value='';if(region.value)void reload();},{flush:'sync'});
watch(()=>props.countryCode,async country=>{
 epoch++;controller?.abort();controller=new AbortController();
 busy.value=false;dirty.value=false;region.value='';rows.value=[];readState.value='UNREAD';provinces.value=[];form.value=null;saved.value=null;
 const ticket=epoch;
 if(controlled.value){provinces.value=props.regionOptions?.filter(r=>r.level==='PROVINCE')??[];region.value=props.provinceObjectId??'';return;}
 try{const data=await fetchPublishedGeoOptions(country,undefined,undefined,controller.signal,{regionScope:'PROVINCES'});
 if(alive&&ticket===epoch)provinces.value=data.regions.filter(r=>r.level==='PROVINCE');}
 catch(e){if(alive&&ticket===epoch)message.value=e instanceof Error?e.message:'省级区域读取失败。';}
},{immediate:true});
watch(acceptanceSession,()=>{epoch++;busy.value=false;confirmation.value=false;message.value='登录状态已变化，请重新打开后读取。';});
onBeforeUnmount(()=>{alive=false;epoch++;controller?.abort();emit('guard-change',false);});
</script>
<template>
 <section class="mechanism" data-mechanism-panel :aria-busy="busy">
  <h3>机制电价</h3>
  <p v-if="message" role="status">{{message}}</p>
  <label v-if="!controlled">适用省级区域<select v-model="region" data-mechanism-region :disabled="busy||dirty"><option value="">请选择</option><option v-for="p in provinces" :key="p.regionObjectId" :value="p.regionObjectId">{{p.displayName}}</option></select></label>
  <div class="actions"><button type="button" :disabled="busy||dirty||!region" @click="reload">重新读取机制记录</button><button type="button" data-mechanism-new :disabled="busy||dirty||!region" @click="begin">新增机制记录</button></div>
  <div class="table-scroll"><table><caption>机制结算 · {{businessMonth||'请选择有效年月'}}</caption><thead><tr><th>名称</th><th>模型 / 类型</th><th>机制电价 元/kWh</th><th>结算比例</th><th>执行年限</th><th>新能源上网交易均价 元/kWh</th><th>燃煤标杆电价 元/kWh（参考）</th><th>生效月份</th><th>来源</th><th>状态</th><th>操作</th></tr></thead><tbody>
<tr v-for="row in visibleRows" :key="String(row.release.releaseId)"><th>{{row.data.displayName}}</th><td>{{row.data.modelCode==='PV'?'光伏':'风电'}} / {{({RESIDENTIAL:'户用',COMMERCIAL_INDUSTRIAL:'工商业',UTILITY_SCALE:'集中式'} as Record<string,string>)[String(row.data.projectType)]??''}}</td><td>{{show(row.data.mechanismPriceCnyPerKwh)}}</td><td>{{ratio(row.data.eligibleRatio)}}</td><td>{{show(row.data.executionYears)}}</td><td>{{exportPrice(row)}}</td><td>{{show(row.data.coalBenchmarkCnyPerKwh)}}</td><td>{{show(row.data.effectiveFromMonth)}}</td><td>{{sourceLabel(row)}}<details><summary>查看来源及说明</summary>{{sources(row)}}<p>{{row.data.notes}}</p></details></td><td>{{row.release.status==='PUBLISHED'?'已发布':'草稿'}}</td><td><button v-if="row.release.status!=='INACTIVE'" type="button" :disabled="busy||dirty" @click="open(row)">{{row.release.status==='PUBLISHED'?'修改':'编辑草稿'}}</button></td></tr>
<tr v-if="!visibleRows.length"><td colspan="11">{{provinceObjectId===undefined||region?(readState==='READY'?'这个地区和月份还没有数据。':readState==='ERROR'?'读取失败，请重新读取。':'请重新读取。'):'请选择省份后查看机制结算。'}}</td></tr></tbody></table></div>
  <form v-if="form" @submit.prevent="save" @input="edit" @change="edit">
   <fieldset :disabled="locked"><legend>地区与计算参数</legend><div class="fields">
    <label>模型<select v-model="form.modelCode"><option value="PV">光伏</option><option value="WIND">风电</option></select></label>
    <label>项目类型<select v-model="form.projectType"><option value="RESIDENTIAL">户用</option><option value="COMMERCIAL_INDUSTRIAL">工商业</option><option value="UTILITY_SCALE">集中式</option></select></label>
    <label>资料来源类型<select v-model="form.sourceTypeCode" data-mechanism="sourceTypeCode" :disabled="!!saved"><option value="OFFICIAL_DOCUMENT">官方文件</option><option value="USER_PROVIDED_IMAGE">用户提供图表（不冒充官方原文）</option><option v-if="!['OFFICIAL_DOCUMENT','USER_PROVIDED_IMAGE'].includes(form.sourceTypeCode??'')" :value="form.sourceTypeCode">保持原来的类型</option></select></label>
    <label v-for="[key,label,kind] in simpleFields" :key="key">{{label}}<input v-model="form[key]" :data-mechanism="key" :type="kind==='month'?'month':'text'" :inputmode="kind==='decimal'?'decimal':undefined"></label>
    <label>价格是否含税<select v-model="form.taxIncluded"><option value="">尚未明确</option><option value="true">含税</option><option value="false">未税</option></select></label>
    <label>覆盖地区（按名称多选）<select v-model="coverageSelection" multiple data-applicability-regions><option v-for="r in coverageRegions" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}} · {{r.level}}</option></select></label>
    <label>说明（只在后台显示）<textarea v-model="form.notes" data-mechanism="notes" rows="4" maxlength="10000"></textarea></label>
   </div></fieldset>
   <div class="actions"><button type="submit" :disabled="locked">保存机制草稿</button><button type="button" :disabled="locked||dirty||!saved" @click="prepare">核对并准备发布</button>
    <button type="button" :disabled="busy" @click="form=null;saved=null;dirty=false;confirmation=false">关闭编辑（放弃未保存输入）</button></div>
  </form>
  <aside v-if="confirmation"><p>确认发布 {{form?.displayName}}？发布后用于新的测算，已保存的项目不变。</p><button type="button" :disabled="busy" @click="publish">确认发布机制记录</button><button type="button" :disabled="busy" @click="confirmation=false">取消</button></aside>
 </section>
</template>
<style scoped>
:is(th,td):nth-last-child(2){white-space:nowrap}
.mechanism{padding:1rem;margin-block:1rem;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:1rem}label{display:grid;gap:.4rem}input,select,button{font:inherit;min-height:44px;padding:.5rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:inherit;background:var(--yhc-surface);box-sizing:border-box;min-width:0}button{cursor:pointer}button:disabled{opacity:.55;cursor:default}.actions{display:flex;gap:.6rem;flex-wrap:wrap;margin-block:1rem}fieldset{min-width:0;border:1px solid var(--yhc-line)}li{padding:.4rem}aside{border:2px solid var(--yhc-blue-action);padding:1rem}:is(input,select,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}p{line-height:1.6}
.table-scroll{overflow-x:auto;margin-block:1rem}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{border:1px solid var(--yhc-line);padding:.6rem;text-align:left;overflow-wrap:break-word}caption{text-align:left;padding:.5rem;font-weight:700}details{max-width:24rem}summary{cursor:pointer;min-height:24px}
.fields textarea{font:inherit;min-height:96px;min-width:0;padding:.5rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:inherit;background:var(--yhc-surface);resize:vertical}.fields textarea:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
</style>

