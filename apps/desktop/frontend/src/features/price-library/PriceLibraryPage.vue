<script setup lang="ts">
import { computed, nextTick,onMounted, onUnmounted, ref,shallowRef,toRaw, watch } from "vue";
import {startU40PriceTiming} from '../../application/catalogTypes';
import {keptInstalledPrices,readInstalledPrices,readYearAhead,type InstalledPrices} from '../../application/installedPrices';
import type {CatalogDistributionClient} from '../../infrastructure/catalogDistributionClient';
import type { VerifiedLocalCatalog,GeoSelectionCatalog,CatalogContentScope,RetailSelectionCatalog } from "../../application/catalogTypes";
import { catalogRegionCountries } from "../../application/catalogRegionCountries";
import { tariffSource } from '../../application/tariffSource';
import TariffOriginal from '../../components/TariffOriginal.vue';
import {inBusinessMonth,resolveGeo,resolveTou,resolveScopedCatalog,resolveRetailTouTariff} from "../../application/catalogResolver";
import {CatalogQueryWorkflow,navigationHierarchy,type GeoNavigationView,type CatalogQueryPort,type ScopedCatalogView,type ScopedCatalogCollection,type GeoQueryEntry} from '../../application/catalogQueryWorkflow';
import type {PriceLibraryResult} from '../../application/priceLibraryProjection';
import {readResidentialPriceChoices} from "../../application/modelEconomicWorkflow";
import {residentialForRegion} from "../../application/residentialTariff";
import { readAgencyPrice } from "../../application/billAgencyPrice";
import ResidentialTariffPanel from "../billing/ResidentialTariffPanel.vue";
import { isWebEdition } from '../../application/webEdition';
import SpotPriceLibrary from '../spot-price/SpotPriceLibrary.vue';
import type {SpotPricePort,SpotRegionContext} from '../../application/spotPriceLibrary';
import { createPriceLibraryBrowser,type PriceLibraryBrowserOwner } from "../../application/priceLibraryAreaNavigation";
import type { CopyPriceLibraryRequest, PersonalPriceCopy, PersonalPriceLibraryPort, PersonalPriceRecord } from "../../application/personalPriceLibrary";

const webEdition = isWebEdition();
const props = defineProps<{ catalog: VerifiedLocalCatalog | null; catalogBrowser?:PriceLibraryBrowserOwner|null; catalogStatus: string; catalogNotice?: string; regionObjectId: string; countryCode?: string;
  priceRegions?: readonly Readonly<{ id: string; label: string }>[]; personalPort?: PersonalPriceLibraryPort | null;spotPort?:SpotPricePort|null;spotRegionContext?:SpotRegionContext|null;
  installedClient?:CatalogDistributionClient|null;geoCatalog?:GeoSelectionCatalog|null;geoNavigation?:GeoNavigationView|null;retailCatalog?:RetailSelectionCatalog|null;queryPort?:CatalogQueryPort|null;queryScope?:CatalogContentScope|null;queryYears?:readonly number[];
  initialSelection?:{month?:string;city?:string;county?:string;cityId?:string;countyId?:string;kind?:'TOU'|'PROXY'|'BOTH'|'SPOT';dimensions?:Record<string,string|boolean|null>;nodeId?:string;releaseId?:string}|null }>();
const scopedInstalled=shallowRef<InstalledPrices|null>(null);
function matchesInitialTariff(data:Record<string,unknown>,releaseId?:string){
 const selection=props.initialSelection;
 return (!selection?.releaseId||selection.kind==='SPOT'||releaseId===selection.releaseId)&&Object.entries(selection?.dimensions??{}).every(([key,value])=>(data[key]??null)===value);
}
const catalogInput=computed(()=>{const source=props.catalog??scopedInstalled.value?.catalog??null;
 if(!source||!props.initialSelection?.dimensions)return source;
 return {...source,'proxy-tariffs':{...source['proxy-tariffs'],records:source['proxy-tariffs'].records.filter(r=>matchesInitialTariff(r.data,r.release.releaseId))}};
});
const rangeBusy=ref(false),rangeMessage=ref('');
let rangeEpoch=0;
const emit = defineEmits<{ "select-region": [regionId: string];"spot-authorization-denied":[] }>();
const initialMonth = props.initialSelection?.month ?? null;
const year = ref<number | null>(initialMonth ? Number(initialMonth.slice(0,4)) : null);
const month = ref<string | null>(initialMonth);
const cityId = ref("");
const countyId = ref("");
const selectedPriceAreaId = ref("");
// Resident browsing uses independent current calendar and explicit geographic choices.
function currentCalendarMonth(){const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;}
const residentMonth=ref(currentCalendarMonth());
const residentRegionId=ref(props.regionObjectId);
const residentAreaId=ref('');
function selectResidentLocation(){residentRegionId.value=selectedRegionId.value;residentAreaId.value='';residentMonth.value=currentCalendarMonth();}
watch(()=>catalogInput.value,()=>{residentMonth.value=currentCalendarMonth();});

const manualPriceAreaId = ref("");
const userCategory = ref(String(props.initialSelection?.dimensions?.userCategory??""));
const userType = ref(String(props.initialSelection?.dimensions?.userType??""));
const billingMode = ref(String(props.initialSelection?.dimensions?.billingMode??""));
const voltageLevel = ref(String(props.initialSelection?.dimensions?.voltageLevel??""));
type MonthlyRead={month:string;area:string;geo:GeoQueryEntry|null;touGeo:GeoQueryEntry|null;touArea:string;tou?:ScopedCatalogView;tariff?:ScopedCatalogCollection;retail?:ScopedCatalogCollection};
const monthlyReads=ref<MonthlyRead[]>([]),queryMessage=ref(''),queryBusy=ref(false);
const queryWorkflow=computed(()=>props.queryPort?new CatalogQueryWorkflow(props.queryPort):null);
let queryEpoch=0;
const geoInput=computed(()=>catalogInput.value??props.geoCatalog??null);
const locationReady=computed(()=>Boolean(geoInput.value||props.queryPort&&props.queryScope?.countryCode===props.countryCode
 &&props.geoNavigation?.response.countryCode===props.countryCode));
const retailInput=computed(()=>catalogInput.value??props.retailCatalog??null);
const libraryTab = ref<"platform" | "personal">("platform");
const priceKind=ref<'proxy'|'spot'>(props.initialSelection?.kind==='SPOT'?'spot':'proxy');const spotPage=ref<{canLeave:()=>boolean}|null>(null);
function switchPriceKind(value:'proxy'|'spot'){if(value!==priceKind.value&&canLeave()){priceKind.value=value;if(value==='proxy'&&libraryTab.value==='personal')void loadCopies();}}
const copies = ref<PersonalPriceCopy[]>([]);
const selectedCopy = ref<PersonalPriceCopy | null>(null);
const editingRecords = ref<PersonalPriceRecord[]>([]);
const editingName = ref("");
const personalMessage = ref("");
const personalBusy = ref(false);
const deleteConfirmation = ref(false);
let openRequestKey = 0;
const editingDirty = computed(() => Boolean(selectedCopy.value) && (editingName.value !== selectedCopy.value?.displayName
  || JSON.stringify(editingRecords.value) !== JSON.stringify(selectedCopy.value?.records)));
const personalMonth = ref("");
const personalCategory = ref("");
const personalUserType = ref("");
const personalVoltage = ref("");
const personalBillingMode = ref("");
const personalYear = computed(() => Number(selectedCopy.value?.records[0]?.month.slice(0, 4) ?? selectedCopy.value?.filter.year ?? year.value));
function personalMonthKey(number: number): string { return `${personalYear.value}-${String(number).padStart(2, "0")}`; }
function personalOptions(field: string): string[] {
  const values = editingRecords.value.flatMap((record) => {
    const value = record.data[record.catalogType === "tou-plans"
      ? field === "userCategory" ? "applicableUserCategories" : field === "userType" ? "applicableUserTypes" : field
      : field];
    return Array.isArray(value) ? value : [value];
  });
  return [...new Set(values.filter((value): value is string => typeof value === "string" && value !== "" && value !== "ALL"))].sort();
}
const personalCategories = computed(() => personalOptions("userCategory"));
const personalUserTypes = computed(() => personalOptions("userType"));
const personalVoltages = computed(() => personalOptions("voltageLevel"));
const personalBillingModes = computed(() => personalOptions("billingMode"));
const hasPersonalTariff = computed(() => editingRecords.value.some((record) => record.catalogType === "proxy-tariffs"));
const visiblePersonalRecords = computed(() => editingRecords.value.filter((record) =>
  (!personalMonth.value || record.month === personalMonth.value)
  && (record.catalogType === "tou-plans"
    ? true
    : ((!personalCategory.value || record.data.userCategory === personalCategory.value)
    && (!personalUserType.value || record.data.userType === personalUserType.value)
    && (!personalVoltage.value || record.data.voltageLevel === personalVoltage.value)
    && (!personalBillingMode.value || record.data.billingMode === personalBillingMode.value)))));
const personalTouRows = computed(() => visiblePersonalRecords.value.filter((record) => record.catalogType === "tou-plans")
  .flatMap((record) => [...new Set(Array.isArray(record.data.periods) ? record.data.periods.map((period: Record<string, unknown>) => String(period.dayTypeCode)) : [])]
    .map((dayType) => ({ record, dayType, columns: matrixColumns(personalPeriods(record, dayType)) }))));
