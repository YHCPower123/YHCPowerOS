<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {acceptanceSession} from '../../lib/acceptanceSession';
import {catalogAction,createCatalogDraft,fetchPublishedGeoOptions,getCatalogValidation,updateCatalogDraft,type CatalogRecord,type PublishedGeoOptions} from '../../api/catalog';
import {listEsgMarketReferences,esgMarketFields,esgMarketPayload} from '../../api/esgMarketReference';
const props=defineProps<{countryCode:string;actorId:string;provinceObjectId?:string;provinceLabel?:string;businessMonth?:string;regionOptions?:PublishedGeoOptions['regions']}>();
const controlled=computed(()=>props.provinceObjectId!==undefined);
const emit=defineEmits<{(e:'guard-change',value:boolean):void}>();
const provinces=ref<PublishedGeoOptions['regions']>([]),region=ref(''),rows=ref<CatalogRecord[]>([]),saved=ref<CatalogRecord|null>(null);
const form=ref<Record<string,string>|null>(null),busy=ref(false),dirty=ref(false),confirmation=ref(false),message=ref('');
let epoch=0,alive=true,sourceId='';let controller:AbortController|null=null;
const readState=ref<'UNREAD'|'READY'|'ERROR'>('UNREAD');
const locked=computed(()=>busy.value||saved.value?.release.status==='PUBLISHED');
watch([busy,dirty],()=>emit('guard-change',busy.value||dirty.value),{flush:'sync'});

