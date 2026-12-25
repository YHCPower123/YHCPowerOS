<script setup lang="ts">
import { readAgencyPrice } from "../../application/billAgencyPrice";
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { resolveGeo, resolveTou, resolveProxyTariff, resolveRetailTouTariff, resolveScopedCatalog,resolveScopedGeo, inBusinessMonth } from "../../application/catalogResolver";
import {CatalogQueryWorkflow,navigationHierarchy,type CatalogQueryPort,type CatalogQuery,type GeoNavigationView,type GeoNavigationRegion,type ScopedCatalogCollection} from '../../application/catalogQueryWorkflow';
import { catalogRegionCountries } from "../../application/catalogRegionCountries";
import type { CatalogResolution, CatalogRecord, CatalogContentScope, VerifiedLocalCatalog, GeoSelectionCatalog,RetailSelectionCatalog } from "../../application/catalogTypes";
import type { DraftContentV3, DraftContentV4 } from "../../application/workingDraft";
import type { PersonalPriceCopy } from "../../application/personalPriceLibrary";
import {residentialBrowseRecords,resolveResidentialTariff,resolveScopedResidentialTariff,residentialVoltage,type ResidentialOverrides} from "../../application/residentialTariff";
import ResidentialTariffPanel from "../billing/ResidentialTariffPanel.vue";
import TariffScopeFields from "./TariffScopeFields.vue";
import TouSchedulePanel from "../billing/TouSchedulePanel.vue";

const props = defineProps<{
  open: boolean;
  availableScopes?: CatalogContentScope[];
  selectedScope?: CatalogContentScope | null;
  queryPort?: CatalogQueryPort | null;
  availableCountries?: ReadonlyArray<{code: string; label: string}>;
  projectName: string;
  catalog: VerifiedLocalCatalog | null;
  geoCatalog?: GeoSelectionCatalog | null;
  geoNavigation?: GeoNavigationView | null;
  retailCatalog?:RetailSelectionCatalog|null;
  catalogStatus: string;
  draftBusy: boolean;
  catalogSelecting?: boolean;
  draftMessage: string;
  selections: Pick<DraftContentV3, "geoSelection" | "touSelection" | "tariffSelection">
    & Partial<Pick<DraftContentV4, "countryCode" | "retailSelection" | "residentialOverrides">>;
  personalCopies?: PersonalPriceCopy[];
  scopeLabel?: string;
}>();
const emit = defineEmits<{
  close: [];
  "select-scope": [key: string];
  "update:projectName": [value: string];
  "edit-country": [countryCode: string];
  "select-geo": [resolution: CatalogResolution, countryCode: string];
  "select-tou": [resolution: CatalogResolution];
  "select-tariff": [resolution: CatalogResolution];
  "select-retail": [resolution: CatalogResolution];
  "edit-residential-overrides": [value: ResidentialOverrides];
  "select-personal": [selection: { kind: "tou" | "tariff"; copyId: string; releaseId: string; month: string }];
  save: [];
}>();

const dialog = ref<HTMLElement | null>(null);
const provinceId = ref("");
const countryCode = ref("CN");
const cityId = ref("");
const countyId = ref("");
const month = ref(new Date().toISOString().slice(0, 7));
const tariffFields = ref({ voltageLevel: "", userCategory: "", userType: "", billingMode: "", taxIncluded: "" });
const geoError = ref("");
const touError = ref("");
const tariffError = ref("");
const retailBand = ref("");
const residentialTimeOfUse = ref(false);
const residentialKv = ref("");
const residentialError = ref("");
const residentialCategory = "居民生活用电";
const isResidential = computed(() => tariffFields.value.userCategory === residentialCategory);
const geoNeedsConfirmation = ref(false);
const pendingGeo = ref<{ releaseId: string; regionId: string; month: string } | null>(null);
const pendingTou = ref<{ releaseId: string; month: string } | null>(null);
const touConfirmedMonth = ref<string | null>(null);
const personalTouKey = ref("");
const personalTariffKey = ref("");
const geoInput=computed(()=>props.catalog??props.geoCatalog??null);
const readNavigation=ref<GeoNavigationView|null>(null);
function currentNavigation(view:GeoNavigationView|null|undefined):GeoNavigationView|null {
 const scope=props.selectedScope;
 return view&&scope&&view.month===month.value&&view.response.countryCode===countryCode.value
  &&scope.countryCode===countryCode.value&&view.sourceScope.countryCode===scope.countryCode
  &&view.sourceScope.scopeType===scope.scopeType&&view.sourceScope.ownerOemId===scope.ownerOemId
  &&JSON.stringify([...view.sourceScope.featureCodes].sort())===JSON.stringify([...scope.featureCodes].sort())?view:null;
}
const navigation=computed(()=>currentNavigation(readNavigation.value)??currentNavigation(props.geoNavigation));
function administrativeRows():GeoNavigationRegion[]{
  const records=geoInput.value?.['geo-grid'].records;
  if(!records)return navigation.value?.response.countryCode===countryCode.value?[...navigation.value.response.regions]:[];
  return records.filter(item=>item.release.categoryCode==='ADMIN_REGION'&&item.release.status==='PUBLISHED'&&item.data.active===true
    && ['PROVINCE','CITY','DISTRICT','COUNTY'].includes(item.data.level)
    && (item.release.businessMonth==null||item.release.businessMonth<=month.value)
    && (item.release.businessEndMonth==null||month.value<item.release.businessEndMonth)
    && (item.release.stoppedFromMonth==null||month.value<item.release.stoppedFromMonth))
    .map(item=>({regionObjectId:item.release.objectId,regionReleaseId:item.release.releaseId,regionCode:String(item.data.regionCode),displayName:String(item.data.displayName),level:item.data.level,
      parentRegionObjectId:records.find(parent=>parent.release.releaseId===item.data.parentRegionReleaseId)?.release.objectId??null}));
}
const geoBusy=ref(false);
const geoNavigationReady=computed(()=>Boolean((geoInput.value||navigation.value?.response.countryCode===countryCode.value)
 &&(props.catalogStatus==='READY'||props.queryPort&&props.selectedScope?.countryCode===countryCode.value)));