type MatrixPeriod = { dayTypeCode: string; startMinute: number; endMinute: number; tierCode: string };
type MatrixColumn = { hour: number; minute: 0 | 30; startMinute: number; endMinute: number; split: boolean };
function matrixColumns(periods: readonly MatrixPeriod[]): MatrixColumn[] {
  const splitHours = new Set<number>();
  for (const part of periods) for (const boundary of [part.startMinute, part.endMinute]) {
    if (boundary % 60 === 30) splitHours.add(Math.floor(boundary / 60));
  }
  return hours.flatMap<MatrixColumn>((hour) => splitHours.has(hour)
    ? [{ hour, minute: 0 as const, startMinute: hour * 60, endMinute: hour * 60 + 30, split: true },
      { hour, minute: 30 as const, startMinute: hour * 60 + 30, endMinute: (hour + 1) * 60, split: true }]
    : [{ hour, minute: 0 as const, startMinute: hour * 60, endMinute: (hour + 1) * 60, split: false }]);
}
function slotParts(periods: readonly MatrixPeriod[], column: MatrixColumn): MatrixPeriod[] {
  return periods.filter((part) => part.startMinute < column.endMinute && part.endMinute > column.startMinute)
    .sort((left, right) => left.startMinute - right.startMinute);
}
function personalPeriods(record: PersonalPriceRecord, dayType: string): MatrixPeriod[] {
  return (Array.isArray(record.data.periods) ? record.data.periods : [])
    .filter((part: MatrixPeriod) => part.dayTypeCode === dayType);
}
function personalSlotParts(record: PersonalPriceRecord, dayType: string, column: MatrixColumn): MatrixPeriod[] {
  return slotParts(personalPeriods(record, dayType), column);
}
function personalTariffRows(number: number) {
  return visiblePersonalRecords.value.filter((record) => record.catalogType === "proxy-tariffs" && record.month === personalMonthKey(number));
}
watch(() => selectedCopy.value?.copyId, () => {
  const tariff = selectedCopy.value?.records.find((record) => record.catalogType === "proxy-tariffs");
  personalMonth.value = "";
  personalCategory.value = String(tariff?.data.userCategory ?? "");
  personalUserType.value = String(tariff?.data.userType ?? "");
  personalVoltage.value = String(tariff?.data.voltageLevel ?? "");
  personalBillingMode.value = String(tariff?.data.billingMode ?? "");
});

const regionRows = computed(() => props.priceRegions ?? []);
const regionHierarchy = computed(() => geoInput.value?catalogRegionCountries(geoInput.value["geo-grid"].records,month.value??undefined)
 :navigationHierarchy(props.geoNavigation?.response.countryCode===props.countryCode?props.geoNavigation??null:null));
const cityRows = computed(() => (regionHierarchy.value.childrenByParent[props.regionObjectId] ?? [])
  .filter((row) => row.level === "CITY"));
const countyRows = computed(() => (regionHierarchy.value.childrenByParent[cityId.value || props.regionObjectId] ?? [])
  .filter((row) => row.level === "DISTRICT" || row.level === "COUNTY"));
// A singleton county with its parent's label still carries the query identity.
const redundantCounty = computed(()=>countyRows.value.length===1 && countyRows.value[0]?.id===countyId.value
  && countyRows.value[0]?.label===cityRows.value.find(city=>city.id===cityId.value)?.label);
const initialLocationMissing=computed(()=>!!props.initialSelection?.cityId&&cityId.value!==props.initialSelection.cityId||!!props.initialSelection?.countyId&&countyId.value!==props.initialSelection.countyId);
const selectedRegionId = computed(() => initialLocationMissing.value?'':countyId.value || cityId.value || props.regionObjectId);
// The latest year with prices of the chosen place, once it was looked for. Null: there is none.
const priceMemory=shallowRef<{place:string;year:number|null}|null>(null);
const pricePlace=computed(()=>JSON.stringify([props.countryCode,props.regionObjectId,cityId.value,countyId.value,manualPriceAreaId.value]));
const pricedYear=computed(()=>priceMemory.value?.place===pricePlace.value?priceMemory.value.year:undefined);
// A year that the user picked stays, also when it has no prices.
let yearPicked=!!initialMonth;
const years = computed(() => {
  const values = new Set<number>(props.queryYears ?? []);
  if (initialMonth) values.add(Number(initialMonth.slice(0,4)));
  for (const row of catalogInput.value?.["proxy-tariffs"].records ?? []) {
    if (row.release.status === "PUBLISHED" && /^\d{4}-\d{2}$/.test(String(row.data.billingPeriod))) values.add(Number(String(row.data.billingPeriod).slice(0, 4)));
  }
  for (const row of catalogInput.value?.["tou-plans"].records ?? []) {
    if (row.release.status !== "PUBLISHED" || !Array.isArray(row.data.periods) || !row.data.periods.length) continue;
    const start = Number(row.release.businessMonth?.slice(0, 4));
    if (Number.isInteger(start)) values.add(start);
    if (row.release.businessEndMonth == null) values.add(new Date().getFullYear());
    else values.add(Number(row.release.businessEndMonth.slice(0, 4)));
  }
  // With no local year metadata, retain a current-calendar query and the year before it; do not invent
  // a fixed coverage range or use technical publication timestamps as years.
  if(!values.size&&(geoInput.value||props.geoNavigation)&&props.queryPort){const now=new Date().getFullYear();values.add(now);values.add(now-1);}
  if (pricedYear.value) values.add(pricedYear.value);
  // The installed package is read year by year: this year stays in the list while it is read.
  if (props.installedClient && values.size) values.add(new Date().getFullYear());
  return [...values].filter(Number.isInteger).sort((a, b) => b - a);
});
watch(years, (values) => { if (!values.includes(year.value ?? -1)&&!initialMonth) year.value = values[0] ?? null; }, { immediate: true });
watch(() => [props.regionObjectId, props.countryCode], () => {
  cityId.value = ""; countyId.value = "";
  residentRegionId.value=props.regionObjectId;residentAreaId.value="";residentMonth.value=currentCalendarMonth();
  userCategory.value = "";
  userType.value = "";
  billingMode.value = "";
  voltageLevel.value = "";
  month.value = props.initialSelection?.month ?? null;
});
watch(cityId, () => { countyId.value = ""; }, {flush:"sync"});
let initialCitySelected=false,initialCountySelected=false;
watch([cityRows, countyRows, ()=>props.initialSelection], ([cities, counties, selection]) => {
  if(!selection)return;
  const city=cities.find(row=>selection.cityId?row.id===selection.cityId:row.label===selection.city);
  if(!initialCitySelected&&city){initialCitySelected=true;cityId.value=city.id;return;}
  if(selection.city&&!cityId.value)return;
  const county=counties.find(row=>selection.countyId?row.id===selection.countyId:row.label===selection.county);
  if(!initialCountySelected&&county){initialCountySelected=true;countyId.value=county.id;}
}, {immediate:true});
const areaByMonth = computed(() => result.value?.priceAreaByMonth ?? {});
const hasMixedAreas = computed(() => new Set([...Object.values(areaByMonth.value),...Object.values(result.value?.touPriceAreaByMonth ?? {})]).size > 1);
const dimensionRows = computed(() => [...(catalogInput.value?.["proxy-tariffs"].records.filter(row => row.release.status === "PUBLISHED"
  && row.release.schemaVersion === "3.0.0" && areaByMonth.value[row.data.billingPeriod] === row.data.priceAreaObjectId
  && inBusinessMonth(row,row.data.billingPeriod) && (row.release.stoppedFromMonth==null || row.data.billingPeriod<row.release.stoppedFromMonth)
  && (!catalogInput.value?.contentScope || (row.release.scopeType===catalogInput.value.contentScope.scopeType && (row.release.ownerOemId??null)===catalogInput.value.contentScope.ownerOemId))) ?? []),
  ...monthlyReads.value.flatMap(read=>read.tariff?.response.items.filter(item=>item.status==='RESOLVED').flatMap(item=>item.record?[item.record]:[])??[])]);
const dimensionOrder=["userCategory","userType","billingMode","voltageLevel"] as const;
function options(field: typeof dimensionOrder[number]): string[] {
  return [...new Set(dimensionRows.value.map(row=>row.data[field]).filter((v):v is string=>typeof v==='string' && v!==''))].sort();
}
const retailDimensionRows = computed(() => [...(retailInput.value?.["retail-tou-tariffs"]?.records.filter(row => row.release.status === "PUBLISHED" && row.release.schemaVersion === "1.0.0"
  && row.data.countryCode === props.countryCode && areaByMonth.value[row.data.billingPeriod] === row.data.priceAreaObjectId
  && inBusinessMonth(row,row.data.billingPeriod)&&(row.release.stoppedFromMonth==null||row.data.billingPeriod<row.release.stoppedFromMonth)
  &&(!retailInput.value?.contentScope||(row.release.scopeType===retailInput.value.contentScope.scopeType&&(row.release.ownerOemId??null)===retailInput.value.contentScope.ownerOemId))) ?? []),
  ...monthlyReads.value.flatMap(read=>read.retail?.response.items.filter(item=>item.status==='RESOLVED').flatMap(item=>item.record?[item.record]:[])??[])]);
const categories = computed(() => props.countryCode === "VN" ? (retailDimensionRows.value.length ? ["PRODUCTION"] : []) : options("userCategory"));
const userTypes = computed(() => props.countryCode === "VN" ? [] : options("userType"));
const billingModes = computed(() => props.countryCode === "VN" ? [] : options("billingMode"));
const voltages = computed(() => props.countryCode === "VN" ? [...new Set(retailDimensionRows.value.map(row=>String(row.data.voltageBand)))].sort() : options("voltageLevel"));
function voltageLabel(value: string): string {
  return props.countryCode === "VN" ? String(retailDimensionRows.value.find(row => row.data.voltageBand === value)?.data.voltageBandLabel ?? value) : value;
}
const priceBrowser = computed(() => catalogInput.value
  ? props.catalogBrowser!==undefined&&!props.installedClient&&!props.initialSelection?.dimensions
    ? props.catalogBrowser?.catalog===catalogInput.value?props.catalogBrowser.browser:null
    : scopedInstalled.value?.catalog===catalogInput.value?scopedInstalled.value.browser:createPriceLibraryBrowser(catalogInput.value)
  : null);
const actualPriceAreas = computed(() => props.regionObjectId && props.countryCode && year.value !== null
  ? priceBrowser.value?.areas(props.regionObjectId,selectedRegionId.value,year.value,month.value,props.countryCode) ?? [] : []);
