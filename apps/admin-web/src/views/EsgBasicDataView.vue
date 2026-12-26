<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {getOrCreateLocalAuditActor} from '../lib/localAuditActor';
import {fetchPublishedGeoOptions,type PublishedGeoOptions,type CatalogRecord} from '../api/catalog';
import {listEsgMarketReferences} from '../api/esgMarketReference';
import {openingProvince,rememberProvince} from '../lib/lastProvince';
import MechanismPricePanel from '../components/catalog-import/MechanismPricePanel.vue';
import ProvinceCarbonReferencePanel from '../components/catalog-import/ProvinceCarbonReferencePanel.vue';
import EsgMarketReferencePanel from '../components/catalog-import/EsgMarketReferencePanel.vue';
import StorageRevenueReferencePanel from '../components/catalog-import/StorageRevenueReferencePanel.vue';
import PageCards from '../components/PageCards.vue';
import {usePageParts} from '../lib/pageParts';
import RegionFilter from '../components/filters/RegionFilter.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import {catalogYears} from '../lib/catalogYears';
const props=defineProps<{section:'prices'|'carbon';countryCode?:string;actorId?:string}>();
const emit=defineEmits<{(e:'back'):void;(e:'guard-change',v:boolean):void}>();
const {part,parts,openPart}=usePageParts(()=>props.section==='prices'?[
 {key:'mechanism',title:'机制电价',icon:'billing',text:'各省光伏、风电的机制电价和纳入比例'},
 {key:'market',title:'上网参考价和碳价',icon:'price',text:'新能源上网交易均价和全国碳市场价格'},
]:[
 {key:'factors',title:'省级碳参考',icon:'esg',text:'各省电网的碳排放因子，用来估算减碳量'},
 {key:'storage',title:'储能收益参考',icon:'storage',text:'各省储能的容量补偿、调峰和调频参考价格'},
]);
const country=ref(props.countryCode??'CN'),actor=props.actorId??getOrCreateLocalAuditActor();
const guards=ref([false,false,false,false]),geoBusy=ref(false),message=ref('');
const locked=computed(()=>geoBusy.value||guards.value.some(Boolean));
function guard(i:number,v:boolean){const was=guards.value[i];guards.value[i]=v;emit('guard-change',locked.value);if(i===2&&was&&!v)void readMarket();}
const now=new Date(),year=ref(String(now.getFullYear())),month=ref(String(now.getMonth()+1).padStart(2,'0'));
const years=catalogYears().map(value=>({value,label:value})),months=Array.from({length:12},(_,i)=>({value:String(i+1).padStart(2,'0'),label:`${i+1}月`}));
const options=(rows:PublishedGeoOptions['regions'])=>rows.map(r=>({value:r.regionObjectId,label:r.displayName}));
const countries=computed(()=>geo.value?.countries.some(c=>c.countryCode===country.value)?geo.value.countries:[{countryCode:country.value,displayName:country.value==='CN'?'中国':country.value},...geo.value?.countries??[]]);
const businessMonth=computed(()=>/^(?!0000)[0-9]{4}$/.test(year.value)?year.value+'-'+month.value:'');
const geo=ref<PublishedGeoOptions|null>(null),province=ref(''),city=ref(''),county=ref('');
const provinces=computed(()=>geo.value?.regions.filter(r=>r.level==='PROVINCE')??[]);
const cities=computed(()=>geo.value?.regions.filter(r=>r.level==='CITY'&&r.parentRegionObjectId===province.value)??[]);
const counties=computed(()=>geo.value?.regions.filter(r=>['DISTRICT','COUNTY'].includes(r.level)&&r.parentRegionObjectId===(city.value||province.value))??[]);
const provinceLabel=computed(()=>provinces.value.find(r=>r.regionObjectId===province.value)?.displayName??'');
let epoch=0,controller:AbortController|null=null,marketEpoch=0;
const marketReferences=ref<CatalogRecord[]>([]);
async function readMarket(){const ticket=++marketEpoch;marketReferences.value=[];if(!province.value||props.section!=='prices')return;
 try{const value=await listEsgMarketReferences(country.value,province.value,actor);if(ticket===marketEpoch)marketReferences.value=value.records;}
 catch{if(ticket===marketEpoch)message.value='上网交易均价读取失败，请重新读取。';}
}
watch(()=>[country.value,province.value,businessMonth.value],()=>{void readMarket();},{immediate:true});
watch(country,()=>{province.value='';city.value='';county.value='';},{flush:'sync'});
watch(province,()=>{if(country.value==='CN')rememberProvince(provinces.value.find(r=>r.regionObjectId===province.value)?.regionCode);city.value='';county.value='';},{flush:'sync'});
watch(city,()=>{county.value='';},{flush:'sync'});
// Cities and counties are read when their province is chosen.
async function readProvince(ticket=epoch){
 const id=province.value,current=geo.value;if(!id||!current||current.regions.some(r=>r.level!=='PROVINCE'&&r.parentRegionObjectId===id))return;
 const value=await fetchPublishedGeoOptions(country.value,businessMonth.value,undefined,controller?.signal,{provinceObjectId:id});
 if(ticket!==epoch||geo.value!==current)return;
 const known=new Set(current.regions.map(r=>r.regionObjectId));
 geo.value={...current,regions:[...current.regions,...value.regions.filter(r=>!known.has(r.regionObjectId))]};
}
watch(province,()=>{if(!geoBusy.value)void readProvince().catch(()=>{message.value='城市和区县读取失败，请重新选择省份。';});});
watch(()=>[country.value,businessMonth.value],async()=>{
 const ticket=++epoch;controller?.abort();controller=new AbortController();geoBusy.value=true;message.value='';
 if(!businessMonth.value){geo.value=null;geoBusy.value=false;message.value='请输入四位有效年份。';return;}
 try{
  const value=await fetchPublishedGeoOptions(country.value,businessMonth.value,undefined,controller.signal,{regionScope:'PROVINCES'});
  if(ticket!==epoch)return;const first=!geo.value;geo.value=value;
  if(first&&country.value==='CN'&&!province.value)province.value=openingProvince(value.regions.filter(r=>r.level==='PROVINCE'))?.regionObjectId??'';
  if(province.value&&!value.regions.some(r=>r.regionObjectId===province.value&&r.level==='PROVINCE'))province.value='';
  await readProvince(ticket);if(ticket!==epoch)return;
  if(city.value&&!cities.value.some(r=>r.regionObjectId===city.value))city.value='';
  if(county.value&&!counties.value.some(r=>r.regionObjectId===county.value))county.value='';
 }catch{if(ticket===epoch){geo.value=null;message.value='地区资料读取失败，请刷新页面重试。';}}
 finally{if(ticket===epoch)geoBusy.value=false;}
},{immediate:true});
onBeforeUnmount(()=>{epoch++;marketEpoch++;controller?.abort();emit('guard-change',false);});
</script>
<template><section class="esg-view">
<PageCards v-if="!part" :parts="parts" @open="openPart"/>
<div v-show="part">
<RegionFilter :countries="countries" :country="country" :provinces="options(provinces)" :province="province" :cities="options(cities)" :city="city" :counties="options(counties)" :county="county" all-label="全国参考" :disabled="locked"
 @country="country=$event" @province="province=$event" @city="city=$event" @county="county=$event">
