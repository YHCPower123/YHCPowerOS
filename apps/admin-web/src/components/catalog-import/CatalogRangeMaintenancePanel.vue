<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { previewCatalogRange, saveCatalogRangeGroup, createCatalogRangeGroup, getCatalogRangeGroup,
  previewCatalogRangePublication, publishCatalogRangeGroup, abandonCatalogRangeGroup, confirmCatalogRange,
  type CatalogMonthRange, type CatalogRangeGroup, type CatalogRangePreview, type CatalogCreateRow } from "../../api/catalog";
const props=defineProps<{catalogType:"tou-plans"|"proxy-tariffs";countryCode:string;month:string;actorId:string;selectedPriceAreaId:string|null;priceAreas:readonly {objectId:string;releaseId:string;label:string}[]}>();
const emit=defineEmits<{changed:[]}>();
type Row={id:string;data:Record<string,unknown>;original:Record<string,unknown>};
type Rate={tierCode:string;energyPrice:string|null};
type Period={month:number;dayTypeCode:string;startMinute:number;endMinute:number;tierCode:string;order:number};
const rows=ref<Row[]>([]),group=ref<CatalogRangeGroup|null>(null),groupId=ref(""),sourceLocator=ref(""),busy=ref(false),error=ref(""),message=ref(""),unlock=ref("");
const confirmation=ref<{operation:"DELETE"|"STOP"|"PUBLISH";preview:CatalogRangePreview}|null>(null);
let generation=0;
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
const range=computed<CatalogMonthRange>(()=>({countryCode:props.countryCode,month:props.month,scopeType:"GLOBAL",ownerOemId:null,priceAreaObjectIds:props.selectedPriceAreaId?[props.selectedPriceAreaId]:[],dimensions:{}}));
const ready=computed(()=>!!props.selectedPriceAreaId&&/^\d{4}-(0[1-9]|1[0-2])$/.test(props.month)&&!!props.actorId);
watch(()=>[props.countryCode,props.month,props.catalogType,props.selectedPriceAreaId],()=>{generation++;rows.value=[];group.value=null;groupId.value="";confirmation.value=null;unlock.value="";error.value="";message.value="";busy.value=false;});
async function act(task:(token:number)=>Promise<void>){const token=++generation;busy.value=true;error.value="";message.value="";try{await task(token);}catch(e){if(token===generation){error.value=e instanceof Error?e.message:"维护失败，请重新读取。";confirmation.value=null;}}finally{if(token===generation)busy.value=false;}}
function accept(value:CatalogRangeGroup){group.value=value;groupId.value=value.groupId;rows.value=value.members.map(m=>({id:String(m.record.release.releaseId),data:clone(m.record.data),original:clone(m.record.data)}));confirmation.value=null;}
async function edit(){await act(async token=>{const selection=range.value;const preview=await previewCatalogRange(props.catalogType,selection,"UPDATE",props.actorId);if(token!==generation)return;if(!preview.targetCount){message.value="所选月份没有正式记录，可新增；不会回退其他月份。";return;}const saved=await saveCatalogRangeGroup(props.catalogType,selection,preview.fingerprint,props.actorId);if(token===generation)accept(saved);});}
async function reload(){await act(async token=>{const saved=await getCatalogRangeGroup(props.catalogType,groupId.value,props.actorId);if(token!==generation)return;if(saved.range.countryCode!==props.countryCode||saved.range.month!==props.month||saved.range.scopeType!=="GLOBAL"||saved.range.ownerOemId!==null||Object.keys(saved.range.dimensions).length!==0||JSON.stringify([...saved.range.priceAreaObjectIds].sort())!==JSON.stringify([...range.value.priceAreaObjectIds].sort())){throw new Error("草稿范围与当前国家、月份、价区不一致，请切换到原范围。");}accept(saved);});}
function addRow(){if(!ready.value||group.value)return;const area=props.priceAreas.find(a=>a.objectId===props.selectedPriceAreaId);if(!area){error.value="请先读取正式价区身份。";return;}const data:Record<string,unknown>={priceAreaObjectId:area.objectId,priceAreaReleaseId:area.releaseId};
  if(props.catalogType==="tou-plans")Object.assign(data,{displayName:"",applicableCities:[],applicableUserCategories:[],applicableUserTypes:[],periods:[]});
  else Object.assign(data,{city:null,gridZone:null,userCategory:null,userType:null,voltageLevel:null,billingMode:null,capacityBand:null,billingPeriod:props.month,touPlanReleaseId:null,currency:"CNY",energyUnit:"CNY/kWh",taxIncluded:true,rates:[],capacityPriceCnyPerKvaMonth:null,demandPriceCnyPerKwMonth:null,components:[],pendingComponentCodes:[],priceComponent:null,dataStatus:null,sourceLevel:null,sourceName:null,sourceUrl:null,publishDate:null,collectDate:null});
  rows.value.push({id:crypto.randomUUID(),data,original:{}});confirmation.value=null;
}
function patch(row:Row){return Object.fromEntries(Object.entries(row.data).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(row.original[key])));}
async function save(){await act(async token=>{let saved:CatalogRangeGroup;if(group.value){const memberPatches=Object.fromEntries(rows.value.map(row=>[row.id,patch(row)] as const).filter(([,value])=>Object.keys(value).length));saved=await saveCatalogRangeGroup(props.catalogType,range.value,group.value.fingerprint,props.actorId,group.value.groupId,memberPatches);}else{if(!sourceLocator.value.trim()||!rows.value.length)throw new Error("请填写来源定位并新增至少一条记录。");const requestRows:CatalogCreateRow[]=rows.value.map(row=>({schemaVersion:"3.0.0",draft:{categoryCode:props.catalogType==="tou-plans"?"TOU_PLAN":"PROXY_TARIFF",objectId:null,scopeType:"GLOBAL",ownerOemId:null,validFrom:new Date().toISOString(),validTo:null,businessMonth:props.month,sourceRefs:[{sourceId:crypto.randomUUID(),sourceTypeCode:"ADMIN_CONFIRMED",locator:sourceLocator.value.trim()}],data:row.data}}));saved=await createCatalogRangeGroup(props.catalogType,range.value,requestRows,props.actorId);}if(token===generation){accept(saved);message.value="整组草稿已保存，正式数据尚未改变。";}});}
async function preview(operation:"DELETE"|"STOP"|"PUBLISH"){await act(async token=>{const result=operation==="PUBLISH"&&group.value?await previewCatalogRangePublication(props.catalogType,group.value.groupId,props.actorId):await previewCatalogRange(props.catalogType,range.value,operation as "DELETE"|"STOP",props.actorId);if(token===generation)confirmation.value={operation,preview:result};});}
async function confirm(){const selected=confirmation.value;if(!selected)return;await act(async token=>{if(selected.operation==="PUBLISH"){if(!group.value)return;await publishCatalogRangeGroup(props.catalogType,group.value.groupId,selected.preview.fingerprint,props.actorId);}else await confirmCatalogRange(props.catalogType,range.value,selected.operation,selected.preview.fingerprint,props.actorId,unlock.value);if(token===generation){confirmation.value=null;group.value=null;rows.value=[];unlock.value="";message.value="操作完成，请核对刷新后的正式数据；既有项目值不变。";emit("changed");}});}
async function abandon(){if(!group.value)return;await act(async token=>{await abandonCatalogRangeGroup(props.catalogType,group.value!.groupId,group.value!.fingerprint,props.actorId);if(token===generation){group.value=null;rows.value=[];groupId.value="";confirmation.value=null;message.value="草稿已放弃，正式数据未改变。";}});}
function rates(row:Row){return row.data.rates as Rate[];}
function periods(row:Row){return row.data.periods as Period[];}
function textValue(row:Row,key:string,event:Event){const value=(event.target as HTMLInputElement).value;row.data[key]=value===""?null:value;confirmation.value=null;}
function label(id:string){return props.priceAreas.find(a=>a.objectId===id)?.label??id;}
</script>