watch([()=>props.regionObjectId,()=>props.countryCode,selectedRegionId],()=>{selectedPriceAreaId.value="";manualPriceAreaId.value="";},{flush:"sync"});
watch(actualPriceAreas,areas=>{
   if(props.installedClient&&!catalogInput.value)return;
  if(catalogInput.value&&!priceBrowser.value)return;
  const compatible=areas.filter(a=>a.compatible);
  const options=compatible.length?compatible:areas;
  if(manualPriceAreaId.value&&!options.some(a=>a.objectId===manualPriceAreaId.value))manualPriceAreaId.value="";
  if(options.some(a=>a.objectId===selectedPriceAreaId.value))return;
  const usual=!cityId.value&&options.length>1&&props.countryCode?priceBrowser.value?.defaultArea(selectedRegionId.value,[...new Set(options.flatMap(a=>Object.keys(a.regionsByMonth)))],props.countryCode):undefined;
  selectedPriceAreaId.value=options.find(a=>a.objectId===usual)?.objectId??options[0]?.objectId??"";
},{immediate:true,flush:"sync"});
// Read online, the answer names the city whose area stands for a province.
const seatCity = computed(() => {
  if(cityId.value||priceBrowser.value)return undefined;
  const regions=new Set(monthlyReads.value.flatMap(read=>[read.geo,read.touGeo]).map(entry=>entry?.response.record?.data.regionObjectId));
  return cityRows.value.find(city=>regions.has(city.id))?.label;
});
function selectPriceArea(objectId:string){
  const area=actualPriceAreas.value.find(a=>a.objectId===objectId);
  if(!area||!priceBrowser.value||!props.countryCode)return;
  const usable=(region:string)=>priceBrowser.value!.covers(region,area,props.countryCode!);
  if(countyId.value&&!usable(countyId.value))countyId.value="";
  if(cityId.value&&!usable(cityId.value)){cityId.value="";countyId.value="";}
  selectedPriceAreaId.value=objectId;
  manualPriceAreaId.value=objectId;
 residentRegionId.value=selectedRegionId.value;residentAreaId.value=objectId;residentMonth.value=currentCalendarMonth();
}
watch([cityRows,countyRows],([cities,counties])=>{
  if(cityId.value&&!cities.some(r=>r.id===cityId.value))cityId.value="";
  if(countyId.value&&!counties.some(r=>r.id===countyId.value))countyId.value="";
},{flush:"sync"});
const localResult = computed(() => {
  const browser=priceBrowser.value;
  return catalogInput.value && browser && selectedRegionId.value
  && props.countryCode && year.value !== null
  ? browser.project({ ...(props.countryCode ? { countryCode: props.countryCode } : {}),
    regionObjectId: selectedRegionId.value, year: year.value, month: month.value,
    ...(manualPriceAreaId.value ? {priceAreaObjectId:manualPriceAreaId.value}:{}),
    ...(userCategory.value && props.countryCode !== "VN" ? { userCategory: userCategory.value } : {}),
    ...(userType.value ? { userType: userType.value } : {}),
    ...(billingMode.value ? { billingMode: billingMode.value } : {}),
    ...(voltageLevel.value ? { voltageLevel: voltageLevel.value } : {}),
  },props.regionObjectId,selectedPriceAreaId.value) : null;
});
const result=computed<PriceLibraryResult|null>(()=>{
  const base=localResult.value;
  if(!base&&!monthlyReads.value.length)return null;
  const view:PriceLibraryResult={priceAreaByMonth:{...base?.priceAreaByMonth},touPriceAreaByMonth:{...base?.touPriceAreaByMonth},geoAmbiguousMonths:[...base?.geoAmbiguousMonths??[]],
    priceAreaObjectId:base?.priceAreaObjectId??null,tou:[...base?.tou??[]],tariff:[...base?.tariff??[]],retail:[...base?.retail??[]],copyRecordIds:{tou:[...base?.copyRecordIds.tou??[]],tariff:[...base?.copyRecordIds.tariff??[]]},ambiguous:[...base?.ambiguous??[]]};
  for(const read of monthlyReads.value){
    if(read.touGeo?.response.status==='RESOLVED')view.touPriceAreaByMonth![read.month]=read.touArea;
    if(read.geo?.response.status==='RESOLVED')view.priceAreaByMonth[read.month]=read.area;
    if(!view.tou.some(row=>row.month===read.month)&&read.tou){const selected=resolveScopedCatalog(read.tou);
      if(selected.status==='RESOLVED')view.tou.push({month:read.month,value:selected.value,intervals:selected.value.data.periods.filter((p:{month:number})=>p.month===Number(read.month.slice(5)))});
      else if(selected.status==='AMBIGUOUS')view.ambiguous.push(`${read.month}:TOU_PLAN`);
    }
    if(!view.tariff.some(row=>row.month===read.month)&&read.tariff)for(const response of read.tariff.response.items){
      const data=response.record?.data??response.dimensions??{};
      if(!matchesInitialTariff(data,response.record?.release.releaseId)||[[userCategory.value,'userCategory'],[userType.value,'userType'],[billingMode.value,'billingMode'],[voltageLevel.value,'voltageLevel']].some(([value,field])=>value&&data[field!]!==value))continue;
      const selected=resolveScopedCatalog({...read.tariff,kind:'SCOPED_QUERY',response});
      if(selected.status==='RESOLVED')view.tariff.push({month:read.month,value:selected.value});
      else if(selected.status==='AMBIGUOUS'||selected.status==='UNRESOLVED')view.ambiguous.push(`${read.month}:PROXY_TARIFF`);
    }
    if(props.countryCode==='VN'&&!view.retail.some(row=>row.month===read.month)){
      if(read.retail)for(const response of read.retail.response.items){
        const data=response.record?.data??response.dimensions??{};
        if(data.usePurpose!=='PRODUCTION'||voltageLevel.value&&data.voltageBand!==voltageLevel.value)continue;
        const selected=resolveScopedCatalog({...read.retail,kind:'SCOPED_QUERY',response});
        if(selected.status==='RESOLVED')view.retail.push({month:read.month,value:selected.value});
        else if(selected.status==='AMBIGUOUS'||selected.status==='UNRESOLVED')view.ambiguous.push(`${read.month}:RETAIL_TOU_TARIFF`);
      }
      else if(retailInput.value&&read.geo?.response.status==='RESOLVED'){
        const bands=new Set(retailInput.value['retail-tou-tariffs']?.records.filter(r=>r.data.countryCode==='VN'&&r.data.priceAreaObjectId===read.area&&r.data.billingPeriod===read.month&&r.data.usePurpose==='PRODUCTION').map(r=>String(r.data.voltageBand))??[]);
        for(const band of bands){if(voltageLevel.value&&band!==voltageLevel.value)continue;
          const selected=resolveRetailTouTariff({countryCode:'VN',priceAreaObjectId:read.area,month:read.month,usePurpose:'PRODUCTION',voltageBand:band},retailInput.value);
          if(selected.status==='RESOLVED')view.retail.push({month:read.month,value:selected.value});
          else if(selected.status==='AMBIGUOUS')view.ambiguous.push(`${read.month}:RETAIL_TOU_TARIFF`);
        }
      }
    }
  }
  const areas=[...new Set([...Object.values(view.priceAreaByMonth),...Object.values(view.touPriceAreaByMonth??{})])];
  view.priceAreaObjectId=areas.length===1?areas[0]!:null;
  return view;
});
function queryMonths():string[]{return year.value===null?[]:month.value?[month.value]:Array.from({length:12},(_,i)=>`${year.value}-${String(i+1).padStart(2,'0')}`);}
function queryConditionKey(){return JSON.stringify([props.countryCode,props.regionObjectId,selectedRegionId.value,cityId.value,countyId.value,manualPriceAreaId.value,selectedPriceAreaId.value,year.value,month.value,userCategory.value,userType.value,billingMode.value,voltageLevel.value,props.queryScope,libraryTab.value,priceKind.value,props.initialSelection]);}
const onlineRead=ref(false);
async function readMissingMonths(){
 if(initialLocationMissing.value){monthlyReads.value=[];queryMessage.value='原查询地区当前不可用，请返回对话重新确认地区。';return;}
  if(props.installedClient)return;
  if(catalogInput.value&&!priceBrowser.value)return;
  const workflow=queryWorkflow.value,scope=props.queryScope,geo=geoInput.value,country=props.countryCode;
  if(!workflow||!scope||scope.countryCode!==country||(!geo&&!props.geoNavigation)||!country||!props.regionObjectId||!['CN','VN'].includes(country)||year.value===null||libraryTab.value!=='platform'||priceKind.value!=='proxy')return;
  const ticket=queryEpoch,key=queryConditionKey(),local=localResult.value,existing=[...monthlyReads.value],location=selectedRegionId.value;
  const dimensions={provinceObjectId:props.regionObjectId,...(cityId.value?{cityObjectId:cityId.value}:{}),...(countyId.value?{countyObjectId:countyId.value}:{})};
  queryBusy.value=true;queryMessage.value='';
  const timing=startU40PriceTiming('months');let timingOutcome:'ok'|'error'|'stale'='error',timingReady=0;
  try{
    const reads=await Promise.all(queryMonths().map(async m=>{
      const known=existing.find(r=>r.month===m);if(known){timing.stage('month-ready',++timingReady);return known;}
      const hasTou=local?.tou.some(r=>r.month===m),hasTariff=country==='VN'?local?.retail.some(r=>r.month===m):local?.tariff.some(r=>r.month===m);
      if(hasTou&&hasTariff)return null;
      async function binding(catalogType:'tou-plans'|'proxy-tariffs'){
       const resolution=geo&&(catalogType==='tou-plans'||catalogInput.value)?resolveGeo({countryCode:scope!.countryCode,regionObjectId:location,month:m,catalogType,...(manualPriceAreaId.value?{priceAreaObjectId:manualPriceAreaId.value}:{})},geo):null;
       if(resolution&&resolution.status!=='RESOLVED'&&resolution.status!=='MISSING')return null;
       const target=resolution?.status==='RESOLVED'?String(resolution.value.data.priceAreaObjectId):manualPriceAreaId.value;
       return workflow!.geo(scope!,{priceAreaObjectId:target,month:m,dimensions:{...dimensions,catalogType}});
      }
      const [identity,touIdentity]=country==='VN'?await binding('tou-plans').then(entry=>[entry,entry]):await Promise.all([binding('proxy-tariffs'),binding('tou-plans')]);
      if(ticket!==queryEpoch||key!==queryConditionKey())return null;
      if(!identity&&!touIdentity)return null;
      const area=identity?.response.priceAreaObjectId??'',touArea=touIdentity?.response.priceAreaObjectId??'';
      const read:MonthlyRead={month:m,area,geo:identity??null,touGeo:touIdentity??null,touArea};
      const stoppedTou=catalogInput.value&&touArea&&resolveTou({countryCode:country,priceAreaObjectId:touArea,month:m},catalogInput.value).status==='STOPPED';
      if(!hasTou&&!stoppedTou&&touIdentity?.response.status==='RESOLVED')read.tou=await workflow.query(scope,{catalogType:'tou-plans',priceAreaObjectId:touArea,month:m,dimensions:{}});
      if(ticket!==queryEpoch||key!==queryConditionKey())return null;
      if(!hasTariff&&identity?.response.status==='RESOLVED'){
        if(country==='VN'){
          const installed=retailInput.value?.['retail-tou-tariffs']?.records.some(r=>r.release.schemaVersion==='1.0.0'&&r.data.countryCode===country&&r.data.priceAreaObjectId===area&&r.data.billingPeriod===m&&r.data.usePurpose==='PRODUCTION'&&inBusinessMonth(r,m));
          if(!installed)read.retail=await workflow.collection(scope,{catalogType:'retail-tou-tariffs',priceAreaObjectId:area,month:m,dimensions:{}});
        }else read.tariff=await workflow.collection(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:area,month:m,dimensions:{}});
      }
      timing.stage('month-ready',++timingReady);return read;
    }));
    if(ticket!==queryEpoch||key!==queryConditionKey()){timingOutcome='stale';return;}
    monthlyReads.value=reads.filter((r):r is MonthlyRead=>r!==null);onlineRead.value=true;
    timing.stage('assigned',monthlyReads.value.length);timingOutcome='ok';
  }catch{if(ticket===queryEpoch&&key===queryConditionKey())queryMessage.value='电价读取失败，请稍后重试。';}
  finally{if(ticket===queryEpoch&&key===queryConditionKey())queryBusy.value=false;
    if(timing.enabled)void nextTick().then(()=>{timing.stage('render',monthlyReads.value.length);timing.finish(ticket!==queryEpoch||key!==queryConditionKey()?'stale':timingOutcome);});}
}
watch(()=>[catalogInput.value,priceBrowser.value,props.geoCatalog,props.geoNavigation,props.queryPort,JSON.stringify(props.queryScope),props.countryCode,props.regionObjectId,cityId.value,countyId.value,manualPriceAreaId.value,selectedPriceAreaId.value,year.value,month.value,libraryTab.value,priceKind.value],()=>{
  queryEpoch++;queryWorkflow.value?.reset();monthlyReads.value=[];onlineRead.value=false;queryBusy.value=false;queryMessage.value='';void readMissingMonths();
},{flush:'post',immediate:true});
watch([userCategory,userType,billingMode,voltageLevel],()=>{queryEpoch++;queryWorkflow.value?.reset();queryBusy.value=false;void readMissingMonths();},{flush:'post'});
const idle=()=>new Promise<void>(done=>{if(typeof requestIdleCallback==='function')requestIdleCallback(()=>done(),{timeout:1000});else setTimeout(done,16);});
watch(()=>[props.installedClient,props.geoCatalog,props.countryCode,props.regionObjectId,year.value,month.value],async()=>{
 const ticket=++rangeEpoch,client=props.installedClient?toRaw(props.installedClient):null,geo=props.geoCatalog,countryCode=props.countryCode;
 const place=client&&geo&&props.regionObjectId&&year.value!==null?{geo,countryCode:countryCode??'',region:props.regionObjectId,year:year.value,month:month.value}:null;
 const kept=client&&place?keptInstalledPrices(client,place):undefined;
 scopedInstalled.value=kept??null;rangeMessage.value='';rangeBusy.value=false;
 if(!client||!place||kept)return;
 rangeBusy.value=true;
 try{
  const read=await readInstalledPrices(client,place);
  if(ticket===rangeEpoch)scopedInstalled.value=read;
 }catch{if(ticket===rangeEpoch)rangeMessage.value='电价读取失败，请稍后重试。';}
 finally{if(ticket===rangeEpoch)rangeBusy.value=false;}
 // What is on screen stays; the next place or month is answered from the whole year.
 if(ticket===rangeEpoch&&!rangeMessage.value)void nextTick().then(idle).then(()=>ticket===rangeEpoch?readYearAhead(client,place,idle):undefined);
},{immediate:true,flush:'post'});
// In January the periods already go on while no price of the year is published yet: the page opens on the latest year that has some.
function hasPrices(browser:ReturnType<typeof createPriceLibraryBrowser>,value:number):boolean{
  const country=props.countryCode;if(!country||!props.regionObjectId||!selectedRegionId.value)return false;
  const found=browser.areas(props.regionObjectId,selectedRegionId.value,value,null,country).filter(a=>!manualPriceAreaId.value||a.objectId===manualPriceAreaId.value);
  const usable=found.some(a=>a.compatible)?found.filter(a=>a.compatible):found;
  return usable.some(a=>browser.project({countryCode:country,regionObjectId:selectedRegionId.value,year:value,month:null,priceAreaObjectId:a.objectId},props.regionObjectId)[country==='VN'?'retail':'tariff'].length>0);
}
const localPricedYear=computed(()=>!props.installedClient&&catalogInput.value&&priceBrowser.value?years.value.find(value=>hasPrices(priceBrowser.value!,value)):undefined);
const nothingPriced=computed(()=>{
  const view=result.value,rows=props.countryCode==='VN'?retailDimensionRows.value:dimensionRows.value;
  if(year.value===null||month.value!==null||!props.regionObjectId||!props.countryCode||queryBusy.value||rangeBusy.value||queryMessage.value||rangeMessage.value)return false;
  if(props.installedClient?!scopedInstalled.value:!localResult.value&&!onlineRead.value)return false;
  if(priceBrowser.value&&!actualPriceAreas.value.length)return false;
  return !rows.length&&!view?.tariff.length&&!view?.retail.length&&!view?.ambiguous.length;
});
// A place with several price areas asks for a choice instead of saying that there are no prices.
const yearWithoutPrices=computed(()=>nothingPriced.value&&!result.value?.geoAmbiguousMonths.length);
const FIRST_PRICE_YEAR=2023;
async function findPricedYear():Promise<number|null>{
  if(localPricedYear.value)return localPricedYear.value;
  const client=props.installedClient?toRaw(props.installedClient):null,geo=props.geoCatalog,country=props.countryCode??'',empty=year.value;
  if(client){
    if(geo)for(const value of years.value.filter(value=>value!==empty)){
      const place={geo,countryCode:country,region:props.regionObjectId,year:value,month:null};
      const read=keptInstalledPrices(client,place)??await readInstalledPrices(client,place);
      if(hasPrices(read.browser,value))return value;
    }
    return null;
  }
  const scope=props.queryScope,area=monthlyReads.value.find(read=>read.area)?.area;
  if(!props.queryPort||!scope)return null;
  const workflow=new CatalogQueryWorkflow(props.queryPort);
  // Read online, a month without prices names no price area either: the latest month that names one has the latest prices.
  if(!area){
    if(country==='VN'||empty===null)return null;
    const dimensions={provinceObjectId:props.regionObjectId,...(cityId.value?{cityObjectId:cityId.value}:{}),...(countyId.value?{countyObjectId:countyId.value}:{}),catalogType:'proxy-tariffs'};
    for(let value=Math.min(empty,new Date().getFullYear())-1;value>=Math.max(FIRST_PRICE_YEAR,empty-3);value--){
      const months=await Promise.all(Array.from({length:12},(_,i)=>workflow.geo(scope,{priceAreaObjectId:manualPriceAreaId.value,month:`${value}-${String(i+1).padStart(2,'0')}`,dimensions})));
      if(months.some(entry=>entry.response.status==='RESOLVED'||entry.response.status==='AMBIGUOUS_MATCH'))return value;
    }
    return null;
  }
  if(country!=='VN'&&props.queryPort.readLatestTariffs){
    const latest=(await workflow.latestTariffs(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:area,latestValidMonth:true,dimensions:{}})).response.simulationMonth;
    return latest?Number(latest.slice(0,4)):null;
  }
  const before=new Date().getFullYear()-1;
  for(let number=12;number>0&&before!==empty;number--){
    const month=`${before}-${String(number).padStart(2,'0')}`;
    if((await workflow.collection(scope,{catalogType:country==='VN'?'retail-tou-tariffs':'proxy-tariffs',priceAreaObjectId:area,month,dimensions:{}})).response.items.length)return before;
  }
  return null;
}
let priceSearch=0;
watch(()=>[props.installedClient,props.geoCatalog,props.catalog,props.queryPort,JSON.stringify(props.queryScope)],()=>{priceSearch++;priceMemory.value=null;},{flush:'sync'});
watch([nothingPriced,pricePlace],async([empty,place])=>{
  const ticket=++priceSearch;
  if(!empty||pricedYear.value!==undefined)return;
  // Not found out is not the same as none: then the page only says that this year has no prices.
  try{const found=await findPricedYear();if(ticket===priceSearch)priceMemory.value={place,year:found};}catch{/* The year stays selectable by hand. */}
},{immediate:true,flush:'post'});
watch([pricePlace,pricedYear,localPricedYear,years],()=>{
  if(yearPicked||month.value!==null)return;
  const opening=pricedYear.value??localPricedYear.value??(props.installedClient&&props.queryYears?.length?Math.max(...props.queryYears):years.value[0])??null;
  if(opening!==year.value)year.value=opening;
},{immediate:true});
function pickYear(value:number){yearPicked=true;year.value=value;month.value=null;}
function pickMonth(value:string|null){if(value)yearPicked=true;month.value=value;}
onUnmounted(()=>{rangeEpoch++;queryEpoch++;priceSearch++;queryWorkflow.value?.reset();});
// Defaults may only come from real candidates in the resolved month/area scope.
watch([categories,userTypes,billingModes,voltages], ([cs,us,bs,vs]) => {
  if(props.installedClient&&!catalogInput.value)return;
  if(catalogInput.value&&!priceBrowser.value)return;
  // A saved answer is an explicit selection. Never replace it with today's first tuple.
  if(props.initialSelection?.dimensions&&Object.keys(props.initialSelection.dimensions).length)return;
  let defaultChanged=false;
  for(const [target,values,preferred] of [[userCategory,cs,props.countryCode==='VN'?'PRODUCTION':'工商业用电'],
    [userType,us,'常规代理购电'],[billingMode,bs,'两部制'],[voltageLevel,vs,'1-10千伏']] as const)
    if(!values.includes(target.value)) {target.value=values.includes(preferred)?preferred:values[0] ?? "";defaultChanged=true;}
  if(defaultChanged && props.countryCode!=='VN' && dimensionRows.value.length){
    const targets=[userCategory,userType,billingMode,voltageLevel];
    const matches=(row:typeof dimensionRows.value[number])=>dimensionOrder.every((k,i)=>(row.data[k]??'')===targets[i]!.value);
    if(!dimensionRows.value.some(matches)){
      const score=(row:typeof dimensionRows.value[number])=>dimensionOrder.reduce((n,k,i)=>n+((row.data[k]??'')===targets[i]!.value?2**(3-i):0),0);
      const seed=[...dimensionRows.value].sort((a,b)=>score(b)-score(a))[0]!;
      dimensionOrder.forEach((k,i)=>{targets[i]!.value=typeof seed.data[k]==='string'?seed.data[k]:'';});
    }
  }
}, {immediate:true});