<FilterRow label="查询年度" data-esg-year :options="years" v-model="year" :disabled="locked"/>
<FilterRow label="查询月份" data-esg-month :options="months" v-model="month" :disabled="locked"/>
</RegionFilter>
<p v-if="geoBusy||message" role="status">{{geoBusy?'正在读取地区资料…':message}}</p>
<section v-if="section==='prices'" data-esg-export-section aria-label="机制电价与新能源上网交易均价">
<MechanismPricePanel v-show="part==='mechanism'" :country-code="country" :actor-id="actor" :province-object-id="province" :province-label="provinceLabel" :city-object-id="city" :county-object-id="county" :region-options="geo?.regions??[]" :price-area-options="geo?.priceAreas??[]" :business-month="businessMonth" :market-references="marketReferences" @guard-change="guard(0,$event)"/>
<EsgMarketReferencePanel v-show="part==='market'" :country-code="country" :actor-id="actor" :province-object-id="province" :province-label="provinceLabel" :region-options="geo?.regions??[]" :business-month="businessMonth" @guard-change="guard(2,$event)"/>
</section>
<template v-else><ProvinceCarbonReferencePanel v-show="part==='factors'" :country-code="country" :actor-id="actor" :province-object-id="province" :province-label="provinceLabel" :region-options="geo?.regions??[]" :business-month="businessMonth" @guard-change="guard(1,$event)"/>
<StorageRevenueReferencePanel v-show="part==='storage'" :country-code="country" :actor-id="actor" :province-object-id="province" :province-label="provinceLabel" :business-month="businessMonth" @guard-change="guard(3,$event)"/></template>
</div></section></template>
<style scoped>
p{line-height:1.6}
</style>