watch(() => props.open, async (open) => {
  if (!open) return;
  provinceId.value = ""; cityId.value = ""; countyId.value = "";
  countryCode.value = props.selections.countryCode ?? "CN";
  pendingGeo.value = null; pendingTou.value = null;
  personalTouKey.value = ""; personalTariffKey.value = "";
  tariffFields.value = { voltageLevel: "", userCategory: "", userType: "", billingMode: "", taxIncluded: "" };
  if (props.selections.geoSelection?.selectionContext?.month) month.value = props.selections.geoSelection.selectionContext.month;
  const data = props.selections.tariffSelection?.data;
  if (data) {
    month.value = typeof data.billingPeriod === "string" ? data.billingPeriod : month.value;
    tariffFields.value = {
      voltageLevel: typeof data.voltageLevel === "string" ? data.voltageLevel : "",
      userCategory: typeof data.userCategory === "string" ? data.userCategory : "",
      userType: typeof data.userType === "string" ? data.userType : "",
      billingMode: typeof data.billingMode === "string" ? data.billingMode : "",
      taxIncluded: typeof data.taxIncluded === "boolean" ? String(data.taxIncluded) : "",
    };
  }
  const retail = props.selections.retailSelection;
  residentialTimeOfUse.value = false; residentialKv.value = ""; residentialError.value = ""; retailBand.value = "";
  if (retail?.residential) {
    tariffFields.value.userCategory = residentialCategory;
    month.value = retail.selectionContext!.month;
    residentialTimeOfUse.value = retail.residential.timeOfUse ?? !retail.residential.record.data.seasons.some((s:any)=>s.tiers.some((t:any)=>t.allDayPrice.status!=='NOT_APPLICABLE'));
    residentialKv.value = retail.residential.voltageKv;
  } else if (retail?.schemaVersion === "1.0.0") {
    tariffFields.value.userCategory = "生产用电";
    month.value = String(retail.data.billingPeriod);
    retailBand.value = String(retail.data.voltageBand);
  }
  const selectedRegion = props.selections.geoSelection?.selectionContext?.selectedRegionObjectId ?? props.selections.geoSelection?.data.regionObjectId;
  if (typeof selectedRegion === "string") {
    const rows=administrativeRows(),region=rows.find(item=>item.regionObjectId===selectedRegion);
    if (region?.level === "PROVINCE") provinceId.value = selectedRegion;
    else if (region?.level === "CITY") cityId.value = selectedRegion;
    else if ((region?.level === "COUNTY" || region?.level === "DISTRICT")) countyId.value = selectedRegion;
    let ancestor = region;
    const seen = new Set<string>();
    while (ancestor?.parentRegionObjectId && !seen.has(ancestor.regionObjectId)) {
      seen.add(ancestor.regionObjectId);
      ancestor = rows.find(item=>item.regionObjectId===ancestor?.parentRegionObjectId);
      if (ancestor?.level === "PROVINCE") provinceId.value = ancestor.regionObjectId;
      if (ancestor?.level === "CITY") cityId.value = ancestor.regionObjectId;
    }
  }
  const context=props.selections.geoSelection?.selectionContext;
  geoNeedsConfirmation.value = Boolean(props.selections.geoSelection) && !provinceId.value
    && !(context?.countryCode===countryCode.value&&context.month===month.value);
  // TOU V3 does not persist the month of the user's selection; tariff month is not evidence for it.
  touConfirmedMonth.value = props.selections.touSelection?.source === "PERSONAL" ? props.selections.touSelection.month : props.selections.touSelection?.selectionContext?.month ?? null;
  await nextTick();
  dialog.value?.querySelector<HTMLInputElement>('input[aria-label="项目名称"]')?.focus();
}, { immediate: true });

watch(() => props.selections.geoSelection, (selection) => {
  const pending = pendingGeo.value;
  if (pending && selection?.releaseId === pending.releaseId
    && selectedRegion() === pending.regionId && month.value === pending.month) {
    geoNeedsConfirmation.value = false;
    pendingGeo.value = null;
  }
});
watch(() => props.selections.touSelection, (selection) => {
  if (selection?.source === "PERSONAL") touConfirmedMonth.value = selection.month;
  const pending = pendingTou.value;
  if (pending && selection?.releaseId === pending.releaseId && month.value === pending.month) {
    touConfirmedMonth.value = pending.month;
    pendingTou.value = null;
  }
});

const regionRecords = computed(administrativeRows);
const countryRegions = computed(() => geoInput.value?catalogRegionCountries(geoInput.value['geo-grid'].records,month.value):navigationHierarchy(navigation.value));
const selectableCountries = computed(() => props.availableCountries ?? countryRegions.value.countries);
const provinces = computed(() => regionRecords.value.filter((item) => item.level === "PROVINCE"
  && (geoInput.value?.["geo-grid"].contractVersion !== "3.0.0"
    || countryRegions.value.regionsByCountry[countryCode.value]?.some(region => region.id === item.regionObjectId))));
function regionById(id: string): GeoNavigationRegion | undefined { return regionRecords.value.find((item) => item.regionObjectId === id); }
const cities = computed(() => regionRecords.value.filter(item => item.level === "CITY"
  && countryRegions.value.childrenByParent[provinceId.value]?.some(child=>child.id===item.regionObjectId)));
