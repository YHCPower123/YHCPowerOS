<script setup lang="ts">
import { ref } from "vue";
import { acceptanceProfile, authenticatedActor } from "../lib/acceptanceSession";
import { CatalogApiError, catalogAction, confirmProvincePriceAreaBaseline, createCatalogDraft, getAdminCatalog, getCatalogValidation, listAdminCatalog, previewProvincePriceAreaBaseline, updateCatalogDraft, type CatalogIssue, type CatalogRecord, type ProvincePriceAreaBaselinePreview } from "../api/catalog";
import { listCatalogImportRegionGroups, type CatalogRegionGroup } from "../api/catalogImport";
import CatalogIssueList from "../components/CatalogIssueList.vue";
import GeoBindingCurrentDeletePanel from "../components/catalog-import/GeoBindingCurrentDeletePanel.vue";
import RegionGroupManager, { type RegionGroupDraftInput } from "../components/catalog-import/RegionGroupManager.vue";

type SourceInput={sourceId:string;sourceTypeCode:string;locator:string;version:string;sha256:string};
const blankSource=():SourceInput=>({sourceId:crypto.randomUUID(),sourceTypeCode:"",locator:"",version:"",sha256:""});
const areaCountryCode=ref("");
const actorId=ref(authenticatedActor()??"");const categoryCode=ref("");const scopeType=ref("");const ownerOemId=ref("");const validFrom=ref("");const validTo=ref("");const sources=ref<SourceInput[]>([blankSource()]);const records=ref<readonly CatalogRecord[]>([]);const regionGroups=ref<readonly CatalogRegionGroup[]>([]);const regionGroupMessage=ref("");const issues=ref<readonly CatalogIssue[]>([]);const busy=ref(false);const editingReleaseId=ref("");const selectedDetail=ref<CatalogRecord|null>(null);
const baselinePreview=ref<ProvincePriceAreaBaselinePreview|null>(null);const baselineMessage=ref("");
const bindingRegion=ref("");const bindingPriceArea=ref("");const bindingEditingReleaseId=ref("");const bindingMessage=ref("");const bindingEffectiveMonth=ref(new Date().toISOString().slice(0,7));
const bindingDeleteReleaseId=ref("");const bindingDeleteMessage=ref("");
const regionCode=ref("");const displayName=ref("");const level=ref("");const parentRegionReleaseId=ref("");const timeZone=ref("");const pathType=ref("");const sourceRegionReleaseId=ref("");const targetRegionReleaseId=ref("");const gridAreaCode=ref("");const regionReleaseId=ref("");const gridAreaReleaseId=ref("");const priceAreaCode=ref("");const priceAreaReleaseId=ref("");const resourceTypeCode=ref("");const targetType=ref("");const locator=ref("");const resourceAreaObjectId=ref("");const resourceAreaReleaseId=ref("");const isDefault=ref("");const active=ref("");
async function run(task:()=>Promise<void>) { busy.value=true; issues.value=[]; try { await task(); } catch(error) { issues.value=error instanceof CatalogApiError ? error.issues.length ? error.issues : [{severity:"BLOCK",code:error.code,message:error.message,fieldPath:"/"}] : [{severity:"BLOCK",code:"REQUEST_FAILED",message:"请求失败。",fieldPath:"/"}]; } finally { busy.value=false; } }
async function load(){ await run(async()=>{ [records.value,regionGroups.value]=await Promise.all([listAdminCatalog("geo-grid",actorId.value),acceptanceProfile.value?Promise.resolve([]):listCatalogImportRegionGroups(undefined,actorId.value)]); }); }
async function previewBaseline(){await run(async()=>{baselinePreview.value=await previewProvincePriceAreaBaseline(actorId.value);baselineMessage.value="";});}
async function publishBaseline(){const preview=baselinePreview.value;if(!preview||!preview.pendingCount||preview.conflictCount)return;if(!window.confirm(`确认一次审核发布 ${preview.pendingCount} 个省级默认电价区域及对应关系？这不会发布分时时段或电价数值。`))return;await run(async()=>{const result=await confirmProvincePriceAreaBaseline(preview.fingerprint,actorId.value);baselineMessage.value=`已发布 ${result.publishedProvinceCount} 个省级默认电价区域及对应关系，共 ${result.releaseCount} 条正式记录。`;baselinePreview.value=await previewProvincePriceAreaBaseline(actorId.value);records.value=await listAdminCatalog("geo-grid",actorId.value);});}
function compositePayload(categoryCode:string,data:Record<string,unknown>,current?:CatalogRecord){const now=new Date().toISOString();return{categoryCode,objectId:current?.release.objectId??null,scopeType:"GLOBAL",ownerOemId:null,validFrom:String(current?.release.validFrom??now),validTo:current?.release.validTo??null,sourceRefs:current?.release.sourceRefs??[{sourceId:crypto.randomUUID(),sourceTypeCode:"ADMIN_CONFIRMED",locator:`admin://region-groups/${String(data.gridAreaCode??"binding")}`,version:now.slice(0,10)}],data};}
async function saveRegionGroup(input:RegionGroupDraftInput){await run(async()=>{
  regionGroupMessage.value="";
  if(!input.groupCode.startsWith(`CN_RG_${input.provinceCode}_`))throw new CatalogApiError("REGION_GROUP_PROVINCE_MISMATCH","区域组合代码与所属省份不一致。",[]);
  const selectedCities=input.cityReleaseIds.map(releaseId=>records.value.find(record=>record.release.releaseId===releaseId));
  if(selectedCities.some(record=>!record||record.release.categoryCode!=="ADMIN_REGION"||record.release.status!=="PUBLISHED"||record.data.level!=="CITY"||!String(record.data.regionCode??"").startsWith(`CN_C_${input.provinceCode}`)))throw new CatalogApiError("REGION_GROUP_CITY_MISMATCH","关联城市必须全部属于当前省份的正式行政区。",[]);
  const matches=records.value.filter(record=>record.release.categoryCode==="GRID_AREA"&&record.data.gridAreaCode===input.groupCode).sort((left,right)=>Number(right.release.version??0)-Number(left.release.version??0));
  let gridDraft:CatalogRecord;
  const current=matches[0];
  const currentBindings=current?records.value.filter(record=>record.release.categoryCode==="REGION_GRID_BINDING"&&record.data.gridAreaReleaseId===current.release.releaseId):[];
  const currentCityIds=new Set(currentBindings.map(record=>String(record.data.regionReleaseId)));
  const desiredCityIds=new Set(input.cityReleaseIds);
  const associationChanged=currentCityIds.size!==desiredCityIds.size||[...currentCityIds].some(releaseId=>!desiredCityIds.has(releaseId));
  if(!current)gridDraft=await createCatalogDraft("geo-grid",compositePayload("GRID_AREA",{gridAreaCode:input.groupCode,displayName:input.displayName}),actorId.value);
  else{
    gridDraft=current.release.status==="DRAFT"&&!associationChanged?current:await catalogAction("geo-grid",String(current.release.releaseId),"copy",actorId.value);
    gridDraft=await updateCatalogDraft("geo-grid",String(gridDraft.release.releaseId),compositePayload("GRID_AREA",{gridAreaCode:input.groupCode,displayName:input.displayName},gridDraft),actorId.value);
  }
  const gridReleaseId=String(gridDraft.release.releaseId);
  const existing=new Set(records.value.filter(record=>record.release.categoryCode==="REGION_GRID_BINDING"&&record.data.gridAreaReleaseId===gridReleaseId).map(record=>String(record.data.regionReleaseId)));
  for(const cityReleaseId of input.cityReleaseIds){if(existing.has(cityReleaseId))continue;await createCatalogDraft("geo-grid",compositePayload("REGION_GRID_BINDING",{regionReleaseId:cityReleaseId,gridAreaReleaseId:gridReleaseId,isDefault:false}),actorId.value);}
  regionGroupMessage.value=`区域组合草稿已保存：${input.displayName}，关联 ${input.cityReleaseIds.length} 个城市。`;
  [records.value,regionGroups.value]=await Promise.all([listAdminCatalog("geo-grid",actorId.value),acceptanceProfile.value?Promise.resolve([]):listCatalogImportRegionGroups(undefined,actorId.value)]);
});}
async function savePriceAreaBinding(){await run(async()=>{
  if(!bindingRegion.value||!bindingPriceArea.value||!/^\d{4}-(0[1-9]|1[0-2])$/.test(bindingEffectiveMonth.value))throw new CatalogApiError("PRICE_AREA_BINDING_INCOMPLETE","请选择关联行政区、实际电价区域和业务生效年月。",[]);
  const data={regionObjectId:bindingRegion.value,gridAreaObjectId:null,priceAreaObjectId:bindingPriceArea.value,coverageType:"COMBINATION",isDefault:false};
  const current=records.value.find(record=>record.release.releaseId===bindingEditingReleaseId.value);
  const request={...compositePayload("REGION_PRICE_AREA_BINDING",data,current),businessMonth:bindingEffectiveMonth.value,validFrom:`${bindingEffectiveMonth.value}-01T00:00:00Z`};
  if(current)await updateCatalogDraft("geo-grid",String(current.release.releaseId),request,actorId.value);
  else await createCatalogDraft("geo-grid",request,actorId.value,"2.0.0");
  bindingMessage.value="实际电价区域关联草稿已保存；请在版本列表审核发布。";
  bindingEditingReleaseId.value="";
  records.value=await listAdminCatalog("geo-grid",actorId.value);
});}
function editPriceAreaBinding(record:CatalogRecord){bindingEditingReleaseId.value=String(record.release.releaseId);bindingRegion.value=String(record.data.regionObjectId??"");bindingPriceArea.value=String(record.data.priceAreaObjectId??"");bindingEffectiveMonth.value=String(record.release.businessMonth??"");}
function countryV2(){return categoryCode.value==="ADMIN_REGION"&&level.value==="COUNTRY"&&(!editingReleaseId.value||records.value.find(record=>record.release.releaseId===editingReleaseId.value)?.release.schemaVersion==="2.0.0");}
function data(){switch(categoryCode.value){case"ADMIN_REGION":return{regionCode:regionCode.value,displayName:displayName.value,level:level.value,parentRegionReleaseId:parentRegionReleaseId.value||null,active:active.value==="true",...(countryV2()?{timeZone:timeZone.value}:{})};case"REGION_DEFAULT_PATH":return{pathType:pathType.value,sourceRegionReleaseId:sourceRegionReleaseId.value,targetRegionReleaseId:targetRegionReleaseId.value};case"GRID_AREA":return{gridAreaCode:gridAreaCode.value,displayName:displayName.value};case"REGION_GRID_BINDING":return{regionReleaseId:regionReleaseId.value,gridAreaReleaseId:gridAreaReleaseId.value,isDefault:isDefault.value==="true"};case"PRICE_AREA":return{priceAreaCode:priceAreaCode.value,displayName:displayName.value};case"REGION_PRICE_AREA_BINDING":return{regionReleaseId:regionReleaseId.value,gridAreaReleaseId:gridAreaReleaseId.value||null,priceAreaReleaseId:priceAreaReleaseId.value,isDefault:isDefault.value==="true"};default:return{regionReleaseId:regionReleaseId.value,resourceTypeCode:resourceTypeCode.value,target:{targetType:targetType.value,locator:locator.value||null,resourceAreaObjectId:resourceAreaObjectId.value||null,resourceAreaReleaseId:resourceAreaReleaseId.value||null},isDefault:isDefault.value==="true"};}}
function sourceRefs(){return sources.value.map(source=>({sourceId:source.sourceId,sourceTypeCode:source.sourceTypeCode,locator:source.locator,...(source.version?{version:source.version}:{}),...(source.sha256?{sha256:source.sha256}:{})}));}
function payload(){const current=records.value.find(r=>r.release.releaseId===editingReleaseId.value);return{categoryCode:categoryCode.value,...(categoryCode.value==="PRICE_AREA"&&!editingReleaseId.value?{countryCode:areaCountryCode.value}:{}),objectId:current?.release.objectId??null,scopeType:scopeType.value,ownerOemId:ownerOemId.value||null,validFrom:validFrom.value,validTo:validTo.value||null,sourceRefs:sourceRefs(),data:data()};}
async function save(){await run(async()=>{if(editingReleaseId.value)await updateCatalogDraft("geo-grid",editingReleaseId.value,payload(),actorId.value);else await createCatalogDraft("geo-grid",payload(),actorId.value,countryV2()?"2.0.0":"1.0.0");editingReleaseId.value="";await load();});}
async function edit(record:CatalogRecord){await run(async()=>{const detail=await getAdminCatalog("geo-grid",String(record.release.releaseId),actorId.value);if(detail.release.categoryCode==="REGION_PRICE_AREA_BINDING"&&detail.release.schemaVersion==="2.0.0"){editPriceAreaBinding(detail);return;}editingReleaseId.value=String(detail.release.releaseId);categoryCode.value=String(detail.release.categoryCode);scopeType.value=String(detail.release.scopeType);ownerOemId.value=String(detail.release.ownerOemId??"");validFrom.value=String(detail.release.validFrom);validTo.value=String(detail.release.validTo??"");sources.value=(detail.release.sourceRefs as Record<string,unknown>[]).map(source=>({sourceId:String(source.sourceId),sourceTypeCode:String(source.sourceTypeCode),locator:String(source.locator),version:String(source.version??""),sha256:String(source.sha256??"")}));const d=detail.data;timeZone.value="";for(const [key,value] of Object.entries(d)){const target=({regionCode,displayName,level,parentRegionReleaseId,timeZone,pathType,sourceRegionReleaseId,targetRegionReleaseId,gridAreaCode,regionReleaseId,gridAreaReleaseId,priceAreaCode,priceAreaReleaseId,resourceTypeCode,isDefault,active} as Record<string,{value:string}>)[key];if(target)target.value=String(value??"");}if(typeof d.target==="object"&&d.target){const t=d.target as Record<string,unknown>;targetType.value=String(t.targetType??"");locator.value=String(t.locator??"");resourceAreaObjectId.value=String(t.resourceAreaObjectId??"");resourceAreaReleaseId.value=String(t.resourceAreaReleaseId??"");}});}
async function view(record:CatalogRecord){await run(async()=>{selectedDetail.value=await getAdminCatalog("geo-grid",String(record.release.releaseId),actorId.value);});}
async function validate(record:CatalogRecord){await run(async()=>{issues.value=await getCatalogValidation("geo-grid",String(record.release.releaseId),actorId.value);});}
async function action(record:CatalogRecord,name:"copy"|"publish"|"inactivate"){ await run(async()=>{ await catalogAction("geo-grid",String(record.release.releaseId),name,actorId.value); await load(); }); }
async function bindingDeleted(){
  const releaseId=bindingDeleteReleaseId.value;bindingDeleteReleaseId.value="";
  try{
    const fresh=await listAdminCatalog("geo-grid",actorId.value);
    records.value=fresh;
    bindingDeleteMessage.value=fresh.some(record=>record.release.releaseId===releaseId)
      ?"删除请求已返回，但精确 Release 仍在新鲜列表中；正式区域结果未核实。"
      :"已核实所选精确 Release 不在新鲜列表中；区域月份的正式解析仍需单独核对。";
  }catch{
    bindingDeleteMessage.value="删除请求已返回，但正式目录读取失败；结果尚未核实，请重新查询。";
  }
}
function isLatestRecord(record:CatalogRecord){const objectId=record.release.objectId;if(!objectId)return true;return !records.value.some(candidate=>candidate.release.objectId===objectId&&Number(candidate.release.version??0)>Number(record.release.version??0));}
function isSupersededRegionBinding(record:CatalogRecord){if(record.release.categoryCode!=="REGION_GRID_BINDING")return false;const grid=records.value.find(candidate=>candidate.release.releaseId===record.data.gridAreaReleaseId);if(!grid?.release.objectId)return false;return records.value.some(candidate=>candidate.release.categoryCode==="GRID_AREA"&&candidate.release.objectId===grid.release.objectId&&Number(candidate.release.version??0)>Number(grid.release.version??0));}
function canMaintain(record:CatalogRecord){return isLatestRecord(record)&&!isSupersededRegionBinding(record);}
function formalIdentityLabel(objectId:string,category:string,binding:CatalogRecord|undefined){
  const at=Date.parse(String(binding?.release.validFrom??""));if(!Number.isFinite(at))return null;
  const month=new Date(at).toLocaleDateString("sv-SE",{timeZone:"Asia/Shanghai"}).slice(0,7);
  const monthEnd=Date.parse(`${month}-01T00:00:00+08:00`);
  const parts=month.split("-");const year=Number(parts[0]);const monthNumber=Number(parts[1]);
  const nextMonthStart=Date.UTC(year,monthNumber,1)-8*60*60*1000;
  const matches=records.value.filter(record=>{
    const start=Date.parse(String(record.release.validFrom??""));
    const end=record.release.validTo==null?Infinity:Date.parse(String(record.release.validTo));
    return record.release.categoryCode===category&&record.release.objectId===objectId
      &&record.release.scopeType===binding?.release.scopeType&&record.release.ownerOemId===binding?.release.ownerOemId
      &&["PUBLISHED","INACTIVE"].includes(String(record.release.status))
      &&Number.isFinite(start)&&start<nextMonthStart&&monthEnd<end;
  }).sort((left,right)=>Date.parse(String(right.release.validFrom))-Date.parse(String(left.release.validFrom))
    ||Number(right.release.version??0)-Number(left.release.version??0));
  const latest=matches[0];if(!latest)return null;
  const name=String(latest.data.displayName??"").trim();
  const code=String(latest.data.regionCode??latest.data.priceAreaCode??"").trim();
  return name&&code?`${name}（${code}）`:null;
}
function bindingRegionLabel(releaseId:string){const record=records.value.find(item=>item.release.releaseId===releaseId);return formalIdentityLabel(String(record?.data.regionObjectId??""),"ADMIN_REGION",record);}
function bindingAreaLabel(releaseId:string){const record=records.value.find(item=>item.release.releaseId===releaseId);return formalIdentityLabel(String(record?.data.priceAreaObjectId??""),"PRICE_AREA",record);}
function bindingObjectId(releaseId:string,field:"regionObjectId"|"priceAreaObjectId"){return String(records.value.find(item=>item.release.releaseId===releaseId)?.data[field]??"");}
</script>
<style scoped>
.price-area-editor {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
  padding: var(--yhc-card-padding);
  border: 1px solid var(--border, #d9e4ef);
  border-radius: var(--yhc-radius-card);
  background: #fff;
}
.price-area-editor h3 {
  grid-column: 1 / -1;
}
.price-area-editor .span {
  grid-column: 1 / -1;
}
</style>
<template><section class="catalog-view"><header><p class="eyebrow">GEO / GRID</p><h2>行政区与电网区域</h2><p>维护草稿、发布不可变 Release，并保留精确区域关系。全国审查候选与正式目录严格分开。</p></header>
<aside class="boundary"><strong>临时身份边界</strong><span><code>X-YHCPower-Actor-Id</code> 仅作为本地审计引用，不是认证。</span></aside>
<div class="toolbar"><label>审计引用 UUID<input :readonly="!!acceptanceProfile" v-model.trim="actorId" required placeholder="00000000-..." /></label><button :disabled="busy||!actorId" @click="load">读取版本</button></div>

<section v-if="!acceptanceProfile" class="boundary" data-baseline-section><strong>全国省级默认电价区域</strong><span>先预览全部正式省级行政区，再由管理员一次确认发布区域身份与从属关系；不自动发布分时时段或电价。</span><button type="button" data-baseline-preview :disabled="busy||!actorId" @click="previewBaseline">预览省级电价区域</button><template v-if="baselinePreview"><p>省级 {{ baselinePreview.provinceCount }} · 待发布 {{ baselinePreview.pendingCount }} · 已发布 {{ baselinePreview.publishedCount }} · 身份冲突 {{ baselinePreview.conflictCount }}</p><ul><li v-for="item in baselinePreview.items" :key="item.provinceObjectId">{{ item.provinceName }} · {{ item.priceAreaCode || '代码待核对' }} · {{ item.status==='PENDING'?'待审核发布':item.status==='PUBLISHED'?'已发布':'身份冲突' }}</li></ul><button type="button" data-baseline-publish :disabled="busy||!actorId||!baselinePreview.pendingCount||!!baselinePreview.conflictCount" @click="publishBaseline">确认审核发布省级默认区域</button></template><p v-if="baselineMessage" role="status">{{ baselineMessage }}</p></section>

<CatalogIssueList :issues="issues" />
<p v-if="regionGroupMessage" class="notice" role="status">{{ regionGroupMessage }}</p>
<p class="notice" data-grid-only-notice>下方“区域组合与关联城市”维护的是历史电网区域说明；不参与实际电价区域匹配、冲突判断或发布阻断。用于分时时段、代理购电价的组合，请在“实际电价区域关联行政区”中维护。</p>
<RegionGroupManager v-if="!acceptanceProfile" :groups="regionGroups" :records="records" :disabled="busy||!actorId" @save="saveRegionGroup" />
<form class="price-area-editor" data-price-area-binding-form @submit.prevent="savePriceAreaBinding">
  <h3>实际电价区域关联行政区</h3>
  <p class="span">一个价格区可逐条关联多个城市；先保存草稿，再在版本列表中审核发布。删除已发布关联须预览实际缺口并使用本机管理员解锁。</p>
  <label>关联行政区<select v-model="bindingRegion" data-price-area-region required><option value="" disabled>请选择</option><option v-for="record in records.filter(item=>item.release.categoryCode==='ADMIN_REGION'&&item.release.status==='PUBLISHED'&&item.data.level!=='COUNTRY')" :key="String(record.release.releaseId)" :value="String(record.release.objectId)">{{record.data.displayName}} · {{record.data.regionCode}}</option></select></label>
  <label>实际电价区域<select v-model="bindingPriceArea" data-price-area-target required><option value="" disabled>请选择</option><option v-for="record in records.filter(item=>item.release.categoryCode==='PRICE_AREA'&&item.release.status==='PUBLISHED')" :key="String(record.release.releaseId)" :value="String(record.release.objectId)">{{record.data.displayName}} · {{record.data.priceAreaCode}}</option></select></label>
  <label>业务生效年月<input v-model="bindingEffectiveMonth" data-price-area-effective-month type="month" required /></label>
  <button :disabled="busy||!actorId">{{bindingEditingReleaseId?'更新关联草稿':'保存关联草稿'}}</button>
  <span v-if="bindingMessage" role="status">{{bindingMessage}}</span>
</form>
<form class="editor editor--wide" @submit.prevent="save"><h3>{{editingReleaseId?'编辑地理目录草稿':'新建地理目录草稿'}}</h3><label>目录类别<select v-model="categoryCode" required :disabled="!!editingReleaseId"><option value="" disabled>请选择</option><option>ADMIN_REGION</option><option>REGION_DEFAULT_PATH</option><option>GRID_AREA</option><option>REGION_GRID_BINDING</option><option>PRICE_AREA</option><option>REGION_PRICE_AREA_BINDING</option><option>REGION_RESOURCE_BINDING</option></select></label><label>作用域<select v-model="scopeType" required><option value="" disabled>请选择</option><option>GLOBAL</option><option>OEM</option></select></label><label>OEM ID（OEM 时必填）<input v-model.trim="ownerOemId" /></label><label>生效时间<input v-model.trim="validFrom" required placeholder="2026-01-01T00:00:00Z" /></label><label>失效时间（可选）<input v-model.trim="validTo" placeholder="2026-12-31T00:00:00Z" /></label><fieldset class="span"><legend>来源</legend><div v-for="(source,i) in sources" :key="source.sourceId" class="period-row"><input v-model.trim="source.sourceTypeCode" required placeholder="来源类型"/><input v-model.trim="source.locator" required placeholder="来源定位"/><input v-model.trim="source.version" placeholder="来源版本（可选）"/><input v-model.trim="source.sha256" placeholder="SHA-256（可选）"/><button type="button" :disabled="sources.length===1" @click="sources.splice(i,1)">删除来源</button></div><button type="button" @click="sources.push(blankSource())">新增来源</button></fieldset><template v-if="categoryCode==='ADMIN_REGION'"><label>区域代码<input v-model.trim="regionCode" required /></label><label>显示名称<input v-model="displayName" /></label><label>层级代码<input v-model.trim="level" required /></label><label>父区域 Release ID<input v-model.trim="parentRegionReleaseId" /></label><label v-if="countryV2()">国家时区（IANA）<input v-model.trim="timeZone" data-country-time-zone required placeholder="Asia/Ho_Chi_Minh" /></label><label>启用<select v-model="active" required><option value="" disabled>请选择</option><option value="true">是</option><option value="false">否</option></select></label></template><template v-else-if="categoryCode==='REGION_DEFAULT_PATH'"><label>路径类型<input v-model.trim="pathType" required /></label><label>源区域 Release ID<input v-model.trim="sourceRegionReleaseId" required /></label><label>目标区域 Release ID<input v-model.trim="targetRegionReleaseId" required /></label></template><template v-else-if="categoryCode==='GRID_AREA'"><label>电网代码<input v-model.trim="gridAreaCode" required /></label><label>显示名称<input v-model.trim="displayName" required /></label></template><template v-else-if="categoryCode==='PRICE_AREA'"><label v-if="!editingReleaseId">所属国家<select v-model="areaCountryCode" required><option disabled value="">请选择国家</option><option v-for="country in records.filter(r=>r.release.categoryCode==='ADMIN_REGION'&&r.release.status==='PUBLISHED'&&r.data.level==='COUNTRY')" :key="String(country.release.objectId)" :value="String(country.data.regionCode)">{{ country.data.displayName }}</option></select></label><label>价格区代码<input v-model.trim="priceAreaCode" required /></label><label>显示名称<input v-model.trim="displayName" required /></label></template><template v-else-if="categoryCode==='REGION_GRID_BINDING'"><label>区域 Release ID<input v-model.trim="regionReleaseId" required /></label><label>电网 Release ID<input v-model.trim="gridAreaReleaseId" required /></label></template><template v-else-if="categoryCode==='REGION_PRICE_AREA_BINDING'"><label>区域 Release ID<input v-model.trim="regionReleaseId" required /></label><label>电网 Release ID（可选）<input v-model.trim="gridAreaReleaseId" /></label><label>价格区 Release ID<input v-model.trim="priceAreaReleaseId" required /></label></template><template v-else-if="categoryCode==='REGION_RESOURCE_BINDING'"><label>区域 Release ID<input v-model.trim="regionReleaseId" required /></label><label>资源类型<input v-model.trim="resourceTypeCode" required /></label><label>目标类型<input v-model.trim="targetType" required /></label><label>目标定位<input v-model.trim="locator" /></label><label>资源区 Object ID<input v-model.trim="resourceAreaObjectId" /></label><label>资源区 Release ID<input v-model.trim="resourceAreaReleaseId" /></label></template><label v-if="categoryCode.includes('BINDING')">默认绑定<select v-model="isDefault" required><option value="" disabled>请选择</option><option value="true">是</option><option value="false">否</option></select></label><button :disabled="busy||!actorId">{{editingReleaseId?'更新草稿':'保存草稿'}}</button></form>
<p v-if="bindingDeleteMessage" role="status">{{ bindingDeleteMessage }}</p>
<GeoBindingCurrentDeletePanel v-if="bindingDeleteReleaseId" :key="bindingDeleteReleaseId" :release-id="bindingDeleteReleaseId" :actor-id="actorId" :region-label="bindingRegionLabel(bindingDeleteReleaseId)" :area-label="bindingAreaLabel(bindingDeleteReleaseId)" :expected-region-id="bindingObjectId(bindingDeleteReleaseId,'regionObjectId')" :expected-area-id="bindingObjectId(bindingDeleteReleaseId,'priceAreaObjectId')" @cancel="bindingDeleteReleaseId=''" @deleted="bindingDeleted" />
<aside v-if="selectedDetail" class="boundary"><strong>精确 Release 详情</strong><span>{{ selectedDetail.release.categoryCode }} · {{ selectedDetail.release.releaseId }} · {{ selectedDetail.release.validFrom }} → {{ selectedDetail.release.validTo || "持续有效" }} · 来源 {{ (selectedDetail.release.sourceRefs as unknown[]).length }} 项</span><ul class="detail-sources"><li v-for="source in (selectedDetail.release.sourceRefs as Record<string,unknown>[])" :key="String(source.sourceId)"><code>{{ source.sourceTypeCode }} · {{ source.locator }} · {{ source.version || "无版本" }} · {{ source.sha256 || "无摘要" }}</code></li></ul><dl class="detail-fields"><template v-for="(value,key) in selectedDetail.data" :key="String(key)"><dt>{{ key }}</dt><dd><code>{{ typeof value === "object" ? JSON.stringify(value) : value }}</code></dd></template></dl></aside><div class="records"><article v-for="record in records" :key="String(record.release.releaseId)"><div><strong>{{ record.data.displayName || record.release.categoryCode }}</strong><small>{{ record.release.categoryCode }} · v{{ record.release.version }} · {{ record.release.status }}<template v-if="!canMaintain(record)"> · 已被新草稿替代</template></small><code>{{ record.release.releaseId }}</code></div><div class="actions"><button @click="view(record)">查看详情</button><button @click="validate(record)">查看校验</button><button v-if="record.release.status==='DRAFT'&&canMaintain(record)" @click="edit(record)">编辑</button><button v-if="record.release.status==='DRAFT'&&canMaintain(record)" @click="action(record,'publish')">发布</button><button v-if="canMaintain(record)" @click="action(record,'copy')">复制新版本</button><button v-if="record.release.status==='PUBLISHED'&&record.release.categoryCode==='REGION_PRICE_AREA_BINDING'&&record.release.schemaVersion==='2.0.0'" data-action="open-geo-binding-delete" @click="bindingDeleteMessage='';bindingDeleteReleaseId=String(record.release.releaseId)">删除预览</button><button v-if="record.release.status==='PUBLISHED'" :disabled="['ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING'].includes(String(record.release.categoryCode))" :title="['ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING'].includes(String(record.release.categoryCode))?'按月停用待完成；旧的立即停用会改变历史月份':''" @click="action(record,'inactivate')">{{ ['ADMIN_REGION','PRICE_AREA','REGION_PRICE_AREA_BINDING'].includes(String(record.release.categoryCode))?'停用（按月待实现）':'停用' }}</button></div></article><p v-if="!records.length" class="empty">尚未读取或没有记录。</p></div></section></template>