// The web edition keeps no price records; it asks for the one that applies to the chosen place.
const residentOnline = shallowRef<ReturnType<typeof residentialForRegion>['current']>(null), residentReading = ref(false);
let residentEpoch=0;
watch(()=>[retailInput.value?.['retail-tou-tariffs'],props.queryPort,JSON.stringify(props.queryScope),props.countryCode,props.regionObjectId,cityId.value,countyId.value,residentMonth.value],async()=>{
 const ticket=++residentEpoch,scope=props.queryScope;residentOnline.value=null;residentReading.value=false;
 if(retailInput.value?.['retail-tou-tariffs']||props.installedClient||!props.queryPort||!scope||scope.countryCode!==props.countryCode||!props.regionObjectId)return;
 residentReading.value=true;
 try{
  const read=await readResidentialPriceChoices(new CatalogQueryWorkflow(props.queryPort),scope,{provinceObjectId:props.regionObjectId,cityObjectId:cityId.value||null,countyObjectId:countyId.value||null},residentMonth.value,'0.22');
  if(ticket===residentEpoch)residentOnline.value=read.records[0]??null;
 }catch{/* The page says that there is no price for this place. */}
 finally{if(ticket===residentEpoch)residentReading.value=false;}
},{immediate:true,flush:'post'});
const residentPrices = computed(() => residentOnline.value ? {current:residentOnline.value,others:[]} : retailInput.value ? residentialForRegion({
 countryCode:props.countryCode ?? "",
 regionObjectId:residentRegionId.value,
 ...(residentAreaId.value ? {priceAreaObjectId:residentAreaId.value} : {}),
 month:residentMonth.value,
},retailInput.value) : {current:null,others:[]});
const monthNumbers = Array.from({ length: 12 }, (_, index) => index + 1);
const hours = Array.from({ length: 24 }, (_, index) => index);
const dayTypes = computed(() => [...new Set(result.value?.tou.flatMap((row) => row.intervals.map((part) => part.dayTypeCode)) ?? [])]);
const dayMatrices = computed(() => (dayTypes.value.length ? dayTypes.value : ["ALL_DAYS"])
  .map((dayType) => ({ dayType, columns: matrixColumns(dayPeriods(dayType)) })));