const counties = computed(() => regionRecords.value.filter(item => ["COUNTY","DISTRICT"].includes(item.level)
  && countryRegions.value.childrenByParent[cityId.value||provinceId.value]?.some(child=>child.id===item.regionObjectId)));
const priceAreaId = computed(() => {
  if (geoNeedsConfirmation.value || pendingGeo.value) return "";
  const id = props.selections.geoSelection?.data.priceAreaObjectId;
  return typeof id === "string" ? id : "";
});
const priceAreaName = computed(() => geoNeedsConfirmation.value || pendingGeo.value ? "请确认当前地区" : geoInput.value?.["geo-grid"].records.find((item) =>
  item.release.categoryCode === "PRICE_AREA" && item.release.objectId === priceAreaId.value)?.data.displayName ?? "未选择实际电价区域");
const retailInput=computed(()=>props.catalog??props.retailCatalog??null);
const retailReady=computed(()=>props.catalogStatus==='READY'&&retailInput.value!==null);
const optionsCollection=ref<ScopedCatalogCollection|null>(null);
const scopedOptionRows=computed(()=>optionsCollection.value?.response.items.filter(item=>item.status==='RESOLVED').flatMap(item=>item.record?[item.record]:[])??[]);
const tariffRows = computed(() => [...(props.catalog?.["proxy-tariffs"].records.filter((item) =>
  item.release.status === "PUBLISHED" && item.release.schemaVersion === "3.0.0"
  && item.data.priceAreaObjectId === priceAreaId.value && item.data.billingPeriod === month.value
  && inBusinessMonth(item, month.value) && (item.release.stoppedFromMonth == null || month.value < item.release.stoppedFromMonth)
  && (!props.catalog?.contentScope || (item.release.scopeType === props.catalog.contentScope.scopeType
    && (item.release.ownerOemId ?? null) === props.catalog.contentScope.ownerOemId))) ?? []),
    ...scopedOptionRows.value.filter(item=>item.release.categoryCode==='PROXY_TARIFF')]);
const retailRows = computed(() => [...(retailInput.value?.["retail-tou-tariffs"]?.records.filter((item) =>
  item.release.status === "PUBLISHED" && item.release.schemaVersion === "1.0.0" && item.data.countryCode === countryCode.value
  && item.data.priceAreaObjectId === priceAreaId.value && item.data.billingPeriod === month.value
  && inBusinessMonth(item,month.value)&&(item.release.stoppedFromMonth==null||month.value<item.release.stoppedFromMonth)
  &&(!retailInput.value?.contentScope||(item.release.scopeType===retailInput.value.contentScope.scopeType&&(item.release.ownerOemId??null)===retailInput.value.contentScope.ownerOemId))) ?? []),
    ...scopedOptionRows.value.filter(item=>item.release.categoryCode==='RETAIL_TOU_TARIFF')]);
const residentRecords = computed(() => retailInput.value ? residentialBrowseRecords({countryCode:countryCode.value,priceAreaObjectId:priceAreaId.value,month:month.value},retailInput.value) : []);
function clearCandidates() {
  residentialTimeOfUse.value = false; residentialKv.value = ""; residentialError.value = "";
  retailBand.value = ""; personalTouKey.value = ""; personalTariffKey.value = "";
  tariffFields.value = { voltageLevel: "", userCategory: tariffFields.value.userCategory, userType: "", billingMode: "", taxIncluded: "" };
  tariffError.value = ""; touError.value = ""; pendingTou.value = null;
}
watch(() => props.catalog?.packageId, () => { if (props.open) clearCandidates(); });
function changeTariffField(field: keyof typeof tariffFields.value, value: string) {
  if (field === "userCategory" && value !== tariffFields.value.userCategory) clearCandidates();
  const index=tariffDimensionOrder.indexOf(field);
  if (tariffFields.value[field] !== value) for(const next of tariffDimensionOrder.slice(index+1)) tariffFields.value[next]="";
  tariffFields.value[field] = value; tariffError.value = "";
}
async function selectResidential() {
 if(!isResidential.value||!(retailReady.value||queryReady.value)||props.draftBusy||!priceAreaId.value)return;
 if(!residentialVoltage(residentialKv.value)){residentialError.value="居民电价仅适用于 0 ≤ 电压 < 1 kV，请填写实际电压。";return;}
 const region=selectedRegion()||props.selections.geoSelection?.selectionContext?.selectedRegionObjectId;
 const query={countryCode:countryCode.value,priceAreaObjectId:priceAreaId.value,...(region?{regionObjectId:region}:{}),month:month.value,timeOfUse:residentialTimeOfUse.value,voltageKv:residentialKv.value};
 let result:CatalogResolution|null=retailReady.value&&retailInput.value?resolveResidentialTariff(query,retailInput.value):null;
 if(!result||result.status==='MISSING'){
  const workflow=queryWorkflow.value,scope=props.selectedScope,ticket=queryEpoch;
  if(!workflow||!scope||scope.countryCode!==countryCode.value)return;
  try{
   const view=await workflow.query(scope,{catalogType:'retail-tou-tariffs',priceAreaObjectId:query.priceAreaObjectId,month:query.month,
     dimensions:{voltageKv:query.voltageKv,timeOfUse:query.timeOfUse,...(region?{regionObjectId:region}:{})}});
   if(ticket!==queryEpoch||!props.open)return;
   result=resolveScopedResidentialTariff(query,view);
  }catch(error){if(ticket===queryEpoch&&props.open&&!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))residentialError.value='居民电价读取失败，请稍后重试。';return;}
 }
 if(result.status!=="RESOLVED"){residentialError.value=feedback(result,"居民电价");return;}
 residentialError.value="";emit("select-retail",result);
}
const retailBands = computed(() => [...new Map(retailRows.value.map(item => [String(item.data.voltageBand),
  String(item.data.voltageBandLabel)])).entries()]);