<template>
  <section class="range-maintenance" aria-label="选月维护" data-range-maintenance>
    <h3>本月正式目录维护</h3><p>{{ countryCode }} · {{ month || "请选择月份" }} · {{ selectedPriceAreaId ? label(selectedPriceAreaId) : "请选择实际价区" }}</p>
    <p>编辑和删除只影响所选月份；停用从所选月份开始。共享时段的关联价区会列在确认范围中。</p>
    <button data-range-edit :disabled="busy||!ready" @click="edit">载入本月草稿</button>
    <button :disabled="busy||!ready||!!group" @click="addRow">新增一条</button>
    <button data-range-delete-preview :disabled="busy||!ready" @click="preview('DELETE')">预览删除本月</button>
    <button :disabled="busy||!ready" @click="preview('STOP')">预览从本月停用</button>
    <label>已保存草稿组编号<input v-model.trim="groupId" :disabled="busy" /></label><button :disabled="busy||!groupId" @click="reload">重载草稿</button>
    <p v-if="error" role="alert">{{ error }}</p><p v-if="message" role="status">{{ message }}</p>
    <label v-if="rows.length&&!group">来源定位<input v-model.trim="sourceLocator" placeholder="已核实来源的链接或文档定位" /></label>
    <fieldset v-for="(row,index) in rows" :key="row.id" :disabled="busy" @input="confirmation=null" @change="confirmation=null">
      <legend>第 {{ index+1 }} 条</legend>
      <template v-if="catalogType==='proxy-tariffs'">
        <label v-for="(title,key) in {userCategory:'用电类别',userType:'用户类型',voltageLevel:'电压档',billingMode:'计费方式'}" :key="key">{{ title }}<input :value="row.data[key]??''" @input="textValue(row,key,$event)" /></label>
        <div v-for="(rate,i) in rates(row)" :key="i"><select v-model="rate.tierCode"><option disabled value="">请选择价格档</option><option v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier">{{ tier }}</option></select><input :value="rate.energyPrice??''" @input="rate.energyPrice=($event.target as HTMLInputElement).value || null" data-rate-price inputmode="decimal" aria-label="精确电价" /><button @click="rates(row).splice(i,1)">移除此档</button></div>
        <button @click="rates(row).push({tierCode:'',energyPrice:''})">增加价格档</button>
        <label>容量价（空值保留）<input :value="row.data.capacityPriceCnyPerKvaMonth??''" inputmode="decimal" @input="textValue(row,'capacityPriceCnyPerKvaMonth',$event)" /></label>
        <label>需量价（空值保留）<input :value="row.data.demandPriceCnyPerKwMonth??''" inputmode="decimal" @input="textValue(row,'demandPriceCnyPerKwMonth',$event)" /></label>
      </template>
      <template v-else>
        <label>时段名称<input v-model="row.data.displayName" /></label>
        <div v-for="(period,i) in periods(row).filter(item=>item.month===Number(month.slice(5)))" :key="i"><label>起始分钟<input v-model.number="period.startMinute" type="number" min="0" max="1439" /></label><label>结束分钟<input v-model.number="period.endMinute" type="number" min="1" max="1440" /></label><select v-model="period.tierCode"><option disabled value="">请选择价格档</option><option v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier">{{ tier }}</option></select><button @click="periods(row).splice(periods(row).indexOf(period),1)">移除此段</button></div>
        <button @click="periods(row).push({month:Number(month.slice(5)),dayTypeCode:'ALL_DAYS',startMinute:0,endMinute:1440,tierCode:'',order:periods(row).length+1})">增加时段</button>
      </template>
    </fieldset>
    <button v-if="rows.length" data-range-save :disabled="busy" @click="save">保存整组草稿</button><button v-if="group" :disabled="busy||rows.some(row=>Object.keys(patch(row)).length>0)" @click="preview('PUBLISH')">预览发布影响</button><button v-if="group" :disabled="busy" @click="abandon">放弃草稿</button>
    <aside v-if="confirmation" data-range-impact>
      <strong>{{ confirmation.operation==='DELETE'?'删除本月':confirmation.operation==='STOP'?'从本月停用':'发布整组' }} · {{ confirmation.preview.targetCount }} 条</strong>
      <ul><li v-for="id in confirmation.preview.impactedPriceAreaObjectIds" :key="id">{{ label(id) }}</li></ul>
      <p>请核对范围。删除后缺月保持为空，不延长旧段；不改写项目已保存的精确值。</p>
      <label v-if="confirmation.operation!=='PUBLISH'">本机管理员解锁<input v-model="unlock" data-range-unlock type="password" autocomplete="off" /></label>
      <button data-range-cancel @click="confirmation=null;unlock=''">取消</button><button data-range-confirm :disabled="busy||(!unlock&&confirmation.operation!=='PUBLISH')" @click="confirm">确认执行</button>
    </aside>
  </section>
</template>

<style scoped>
.range-maintenance{margin:1rem 0;padding:1rem;border:1px solid #cbd5e1;border-radius:var(--yhc-radius-control)}.range-maintenance label{display:inline-flex;gap:.4rem;align-items:center;margin:.4rem}.range-maintenance button{margin:.3rem}.range-maintenance fieldset{margin-top:1rem}.range-maintenance aside{margin-top:1rem;padding:1rem}.range-maintenance input{max-width:20rem}
</style>