const show=(v:unknown)=>v===null||v===undefined||v===''?'待补':String(v);
const ratio=(v:unknown)=>v===null||v===undefined||v===''?'待补':(Number(v)*100).toFixed(2)+'%';
function sourceLabel(row:CatalogRecord){
 const id=row.data.regionObjectId;if(id===null)return '全国参考';
 const r=props.regionOptions?.find(r=>r.regionObjectId===id);
 if(r)return r.displayName+(r.level==='PROVINCE'?'（省级适用）':r.level==='CITY'?'（市级适用）':'（区县适用）');
 return id===region.value?(props.provinceLabel||provinces.value.find(p=>p.regionObjectId===id)?.displayName||'地区待核对')+'（省级适用）':'地区待核对';
}
const sources=(row:CatalogRecord)=>(row.release.sourceRefs as {locator?:string}[]|undefined)?.map(s=>s.locator).filter(Boolean).join('；')||'待补充来源';
const visibleRows=computed(()=>rows.value.filter(row=>{
 if(props.businessMonth===undefined)return true;const m=props.businessMonth;if(!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(m))return false;
 if(row.data.referenceKind==='EXPORT_POWER'&&row.data.referenceMonth&&row.data.referenceMonth<=m){
  const latest=rows.value.filter(r=>r.release.status==='PUBLISHED'&&r.data.referenceKind==='EXPORT_POWER'&&r.data.regionObjectId===row.data.regionObjectId&&r.data.modelCode===row.data.modelCode&&typeof r.data.referenceMonth==='string'&&r.data.referenceMonth<=m).map(r=>String(r.data.referenceMonth)).sort().at(-1);
  return row.data.referenceMonth===latest||row.release.status==='DRAFT'&&row.data.referenceMonth===m;
 }
 return row.data.referenceMonth===m||row.release.status==='DRAFT'&&!row.data.referenceMonth;
}));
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
 try{const result=await listEsgMarketReferences(props.countryCode,region.value,props.actorId);
 if(current()){rows.value=result.records;readState.value='READY';}}
 catch(e){if(current())readState.value='ERROR';throw e;}
});}
function begin(){
 if(busy.value||dirty.value)return;saved.value=null;sourceId=crypto.randomUUID();
 form.value={countryCode:props.countryCode,regionObjectId:region.value,referenceKind:'CARBON_CEA',modelCode:'PV',taxIncluded:''};
 confirmation.value=false;dirty.value=true;message.value='';
}
function load(row:CatalogRecord){
 saved.value=row;form.value=Object.fromEntries(Object.entries(row.data).map(([k,v])=>[k,v==null?'':String(v)]));
 const source=(row.release.sourceRefs as any[])?.[0];sourceId=source?.sourceId??crypto.randomUUID();
 form.value.sourceLocator=source?.locator??'';form.value.sourceVersion=source?.version??'';
 dirty.value=false;confirmation.value=false;
}
async function open(row:CatalogRecord){
 if(dirty.value||busy.value)return;await act(async current=>{
 const result=row.release.status==='PUBLISHED'?await catalogAction('esg-market-references',String(row.release.releaseId),'copy',props.actorId):row;
 if(current())load(result);
 });
}
async function save(){if(!form.value||locked.value)return;await act(async current=>{
 const payload=esgMarketPayload(form.value!,sourceId,saved.value??undefined);
 const row=saved.value?await updateCatalogDraft('esg-market-references',String(saved.value.release.releaseId),payload,props.actorId)
 :await createCatalogDraft('esg-market-references',payload,props.actorId,form.value!.priceBasis==='USER_SPECIFIED_REFERENCE'?'2.0.0':'1.0.0');
 if(current()){load(row);message.value='草稿已保存，尚未发布。';}
});}
async function prepare(){if(!saved.value||dirty.value||locked.value)return;await act(async current=>{
 const issues=await getCatalogValidation('esg-market-references',String(saved.value!.release.releaseId),props.actorId);
 if(current()){confirmation.value=!issues.some(i=>i.severity==='BLOCK');message.value=issues.map(i=>i.message).join('；')||'请核对适用条件，然后确认发布。';}
});}
async function publish(){if(!saved.value||dirty.value||!confirmation.value)return;await act(async current=>{
 confirmation.value=false;
 try{const row=await catalogAction('esg-market-references',String(saved.value!.release.releaseId),'publish',props.actorId);
 if(current()){load(row);message.value='已发布，用于新的测算，已保存的项目不变。';}}
 catch{if(current())message.value='发布结果未确认，请重新读取核对，不要重复发布。';}
});}
watch(region,()=>{epoch++;busy.value=false;rows.value=[];readState.value='UNREAD';form.value=null;saved.value=null;confirmation.value=false;message.value='';void reload();},{flush:'sync'});
watch(()=>props.countryCode,async country=>{
 epoch++;controller?.abort();controller=new AbortController();
 busy.value=false;dirty.value=false;region.value='';rows.value=[];readState.value='UNREAD';provinces.value=[];form.value=null;saved.value=null;
 const ticket=epoch;
 if(controlled.value){provinces.value=props.regionOptions?.filter(r=>r.level==='PROVINCE')??[];region.value=props.provinceObjectId??'';if(!region.value)void reload();return;}
 try{const data=await fetchPublishedGeoOptions(country,undefined,undefined,controller.signal,{regionScope:'PROVINCES'});
 if(alive&&ticket===epoch){provinces.value=data.regions.filter(r=>r.level==='PROVINCE');void reload();}}
 catch(e){if(alive&&ticket===epoch)message.value=e instanceof Error?e.message:'省级区域读取失败。';}
},{immediate:true});
watch(acceptanceSession,()=>{epoch++;busy.value=false;confirmation.value=false;message.value='登录状态已变化，请重新打开后读取。';});
onBeforeUnmount(()=>{alive=false;epoch++;controller?.abort();emit('guard-change',false);});
</script>
<template>
 <section class="mechanism" data-esg-market-panel :aria-busy="busy">
  <h3>上网交易参考价和碳价</h3><p>测算使用所选月份以前最近一次发布的价格。</p>
  <p v-if="message" role="status">{{message}}</p>
  <label v-if="!controlled">适用省级区域<select v-model="region" data-esg-market-region :disabled="busy||dirty"><option value="">全国及所有省</option><option v-for="p in provinces" :key="p.regionObjectId" :value="p.regionObjectId">{{p.displayName}}</option></select></label>
  <div class="actions"><button type="button" :disabled="busy||dirty" @click="reload">重新读取市场参考记录</button><button type="button" data-esg-market-new :disabled="busy||dirty" @click="begin">新增市场参考记录</button></div>
  <div class="table-scroll"><table><caption>碳交易 / 上网交易参考 · {{businessMonth||'请选择有效年月'}}</caption><thead><tr><th>名称</th><th>类别</th><th>光伏 / 风电</th><th>参考月份</th><th>单价</th><th>单位</th><th>来源</th><th>状态</th><th>操作</th></tr></thead><tbody>