const selectedRetailRates = computed(() => {
  const rates = props.selections.retailSelection?.data.rates;
  return Array.isArray(rates) ? rates.filter((rate): rate is Record<string, unknown> => typeof rate === "object" && rate !== null) : [];
});
const tariffDimensionOrder = ["userCategory", "voltageLevel", "userType", "billingMode", "taxIncluded"] as const;
function values(key: typeof tariffDimensionOrder[number]): string[] {
  const before=tariffDimensionOrder.slice(0,tariffDimensionOrder.indexOf(key));
  return [...new Set(tariffRows.value.filter(row=>before.every(field=>!tariffFields.value[field] || row.data[field]===tariffFields.value[field])).map((row) => row.data[key])
    .filter((value): value is string => typeof value === "string" && value !== ""))].sort();
}
const tariffOptions = computed(() => ({ voltageLevel: values("voltageLevel"), userCategory: [...new Set([...(countryCode.value === "CN" ? ["居民生活用电", "工商业用电", "大工业用电"] : ["居民生活用电", "生产用电"]), ...values("userCategory")])],
  userType: values("userType"), billingMode: values("billingMode") }));
const catalogReady = computed(() => props.catalogStatus === "READY" && props.catalog !== null);
const queryReady = computed(()=>Boolean(props.queryPort&&props.selectedScope?.countryCode===countryCode.value));
const choiceReady = computed(()=>catalogReady.value||queryReady.value);
const queryWorkflow=computed(()=>props.queryPort?new CatalogQueryWorkflow(props.queryPort):null);
// Candidate metadata has its own pending read; changing a selected dimension must
// not invalidate the still-current month/area option request.
const optionsWorkflow=computed(()=>props.queryPort?new CatalogQueryWorkflow(props.queryPort):null);
let optionsEpoch=0;
watch(()=>[props.open,props.catalog,props.retailCatalog,props.queryPort,JSON.stringify(props.selectedScope),countryCode.value,month.value,priceAreaId.value],async()=>{
 const ticket=++optionsEpoch;optionsWorkflow.value?.reset();optionsCollection.value=null;
 const workflow=optionsWorkflow.value,scope=props.selectedScope,area=priceAreaId.value;
 if(!props.open||!workflow||!props.queryPort?.readCollection||!scope||scope.countryCode!==countryCode.value||!area)return;
 const installed=countryCode.value==='VN'?retailInput.value?.['retail-tou-tariffs']?.records:props.catalog?.['proxy-tariffs'].records;
 if(installed?.some(r=>r.data.priceAreaObjectId===area&&r.data.billingPeriod===month.value&&inBusinessMonth(r,month.value)))return;
 if(!['CN','VN'].includes(countryCode.value))return;
 try{
   const view=await workflow.collection(scope,{catalogType:countryCode.value==='VN'?'retail-tou-tariffs':'proxy-tariffs',priceAreaObjectId:area,month:month.value,dimensions:{}});
   if(ticket===optionsEpoch&&props.open)optionsCollection.value=view;
 }catch(error){if(ticket===optionsEpoch&&props.open&&!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))tariffError.value='电价选项读取失败，请稍后重试。';}
},{immediate:true,flush:'post'});
let queryEpoch=0;
watch(()=>[props.open,props.catalog,props.geoCatalog,props.geoNavigation,props.queryPort,JSON.stringify(props.selectedScope),countryCode.value,provinceId.value,cityId.value,countyId.value,
  month.value,priceAreaId.value,JSON.stringify(tariffFields.value),retailBand.value,residentialKv.value,residentialTimeOfUse.value],()=>{queryEpoch++;queryWorkflow.value?.reset();},{flush:'sync'});
let navigationEpoch=0;
watch(()=>[props.open,geoInput.value,props.geoNavigation,props.queryPort,JSON.stringify(props.selectedScope),countryCode.value,month.value],async()=>{
 const ticket=++navigationEpoch;readNavigation.value=null;
 const workflow=queryWorkflow.value,scope=props.selectedScope;
 if(!props.open||geoInput.value||currentNavigation(props.geoNavigation)||!props.queryPort?.readNavigation||!workflow||!scope||scope.countryCode!==countryCode.value)return;
 try{
  const view=await workflow.navigation(scope,month.value);
  if(ticket===navigationEpoch&&props.open&&currentNavigation(view))readNavigation.value=view;
 }catch(error){if(ticket===navigationEpoch&&props.open&&!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))geoError.value='地区读取失败，请稍后重试。';}
},{immediate:true});
onUnmounted(()=>{queryEpoch++;navigationEpoch++;optionsEpoch++;queryWorkflow.value?.reset();optionsWorkflow.value?.reset();});
async function missingChoice(local:CatalogResolution|null,query:CatalogQuery):Promise<CatalogResolution> {
  // STOPPED and ambiguity are business results, not cache misses to replace.
  if(local&&local.status!=='MISSING')return local;
  const workflow=queryWorkflow.value,scope=props.selectedScope,ticket=queryEpoch;
  if(!workflow||!scope||scope.countryCode!==countryCode.value)return local??{status:'MISSING',reason:'CATALOG_NO_CURRENT_FORMAL_VALUE'};
  let view;
  try{view=await workflow.query(scope,query);}
  catch(error){if(ticket!==queryEpoch||!props.open)throw Error('CATALOG_QUERY_STALE_RESPONSE');throw error;}
  if(ticket!==queryEpoch||!props.open)throw Error('CATALOG_QUERY_STALE_RESPONSE');
  return resolveScopedCatalog(view);
}
const personalChoices = computed(() => (props.personalCopies ?? []).filter((copy) =>
  !props.selections.geoSelection || copy.priceAreaObjectId === props.selections.geoSelection.data.priceAreaObjectId
).flatMap((copy) => copy.records.map((record, index) => ({
  key: `${copy.copyId}:${index}`, copyId: copy.copyId, releaseId: String(record.sourceRelease.releaseId ?? ""),
  month: record.month, category: record.catalogType,
  label: `${copy.displayName} · 实际区域 ${String(props.catalog?.["geo-grid"].records.find((item) => item.release.categoryCode === "PRICE_AREA" && item.release.objectId === copy.priceAreaObjectId)?.data.displayName ?? "名称待读取")} · ${record.month} · ${record.catalogType === "tou-plans" ? "分时" : "代理购电价"} · ${String(record.data.voltageLevel ?? record.data.userCategory ?? "")}`,
}))).filter((item) => item.month === month.value && item.releaseId));
const personalTouChoices = computed(() => personalChoices.value.filter((item) => item.category === "tou-plans"));
const personalTariffChoices = computed(() => personalChoices.value.filter((item) => item.category === "proxy-tariffs"));
watch(month, () => { personalTouKey.value = ""; personalTariffKey.value = ""; });
function selectPersonal(kind: "tou" | "tariff") {
  if (isResidential.value) return;
  const key = kind === "tou" ? personalTouKey.value : personalTariffKey.value;
  const choice = (kind === "tou" ? personalTouChoices.value : personalTariffChoices.value).find((item) => item.key === key);
  if (!choice || props.draftBusy) return;
  emit("select-personal", { kind, copyId: choice.copyId, releaseId: choice.releaseId, month: choice.month });
}

