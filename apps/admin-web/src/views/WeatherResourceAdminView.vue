<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import PageCards from '../components/PageCards.vue';
import {usePageParts} from '../lib/pageParts';
import RegionCascadeFilter from '../components/catalog-import/RegionCascadeFilter.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import WeatherDailyCurves from '../components/weather/WeatherDailyCurves.vue';
import PostReviewPanel from '../components/weather/PostReviewPanel.vue';
import WeatherReferenceHoursPanel from '../components/weather/WeatherReferenceHoursPanel.vue';
import {fetchWeatherOptions,fetchWeatherMonth,fetchWeatherNavigation,WEATHER_FIELDS,type WeatherField,type WeatherOptions,type WeatherMonth} from '../api/weatherResource';
import type {CatalogRegion} from '../api/catalogImport';
import type {PriceAreaAdministrativeSelection,PriceAreaNavigation} from '../api/catalog';
import {calculationRuleApi} from '../api/calculationRules';
import {openingProvince,rememberProvince} from '../lib/lastProvince';
import {getOrCreateLocalAuditActor} from '../lib/localAuditActor';
const actorId=getOrCreateLocalAuditActor();
const {part,parts,openPart}=usePageParts([
 {key:'curves',title:'气候资源曲线',icon:'climate',text:'各地太阳辐射、风速、气温每天的变化'},
 {key:'reference',title:'光伏参考小时与修正系数',icon:'pv',text:'多年实际项目得出的参考值，修正测算和真实发电的偏差'},
 {key:'review',title:'后评估汇总',icon:'table',text:'各地区项目的实际发电和预测差多少，供维护参考值时参考'},
]);
const country=ref('CN');const relationMonth=ref(new Date().toISOString().slice(0,7));
const sourceYear=ref<number|null>(null);const month=ref(1);const field=ref<WeatherField>('ghi_w_m2');
const options=shallowRef<WeatherOptions|null>(null);const series=shallowRef<WeatherMonth|null>(null);
const chosenId=ref('');const selectedProvinceId=ref('');const selectedProvinceCode=ref('');
const selectedArea=ref('');const navigation=shallowRef<PriceAreaNavigation|null>(null);
const externalSelection=ref<{requestId:number;provinceCode:string;cityNames:readonly string[]}|null>(null);
const loading=ref(false);const loadingSeries=ref(false);const loadingNavigation=ref(false);const error=ref('');const navigationError=ref('');
let catalogRequest=0,seriesRequest=0,navigationRequest=0;let catalogAbort:AbortController|null=null,seriesAbort:AbortController|null=null,navigationAbort:AbortController|null=null;
const years=computed(()=>options.value?.years??[]);
const descriptorMap=computed(()=>new Map(options.value?.resources.map(r=>[`${r.regionObjectId}:${r.year}`,r])??[]));
// With only a province or city chosen, show the county that the published region rule uses.
const seats=shallowRef<Record<string,string>|null>(null);
void calculationRuleApi('REGION_DATA').read().then(({published})=>{seats.value=published?.seats??{};}).catch(()=>{seats.value={};});
// The chosen county, otherwise the county of its city's government, then of its province's.
const sourceRegion=computed(()=>{
 const has=(id:string)=>descriptorMap.value.has(`${id}:${sourceYear.value}`);
 for(let region=regionById.value.get(chosenId.value);region;region=regionById.value.get(region.parentRegionObjectId??'')){
  if(region.level!=='PROVINCE'&&region.level!=='CITY'){if(has(region.regionObjectId))return region;continue;}
  const code=seats.value?.[region.regionCode],county=code?options.value?.regions.find(r=>r.regionCode===code):undefined;
  if(county&&has(county.regionObjectId))return county;
 }
 return undefined;
});
const seatCounty=computed(()=>sourceRegion.value?.regionObjectId!==chosenId.value?sourceRegion.value:undefined);
const selectedId=computed(()=>sourceRegion.value?.regionObjectId??'');
// The counties of a province arrive after the province itself.
const waiting=computed(()=>!!chosenId.value&&!selectedId.value&&(!seats.value||!options.value?.regions.some(r=>r.parentRegionObjectId===selectedProvinceId.value)));
const descriptor=computed(()=>descriptorMap.value.get(`${selectedId.value}:${sourceYear.value}`));
const regionById=computed(()=>new Map(options.value?.regions.map(r=>[r.regionObjectId,r])??[]));
const countryChoices=computed(()=>options.value?.countries??[{countryCode:'CN',displayName:'中国'}]);
const formalRegions=computed<readonly CatalogRegion[]>(()=>{
 const regions=options.value?.regions??[];const area=navigation.value?.priceAreas.find(a=>a.objectId===selectedArea.value);
 const allowedCities=area?new Set(area.cities.map(c=>c.objectId)):null;
 const childParents=new Set(regions.map(r=>r.parentRegionObjectId));
 return regions.filter(r=>!allowedCities||r.level==='PROVINCE'||(r.level==='CITY'?allowedCities.has(r.regionObjectId):allowedCities.has(r.parentRegionObjectId??''))).map(r=>({
  regionCode:r.regionCode,objectId:r.regionObjectId,parentObjectId:r.parentRegionObjectId,displayName:r.displayName,level:r.level,
  parentRegionCode:regionById.value.get(r.parentRegionObjectId??'')?.regionCode??country.value,provinceCode:null,hasChildren:childParents.has(r.regionObjectId)}));
});
const provinces=computed(()=>formalRegions.value.filter(r=>r.level==='PROVINCE'));
const fieldLabel=computed(()=>WEATHER_FIELDS.find(f=>f.code===field.value)?.label??'');
const unit=computed(()=>series.value?.unit==='degC'?'℃':series.value?.unit??'');
const governmentSeat=computed(()=>{const source=series.value?.resource.governmentSeatSource;return series.value?.resource.level!=='COUNTY'&&source?.methodVersion==='COPY_VERIFIED_GOVERNMENT_SEAT_COUNTY_V1'?source:null;});
const seatCountyName=computed(()=>governmentSeat.value?.seatEvidence?.sourceCountyName??regionById.value.get(governmentSeat.value?.sourceReference.regionObjectId??'')?.displayName??governmentSeat.value?.sourceReference.regionObjectId);
const seatSources=computed(()=>governmentSeat.value?.seatEvidence?.sources?.filter(source=>source.locator.startsWith('https://'))??[]);
const seatUserSource=computed(()=>governmentSeat.value?.seatEvidence?.evidenceKind==='USER_PROVIDED_GOVERNMENT_SEAT_TABLE'?governmentSeat.value.seatEvidence:null);
const scopeLabel=computed(()=>governmentSeat.value?`政府所在区县：${seatCountyName.value}（${governmentSeat.value.sourceReference.sourceYear} 年）`:series.value?.resource.level==='PROVINCE'?'省级数据':series.value?.resource.level==='CITY'?'市级数据':'区县数据');
const boundaries=computed(()=>series.value?.boundaryGaps.filter(g=>!g.fields||g.fields.includes(field.value))??[]);
const correction=computed(()=>series.value?.resource.pvIrradianceCorrection);
const opened=ref(0);// A reload starts the region filter again.
/** After a publication the chosen province stays; otherwise the page opens the province last looked at. */
async function loadOptions(keep=false){
 opened.value++; const token=++catalogRequest;catalogAbort?.abort();catalogAbort=new AbortController();seriesAbort?.abort();navigationAbort?.abort();++seriesRequest;++navigationRequest;
 options.value=null;series.value=null;navigation.value=null;chosenId.value='';if(!keep){selectedProvinceId.value='';selectedProvinceCode.value='';}selectedArea.value='';externalSelection.value=null;error.value='';loading.value=true;
 try{const result=await fetchWeatherOptions(country.value,relationMonth.value,catalogAbort.signal,undefined,{regionScope:'PROVINCES'});if(token!==catalogRequest)return;options.value=result;provinceRequests.clear();if(sourceYear.value===null||!years.value.includes(sourceYear.value))sourceYear.value=years.value[0]??null;
  const first=keep?provinces.value.find(row=>row.regionCode===selectedProvinceCode.value):country.value==='CN'?openingProvince(provinces.value):undefined;if(first?.objectId){selectedProvinceId.value=first.objectId;void loadNavigation();externalSelection.value={requestId:1,provinceCode:first.regionCode,cityNames:[]};}}
 catch(value){if(token===catalogRequest)error.value=value instanceof Error?value.message:'气候数据读取失败，请重试。';}
 finally{if(token===catalogRequest)loading.value=false;}
}
// Cities, counties and their resource index are read once, when a province is opened.
const provinceRequests=new Map<string,Promise<WeatherOptions>>();
async function loadProvinceRegions(parentRegionCode:string,provinceRegionCode:string):Promise<readonly CatalogRegion[]>{
 const token=catalogRequest;const parent=options.value?.regions.find(r=>r.regionCode===provinceRegionCode);
 if(parent?.level!=='PROVINCE')return [];
 let request=provinceRequests.get(provinceRegionCode);
 if(!request){request=fetchWeatherOptions(country.value,relationMonth.value,catalogAbort?.signal,undefined,{provinceObjectId:parent.regionObjectId});provinceRequests.set(provinceRegionCode,request);}
 try{const loaded=await request;const current=options.value;if(token!==catalogRequest||!current)return [];
  const known=new Set(current.regions.map(r=>r.regionObjectId));
  if(loaded.regions.some(r=>!known.has(r.regionObjectId)))options.value={...current,
   regions:[...current.regions,...loaded.regions.filter(r=>!known.has(r.regionObjectId))],
   resources:[...current.resources,...loaded.resources.filter(r=>!known.has(r.regionObjectId))]};
  return formalRegions.value.filter(r=>r.parentRegionCode===parentRegionCode);
 }catch(value){if(provinceRequests.get(provinceRegionCode)===request)provinceRequests.delete(provinceRegionCode);if(token!==catalogRequest)return [];throw value;}
}
async function loadSeries(){
 const token=++seriesRequest;seriesAbort?.abort();seriesAbort=new AbortController();series.value=null;error.value='';
 const selected=descriptor.value;if(!selected||sourceYear.value===null){loadingSeries.value=false;return;}loadingSeries.value=true;
 try{const result=await fetchWeatherMonth({countryCode:country.value,regionObjectId:selected.regionObjectId,year:sourceYear.value,month:month.value,field:field.value,resourceVersion:selected.resourceVersion},seriesAbort.signal);if(token===seriesRequest)series.value=result;}
 catch(value){if(token===seriesRequest)error.value=value instanceof Error?value.message:'资源月曲线读取失败';}
 finally{if(token===seriesRequest)loadingSeries.value=false;}
}
async function loadNavigation(){
 const token=++navigationRequest;navigationAbort?.abort();navigationAbort=new AbortController();navigation.value=null;navigationError.value='';
 if(!selectedProvinceId.value){loadingNavigation.value=false;return;}loadingNavigation.value=true;
 try{const result=await fetchWeatherNavigation(country.value,relationMonth.value,selectedProvinceId.value,undefined,navigationAbort.signal);if(token===navigationRequest)navigation.value=result.navigation??null;}
 catch(value){if(token===navigationRequest)navigationError.value=value instanceof Error?value.message:'实际电价区域关联读取失败';}
 finally{if(token===navigationRequest)loadingNavigation.value=false;}
}
function changeRegion(_code:string|undefined,provinceCode:string|undefined,selection:PriceAreaAdministrativeSelection|null,origin?:'external'){
 // The shared cascade emits null while an external price-area selection awaits a linked city.
 const externalProvince=origin==='external'&&!selection?options.value?.regions.find(r=>r.level==='PROVINCE'&&r.regionCode===provinceCode)?.regionObjectId:undefined;
 const province=selection?.provinceObjectId??externalProvince??'';
 chosenId.value=selection?.countyObjectId??selection?.cityObjectId??province;
 selectedProvinceCode.value=provinceCode??'';if(country.value==='CN')rememberProvince(provinceCode);
 if(province!==selectedProvinceId.value){selectedProvinceId.value=province;selectedArea.value='';void loadNavigation();}
}
function showProvince(id:string){externalSelection.value={requestId:(externalSelection.value?.requestId??0)+1,provinceCode:regionById.value.get(id)?.regionCode??'',cityNames:[]};}
function chooseArea(){const area=navigation.value?.priceAreas.find(a=>a.objectId===selectedArea.value);externalSelection.value={requestId:(externalSelection.value?.requestId??0)+1,provinceCode:selectedProvinceCode.value,cityNames:area?.cities.map(c=>c.label)??[]};}
watch([selectedId,sourceYear,month,field],()=>void loadSeries());watch([country,relationMonth],()=>void loadOptions());
onMounted(()=>void loadOptions());onBeforeUnmount(()=>{++catalogRequest;++seriesRequest;++navigationRequest;catalogAbort?.abort();seriesAbort?.abort();navigationAbort?.abort();});
</script>
<template>
 <section class="weather-resource-page" data-weather-resource-admin>
  <PageCards v-if="!part" :parts="parts" @open="openPart"/>
  <PostReviewPanel v-if="part==='review'"/>
  <div v-show="part&&part!=='review'">
  <RegionCascadeFilter :key="`${country}:${opened}`" :actor-id="actorId" :country-code="country" :countries="countryChoices" :formal-regions="formalRegions" :provinces="provinces" :external-selection="externalSelection" :load-regions="loadProvinceRegions" :disabled="loading" @country="country=$event" @change="changeRegion">
   <FilterRow v-if="part!=='reference'" label="实际电价区域" data-weather-price-area :options="[{value:'',label:'全部'},...(navigation?.priceAreas??[]).map(area=>({value:area.objectId,label:area.label,disabled:!area.compatible}))]" :model-value="selectedArea" :disabled="!navigation||loadingNavigation" @update:model-value="selectedArea=$event;chooseArea()"/>
   <FilterRow v-if="part!=='reference'" label="资源类型" data-weather-field :options="WEATHER_FIELDS.map(item=>({value:item.code,label:item.label}))" :model-value="field" @update:model-value="field=$event as WeatherField"/>
   <FilterRow label="数据年份" data-weather-year :options="years.map(year=>({value:String(year),label:String(year)}))" empty="还没有数据" :model-value="String(sourceYear??'')" @update:model-value="sourceYear=Number($event)"/>
   <FilterRow v-if="part!=='reference'" label="查询月份" data-weather-month :options="Array.from({length:12},(_,i)=>({value:String(i+1),label:`${i+1}月`}))" :model-value="String(month)" @update:model-value="month=Number($event)"/>
  </RegionCascadeFilter>
  <div v-show="part==='curves'">
  <p v-if="seatCounty" class="weather-message" data-weather-seat>{{['PROVINCE','CITY'].includes(regionById.get(chosenId)?.level??'')?`只选到${regionById.get(chosenId)?.displayName}时`:`${regionById.get(chosenId)?.displayName}没有自己的数据`}}，测算使用政府所在的{{seatCounty.displayName}}的数据。</p>
  <p v-if="navigationError" class="weather-warning" role="alert">{{navigationError}}</p>
  <p v-if="error" class="weather-error" role="alert">{{error}} <button type="button" data-weather-refresh @click="loadOptions()">重新读取</button></p>
  <p v-if="loading||loadingSeries||waiting" class="weather-message" role="status">正在读取{{loading?'数据目录':'月曲线'}}…</p>
  <p v-else-if="!chosenId" class="weather-message">请选择省份、城市或区县，查看每天的变化曲线。</p>
  <p v-else-if="!descriptor" class="weather-message" data-weather-missing>这个地区还没有气候数据。请在“地区取数规则”里指定有数据的政府所在区县。</p>
  <template v-else-if="series">
   <section class="weather-summary" data-irradiance-correction aria-label="光伏辐照修正">
    <div><h2>光伏辐照修正系数</h2>
     <template v-if="correction?.status==='AVAILABLE'&&correction.ratio!==null">
      <p>{{(Number(correction.ratio)*100).toFixed(4)}} % · <template v-if="correction.methodVersion==='PV_IRRADIANCE_MANUAL_V1'">人工指定</template><template v-else-if="correction.methodVersion==='PV_IRRADIANCE_PUBLIC_REFERENCE_V1'&&correction.reference">{{correction.reference.level==='COUNTY'?'区县参考':correction.reference.level==='CITY'?(Number(correction.reference.upliftRatio)>0?'市级推算':'市级参考'):'省级参考'}}（非实测）</template><template v-else-if="correction.methodVersion==='PV_IRRADIANCE_CITY_ESTIMATE_V1'&&correction.estimate">市级推算（非本区县实测）</template><template v-else>按 {{correction.sampleCount}} 个实际电站计算</template></p>
      <p v-if="correction.methodVersion==='PV_IRRADIANCE_MANUAL_V1'&&correction.manual">{{correction.manual.reason}}</p>
      <p v-else-if="correction.methodVersion==='PV_IRRADIANCE_PUBLIC_REFERENCE_V1'&&correction.reference">{{correction.reference.regionName}} · 参考 {{correction.reference.hours}} 小时<span v-if="correction.reference.level==='CITY'&&Number(correction.reference.upliftRatio)>0">，{{correction.reference.resourceClass}}类资源，上浮 {{Number((Number(correction.reference.upliftRatio)*100).toFixed(8))}} %，推算目标 {{correction.reference.targetHours}} 小时</span>。来源：<span v-for="source in correction.reference.sourceRefs" :key="source.locator">{{source.title}} </span></p>
      <p v-else-if="correction.methodVersion==='PV_IRRADIANCE_CITY_ESTIMATE_V1'&&correction.estimate">{{correction.estimate.sourceCityName}} · {{correction.estimate.sourceYear}} 年 · {{correction.estimate.sourceSampleCount}} 个电站，中位数 {{correction.estimate.sourceMedianHours}} 小时，上浮 {{Number((Number(correction.estimate.upliftRatio)*100).toFixed(8))}} %，推算目标 {{correction.estimate.targetHours}} 小时。</p>
      <p v-else>参考电站发电小时数的中位数 {{correction.medianHours}} 小时</p>
      <p v-if="correction.baseline">基准 {{correction.baseline.generationHours}} 小时 · 基准效率 {{Number(correction.baseline.efficiencyRatio)*100}} %</p>
      <p v-if="correction.aboveOne" class="weather-warning">系数超过 100%，请核对。</p>
     </template><p v-else>当地没有实际发电小时数，不修正。</p>
     <p>只用于光伏发电量计算，下面显示的是原始气象数据。</p>
     <details v-if="(correction?.estimate?.samples??correction?.samples)?.length"><summary>查看参考电站</summary>
      <p v-for="sample in correction?.estimate?.samples??correction?.samples" :key="sample.sampleId">{{sample.plantName}} · {{sample.hours}} 小时 · {{sample.included?'采用':'不采用'}}
       <span v-for="source in sample.sourceRefs" :key="source.url+source.locator"> · <a v-if="source.url.startsWith('https://')" :href="source.url" target="_blank" rel="noopener noreferrer">{{source.locator}}</a></span>
      </p>
     </details>
    </div>
   </section>
   <section class="weather-summary" data-weather-summary><div><h2>{{series.resource.displayName}}</h2><p>{{scopeLabel}}</p><p v-if="governmentSeat"><a v-for="source in seatSources" :key="source.locator" :href="source.locator" target="_blank" rel="noopener noreferrer">{{source.title}}</a></p><p>来源：NASA POWER · {{series.year}} 年 · 北京时间 · {{fieldLabel}} · {{unit}}</p></div><dl><div><dt>年度有效小时</dt><dd>{{series.annualSummary.validHours}} / {{series.annualSummary.expectedHours}}</dd></div><div><dt>包含的城市 / 区县</dt><dd>{{series.annualSummary.expectedMembers}} / {{series.annualSummary.expectedLeaves}}</dd></div><div><dt>全年数据不全的小时</dt><dd>{{series.annualSummary.partialCoverageHours}}</dd></div></dl></section>
   <p v-if="series.annualSummary.quality!=='INFO'"  :class="series.annualSummary.quality==='BLOCK'?'weather-error':'weather-warning'" data-weather-quality>{{series.annualSummary.quality==='BLOCK'?'缺少的数据太多，不能用于测算。':'有部分时间缺少数据。'}}</p>
   <p v-if="boundaries.length" class="weather-warning" data-weather-boundary>年初或年末有几个小时没有数据。</p>
   <WeatherDailyCurves :key="`${series.resource.regionObjectId}:${series.year}:${series.month}:${series.field}`" :year="series.year" :month="series.month" :field-label="fieldLabel" :unit="unit" :values="series.values" :coverage="series.coverage"/>
   <p class="weather-source" v-if="series.resource.coordinates">坐标 {{series.resource.coordinates.join(', ')}}</p>
  </template>
  </div>
  <WeatherReferenceHoursPanel v-show="part==='reference'" :country-code="country" :source-year="sourceYear" :relation-business-month="relationMonth" :province-id="selectedProvinceId" @published="loadOptions(true)" @open-province="showProvince"/>
  </div>
 </section>