<tr v-for="row in visibleRows" :key="String(row.release.releaseId)"><th>{{row.data.displayName}}</th><td>{{row.data.referenceKind==='CARBON_CEA'?'全国碳市场配额':'新能源上网交易均价'}}</td><td>{{row.data.modelCode==='PV'?'光伏':row.data.modelCode==='WIND'?'风电':'不区分'}}</td><td>{{show(row.data.referenceMonth)}}</td><td>{{show(row.data.price)}}<small v-if="row.data.priceBasis==='USER_SPECIFIED_REFERENCE'"> · 人工指定参考价</small></td><td>{{show(row.data.unit).replace('CNY','元').replace('/tCO2','/吨 CO₂')}}</td><td>{{sourceLabel(row)}}<details><summary>查看来源</summary>{{sources(row)}}</details></td><td>{{row.release.status==='PUBLISHED'?'已发布':'草稿'}}</td><td><button v-if="row.release.status!=='INACTIVE'" type="button" :disabled="busy||dirty" @click="open(row)">{{row.release.status==='PUBLISHED'?'修改':'编辑草稿'}}</button></td></tr>
<tr v-if="!visibleRows.length"><td colspan="9">{{readState==='READY'?'这个地区还没有参考价。':readState==='ERROR'?'读取失败，请重新读取。':'请重新读取。'}}</td></tr></tbody></table></div>
  <form v-if="form" @submit.prevent="save" @input="edit" @change="edit">
   <fieldset :disabled="locked"><legend>适用月份与市场参考参数</legend><div class="fields">
<label>参考类别<select v-model="form.referenceKind"><option value="CARBON_CEA">全国碳市场配额月度均价</option><option value="EXPORT_POWER">新能源上网交易均价</option></select></label>
<label>价格类型<select v-model="form.priceBasis" data-esg-market-basis :disabled="!!saved"><option value="">官方统计</option><option v-if="form.priceBasis==='TURNOVER_VOLUME'" value="TURNOVER_VOLUME">官方成交额/成交量</option><option v-if="form.priceBasis==='OFFICIAL_PUBLISHED_AVERAGE'" value="OFFICIAL_PUBLISHED_AVERAGE">官方发布均价</option><option value="USER_SPECIFIED_REFERENCE">人工指定参考价（非实际成交价）</option></select></label>
<label v-if="form.referenceKind==='EXPORT_POWER'">适用省<select v-model="form.regionObjectId"><option value="">请选择</option><option v-for="p in provinces" :key="p.regionObjectId" :value="p.regionObjectId">{{p.displayName}}</option></select></label>
<label v-if="form.referenceKind==='EXPORT_POWER'">模型<select v-model="form.modelCode"><option value="PV">光伏</option><option value="WIND">风电</option></select></label>
<label>价格是否含税<select v-model="form.taxIncluded"><option value="">尚未明确</option><option value="true">含税</option><option value="false">未税</option></select></label>
    <label v-for="[key,label,kind] in esgMarketFields" :key="key">{{key==='price'&&form.referenceKind==='EXPORT_POWER'?'新能源上网交易均价（元/kWh）':label}}<input v-model="form[key]" :data-esg-market="key" :type="kind==='month'?'month':'text'" :inputmode="kind==='decimal'?'decimal':undefined"></label>
   </div></fieldset>
   <div class="actions"><button type="submit" :disabled="locked">保存市场参考草稿</button><button type="button" :disabled="locked||dirty||!saved" @click="prepare">核对并准备发布</button>
    <button type="button" :disabled="busy" @click="form=null;saved=null;dirty=false;confirmation=false">关闭编辑（放弃未保存输入）</button></div>
  </form>
  <aside v-if="confirmation"><p>确认发布 {{form?.displayName}}？发布后用于新的测算，已保存的项目不变。</p><button type="button" :disabled="busy" @click="publish">确认发布市场参考记录</button><button type="button" :disabled="busy" @click="confirmation=false">取消</button></aside>
 </section>
</template>
<style scoped>
.mechanism{padding:1rem;margin-block:1rem;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:1rem}label{display:grid;gap:.4rem}input,select,button{font:inherit;min-height:44px;padding:.5rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:inherit;background:var(--yhc-surface);box-sizing:border-box;min-width:0}button{cursor:pointer}button:disabled{opacity:.55;cursor:default}.actions{display:flex;gap:.6rem;flex-wrap:wrap;margin-block:1rem}fieldset{min-width:0;border:1px solid var(--yhc-line)}li{padding:.4rem}aside{border:2px solid var(--yhc-blue-action);padding:1rem}:is(input,select,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}p{line-height:1.6}
.table-scroll{overflow-x:auto;margin-block:1rem}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{border:1px solid var(--yhc-line);padding:.6rem;text-align:left;overflow-wrap:anywhere}caption{text-align:left;padding:.5rem;font-weight:700}details{max-width:24rem}summary{cursor:pointer;min-height:24px}
</style>




