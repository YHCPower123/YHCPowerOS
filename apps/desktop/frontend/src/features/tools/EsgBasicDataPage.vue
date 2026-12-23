<script setup lang="ts">
import HelpTip from '../../components/HelpTip.vue';
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import type {EsgMarketList,EsgMarketPort} from '../../application/esgMarketReferenceWorkflow';
import type {CarbonList,CarbonReferencePort} from '../../application/provinceCarbonReferenceWorkflow';
import type {StorageRevenueSelection,StorageRevenueReferencePort} from '../../application/storageRevenueReferenceWorkflow';
import {selectEffectiveMechanism,type MechanismList,type MechanismPricePort,type MechanismRecord} from '../../application/mechanismPriceWorkflow';
import type {CatalogQueryWorkflow,GeoNavigationEntry} from '../../application/catalogQueryWorkflow';
import type {CatalogContentScope} from '../../application/catalogTypes';
const props=defineProps<{countryCode:string;countries?:readonly {code:string;label:string}[];provinces:readonly {id:string;label:string}[];marketPort:EsgMarketPort;carbonPort:CarbonReferencePort;mechanismPort:MechanismPricePort;storageRevenuePort?:StorageRevenueReferencePort|null;catalogWorkflow?:Pick<CatalogQueryWorkflow,'navigation'>|null;catalogScope?:CatalogContentScope|null}>();
const emit=defineEmits<{(e:'country-change',country:string):void}>();
const region=ref(''),city=ref(''),county=ref('');
const now=new Date(),year=ref(String(now.getFullYear())),month=ref(String(now.getMonth()+1).padStart(2,'0'));
const businessMonth=computed(()=>/^(?!0000)[0-9]{4}$/.test(year.value)?year.value+'-'+month.value:'');
const geo=ref<GeoNavigationEntry['response']|null>(null),geoMessage=ref(''),geoBusy=ref(false);
const countries=computed(()=>props.countries?.length?props.countries:geo.value?.countries.map(c=>({code:c.countryCode,label:c.displayName}))??[{code:props.countryCode,label:props.countryCode}]);
const provinces=computed(()=>props.catalogWorkflow?geo.value?.regions.filter(r=>r.level==='PROVINCE').map(r=>({id:r.regionObjectId,label:r.displayName}))??[]:props.provinces);
const cities=computed(()=>geo.value?.regions.filter(r=>r.level==='CITY'&&r.parentRegionObjectId===region.value)??[]);
const counties=computed(()=>geo.value?.regions.filter(r=>['DISTRICT','COUNTY'].includes(r.level)&&r.parentRegionObjectId===(city.value||region.value))??[]);
const market=ref<EsgMarketList|null>(null),carbon=ref<CarbonList|null>(null),mechanism=ref<MechanismList|null>(null),message=ref(''),busy=ref(false);let epoch=0,geoEpoch=0;
const storageRevenue=ref<StorageRevenueSelection|null>(null);
async function read(){const ticket=++epoch;busy.value=true;message.value='';market.value=null;carbon.value=null;mechanism.value=null;
 storageRevenue.value=null;
 if(!businessMonth.value){busy.value=false;message.value='请输入四位有效年份。';return;}
 const selected=region.value;
 const tasks=[props.marketPort.read(selected||undefined).then(v=>{if(ticket===epoch)market.value=v;}),
 ...(selected?[props.carbonPort.read(selected).then(v=>{if(ticket===epoch)carbon.value=v;}),props.mechanismPort.read(selected).then(v=>{if(ticket===epoch)mechanism.value=v;})]:[]),
 ...(selected&&props.storageRevenuePort?[props.storageRevenuePort.read(selected,businessMonth.value).then(v=>{if(ticket===epoch)storageRevenue.value=v;})]:[])];
 const results=await Promise.allSettled(tasks);if(ticket!==epoch)return;busy.value=false;
 message.value=results.some(r=>r.status==='rejected')?'部分资料无法读取，请检查网络和登录状态。':'数据已更新。';
}
async function readGeo(){
 const ticket=++geoEpoch;geoMessage.value='';geoBusy.value=false;
 if(!props.catalogWorkflow){geo.value=null;return;}
 const scope=props.catalogScope;if(!scope||scope.countryCode!==props.countryCode||!businessMonth.value){geo.value=null;geoMessage.value='请先登录并选择年份和月份。';return;}
 geoBusy.value=true;
 try{const value=await props.catalogWorkflow.navigation(scope,businessMonth.value);if(ticket!==geoEpoch)return;geo.value=value.response;
  if(region.value&&!provinces.value.some(r=>r.id===region.value))region.value='';
  if(city.value&&!cities.value.some(r=>r.regionObjectId===city.value))city.value='';
  if(county.value&&!counties.value.some(r=>r.regionObjectId===county.value))county.value='';
 }catch{if(ticket===geoEpoch){geo.value=null;region.value='';geoMessage.value='地区资料读取失败，请检查网络和登录状态。';}}
 finally{if(ticket===geoEpoch)geoBusy.value=false;}
}
function reset(){epoch++;geoEpoch++;busy.value=false;geoBusy.value=false;geo.value=null;market.value=null;carbon.value=null;mechanism.value=null;storageRevenue.value=null;message.value='登录状态已变化，请重新读取。';}
watch(()=>[props.countryCode,props.marketPort,props.carbonPort,props.mechanismPort,props.storageRevenuePort,props.catalogWorkflow,props.catalogScope],()=>{region.value='';city.value='';county.value='';reset();void readGeo();void read();},{immediate:true});
watch(region,()=>{city.value='';county.value='';void read();});
watch(city,()=>{county.value='';});
watch(businessMonth,()=>{void readGeo();void read();});
window.addEventListener('yhcpower:loopback-changing',reset);window.addEventListener('yhcpower:loopback-expired',reset);
onBeforeUnmount(()=>{reset();window.removeEventListener('yhcpower:loopback-changing',reset);window.removeEventListener('yhcpower:loopback-expired',reset);});
const show=(v:unknown)=>v===null||v===undefined||v===''?'待补':String(v);
const storagePrice=(v:unknown)=>v===null||v===undefined||v===''?'待补':Number(v).toFixed(4);
const ratio=(v:unknown)=>v===null||v===undefined?'待补':(Number(v)*100).toFixed(2)+'%';
const inPeriod=(d:{effectiveFromMonth:string;effectiveToMonthExclusive:string|null})=>!!businessMonth.value&&d.effectiveFromMonth<=businessMonth.value&&(d.effectiveToMonthExclusive===null||businessMonth.value<d.effectiveToMonthExclusive);
const marketRows=computed(()=>market.value?.records.filter(r=>r.data.referenceMonth===businessMonth.value)??[]);
const carbonRows=computed(()=>carbon.value?.records.filter(r=>inPeriod(r.data))??[]);
const mechanismRows=computed(()=>{
 const rows=mechanism.value?.records.filter(r=>inPeriod(r.data))??[],selected=new Set<string>(),simple=rows.filter(r=>r.release.schemaVersion==='5.0.0');
 for(const model of ['PV','WIND'] as const)for(const type of ['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'] as const){const r=selectEffectiveMechanism(mechanism.value??{contractVersion:'1.0.0',formalRevision:0,records:[]},model,type,businessMonth.value,{regionPath:[county.value,city.value,region.value].filter(Boolean)}).record;if(r)selected.add(r.release.releaseId);}
 return rows.filter(r=>selected.has(r.release.releaseId)||r.release.schemaVersion!=='5.0.0'&&!simple.some(s=>s.data.modelCode===r.data.modelCode&&s.data.projectType===r.data.projectType));
});
function exportPrice(row:MechanismRecord){
 const rows=market.value?.records.filter(r=>r.data.referenceKind==='EXPORT_POWER'&&r.data.regionObjectId===region.value&&r.data.modelCode===row.data.modelCode&&r.data.referenceMonth<=businessMonth.value)??[];
 const latest=rows.map(r=>r.data.referenceMonth).sort().at(-1),current=rows.filter(r=>r.data.referenceMonth===latest);return current.length===1?show(current[0]!.data.price):current.length?'需核对':'待补';
}
function mechanismSource(row:MechanismRecord){return sourceLabel([county.value,city.value,region.value].find(id=>row.data.applicableRegionObjectIds?.includes(id))||row.data.regionObjectId);}
function sourceLabel(id:string|null){
 if(id===null)return '全国参考';
 const r=geo.value?.regions.find(r=>r.regionObjectId===id);
 if(r)return r.displayName+(r.level==='PROVINCE'?'（省级适用）':r.level==='CITY'?'（市级适用）':'（区县适用）');
 const p=provinces.value.find(r=>r.id===id);return p?p.label+'（省级适用）':'地区待核对';
}
function carbonPrice(row:CarbonList['records'][number]){
 if(row.data.priceSourceMode!=='NATIONAL_CEA_MONTHLY')return show(row.data.priceCnyPerTonne);
 const values=marketRows.value.filter(r=>r.data.referenceKind==='CARBON_CEA'&&r.data.regionObjectId===null);
 return values.length===1?show(values[0]!.data.price)+'（全国CEA参考）':values.length?'需核对':'待补（全国CEA当月参考）';
}
const sources=(row:{release:{sourceRefs:Record<string,unknown>[]}})=>row.release.sourceRefs.map(s=>s.locator).join('；');
const projectType=(value:string)=>({RESIDENTIAL:'户用',COMMERCIAL_INDUSTRIAL:'工商业',UTILITY_SCALE:'集中式'}[value]??value);
</script>
<template><section class="esg-page" :aria-busy="busy||geoBusy"><div class="esg-title"><h1>碳排放及ESG基础数据</h1><HelpTip label="数据说明">按所选地区和月份查询。区县没有数据时显示市级，市级没有时显示省级。“待补”表示暂无数据。</HelpTip></div>
<fieldset class="filters"><legend>查看地区和月份</legend><div class="region-row">
<label>国家/地区<select :value="countryCode" data-esg-country @change="emit('country-change',($event.target as HTMLSelectElement).value)"><option v-for="c in countries" :key="c.code" :value="c.code">{{c.label}}</option></select></label>
<label>省份<select v-model="region" data-esg-province><option value="">全国参考</option><option v-for="p in provinces" :key="p.id" :value="p.id">{{p.label}}</option></select></label>
<label>城市<select v-model="city" data-esg-city :disabled="!region"><option value="">不选择城市</option><option v-for="r in cities" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
<label>区县<select v-model="county" data-esg-county :disabled="!region"><option value="">不选择区县</option><option v-for="r in counties" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
</div><div class="calendar-row"><label>年份<input v-model="year" data-esg-year inputmode="numeric" maxlength="4"></label></div>
<div class="calendar-row"><label>月份<select v-model="month" data-esg-month><option v-for="m in 12" :key="m" :value="String(m).padStart(2,'0')">{{m}}月</option></select></label></div></fieldset>
<button class="esg-refresh" type="button" :disabled="busy||geoBusy" @click="readGeo();read()">更新基础数据</button><p role="status">{{busy||geoBusy?'正在读取…':message}}</p><p v-if="geoMessage" role="alert">{{geoMessage}}</p>
<div class="scroll"><table><caption>机制结算 · {{businessMonth||'年月无效'}}</caption><thead><tr><th>名称</th><th>模型 / 类型</th><th>机制电价 元/kWh</th><th>机制上网比例</th><th>执行年限</th><th>新能源上网交易均价 元/kWh</th><th>生效月份</th><th>适用地区</th></tr></thead><tbody>
<tr v-for="r in mechanismRows" :key="r.release.releaseId"><th>{{r.data.displayName}}</th><td>{{r.data.modelCode==='PV'?'光伏':'风电'}} / {{projectType(r.data.projectType)}}</td><td>{{show(r.data.mechanismPriceCnyPerKwh)}}</td><td>{{ratio(r.data.eligibleRatio)}}</td><td>{{show(r.data.executionYears)}}</td><td>{{exportPrice(r)}}</td><td>{{r.data.effectiveFromMonth}}</td><td>{{mechanismSource(r)}}</td></tr>
<tr v-if="!mechanismRows.length"><td colspan="8">{{region?(mechanism?'所选地区和月份暂无数据。':'没有读取成功，请检查网络和登录状态后重试。'):'请选择省份后查看机制结算。'}}</td></tr></tbody></table></div>
<div class="scroll"><table><caption>碳排放因子 · {{businessMonth||'年月无效'}}</caption><thead><tr><th>名称</th><th>因子 kgCO₂/kWh</th><th>因子年份</th><th>碳参考单价 元/吨</th><th>适用期</th><th>适用地区</th></tr></thead><tbody>
<tr v-for="r in carbonRows" :key="r.release.releaseId"><th>{{r.data.displayName}}</th><td>{{show(r.data.emissionFactorKgCo2PerKwh)}}</td><td>{{show(r.data.factorYear)}}</td><td>{{carbonPrice(r)}}</td><td>{{r.data.effectiveFromMonth}} — {{r.data.effectiveToMonthExclusive??'无已知截止'}}</td><td>{{sourceLabel(r.data.regionObjectId)}}</td></tr>
<tr v-if="!carbonRows.length"><td colspan="6">{{region?(carbon?'所选地区和月份暂无数据。':'没有读取成功，请检查网络和登录状态后重试。'):'请选择省份后查看碳排放因子。'}}</td></tr></tbody></table></div>
<div class="scroll"><table><caption>碳交易 / 上网交易参考 · {{businessMonth||'年月无效'}}</caption><thead><tr><th>名称</th><th>类别</th><th>光伏 / 风电</th><th>参考月份</th><th>单价</th><th>单位</th><th>适用地区</th></tr></thead><tbody>
<tr v-for="r in marketRows" :key="r.release.releaseId"><th>{{r.data.displayName}}</th><td>{{r.data.referenceKind==='CARBON_CEA'?'全国CEA':'发电侧上网交易'}}</td><td>{{r.data.modelCode==='PV'?'光伏':r.data.modelCode==='WIND'?'风电':'不分模型'}}</td><td>{{r.data.referenceMonth}}</td><td>{{show(r.data.price)}}<small v-if="r.data.priceBasis==='USER_SPECIFIED_REFERENCE'"> · 参考价</small></td><td>{{r.data.unit}}</td><td>{{sourceLabel(r.data.regionObjectId)}}</td></tr>
<tr v-if="!marketRows.length"><td colspan="7">{{market?'所选地区和月份暂无数据。':'没有读取成功，请检查网络和登录状态后重试。'}}</td></tr></tbody></table></div>
<div v-if="storageRevenuePort" class="scroll"><table data-esg-storage-rules><caption>独立储能收益参数 · {{businessMonth||'年月无效'}}</caption>
<thead><tr><th>容量电价基准 元/kW·年</th><th>净负荷高峰基准时长 小时</th><th>容量租赁参考价 元/kWh·年</th><th>调峰服务价 元/kWh</th><th>调频里程价 元/kW里程</th><th>生效月份</th><th>适用地区</th></tr></thead><tbody>
<tr v-if="storageRevenue?.record"><td>{{storagePrice(storageRevenue.record.data.capacityPriceCnyPerKwYear)}}</td><td>{{show(storageRevenue.record.data.peakReferenceDurationHours)}}</td><td>{{storagePrice(storageRevenue.record.data.leasePriceCnyPerKwhYear)}}</td><td>{{storagePrice(storageRevenue.record.data.peakServicePriceCnyPerKwh)}}</td><td>{{storagePrice(storageRevenue.record.data.frequencyMileagePriceCnyPerKw)}}</td><td>{{storageRevenue.record.data.effectiveFromMonth}}</td><td>{{sourceLabel(storageRevenue.actualRegionObjectId)}}</td></tr>
<tr v-else><td colspan="7">{{!region?'请选择省份。':storageRevenue?.status==='STOPPED'?'所选月份暂无适用数据。':storageRevenue?.status==='AMBIGUOUS'?'数据需要核对，暂不显示，请联系客服。':storageRevenue?'所选省份暂无数据。':'未读取成功，请检查连接后重新读取。'}}</td></tr>
</tbody></table></div>
</section></template>
<style scoped>
.esg-title{display:flex;align-items:center;gap:.35rem}.esg-page{padding:2rem;color:var(--yhc-text)}p{line-height:1.6}.filters{min-width:0;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);padding:1rem}.region-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem}.calendar-row{max-width:20rem;margin-top:1rem}label{display:grid;gap:.4rem;min-width:0}select,input,button{font:inherit;min-height:44px;padding:.5rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:inherit;min-width:0}button{cursor:pointer;margin-top:1rem}button:disabled{opacity:.5}.scroll{overflow:auto;margin-block:1rem}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}caption{text-align:left;padding:.7rem;font-weight:700}th,td{border:1px solid var(--yhc-line);padding:.6rem;text-align:left;overflow-wrap:anywhere}th{background:var(--yhc-surface)}details{max-width:24rem}summary{cursor:pointer;min-height:24px}:is(select,input,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}@media(max-width:50rem){.region-row{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:30rem){.region-row{grid-template-columns:1fr}}
.esg-refresh{min-height:44px;padding:.65rem 1rem;border-width:1px;border-style:solid;border-color:var(--approved-blue,#245ba7);border-radius:9px;color:#fff;background-color:var(--approved-blue,#245ba7);font-weight:600;cursor:pointer}
.esg-refresh:hover:not(:disabled){filter:brightness(.94)}
.esg-refresh:active:not(:disabled){filter:brightness(.88)}
.esg-refresh:focus-visible{outline:3px solid var(--approved-blue,#245ba7);outline-offset:3px}
.esg-refresh:disabled{cursor:wait;opacity:1;border-color:var(--approved-line,#d9e3ec);color:var(--approved-muted,#6b7f94);background:#edf2f6}
</style>