function requireGeoConfirmation() { clearCandidates(); geoNeedsConfirmation.value = true; pendingGeo.value = null; geoError.value = ""; }
function changeCountry(value: string) {
  if (!selectableCountries.value.some(country => country.code === value)) return;
  if (countryCode.value === value) return;
  countryCode.value = value; provinceId.value = ""; cityId.value = ""; countyId.value = "";
  emit("edit-country", value);
  retailBand.value = ""; tariffFields.value = { voltageLevel: "", userCategory: "", userType: "", billingMode: "", taxIncluded: "" };
  pendingTou.value = null; touConfirmedMonth.value = null; requireGeoConfirmation();
}
function changeProvince(value: string) { provinceId.value = value; cityId.value = ""; countyId.value = ""; requireGeoConfirmation(); }
function changeCity(value: string) { cityId.value = value; countyId.value = ""; requireGeoConfirmation(); }
function changeCounty(value: string) { countyId.value = value; requireGeoConfirmation(); }
function changeMonth(value: string) { if (month.value !== value) { month.value = value; requireGeoConfirmation(); } }
function selectedRegion(): string { return countyId.value || cityId.value || provinceId.value; }
function exact(value: unknown): string {
  if (value === null || value === undefined) return "未提供";
  if (value === "") return "原资料留空";
  return String(value);
}
function feedback(result: CatalogResolution, label: string): string {
  if(result.status !== 'RESOLVED') {
    const reasons:Record<string,string>={RESIDENTIAL_TOU_NOT_AVAILABLE:'所选地区没有居民峰谷电价，请按不分时电价选用。',RESIDENTIAL_BASELINE_NOT_AVAILABLE:'所选地区没有不分时的居民电价。',RESIDENTIAL_REGION_REQUIRED:'暂时无法确定适用的居民电价，请核对市和区县。',RESIDENTIAL_APPLICABILITY_UNRESOLVED:'所选地区有多种居民电价，暂时无法确定适用哪一种。',RESIDENTIAL_DATE_REQUIRED:'居民电价按具体日期执行，只选月份还不能确定。',RESIDENTIAL_SEASON_REQUIRED:'还不能确定居民电价适用的季节。',RESIDENTIAL_SEASON_NOT_COVERED:'所选月份暂无居民电价。'};
    if(reasons[result.reason])return reasons[result.reason]!;
  }
  if (result.status === "MISSING") return `${label}暂无符合所选地区与月份的数据，请调整条件。`;
  if (result.status === "STOPPED") return `${label}已停用，请重新选择。`;
  if (result.status === "AMBIGUOUS") return `${label}有多条符合条件的数据，请核对筛选条件。`;
  return `${label}暂不可用，请稍后重试。`;
}
async function confirmGeo() {
  if (!geoNavigationReady.value || props.draftBusy || geoBusy.value) return;
  if (!provinceId.value) { geoError.value = "请选择省，再确认实际电价区域。"; return; }
  if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month.value)){geoError.value="请选择有效年月或国家。";return;}
  const region = regionById(selectedRegion());
  const purpose=countryCode.value==='VN'?'tou-plans':'proxy-tariffs';
  let result:CatalogResolution|null=catalogReady.value&&props.catalog?resolveGeo({catalogType:purpose,countryCode:countryCode.value,regionObjectId:selectedRegion(),
    ...(region?{regionReleaseId:region.regionReleaseId}:{}),month:month.value},props.catalog):null;
  if(!result||result.status==='MISSING'){
    const workflow=queryWorkflow.value,scope=props.selectedScope,ticket=queryEpoch;
    if(!workflow||!scope||scope.countryCode!==countryCode.value)return;
    const query={priceAreaObjectId:'',month:month.value,dimensions:{provinceObjectId:provinceId.value,
      ...(cityId.value?{cityObjectId:cityId.value}:{}),...(countyId.value?{countyObjectId:countyId.value}:{}),catalogType:purpose}};
    geoBusy.value=true;
    try{
      const entry=await workflow.geo(scope,query);if(ticket!==queryEpoch||!props.open)return;
      result=resolveScopedGeo(entry,query);
    }catch(error){if(ticket===queryEpoch&&props.open&&!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))geoError.value='地区读取失败，请稍后重试。';return;}
    finally{geoBusy.value=false;}
  }
  if (result.status !== "RESOLVED") { geoError.value = feedback(result, "实际电价区域"); return; }
  geoNeedsConfirmation.value = true;
  pendingGeo.value = { releaseId: result.value.releaseId, regionId: selectedRegion(), month: month.value };
  geoError.value = "";
  emit("select-geo", result, countryCode.value);
}
async function selectTou() {
  if (isResidential.value) return;
  if (!choiceReady.value || props.draftBusy) return;
  if (!priceAreaId.value) { touError.value = "请先确认实际电价区域。"; return; }
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)){touError.value="请选择有效年月或国家。";return;}
  let result:CatalogResolution;
  try{result=await missingChoice(catalogReady.value&&props.catalog?resolveTou({countryCode: countryCode.value, priceAreaObjectId: priceAreaId.value, month: month.value}, props.catalog):null,
    {catalogType:'tou-plans',priceAreaObjectId:priceAreaId.value,month:month.value,dimensions:{}});}
  catch(error){if(!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))touError.value='分时时段读取失败，请稍后重试。';return;}
  if (result.status !== "RESOLVED") { touError.value = feedback(result, "分时时段"); return; }
  pendingTou.value = { releaseId: result.value.releaseId, month: month.value };
  touError.value = "";
  emit("select-tou", result);
}
async function selectTariff() {
  if (isResidential.value) return;
  if (!choiceReady.value || props.draftBusy) return;
  if (countryCode.value !== "CN") { tariffError.value = "当前国家没有代理购电价选项。"; return; }
  if (!priceAreaId.value) { tariffError.value = "请先确认实际电价区域。"; return; }
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)){tariffError.value="请选择有效年月或国家。";return;}
  const dimensions={
    ...(tariffFields.value.userCategory ? { userCategory: tariffFields.value.userCategory } : {}),
    ...(tariffFields.value.userType ? { userType: tariffFields.value.userType } : {}),
    ...(tariffFields.value.voltageLevel ? { voltageLevel: tariffFields.value.voltageLevel } : {}),
    ...(tariffFields.value.billingMode ? { billingMode: tariffFields.value.billingMode } : {}),
    ...(tariffFields.value.taxIncluded ? { taxIncluded: tariffFields.value.taxIncluded === "true" } : {}) };
  let result:CatalogResolution;
  try{result=await missingChoice(catalogReady.value&&props.catalog?resolveProxyTariff({countryCode:countryCode.value,priceAreaObjectId:priceAreaId.value,month:month.value,...dimensions},props.catalog):null,
    {catalogType:'proxy-tariffs',priceAreaObjectId:priceAreaId.value,month:month.value,dimensions});}
  catch(error){if(!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))tariffError.value='代理购电价读取失败，请稍后重试。';return;}
  if (result.status !== "RESOLVED") { tariffError.value = feedback(result, "代理购电价"); return; }
  tariffError.value = "";
  emit("select-tariff", result);
}
async function selectRetail() {
  if (isResidential.value) return;
  if (!choiceReady.value || props.draftBusy || countryCode.value !== "VN") return;
  if (!priceAreaId.value) { tariffError.value = "请先确认实际电价区域。"; return; }
  if (!retailBand.value) { tariffError.value = "请选择电压等级。"; return; }
  let result:CatalogResolution;
  try{result=await missingChoice(retailReady.value&&retailInput.value?resolveRetailTouTariff({countryCode:countryCode.value,priceAreaObjectId:priceAreaId.value,
    month:month.value,usePurpose:'PRODUCTION',voltageBand:retailBand.value},retailInput.value):null,
    {catalogType:'retail-tou-tariffs',priceAreaObjectId:priceAreaId.value,month:month.value,dimensions:{usePurpose:'PRODUCTION',voltageBand:retailBand.value}});}
  catch(error){if(!String(error).includes('CATALOG_QUERY_STALE_RESPONSE'))tariffError.value='零售分时电价读取失败，请稍后重试。';return;}
  if (result.status !== "RESOLVED") { tariffError.value = feedback(result, "零售分时电价"); return; }
  tariffError.value = "";
  emit("select-retail", result);
}
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape") { event.preventDefault(); emit("close"); return; }
  if (event.key !== "Tab" || !dialog.value) return;
  const elements = Array.from(dialog.value.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)'));
  const first = elements[0]; const last = elements.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