const tierLabels: Record<string, string> = { SHARP: "尖", PEAK: "峰", FLAT: "平", VALLEY: "谷", DEEP_VALLEY: "深谷" };
const tariffComponents = [
  { code: "TRANSMISSION_DISTRIBUTION_FEE", label: "输配电" },
  { code: "LINE_LOSS_FEE", label: "线损" },
  { code: "SYSTEM_OPERATION_FEE", label: "系统运行" },
] as const;
const dayLabels: Record<string, string> = {
  ALL_DAYS: "每日", ORDINARY: "普通日", WEEKEND: "周末", HOLIDAY: "节假日", WORKDAY: "工作日",
  MON_SAT: "周一至周六", SATURDAY: "周六", SUNDAY: "周日",
};
function monthKey(number: number): string { return `${year.value}-${String(number).padStart(2, "0")}`; }
function timeLabel(minute: number): string { return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`; }
function slotTimeLabel(part: MatrixPeriod, column: MatrixColumn): string {
  return `${timeLabel(Math.max(part.startMinute, column.startMinute))}–${timeLabel(Math.min(part.endMinute, column.endMinute))}`;
}
const priceSources = computed(()=>{
  const view=result.value;
  if(!view||props.countryCode==='VN')return [];
  const grouped=new Map<string,ReturnType<typeof tariffSource>&{months:string[];key:string}>();
  for(const row of [...view.tariff,...view.tou]){
    const s=tariffSource(row.value);
    const key=JSON.stringify([s.kind,s.text,s.original]);
    const entry=grouped.get(key)??{...s,key,months:[] as string[]};
    if(!entry.months.includes(row.month))entry.months.push(row.month);
    grouped.set(key,entry);
  }
  return [...grouped.values()];
});
function monthRows(number: number) { return result.value?.tariff.filter((row) => row.month === monthKey(number)) ?? []; }
function retailMonthRows(number: number) { return result.value?.retail.filter((row) => row.month === monthKey(number)) ?? []; }
function dayPeriods(dayType: string): MatrixPeriod[] {
  return result.value?.tou.flatMap((row) => row.intervals).filter((part) => part.dayTypeCode === dayType) ?? [];
}
function monthSlotParts(number: number, dayType: string, column: MatrixColumn): MatrixPeriod[] {
  return slotParts(result.value?.tou.filter((row) => row.month === monthKey(number)).flatMap((row) => row.intervals)
    .filter((part) => part.dayTypeCode === dayType) ?? [], column);
}
const specialDayCodes = new Set(["MON_SAT", "SATURDAY", "SUNDAY", "WEEKEND", "HOLIDAY"]);
const specialDayNotes = computed(() => result.value?.tou.flatMap((row) => row.intervals
  .filter((part) => specialDayCodes.has(part.dayTypeCode))
  .map((part) => ({ month: row.month, dayTypeCode: part.dayTypeCode, part }))) ?? []);
const personalSpecialDayNotes = computed(() => personalTouRows.value.flatMap(({ record, dayType }) =>
  specialDayCodes.has(dayType) ? personalPeriods(record, dayType).map((part) => ({ month: record.month, dayTypeCode: dayType, part })) : []));
const sourceWarnings = computed(() => result.value?.tou.flatMap(row => (row.value.sourceIssues ?? [])
  .filter(issue => issue.severity === "WARNING" && issue.code === "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF")
  .map(() => ({ month: row.month }))) ?? []);
function text(value: unknown): string {
  if (value === undefined) return "缺失";
  if (value === null) return "未提供";
  if (value === "") return "原资料留空";
  return String(value);
}
function rate(row: Record<string, any>, tier: string): string {
  if (!Array.isArray(row.rates)) return "缺失";
  const found = row.rates.find((item: Record<string, unknown>) => item.tierCode === tier);
  return found ? text(found.energyPrice) : "缺失";
}
function priceText(value: unknown): string { return value === null || value === undefined || value === "" ? "-" : String(value); }
function priceRate(row: Record<string, any>, tier: string): string {
  if (!Array.isArray(row.rates)) return "-";
  const found = row.rates.find((item: Record<string, unknown>) => item.tierCode === tier);
  return found ? priceText(found.energyPrice) : "-";
}
function priceComponent(row: Record<string, any>, componentCode: string): string {
  if (!Array.isArray(row.components)) return "-";
  const found = row.components.find((item: Record<string, unknown>) => item.componentCode === componentCode);
  return found ? priceText(found.energyPrice) : "-";
}
const scopedCopyPackage=computed(()=>{
 const view=result.value;if(!view||queryBusy.value||view.ambiguous.length)return null;
 const ids=new Set([...view.tou,...view.tariff].map(row=>row.value.packageId));if(ids.size!==1)return null;
 const id=[...ids][0]!;
 if(queryMonths().every(m=>monthlyReads.value.some(r=>r.month===m&&r.geo?.response.status==='RESOLVED'&&r.geo.packageId===id
   &&r.touGeo?.response.status==='RESOLVED'&&r.touGeo.packageId===id&&r.touGeo.formalRevision===r.geo.formalRevision
   &&r.tou&&r.tariff&&r.tou.packageId===id&&r.tariff.packageId===id&&r.tou.formalRevision===r.geo.formalRevision&&r.tariff.formalRevision===r.geo.formalRevision)))return id;
 return null;
});
const exactCopyRegion = computed(()=>Boolean(scopedCopyPackage.value||(props.countryCode && result.value && priceBrowser.value
  && Object.entries(result.value.priceAreaByMonth).every(([m,a])=>priceBrowser.value!.compatible(selectedRegionId.value,a,m,props.countryCode!))
  && Object.entries(result.value.touPriceAreaByMonth ?? {}).every(([m,a])=>priceBrowser.value!.copyCompatible(selectedRegionId.value,a,m,props.countryCode!,"tou-plans")))));
const copyAvailable = computed(() => Boolean(exactCopyRegion.value && props.countryCode !== "VN"  && props.personalPort && result.value?.priceAreaObjectId && !result.value.ambiguous.length
  && (result.value.tou.length + result.value.tariff.length) > 0 && !personalBusy.value&&!queryBusy.value
  && (scopedCopyPackage.value||[...result.value.tou,...result.value.tariff].every(row=>row.value.packageId===catalogInput.value?.packageId))));
async function loadCopies() {
  if (!props.personalPort) { personalMessage.value = "当前无法保存我的电价。"; return; }
  try { copies.value = await props.personalPort.list(); }
  catch { personalMessage.value = "读取我的电价库失败，请稍后重试。"; }
}
async function switchLibraryTab(value: "platform" | "personal") {
  if (value === "platform" && !canLeave()) return;
  if (value === "platform") openRequestKey++;
  libraryTab.value = value;
  if (value === "personal" && priceKind.value==='proxy') await loadCopies();
}
function canLeave(): boolean {
  if(priceKind.value==='spot'&&spotPage.value&&!spotPage.value.canLeave())return false;
  if (personalBusy.value) { personalMessage.value = "当前操作还没有完成，请稍候再切换页面。"; return false; }
  if (editingDirty.value) {
    libraryTab.value = "personal";
    personalMessage.value = "当前电价有未保存修改；请先保存后再离开。";
    return false;
  }
  return true;
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (!editingDirty.value) return;
  event.preventDefault();
  event.returnValue = "";
}
onMounted(() => window.addEventListener("beforeunload", beforeUnload));
onUnmounted(() => window.removeEventListener("beforeunload", beforeUnload));
defineExpose({ canLeave });
async function openCopy(copyId: string) {
  if (!props.personalPort || personalBusy.value) return;
  if (editingDirty.value) { personalMessage.value = "当前电价有未保存修改；请先保存后再切换。"; return; }
  const requestKey = ++openRequestKey;
  try {
    const saved = await props.personalPort.read(copyId);
    if (requestKey !== openRequestKey || libraryTab.value !== "personal") return;
    if (!saved) { personalMessage.value = "这份电价已不存在；请刷新列表。"; return; }
    selectedCopy.value = saved;
    editingRecords.value = JSON.parse(JSON.stringify(saved.records)) as PersonalPriceRecord[];
    editingName.value = saved.displayName;
    deleteConfirmation.value = false;
    personalMessage.value = "正在编辑我的电价。";
  } catch { personalMessage.value = "打开我的电价失败，请重试。"; }
}
async function copyCurrent() {
  const view = result.value;
  const sourcePackageId=scopedCopyPackage.value??catalogInput.value?.packageId;
  if (!props.personalPort || !sourcePackageId || !view?.priceAreaObjectId || !copyAvailable.value || year.value === null) return;
  const request: CopyPriceLibraryRequest = {
    sourcePackageId, regionObjectId: selectedRegionId.value, priceAreaObjectId: view.priceAreaObjectId,
    year: year.value, month: month.value,
    displayName: month.value ? `${year.value}年${Number(month.value.slice(5))}月个人电价` : `${year.value}年个人电价`,
    filter: { ...(userCategory.value ? { userCategory: userCategory.value } : {}),
      ...(userType.value ? { userType: userType.value } : {}),
      ...(billingMode.value ? { billingMode: billingMode.value } : {}),
      ...(voltageLevel.value ? { voltageLevel: voltageLevel.value } : {}),
      },
    selected: [...view.tou.map((row) => ({ catalogType: "tou-plans" as const, releaseId: row.value.releaseId, month: row.month })),
      ...view.tariff.map((row) => ({ catalogType: "proxy-tariffs" as const, releaseId: row.value.releaseId, month: row.month }))],
  };
  personalBusy.value = true;
  openRequestKey++;
  try {
    const saved = await props.personalPort.copy(request);
    libraryTab.value = "personal";
    await loadCopies();
    selectedCopy.value = saved;
    editingRecords.value = JSON.parse(JSON.stringify(saved.records)) as PersonalPriceRecord[];
    editingName.value = saved.displayName;
    deleteConfirmation.value = false;
    personalMessage.value = "已保存到我的电价库。";
  } catch { personalMessage.value = "保存到我的电价库失败，请重试。"; }
  finally { personalBusy.value = false; }
}
function editedPrice(data: Record<string, unknown>, key: string) { return data[key] ?? (key === "agencyPurchasePriceCnyPerKwh" ? readAgencyPrice(data) : null) ?? ""; }
function editPrice(index: number, key: string, value: string) { if (editingRecords.value[index]) editingRecords.value[index]!.data[key] = value; }
function editRate(index: number, tier: string, value: string) {
  const data = editingRecords.value[index]?.data;
  if (!data) return;
  if (!Array.isArray(data.rates)) data.rates = [];
  const entry = data.rates.find((row: Record<string, unknown>) => row.tierCode === tier);
  if (entry) entry.energyPrice = value;
  else if (value !== "") data.rates.push({ tierCode: tier, energyPrice: value });
}
function editPeriod(index: number, periodIndex: number, key: string, value: string) {
  const period = editingRecords.value[index]?.data.periods?.[periodIndex];
  if (!period) return;
  period[key] = key === "startMinute" || key === "endMinute" ? Number(value) : value;
}
function removeRecord(index: number) {
  if (editingRecords.value.length <= 1) return;
  editingRecords.value.splice(index, 1);
  personalMessage.value = "已移除此记录；请保存修改。";
}
function removePeriod(index: number, periodIndex: number) {
  const periods = editingRecords.value[index]?.data.periods;
  if (!Array.isArray(periods) || periods.length <= 1) return;
  periods.splice(periodIndex, 1);
  personalMessage.value = "已移除此时段；请保存修改。";
}
async function saveCopy() {
  if (!props.personalPort || !selectedCopy.value || personalBusy.value) return;
  personalBusy.value = true;
  openRequestKey++;
  try {
    const saved = await props.personalPort.save(selectedCopy.value.copyId, selectedCopy.value.revision, editingName.value,
      JSON.parse(JSON.stringify(editingRecords.value)) as PersonalPriceRecord[]);
    selectedCopy.value = saved;
    editingRecords.value = JSON.parse(JSON.stringify(saved.records)) as PersonalPriceRecord[];
    editingName.value = saved.displayName;
    await loadCopies();
    personalMessage.value = "我的电价已保存；已有项目不会自动改变。";
  } catch (error) {
    personalMessage.value = String(error).includes("PRICE_LIBRARY_REVISION_CONFLICT")
      ? "这份电价已在其他窗口更新；当前修改仍在页面，请重新打开核对。"
      : "保存我的电价失败；当前修改仍在页面，请重试。";
  } finally { personalBusy.value = false; }
}
async function confirmDelete() {
  if (!props.personalPort || !selectedCopy.value || personalBusy.value) return;
  personalBusy.value = true;
  openRequestKey++;
  try {
    await props.personalPort.delete(selectedCopy.value.copyId, selectedCopy.value.revision);
    const name = selectedCopy.value.displayName;
    selectedCopy.value = null; editingRecords.value = []; editingName.value = ""; deleteConfirmation.value = false;
    await loadCopies();
    personalMessage.value = `已删除「${name}」；已有项目不受影响。`;
  } catch { personalMessage.value = "删除失败，请稍后重试。"; }
  finally { personalBusy.value = false; }
}
</script>

<template>
  <div class="price-library-page">
    <header class="price-library-heading page-heading"><div><h1>电价库</h1></div>
      <div v-if="priceKind==='proxy'" class="page-heading-status" data-page-status>
        <template v-if="libraryTab==='personal'"><p v-if="personalMessage || !props.personalPort" role="status">{{ personalMessage || '当前无法保存我的电价。' }}</p></template>
        <template v-else>
          <p v-if="queryBusy||rangeBusy" role="status">正在读取电价…</p>
          <p v-else-if="queryMessage||rangeMessage" role="status">{{ queryMessage||rangeMessage }}</p>
          <p v-else-if="!catalogInput&&!monthlyReads.length&&!geoInput&&!props.geoNavigation" role="status">{{ props.catalogNotice || '暂无可查询的电价数据。' }}</p>
          <p v-else-if="props.catalogStatus === 'OFFLINE'" role="status">当前离线，可查看已保存的电价。</p>
          <p v-if="personalMessage" role="status">{{ personalMessage }}</p>
        </template>
      </div>
    </header>
    <div class="price-navigation"><div class="price-library-tabs" role="tablist" aria-label="电价库来源"><button type="button" data-library-tab="platform" role="tab" :aria-selected="libraryTab === 'platform'" @click="switchLibraryTab('platform')">平台电价库</button><button type="button" data-library-tab="personal" data-desktop-only="我的电价库" role="tab" :aria-selected="libraryTab === 'personal'" @click="switchLibraryTab('personal')">我的电价库</button></div><div class="price-library-tabs" role="tablist" aria-label="电价类型"><button type="button" data-price-kind="proxy" role="tab" :aria-selected="priceKind==='proxy'" @click="switchPriceKind('proxy')">代理购电价</button><button type="button" data-price-kind="spot" data-desktop-only="现货实时电价" role="tab" :aria-selected="priceKind==='spot'" @click="switchPriceKind('spot')">现货实时电价</button></div></div>
    <SpotPriceLibrary v-if="priceKind==='spot'" ref="spotPage" :catalog="catalog" :region-context="spotRegionContext??null" :source="libraryTab" :country-code="countryCode??''" :region-object-id="regionObjectId" :port="spotPort??null" :initial-selection="initialSelection??null" @authorization-denied="emit('spot-authorization-denied')" />
    <section v-else-if="libraryTab === 'personal'" class="personal-price-library" aria-label="我的电价库">
      <div class="personal-price-layout"><nav class="personal-price-list" aria-label="我的电价列表"><p v-if="!copies.length">暂无我的电价。</p><button v-for="copy in copies" :key="copy.copyId" type="button" :data-copy-id="copy.copyId" :aria-current="selectedCopy?.copyId === copy.copyId ? 'true' : undefined" @click="openCopy(copy.copyId)">{{ copy.displayName }}</button></nav>
        <div v-if="selectedCopy" class="personal-price-editor"><h2>编辑我的电价</h2><label>电价名称<input v-model="editingName" aria-label="电价名称" :disabled="personalBusy" /></label>
          <section class="price-library-filter personal-matrix-filter" aria-label="我的电价库筛选">
            <h3>我的电价{{ editingDirty ? ' · 未保存修改' : '' }}</h3>
            <p>适用区域：{{ catalogInput?.['geo-grid'].records.find((row) => row.release.categoryCode === 'ADMIN_REGION' && row.release.objectId === selectedCopy?.regionObjectId)?.data.displayName ?? '地区名称暂不可用' }}</p>
            <div class="price-filter-row"><span>查询月份</span><select aria-label="个人月份" v-model="personalMonth"><option value="">全年</option><option v-for="number in monthNumbers" :key="number" :value="personalMonthKey(number)">{{ number }}月</option></select></div>
            <div class="price-filter-row"><span>用电分类</span><select aria-label="个人用电分类" v-model="personalCategory"><option v-if="!hasPersonalTariff" value="">全部</option><option v-for="item in personalCategories" :key="item">{{ item }}</option></select></div>
            <div class="price-filter-row"><span>用户类型</span><select aria-label="个人用户类型" v-model="personalUserType"><option v-if="!hasPersonalTariff" value="">全部</option><option v-for="item in personalUserTypes" :key="item">{{ item }}</option></select></div>
            <div class="price-filter-row"><span>电压等级</span><select aria-label="个人电压等级" v-model="personalVoltage"><option v-if="!hasPersonalTariff" value="">全部</option><option v-for="item in personalVoltages" :key="item">{{ item }}</option></select></div>
            <div class="price-filter-row"><span>计价方式</span><select aria-label="个人计价方式" v-model="personalBillingMode"><option v-if="!hasPersonalTariff" value="">全部</option><option v-for="item in personalBillingModes" :key="item">{{ item }}</option></select></div>
          </section>
          <section class="price-library-data personal-matrix-data" aria-label="我的电价数据">
            <h3>代理购电价 · {{ personalYear }} 年 12个月</h3>
            <div class="price-matrix-scroll" role="region" tabindex="0" aria-label="我的代理购电价矩阵">
              <table class="price-matrix price-tariff-table"><caption>我的代理购电价</caption>
                <thead><tr><th scope="col">月份</th><th scope="col">代理购电价</th><th v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" scope="col" :data-tier="tier">{{ tierLabels[tier] }}</th><th v-for="component in tariffComponents" :key="component.code" scope="col">{{ component.label }}</th><th scope="col">容量价</th><th scope="col">需量价</th></tr></thead>
                <tbody><template v-for="number in monthNumbers" :key="number">
                  <tr v-for="(record, index) in personalTariffRows(number)" :key="`${record.sourceRelease.releaseId}-${index}`"><th scope="row">{{ index === 0 ? `${number}月` : '' }}</th><td data-price-column="agency">{{ priceText(readAgencyPrice(record.data)) }}</td><td v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :data-tier="tier">{{ priceRate(record.data, tier) }}</td><td v-for="component in tariffComponents" :key="component.code">{{ priceComponent(record.data, component.code) }}</td><td>{{ priceText(record.data.capacityPriceCnyPerKvaMonth) }}</td><td>{{ priceText(record.data.demandPriceCnyPerKwMonth) }}</td></tr>
                  <tr v-if="!personalTariffRows(number).length"><th scope="row">{{ number }}月</th><td data-price-column="agency">-</td><td v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :data-tier="tier">-</td><td v-for="component in tariffComponents" :key="component.code">-</td><td>-</td><td>-</td></tr>
                </template></tbody>
              </table>
            </div>
            <h3>分时时段 · {{ personalYear }} 年</h3>
            <div class="price-matrix-scroll" role="region" tabindex="0" aria-label="我的分时时段矩阵">
              <p v-if="!personalTouRows.length">所选条件暂无分时时段。</p>
              <table v-for="(row, index) in personalTouRows" :key="`${row.record.sourceRelease.releaseId}-${row.record.month}-${row.dayType}-${index}`" class="price-matrix">
                <caption>我的分时时段 · {{ row.record.month }} · {{ text(row.record.data.displayName) }} · {{ dayLabels[row.dayType] ?? row.dayType }} · {{ text(row.record.data.applicableUserCategories) }}</caption>
                <colgroup span="1"></colgroup><colgroup v-for="hour in hours" :key="hour" :span="row.columns.some((column) => column.hour === hour && column.split) ? 2 : 1"></colgroup>
                <thead><tr><th scope="col" :rowspan="row.columns.some((column) => column.split) ? 2 : 1">月份</th><th v-for="hour in hours" :key="hour" :scope="row.columns.some((column) => column.hour === hour && column.split) ? 'colgroup' : 'col'" class="price-hour-heading" :colspan="row.columns.some((column) => column.hour === hour && column.split) ? 2 : 1" :rowspan="row.columns.some((column) => column.hour === hour && column.split) ? 1 : row.columns.some((column) => column.split) ? 2 : 1">{{ hour }}</th></tr>
                  <tr v-if="row.columns.some((column) => column.split)"><th v-for="column in row.columns.filter((item) => item.split)" :key="`${column.hour}-${column.minute}`" scope="col" class="price-minute-heading">{{ String(column.minute).padStart(2, '0') }}</th></tr></thead>
                <tbody><tr v-for="number in monthNumbers" :key="number"><th scope="row">{{ number }}月</th><td v-for="column in row.columns" :key="`${column.hour}-${column.minute}`"><template v-if="row.record.month === personalMonthKey(number)"><span v-for="(part, partIndex) in personalSlotParts(row.record, row.dayType, column)" :key="partIndex" class="price-tier" :data-tier="part.tierCode" :title="slotTimeLabel(part, column)">{{ tierLabels[part.tierCode] ?? part.tierCode }}</span></template><span v-if="row.record.month !== personalMonthKey(number) || !personalSlotParts(row.record, row.dayType, column).length">—</span></td></tr></tbody>
              </table>
            </div>
            <section v-if="personalSpecialDayNotes.length" class="price-special-day-info" aria-label="周末节假日时段说明"><h4>特殊日期分时时段</h4><p v-for="(note, index) in personalSpecialDayNotes" :key="`${note.month}-${note.dayTypeCode}-${index}`">{{ Number(note.month.slice(5)) }}月 · {{ dayLabels[note.dayTypeCode] ?? note.dayTypeCode }} · {{ timeLabel(note.part.startMinute) }}–{{ timeLabel(note.part.endMinute) }} {{ tierLabels[note.part.tierCode] ?? note.part.tierCode }}</p></section>
          </section>
          <section v-for="(record, index) in editingRecords" :key="`${record.catalogType}-${record.month}-${record.sourceRelease.releaseId}`" class="personal-price-record"><h3>{{ record.month }} · {{ record.catalogType === 'tou-plans' ? '分时时段' : '代理购电价' }}</h3>
            <template v-if="record.catalogType === 'tou-plans'"><div v-for="(period, periodIndex) in record.data.periods ?? []" :key="periodIndex" class="personal-period-row"><span>{{ dayLabels[period.dayTypeCode] ?? period.dayTypeCode }}</span><label>开始分钟<input type="number" min="0" max="1439" :value="period.startMinute" @input="editPeriod(index, Number(periodIndex), 'startMinute', ($event.target as HTMLInputElement).value)" /></label><label>结束分钟<input type="number" min="1" max="1440" :value="period.endMinute" @input="editPeriod(index, Number(periodIndex), 'endMinute', ($event.target as HTMLInputElement).value)" /></label><label>时段<select :value="period.tierCode" @change="editPeriod(index, Number(periodIndex), 'tierCode', ($event.target as HTMLSelectElement).value)"><option v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :value="tier">{{ tierLabels[tier] }}</option></select></label><button v-if="record.data.periods.length > 1" type="button" @click="removePeriod(index, Number(periodIndex))">移除此时段</button></div></template>
            <template v-else><div class="personal-price-fields"><label v-for="field in [{ key: 'userCategory', label: '用电分类' },{ key: 'userType', label: '用户类型' },{ key: 'voltageLevel', label: '电压等级' },{ key: 'billingMode', label: '计价方式' }]" :key="field.key">{{ field.label }}<input :value="record.data[field.key] ?? ''" @input="editPrice(index, field.key, ($event.target as HTMLInputElement).value)" /></label><label v-for="field in [{ key: 'agencyPurchasePriceCnyPerKwh', label: '代理购电价' },{ key: 'demandPriceCnyPerKwMonth', label: '需量价' },{ key: 'capacityPriceCnyPerKvaMonth', label: '容量价' }]" :key="field.key">{{ field.label }}<input :data-edit-price="field.key" :value="editedPrice(record.data, field.key)" @input="editPrice(index, field.key, ($event.target as HTMLInputElement).value)" /><small v-if="record.data[field.key] === null && !editedPrice(record.data, field.key)">原资料未提供</small></label><label v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier">{{ tierLabels[tier] }}价<input :value="rate(record.data, tier) === '缺失' ? '' : rate(record.data, tier)" @input="editRate(index, tier, ($event.target as HTMLInputElement).value)" /></label></div></template><button v-if="editingRecords.length > 1" type="button" :data-remove-record="record.month" class="personal-remove-record" @click="removeRecord(index)">移除此月／分类记录</button>
          </section><div class="personal-price-actions"><button type="button" data-action="save-personal" :disabled="personalBusy || !editingRecords.length" @click="saveCopy">保存个人修改</button><button type="button" data-action="delete-personal" :disabled="personalBusy" @click="deleteConfirmation = true">删除整份副本</button></div><div v-if="deleteConfirmation" class="personal-delete-confirm" role="alertdialog" aria-label="确认删除个人电价副本"><p>确认删除「{{ selectedCopy.displayName }}」？涉及 {{ selectedCopy.records.map((row) => row.month).join('、') }}。删除后新项目不能再选用，已保存的项目不受影响。</p><button type="button" @click="deleteConfirmation = false">取消</button><button type="button" data-action="confirm-delete-personal" :disabled="personalBusy" @click="confirmDelete">确认删除</button></div></div>
      </div>
    </section>
    <template v-else>
    <section class="price-library-filter" aria-label="电价库筛选">
      <h2>适用区域与分类筛选</h2>
      <div class="price-filter-row"><span>适用区域</span><div class="price-location-selectors"><select aria-label="适用行政区域" :value="props.regionObjectId" :disabled="!locationReady" @change="emit('select-region', ($event.target as HTMLSelectElement).value)"><option value="">请选择地区</option><option v-for="row in regionRows" :key="row.id" :value="row.id">{{ row.label }}</option></select><select aria-label="选择城市" v-model="cityId" @change="selectResidentLocation" :disabled="!locationReady || !props.regionObjectId || !cityRows.length"><option value="">全部市</option><option v-for="row in cityRows" :key="row.id" :value="row.id">{{ row.label }}</option></select><select aria-label="选择区县" v-model="countyId" @change="selectResidentLocation" :disabled="!locationReady || !props.regionObjectId || !countyRows.length"><option value="">全部区县</option><option v-for="row in countyRows" :key="row.id" :value="row.id">{{ redundantCounty && row.id===countyId ? '全市范围' : row.label }}</option></select></div></div>
      <div class="price-filter-row" data-actual-price-area-row><span>实际电价区域</span><div class="price-chip-list" role="group" aria-label="实际电价区域">
        <span v-if="!actualPriceAreas.length" role="status">{{ !props.regionObjectId ? '请选择适用区域' : seatCity ? `没有选城市，显示的是省会${seatCity}的电价` : priceBrowser ? '当前查询范围没有适用的实际电价区域' : '按所选地区显示' }}</span>
        <button v-for="area in actualPriceAreas" :key="area.objectId" type="button" :data-actual-price-area="area.objectId" :aria-pressed="selectedPriceAreaId === area.objectId" @click="selectPriceArea(area.objectId)">{{ area.label }}</button>
      </div></div>
      <div class="price-filter-row"><span>查询年度</span><div class="price-chip-list"><button v-for="value in years" :key="value" type="button" :data-year="value" :aria-pressed="year === value" @click="pickYear(value)">{{ value }}</button></div></div>
      <div class="price-filter-row"><span>查询月份</span><div class="price-chip-list"><button type="button" :aria-pressed="month === null" @click="pickMonth(null)">全年</button><button v-for="number in monthNumbers" :key="number" type="button" :data-month="monthKey(number)" :aria-pressed="month === monthKey(number)" @click="pickMonth(monthKey(number))">{{ number }}月</button></div></div>
      <div v-if="!yearWithoutPrices" class="price-filter-row"><span>用电分类</span><div class="price-chip-list" role="group" aria-label="用电分类"><button v-for="item in categories" :key="item" type="button" :aria-pressed="userCategory === item" @click="userCategory = item">{{ item === 'PRODUCTION' ? '生产用电' : item }}</button></div></div>
      <div v-if="!yearWithoutPrices" class="price-filter-row"><span>用户类型</span><div class="price-chip-list" role="group" aria-label="用户类型"><button v-for="item in userTypes" :key="item" type="button" :aria-pressed="userType === item" @click="userType = item">{{ item }}</button></div></div>
      <div v-if="!yearWithoutPrices" class="price-filter-row"><span>计价方式</span><div class="price-chip-list" role="group" aria-label="计价方式"><button v-for="item in billingModes" :key="item" type="button" :aria-pressed="billingMode === item" @click="billingMode = item">{{ item }}</button></div></div>
      <div v-if="!yearWithoutPrices" class="price-filter-row"><span>电压等级</span><div class="price-chip-list" role="group" aria-label="电压等级"><button v-for="item in voltages" :key="item" type="button" :aria-pressed="voltageLevel === item" @click="voltageLevel = item">{{ voltageLabel(item) }}</button></div></div>
    </section>
    <section class="price-library-data" aria-label="电价数据">
      <header><div><h2>{{ props.countryCode === 'VN' ? '分时时段与零售分时电价' : '分时时段与代理购电价' }}</h2></div><div class="price-data-actions"><span>{{ result?.tou.length ?? 0 }} 条分时 · {{ props.countryCode === 'VN' ? result?.retail.length ?? 0 : result?.tariff.length ?? 0 }} 条电价；{{ month ?? `${year ?? '未选'}年全年` }}</span></div></header>
      <div v-if="priceSources.length" class="price-sources" role="group" aria-label="电价来源">
        <div v-for="entry in priceSources" :key="entry.key" :data-source-kind="entry.kind">
          <strong>{{ entry.label }}来源</strong> <span v-if="!month">{{ entry.months.map(m=>Number(m.slice(-2))).join('、') }}月 · </span>{{ entry.text }}
          <TariffOriginal v-if="entry.original" :source="entry.original" :month="entry.months[0]!" :scope="props.queryScope" />
        </div>
      </div>
      <p v-if="result?.geoAmbiguousMonths.length" class="price-library-warning" role="status">所选地区包含不同实际电价区域，请选择市或区县：{{ result.geoAmbiguousMonths.join('、') }}</p>
      <p v-if="hasMixedAreas" class="price-library-notice" role="status">全年按各月实际电价区域展示；保存个人电价时请选择具体月份，避免把不同价区合为一份。</p>
      <p v-if="result?.ambiguous.length" class="price-library-warning" role="alert">找到多条相同条件的电价，请进一步筛选后再保存。</p>
      <p v-for="warning in sourceWarnings" :key="warning.month" class="price-library-warning" role="status">{{ warning.month }} 的分时时段生效依据存在差异，请核对适用日期。</p>
      <p v-if="yearWithoutPrices" class="price-library-notice" role="status" data-year-without-prices>{{ pricedYear === null ? '这个地区还没有电价。' : `这个地区 ${year} 年还没有电价。` }}
        <button v-if="pricedYear && pricedYear !== year" type="button" @click="pickYear(pricedYear)">查看 {{ pricedYear }} 年</button></p>
      <div v-else-if="props.countryCode !== 'VN'" class="price-matrix-scroll" role="region" tabindex="0" aria-label="代理购电价矩阵">
        <table class="price-matrix price-tariff-table"><caption>代理购电价 · 12个月</caption>
          <thead><tr><th scope="col">月份</th><th scope="col">代理购电价</th><th v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" scope="col" :data-tier="tier">{{ tierLabels[tier] }}</th><th v-for="component in tariffComponents" :key="component.code" scope="col">{{ component.label }}</th><th scope="col">容量价</th><th scope="col">需量价</th></tr></thead>
          <tbody><template v-for="number in monthNumbers" :key="number">
            <tr v-for="(row, index) in monthRows(number)" :key="row.value.releaseId"><th scope="row">{{ index === 0 ? `${number}月` : '' }}</th><td data-price-column="agency">{{ priceText(readAgencyPrice(row.value.data)) }}</td><td v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :data-tier="tier">{{ priceRate(row.value.data, tier) }}</td><td v-for="component in tariffComponents" :key="component.code">{{ priceComponent(row.value.data, component.code) }}</td><td>{{ priceText(row.value.data.capacityPriceCnyPerKvaMonth) }}</td><td>{{ priceText(row.value.data.demandPriceCnyPerKwMonth) }}</td></tr>
            <tr v-if="!monthRows(number).length"><th scope="row">{{ number }}月</th><td data-price-column="agency">-</td><td v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :data-tier="tier">-</td><td v-for="component in tariffComponents" :key="component.code">-</td><td>-</td><td>-</td></tr>
          </template></tbody>
        </table>
      </div>
      <div v-else class="price-matrix-scroll" role="region" tabindex="0" aria-label="零售分时电价矩阵"><table class="price-matrix price-tariff-table"><caption>生产用电零售分时电价 · 12个月</caption><thead><tr><th scope="col">月份</th><th scope="col">电压等级</th><th v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" scope="col" :data-tier="tier">{{ tierLabels[tier] }}</th><th scope="col">单位</th></tr></thead><tbody><template v-for="number in monthNumbers" :key="number"><tr v-for="(row, index) in retailMonthRows(number)" :key="row.value.releaseId"><th scope="row">{{ index === 0 ? `${number}月` : '' }}</th><td>{{ priceText(row.value.data.voltageBandLabel) }}</td><td v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :data-tier="tier">{{ priceRate(row.value.data, tier) }}</td><td>{{ priceText(row.value.data.energyUnit) }}</td></tr><tr v-if="!retailMonthRows(number).length"><th scope="row">{{ number }}月</th><td>-</td><td v-for="tier in ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY']" :key="tier" :data-tier="tier">-</td><td>-</td></tr></template></tbody></table></div>
      <div class="price-matrix-scroll" role="region" tabindex="0" aria-label="分时时段矩阵">
        <p v-if="!result?.tou.length" role="status">所选条件暂无分时时段。</p>
        <table v-for="matrix in dayMatrices" :key="matrix.dayType" class="price-matrix">
          <caption>分时时段 · {{ dayLabels[matrix.dayType] ?? matrix.dayType }} · 12个月 × {{ matrix.columns.length }}时段</caption>
          <colgroup span="1"></colgroup><colgroup v-for="hour in hours" :key="hour" :span="matrix.columns.some((column) => column.hour === hour && column.split) ? 2 : 1"></colgroup>
          <thead><tr><th scope="col" :rowspan="matrix.columns.some((column) => column.split) ? 2 : 1">月份</th><th v-for="hour in hours" :key="hour" :scope="matrix.columns.some((column) => column.hour === hour && column.split) ? 'colgroup' : 'col'" class="price-hour-heading" :colspan="matrix.columns.some((column) => column.hour === hour && column.split) ? 2 : 1" :rowspan="matrix.columns.some((column) => column.hour === hour && column.split) ? 1 : matrix.columns.some((column) => column.split) ? 2 : 1">{{ hour }}</th></tr>
            <tr v-if="matrix.columns.some((column) => column.split)"><th v-for="column in matrix.columns.filter((item) => item.split)" :key="`${column.hour}-${column.minute}`" scope="col" class="price-minute-heading">{{ String(column.minute).padStart(2, '0') }}</th></tr></thead>
          <tbody><tr v-for="number in monthNumbers" :key="number"><th scope="row">{{ number }}月</th><td v-for="column in matrix.columns" :key="`${column.hour}-${column.minute}`"><span v-for="(part, index) in monthSlotParts(number, matrix.dayType, column)" :key="index" class="price-tier" :data-tier="part.tierCode" :title="slotTimeLabel(part, column)">{{ tierLabels[part.tierCode] ?? part.tierCode }}</span><span v-if="!monthSlotParts(number, matrix.dayType, column).length">—</span></td></tr></tbody>
        </table>
      </div>
      <section v-if="specialDayNotes.length" class="price-special-day-info" aria-label="周末节假日时段说明"><h3>特殊日期分时时段</h3><p v-for="(note, index) in specialDayNotes" :key="`${note.month}-${note.dayTypeCode}-${index}`">{{ Number(note.month.slice(5)) }}月 · {{ dayLabels[note.dayTypeCode] ?? note.dayTypeCode }} · {{ timeLabel(note.part.startMinute) }}–{{ timeLabel(note.part.endMinute) }} {{ tierLabels[note.part.tierCode] ?? note.part.tierCode }}</p></section>
      <section class="price-library-filter" aria-label="居民电价查询"><h2>居民电价</h2>
        <ResidentialTariffPanel v-if="residentPrices.current" :record="residentPrices.current" :month="residentMonth" />
        <p v-else role="status">{{ residentReading ? '正在读取居民电价…' : '所选地区暂无居民电价。' }}</p>
        <details v-if="residentPrices.others.length" data-residential-others><summary>这个地区还有 {{ residentPrices.others.length }} 处的居民电价不同，展开查看</summary>
          <ResidentialTariffPanel v-for="record in residentPrices.others" :key="record.release.releaseId" :record="record" :month="residentMonth" />
        </details>
      </section>
      <footer class="price-data-footer"><button type="button" data-action="copy-personal" data-desktop-only="我的电价库" class="save-as-action" aria-label="点击另存为我的电价库" :disabled="!copyAvailable && !webEdition" :title="!props.personalPort ? '暂不可保存' : result?.ambiguous.length ? '请先缩小筛选条件' : '点击另存为我的电价库'" @click="copyCurrent">另存为..</button></footer>
    </section>
    </template>
  </div>
</template>
<style scoped>
.price-sources{font-size:.92em;line-height:1.65;color:#425b74;overflow-wrap:anywhere}
.price-sources strong{margin-right:.6em;color:#234460}
.save-as-action{white-space:nowrap}
.price-navigation{display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap}.price-navigation .price-library-tabs{margin-top:0}</style>