</template>
<style scoped>
.weather-resource-page{color:var(--yhc-text)}header{margin:1rem 0 1.4rem}.eyebrow{color:var(--yhc-blue-700);font:var(--yhc-text-hint) var(--yhc-font-mono)}h1{margin:.3rem 0 .6rem}header>p:last-child{color:var(--yhc-text-muted)}.weather-navigation-note,.weather-source{font-size:var(--yhc-text-hint);line-height:1.6;color:var(--yhc-text-muted)}.weather-message{padding:var(--yhc-card-padding);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}.weather-summary{display:flex;gap:1rem;justify-content:space-between;flex-wrap:wrap;margin:1rem 0;padding:var(--yhc-card-padding);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}.weather-summary h2{margin:0 0 .5rem}.weather-summary p{font-size:var(--yhc-text-hint);margin:.35rem 0}.weather-summary dl{display:flex;gap:1.5rem;margin:0}.weather-summary dt{font-size:var(--yhc-text-hint);color:var(--yhc-text-muted)}.weather-summary dd{margin:.4rem 0;font-size:var(--yhc-text-title);font-family:var(--yhc-font-mono)}.weather-warning,.weather-error{padding:.75rem 1rem;border-radius:var(--yhc-radius-control);font-size:var(--yhc-text-hint);line-height:1.6}.weather-warning{color:var(--yhc-warning);background:var(--yhc-warning-bg);border:1px solid var(--yhc-warning-line)}.weather-error button{margin-left:.75rem}.weather-error{color:var(--yhc-danger);background:var(--yhc-danger-bg)}@media(max-width:46rem){.weather-summary dl{flex-wrap:wrap}}
</style>