</script>

<template>
  <div v-if="props.open" class="dialog-backdrop" @click.self="emit('close')">
    <section ref="dialog" class="product-dialog project-info-dialog" role="dialog" aria-modal="true" aria-label="修改/编辑信息" @keydown="keydown">
      <header class="dialog-heading"><div><p class="section-kicker">{{ props.scopeLabel ?? '未放入项目的草稿' }}</p><h2>修改/编辑信息</h2></div><button type="button" class="icon-close" aria-label="关闭修改/编辑信息" @click="emit('close')">×</button></header>
      <form class="project-info-form" @submit.prevent="emit('save')">
        <div class="project-info-grid">
          <label class="wide">项目名称<input aria-label="项目名称" :value="props.projectName" :disabled="props.draftBusy" @input="emit('update:projectName', ($event.target as HTMLInputElement).value)" /></label>
          <label v-if="props.availableScopes?.length">数据来源<select data-catalog-scope :value="props.selectedScope ? JSON.stringify(props.selectedScope) : ''" @change="emit('select-scope', ($event.target as HTMLSelectElement).value)"><option value="" disabled>请选择已授权来源</option><option v-for="scope in props.availableScopes" :key="JSON.stringify(scope)" :value="JSON.stringify(scope)">{{ scope.scopeType === 'GLOBAL' ? '平台' : `组织 ${scope.ownerOemId}` }} · {{ scope.featureCodes.map(code => ({GEO_GRID: '地区', TOU_PERIOD: '分时规则', PROXY_TARIFF: '代理电价', RETAIL_TOU_TARIFF: '零售电价'}[code] ?? code)).join(' / ') }}</option></select></label>
          <label>国家/地区<select data-project-country :value="countryCode" :disabled="props.draftBusy" @change="changeCountry(($event.target as HTMLSelectElement).value)"><option v-for="country in selectableCountries" :key="country.code" :value="country.code">{{ country.label }}</option></select></label>
          <label>省<select data-admin-province :value="provinceId" :disabled="!geoNavigationReady" aria-describedby="geo-selection-error" @change="changeProvince(($event.target as HTMLSelectElement).value)"><option value="">请选择省</option><option v-for="item in provinces" :key="item.regionObjectId" :value="item.regionObjectId">{{ item.displayName }}</option></select></label>
          <label>市（可选）<select data-admin-city :value="cityId" :disabled="!geoNavigationReady || !provinceId" @change="changeCity(($event.target as HTMLSelectElement).value)"><option value="">暂不选择市</option><option v-for="item in cities" :key="item.regionObjectId" :value="item.regionObjectId">{{ item.displayName }}</option></select></label>
          <label>区 / 县（可选）<select data-admin-district :value="countyId" :disabled="!geoNavigationReady || !provinceId || !counties.length" @change="changeCounty(($event.target as HTMLSelectElement).value)"><option value="">暂不选择区 / 县</option><option v-for="item in counties" :key="item.regionObjectId" :value="item.regionObjectId">{{ item.displayName }}</option></select></label>
          <div class="catalog-choice-row wide"><span>实际电价区域：<strong>{{ priceAreaName }}</strong></span><button type="button" data-action="confirm-geo" :disabled="!geoNavigationReady || props.draftBusy || geoBusy" @click="confirmGeo">确认当前区域</button></div>
          <p v-if="geoError || !geoNavigationReady" id="geo-selection-error" class="wide" :class="geoError ? 'project-info-error' : 'project-info-help'" role="status">{{ geoError || '地区数据暂不可用，可保存现有资料。' }}</p>
        </div>
        <section class="project-simulation-entry" aria-labelledby="project-simulation-title"><div><h3 id="project-simulation-title">仿真模拟</h3><p>全年模拟暂不可用。</p></div><button type="button" disabled title="暂不可用">添加/管理模块</button></section>
        <section class="project-energy-entry" aria-labelledby="project-energy-entry-title"><div class="project-energy-heading"><div><h3 id="project-energy-entry-title">用能起点</h3><p>用能资料暂不可填写。</p></div><div class="project-energy-tabs" role="tablist" aria-label="用能输入方式"><button v-for="label in ['年用电量', '月用电量', '月电费']" :key="label" type="button" role="tab" aria-selected="false" disabled>{{ label }}</button></div></div>
          <div class="project-catalog-month"><label>模拟年月<input type="month" :value="month" :disabled="props.draftBusy" @input="changeMonth(($event.target as HTMLInputElement).value)" /></label></div>
          <p v-if="geoNeedsConfirmation" class="project-info-error" role="status">地区或月份已变化，请重新确认地区和电价。</p>
          <TariffScopeFields :model-value="tariffFields" :options="tariffOptions" :industrial-fields="!isResidential && countryCode === 'CN'" :category-disabled="props.draftBusy" :disabled="!choiceReady || props.draftBusy || !priceAreaId" @change="changeTariffField" />
          <fieldset v-if="isResidential" :disabled="!(retailReady || queryReady) || props.draftBusy || !priceAreaId"><legend>选用居民电价</legend><label><input v-model="residentialTimeOfUse" data-residential-tou type="checkbox" />这户已开通峰谷电价</label><label>实际电压（kV）<input v-model="residentialKv" data-residential-voltage inputmode="decimal" placeholder="小于 1 kV" /></label><button type="button" data-action="select-residential" :disabled="(!residentRecords.length && !queryReady) || !residentialKv" @click="selectResidential">选用居民电价</button><p v-if="!residentRecords.length && !queryReady">所选地区和月份暂无居民电价。</p></fieldset>
          <p v-if="isResidential && residentialError" role="alert">{{ residentialError }}</p>
          <p v-if="isResidential && props.selections.retailSelection?.residential" role="status">以下为项目已保存的居民电价。需要更换时，请重新选择。</p>
          <ResidentialTariffPanel v-if="isResidential && props.selections.retailSelection?.residential" :record="props.selections.retailSelection.residential.record" :month="props.selections.retailSelection.selectionContext?.month ?? ''" :overrides="props.selections.residentialOverrides" editable :disabled="props.draftBusy" @edit-overrides="emit('edit-residential-overrides',$event)" />
          <label v-if="!isResidential && countryCode === 'VN'" class="project-retail-band">生产用电电压等级<select v-model="retailBand" data-project-retail-band :disabled="!choiceReady || props.draftBusy || !priceAreaId"><option value="">请选择电压等级</option><option v-for="[code, label] in retailBands" :key="code" :value="code">{{ label }}</option></select></label>
          <div v-if="!isResidential" class="catalog-choice-actions"><button type="button" data-action="select-tou" :disabled="!choiceReady || props.draftBusy || !priceAreaId" @click="selectTou">选择平台分时时段</button><button v-if="!isResidential && countryCode === 'CN'" type="button" data-action="select-tariff" :disabled="!choiceReady || props.draftBusy || !priceAreaId" @click="selectTariff">选择平台代理购电价</button><button v-if="!isResidential && countryCode === 'VN'" type="button" data-action="select-retail" :disabled="!choiceReady || props.draftBusy || !priceAreaId || !retailBand" @click="selectRetail">选择平台零售分时电价</button></div>
          <div v-if="!isResidential && countryCode === 'CN'" class="personal-choice-row"><label>我的分时时段<select data-personal-tou v-model="personalTouKey" :disabled="props.draftBusy"><option value="">选择 {{ month }} 的个人记录</option><option v-for="choice in personalTouChoices" :key="choice.key" :value="choice.key">{{ choice.label }}</option></select></label><button type="button" data-action="select-personal-tou" :disabled="props.draftBusy || !personalTouKey" @click="selectPersonal('tou')">选用我的分时时段</button></div>
          <div v-if="!isResidential && countryCode === 'CN'" class="personal-choice-row"><label>我的代理购电价<select data-personal-tariff v-model="personalTariffKey" :disabled="props.draftBusy"><option value="">选择 {{ month }} 的个人记录</option><option v-for="choice in personalTariffChoices" :key="choice.key" :value="choice.key">{{ choice.label }}</option></select></label><button type="button" data-action="select-personal-tariff" :disabled="props.draftBusy || !personalTariffKey" @click="selectPersonal('tariff')">选用我的代理购电价</button></div>
          <p v-if="!isResidential && countryCode === 'CN'" class="project-info-help">这里只显示所选月份的我的电价。修改或删除我的电价库记录，不会改变已保存的项目选值。</p>
          <p v-if="touError" class="project-info-error" role="alert">{{ touError }}</p><p v-if="tariffError" class="project-info-error" role="alert">{{ tariffError }}</p>
          <TouSchedulePanel v-if="!isResidential" :selection="props.selections.touSelection" :month="month" :confirmed-month="touConfirmedMonth" />
          <p v-if="!isResidential && countryCode === 'CN'" class="catalog-choice-source" role="status">代理购电价：{{ props.selections.tariffSelection ? '已选择' : '尚未选择。' }}</p>
          <section v-if="!isResidential && countryCode === 'CN' && props.selections.tariffSelection" class="tariff-value-panel" aria-label="已选代理购电价详情">
            <p v-if="props.selections.tariffSelection.data.billingPeriod !== month" class="project-info-error" role="status">当前选择属于 {{ exact(props.selections.tariffSelection.data.billingPeriod) }}；切换到 {{ month }} 后请重新确认本月代理购电价，原来的选择仍保留。</p>
            <p>适用年月：{{ exact(props.selections.tariffSelection.data.billingPeriod) }}</p>
            <div class="tariff-value-grid"><p>代理购电价：<strong>{{ exact(readAgencyPrice(props.selections.tariffSelection.data)) }}</strong> {{ exact(props.selections.tariffSelection.data.energyUnit) }}</p><p>容量电价：<strong>{{ exact(props.selections.tariffSelection.data.capacityPriceCnyPerKvaMonth) }}</strong> CNY/kVA·月</p><p>需量电价：<strong>{{ exact(props.selections.tariffSelection.data.demandPriceCnyPerKwMonth) }}</strong> CNY/kW·月</p><p>待核对的电价：<strong>{{ exact(props.selections.tariffSelection.data.pendingAgencyPriceText) }}</strong></p></div>
            <div v-if="Array.isArray(props.selections.tariffSelection.data.rates)" class="tou-table-region" role="region" tabindex="0" aria-label="已选代理购电价时段价格，可横向滚动"><table class="tou-period-table"><caption>代理购电价时段价格</caption><thead><tr><th scope="col">时段</th><th scope="col">价格</th></tr></thead><tbody><tr v-for="(rate, index) in props.selections.tariffSelection.data.rates" :key="index"><td>{{ exact(rate.tierCode) }}</td><td>{{ exact(rate.energyPrice) }}</td></tr></tbody></table></div>
          </section>
          <p v-if="!isResidential && countryCode === 'VN'" class="catalog-choice-source" role="status">零售分时电价：{{ props.selections.retailSelection?.schemaVersion === '1.0.0' ? '已选择' : '尚未选择。' }}</p>
          <section v-if="!isResidential && countryCode === 'VN' && props.selections.retailSelection?.schemaVersion === '1.0.0'" class="tariff-value-panel" aria-label="已选零售分时电价详情"><p>适用年月：{{ exact(props.selections.retailSelection.data.billingPeriod) }}</p><p>电压等级：{{ exact(props.selections.retailSelection.data.voltageBandLabel) }} · 单位：{{ exact(props.selections.retailSelection.data.energyUnit) }}</p><div class="tou-table-region" role="region" tabindex="0" aria-label="已选零售分时价格"><table class="tou-period-table"><thead><tr><th scope="col">时段</th><th scope="col">电价</th></tr></thead><tbody><tr v-for="rate in selectedRetailRates" :key="String(rate.tierCode)"><td>{{ exact(rate.tierCode) }}</td><td>{{ exact(rate.energyPrice) }}</td></tr></tbody></table></div></section>
        </section>
        <p v-if="props.draftMessage" class="project-info-feedback" role="status">{{ props.draftMessage }}</p>
        <footer class="project-info-footer"><button type="button" class="danger-action" disabled title="暂不可用">删除项目</button><div class="project-info-footer-actions"><button type="button" :disabled="props.draftBusy" @click="emit('close')">取消</button><button type="submit" class="primary-action" data-action="save-project-info" :disabled="props.draftBusy">{{ props.catalogSelecting ? '正在确认选值' : props.draftBusy ? '正在保存项目资料' : '保存资料' }}</button></div></footer>
      </form>
    </section>
  </div>
</template>
