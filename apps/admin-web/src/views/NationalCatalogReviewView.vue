<script setup lang="ts">
import { residentialAreaIds } from '../lib/residentialAreaSelection';
import type { CatalogRecord, PublishedGeoOptions, PriceAreaNavigation, LinkedPriceAreaCity } from '../api/catalog';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import {
  CatalogImportApiError,
  getCatalogCandidateView,
  getCatalogImportCandidate,
  getCatalogImportReviewDraft,
  getCatalogPublicationPreview,
  getCatalogImportSummary,
  getCatalogUiSnapshot,
  listCatalogImportCandidates,
  publishCatalogImportCandidate,
  saveCatalogImportReviewDraft,
  type CatalogImportCandidate,
  type CatalogImportCandidateSummary,
  type CatalogCandidateViewPage,
  type CatalogImportClassification,
  type CatalogImportIssueSeverity,
  type CatalogImportSummary,
  type CatalogImportType,
  type CatalogRegion,
  type CatalogRegionGroup,
  type CatalogReviewDraft,
  type CatalogPublicationPreview,
} from "../api/catalogImport";
import GeoReviewTable from "../components/catalog-import/GeoReviewTable.vue";
import RegionCascadeFilter from "../components/catalog-import/RegionCascadeFilter.vue";
import ReviewDetailDrawer from "../components/catalog-import/ReviewDetailDrawer.vue";
import ReviewStatusSummary from "../components/catalog-import/ReviewStatusSummary.vue";
import PublicationReviewDialog from "../components/catalog-import/PublicationReviewDialog.vue";
import TariffClassificationFilter from "../components/catalog-import/TariffClassificationFilter.vue";
import TariffComponentTable from "../components/catalog-import/TariffComponentTable.vue";
import TariffMonthlyMatrix from "../components/catalog-import/TariffMonthlyMatrix.vue";
import TariffMoreDrawer from "../components/catalog-import/TariffMoreDrawer.vue";
import StoppedTariffList from "../components/catalog-import/StoppedTariffList.vue";
import { currentCatalogYear } from "../lib/catalogYears";
import type { NewTariffTarget } from "../lib/tariffRowMaintenance";
import TariffReviewTable from "../components/catalog-import/TariffReviewTable.vue";
import TariffTrendChart from "../components/catalog-import/TariffTrendChart.vue";
import V5TariffDisputeReview from "../components/catalog-import/V5TariffDisputeReview.vue";
import TouIntervalTable from "../components/catalog-import/TouIntervalTable.vue";
import TouCurrentDeletePanel from "../components/catalog-import/TouCurrentDeletePanel.vue";
import TouMonthlyStopPanel from "../components/catalog-import/TouMonthlyStopPanel.vue";
import TouAreaPlanEditor from '../components/TouAreaPlanEditor.vue';
import TouReviewMatrix from "../components/catalog-import/TouReviewMatrix.vue";
import { getOrCreateLocalAuditActor } from "../lib/localAuditActor";
import { CatalogReviewRequestCoordinator, catalogReviewRequestKey } from "../lib/catalogReviewRequest";
import { projectTouMatrix } from "../lib/touMatrixProjection";
import { normalizeTariffDimension, projectPublishedTariffRow } from "../lib/publishedTariffProjection";
import { loadTariffYearForAdministrativeSelection, loadTouYearForAdministrativeSelection } from "../lib/formalAreaTimeline";
import { fetchPublishedGeoOptions, fetchPublishedTariffYear, fetchRetailTouEffective, fetchTouEffectiveYear, listAdminCatalog, createPriceAreaYearResolver, resolvePublishedPriceArea, type PriceAreaAdministrativeSelection, type PublishedTariffYear, type RetailTouEffective, type TouEffectiveMonth, type TouEffectiveYear } from "../api/catalog";
import { openingProvince, rememberProvince } from "../lib/lastProvince";
import ResidentialTariffAdminView from "./ResidentialTariffAdminView.vue";
import ProxyTariffRulesPanel from '../components/catalog-import/ProxyTariffRulesPanel.vue';
import SpotPriceLibrary from '../components/spot-price/SpotPriceLibrary.vue';

type TariffFilterKey = "year" | "month" | "city" | "grid" | "userCategory" | "userType" | "billingMode" | "voltage" | "capacityBand";
type RegionSelection = Readonly<{ kind: "province" | "city" | "grid"; provinceCode: string; value: string; cityNames?: readonly string[] }>;

const props = defineProps<{ initialCatalogType: CatalogImportType; initialSpotView?: boolean; initialUserCategory?: string; openProvince?: boolean }>();
const emit = defineEmits<{ back: []; resource: []; maintain: [catalogType: CatalogImportType]; residentialGuardChange:[blocked:boolean] }>();
function switchDataType(event:Event){const value=(event.target as HTMLSelectElement).value;if(!allowDiscardDirty())return;if(value==='wind-solar-resource'){emit('resource');return;}if(value==='realtime-tariffs'){spotViewOpen.value=true;return;}spotViewOpen.value=false;catalogType.value=value as CatalogImportType;void switchType();}
const actorId = getOrCreateLocalAuditActor();

const catalogType = ref<CatalogImportType>(props.initialCatalogType);
const countryCode = ref("CN");
const retailViewOpen = ref(false);
const spotViewOpen = ref(props.initialSpotView ?? false);
const mechanismViewOpen=ref(false);
watch([catalogType,spotViewOpen],()=>{mechanismViewOpen.value=false;});
const residentialGuard = ref(false);
watch(residentialGuard,blocked=>emit('residentialGuardChange',blocked),{flush:'sync'});
const retailVoltageBand = ref("LT_6_KV");
const retailVoltageBands = [
  { code: "GE_110_KV", label: "110 kV 及以上" }, { code: "GE_22_LT_110_KV", label: "22 kV 至不足 110 kV" },
  { code: "GE_6_LT_22_KV", label: "6 kV 至不足 22 kV" }, { code: "LT_6_KV", label: "不足 6 kV" },
] as const;
const retailEffective = ref<RetailTouEffective | null>(null);
const retailLoading = ref(false);
const retailError = ref("");
let retailRequest = 0;
let retailAbort: AbortController | null = null;
const countryOptions = ref<readonly Readonly<{ countryCode: string; displayName: string }>[]>([]);
const regionCode = ref<string>();
const activeProvinceRegionCode = ref<string>();
const externalRegionSelection = ref<Readonly<{ requestId: number; provinceCode: string; cityObjectId?:string; cityName?: string; cityNames?: readonly string[] }> | null>(null);
const proxyNavigation = ref<PriceAreaNavigation|null>(null);
const proxyNavigationEnabled = computed(()=>catalogType.value!=='geo-grid'&&!residentialViewOpen.value&&formalRegionNavigation.value);
const provinces = ref<readonly CatalogRegion[]>([]);
const formalRegions = ref<readonly CatalogRegion[]>([]);
// Industrial prices and TOU need only provinces at first. A province's cities
// and counties are read once, when that province is opened.
const provinceRegions = ref<ReadonlyMap<string, readonly CatalogRegion[]>>(new Map());
const knownRegions = computed<readonly CatalogRegion[]>(() => provinceRegions.value.size
  ? [...formalRegions.value, ...[...provinceRegions.value.values()].flat()] : formalRegions.value);
const provinceRegionRequests = new Map<string, Promise<readonly CatalogRegion[]>>();
function clearProvinceRegions() { provinceRegionRequests.clear(); provinceRegions.value = new Map(); }
function projectRegions(geo: PublishedGeoOptions, country: string): CatalogRegion[] {
  const codeById = new Map(geo.regions.map(item => [item.regionObjectId, item.regionCode]));
  const parentIds = new Set(geo.regions.map(item => item.parentRegionObjectId));
  const countryId = geo.countries.find(item => item.countryCode === country)?.regionObjectId;
  if (countryId) codeById.set(countryId, country);
  return geo.regions.map(item => ({
    regionCode: item.regionCode, objectId: item.regionObjectId, parentObjectId: item.parentRegionObjectId,
    displayName: item.displayName, level: item.level,
    parentRegionCode: item.parentRegionObjectId ? codeById.get(item.parentRegionObjectId) ?? null : null,
    provinceCode: item.level === "PROVINCE" ? item.regionCode : null,
    hasChildren: parentIds.has(item.regionObjectId),
  }));
}
async function loadProvinceRegions(parentRegionCode: string, provinceRegionCode: string): Promise<readonly CatalogRegion[]> {
  const parent = formalRegions.value.find(item => item.regionCode === provinceRegionCode);
  if (parent?.level !== "PROVINCE" || !parent.objectId) return [];
  let request = provinceRegionRequests.get(provinceRegionCode);
  if (!request) {
    const country = countryCode.value;
    request = fetchPublishedGeoOptions(country, undefined, undefined, undefined, { provinceObjectId: parent.objectId })
      .then(geo => projectRegions(geo, country).filter(item => item.level !== "PROVINCE"));
    provinceRegionRequests.set(provinceRegionCode, request);
  }
  const current = request;
  try {
    const rows = await current;
    if (provinceRegionRequests.get(provinceRegionCode) === current && !provinceRegions.value.has(provinceRegionCode))
      provinceRegions.value = new Map(provinceRegions.value).set(provinceRegionCode, rows);
    return rows.filter(item => item.parentRegionCode === parentRegionCode);
  } catch (value) {
    if (provinceRegionRequests.get(provinceRegionCode) === current) provinceRegionRequests.delete(provinceRegionCode);
    throw value;
  }
}
const matchingProvinceCounts = ref<Readonly<Record<string, number>> | null>(null);
const regionGroups = ref<readonly CatalogRegionGroup[]>([]);
const publishedAreaOptions = ref<readonly Readonly<{ provinceCode: string; objectId: string; displayName: string; cityNames: readonly string[]; isDefault: boolean }>[]>([]);
const priceAreaOptionsError = ref("");
const verifiedCountryAreaIds = ref<ReadonlySet<string>>(new Set());
const countryAreaLoading = ref(false);
let countryAreaRequest = 0;
// The navigation read already carries each month's area. The price and TOU reads
// that start in the same interaction reuse it instead of asking the server again.
type AnnualResolver = ReturnType<typeof createPriceAreaYearResolver>;
let navigationResolver: { key: string; resolve: AnnualResolver } | null = null;
function annualResolverKey() {
  return JSON.stringify([countryCode.value, year.value, catalogType.value, timelineRefreshToken.value, navigationRefreshToken.value]);
}
function sharedAnnualResolver(signal: AbortSignal): AnnualResolver {
  const shared = navigationResolver?.key === annualResolverKey() ? navigationResolver.resolve : null;
  const own = createPriceAreaYearResolver(Number(year.value), countryCode.value, fetch, signal, false, catalogType.value === "tou-plans" ? "tou-plans" : "proxy-tariffs");
  if (!shared) return own;
  return async (selection, selectedMonth, areaId) => {
    try { return await shared(selection, selectedMonth, areaId); }
    catch (value) {
      if (signal.aborted) throw value;
      return await own(selection, selectedMonth, areaId);
    }
  };
}
let countryAreaAbort: AbortController | null = null;
let annualReadInvalidated = false;
const navigationRefreshToken = ref(0);
const classification = ref<CatalogImportClassification | "">("");
const severity = ref<CatalogImportIssueSeverity | "">("");
const page = ref(1);
const loadedPage = ref(1);
const pageSize = 25;
const listGeneration = ref<string | null>(null);
const listGenerationScopeKey = ref("");
const items = ref<readonly CatalogImportCandidateSummary[]>([]);
const total = ref(0);
const summary = ref<CatalogImportSummary>({ candidateCount: 0, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {} });
const selectedSummary = ref<CatalogImportCandidateSummary | null>(null);
const selectedPriceAreaId = ref<string | null>(null);
// A current-month navigation result is not an explicit restriction on the
// other eleven months. Keep the user's area choice separate from that result.
const requestedIndustrialAreaId = ref<string | null>(null);
const administrativeSelection = ref<PriceAreaAdministrativeSelection | null>(null);
const sourceViewOpen = ref(false);
const effectiveTimeline = ref<TouEffectiveYear | null>(null);
const effectiveTimelineLoading = ref(false);
const effectiveTimelineError = ref("");
const policies=ref<readonly CatalogRecord[]>([]),viewedPolicy=ref<CatalogRecord|null>(null),policyError=ref('');let policyRequest=0;
const policyEditor=ref<InstanceType<typeof TouAreaPlanEditor>|null>(null);
const policyStopTarget=ref<CatalogRecord|null>(null),policyStopInput=ref('');
function policyPeriod(record:CatalogRecord){
 const {businessMonth:start,businessEndMonth:end,stoppedFromMonth:stop}=record.release;
 if(typeof stop==='string'&&stop<=String(start))return `${stop} 起停用（无有效月份）`;
 // Both boundaries are exclusive. A stored open end must not hide a stop.
 const boundary=[end,stop].filter((value):value is string=>typeof value==='string').sort()[0];
 if(!boundary)return `${start} 至 至今`;
 const [y,m]=boundary.split('-').map(Number);
 return `${start} 至 ${m===1?y!-1:y}-${String(m===1?12:m!-1).padStart(2,'0')}`;
}
watch([effectiveTimeline,()=>countryCode.value],async([timeline,country])=>{
 const ticket=++policyRequest;policies.value=[];viewedPolicy.value=null;policyStopTarget.value=null;policyError.value='';
 if(!timeline)return;const area=timeline.sourcePriceAreaObjectId??timeline.priceAreaObjectId;
 try{const rows=await listAdminCatalog('tou-plans',actorId,undefined,undefined,{countryCode:country,priceAreaObjectId:area,schemaVersion:'3.0.0',fromMonth:'0001-01',toMonthExclusive:'9999-12'});
  if(ticket!==policyRequest)return;
  policies.value=rows.filter(row=>row.release.schemaVersion==='3.0.0'&&row.release.categoryCode==='TOU_PLAN'&&row.release.scopeType==='GLOBAL'&&row.release.ownerOemId===null&&row.data.priceAreaObjectId===area&&row.release.status==='PUBLISHED')
   .sort((a,b)=>String(a.release.businessMonth).localeCompare(String(b.release.businessMonth)));
 }catch(error){if(ticket===policyRequest)policyError.value=error instanceof Error?error.message:'政策列表读取失败，请重试。';}
});
function previewPolicyStop(){const row=policyStopTarget.value;if(!row||!/^\d{4}-(0[1-9]|1[0-2])$/.test(policyStopInput.value)){policyError.value='请选择从哪个月开始停用。';return;}
 openTouStop({status:'RESOLVED',releaseId:String(row.release.releaseId),simulationMonth:policyStopInput.value});policyStopTarget.value=null;policyError.value='';}
const touDeleteReleaseId = ref("");
const touDeleteMonth = ref("");
const touDeleteIdentityKey = ref("");
const touStopReleaseId = ref("");
const touStopMonth = ref("");
const touStopIdentityKey = ref("");
const publishedTariffYear = ref<PublishedTariffYear | null>(null);
const publishedTariffLoading = ref(false);
const publishedTariffError = ref("");
let publishedTariffRequest = 0;
let publishedTariffAbort: AbortController | null = null;
let effectiveTimelineRequest = 0;
let effectiveTimelineAbort: AbortController | null = null;
const selected = ref<CatalogImportCandidate | null>(null);
const detailOpen = ref(false);
const draft = ref<CatalogReviewDraft | null>(null);
const publicationPreview = ref<CatalogPublicationPreview | null>(null);
const publicationOpen = ref(false);
const publicationReviewStale = ref(false);
const publicationMonthError = ref("");
const working = ref<Record<string, unknown> | null>(null);
const tariffPreviewRows = ref<readonly Record<string, unknown>[]>([]);
const reviewNote = ref("");
const busy = ref(false);
const shellReady = ref(false);
const metadataRefreshing = ref(false);
const metadataStale = ref<Readonly<{ generation: number; sourceUpdatedAt: string }> | null>(null);
const listLoading = ref(false);
const detailLoading = ref(false);
const publicationLoading = ref(false);
const interactionLoading = ref(false);
const error = ref("");
// The legacy candidate service is closed, not an optional source to probe on
// every mount. Enter the existing formal path immediately. Historical review
// handlers remain isolated; no candidate permissions or endpoints are reopened.
const legacyUnavailable = ref(true);
const formalRegionNavigation = computed(() => residentialViewOpen.value || countryCode.value !== "CN" || legacyUnavailable.value);
function closeLegacyImport() {
  legacyUnavailable.value = true;
  items.value = []; total.value = 0;
  resetDetail(); sourceViewOpen.value = false;
}
const message = ref("");
const editing = ref(false);
const tariffStructureValid = ref(true);
const publishedPriceAreas = ref<readonly Readonly<{ objectId: string; label: string }>[]>([]);
const formalMaintenanceAreas = ref<readonly {objectId:string;releaseId:string;label:string}[]>([]);
const residentialGeo = ref<PublishedGeoOptions|null>(null);
const priceAreasLoading = ref(false);
let priceAreaRequest = 0;
let areaSelectionRequest = 0;
let areaSelectionAbort: AbortController | null = null;
const pendingArea = ref<{ kind: "city" | "grid"; value: string } | null>(null);
let regionRequestId = 0;
let editSessionToken = 0;
let interactionSessionToken = 0;
let editBaseline = "";
let detailReturnFocus: HTMLElement | null = null;
const requestCoordinator = new CatalogReviewRequestCoordinator();
const legacyFullCandidates = new Map<string, CatalogImportCandidate>();

const year = ref(currentCatalogYear());
const month = ref("");
const formalAreaValidationPending = computed(() => countryCode.value !== 'CN' && formalRegionNavigation.value && Boolean(month.value) && countryAreaLoading.value);
const annualPriceAreaId = computed(() => countryCode.value === 'CN' && formalRegionNavigation.value
  ? requestedIndustrialAreaId.value : selectedPriceAreaId.value);
const industrialMonthCheck = computed(() => countryCode.value === 'CN' && formalRegionNavigation.value && !residentialViewOpen.value && Boolean(month.value));
const annualMonthAreaMismatch = computed(() => {
  if (!industrialMonthCheck.value || countryAreaLoading.value || priceAreaOptionsError.value || !selectedPriceAreaId.value) return false;
  const timeline = catalogType.value === 'tou-plans' ? effectiveTimeline.value : publishedTariffYear.value;
  const area = timeline?.resolvedPriceAreaByMonth?.[`${year.value}-${month.value}`];
  return area !== undefined && area !== selectedPriceAreaId.value;
});
const formalMonthUnavailable = computed(() => countryCode.value==='CN' && formalRegionNavigation.value && !residentialViewOpen.value &&
  (countryAreaLoading.value || Boolean(priceAreaOptionsError.value) || !selectedPriceAreaId.value || annualMonthAreaMismatch.value));
const visibleEffectiveTimeline = computed(() => formalMonthUnavailable.value ? null : effectiveTimeline.value);
watch([year,month],()=>{
  ++priceAreaRequest;
  // The new monthly navigation clears only incompatible explicit choices.
  // CN navigation uses current identities. Its industrial month applicability
  // is checked by resolve, independently of the large country options payload.
  if(countryCode.value !== 'CN' && !residentialViewOpen.value)void loadMetadata();
});
function currentTouIdentityKey() { return JSON.stringify([selectedPriceAreaId.value, administrativeSelection.value, year.value, month.value, catalogType.value]); }
function closeTouDelete() { touDeleteReleaseId.value = ""; touDeleteMonth.value = ""; touDeleteIdentityKey.value = ""; }
function closeTouStop() { touStopReleaseId.value = ""; touStopMonth.value = ""; touStopIdentityKey.value = ""; }
function openTouDelete(entry: Pick<TouEffectiveMonth,'status'|'releaseId'|'simulationMonth'>) {
  if (entry.status !== "RESOLVED" || !entry.releaseId) return;
  closeTouStop();
  touDeleteReleaseId.value = entry.releaseId;
  touDeleteMonth.value = entry.simulationMonth;
  touDeleteIdentityKey.value = currentTouIdentityKey();
}
function openTouStop(entry: Pick<TouEffectiveMonth,'status'|'releaseId'|'simulationMonth'>) {
  if (entry.status !== "RESOLVED" || !entry.releaseId) return;
  closeTouDelete();
  touStopReleaseId.value = entry.releaseId;
  touStopMonth.value = entry.simulationMonth;
  touStopIdentityKey.value = currentTouIdentityKey();
}
watch([selectedPriceAreaId, administrativeSelection, year, month, catalogType], closeTouDelete);
watch([selectedPriceAreaId, administrativeSelection, year, month, catalogType], closeTouStop);
watch(effectiveTimeline, timeline => {
  if (touDeleteMonth.value && timeline) {
    const current = timeline.months.find(entry => entry.simulationMonth === touDeleteMonth.value);
    if (current?.status !== "RESOLVED" || current.releaseId !== touDeleteReleaseId.value) closeTouDelete();
  }
  if (touStopMonth.value && timeline) {
    const current = timeline.months.find(entry => entry.simulationMonth === touStopMonth.value);
    if (current?.status !== "RESOLVED" || current.releaseId !== touStopReleaseId.value) closeTouStop();
  }
});
const city = ref("");
const grid = ref("");
const userCategory = ref(props.initialUserCategory ?? "");
const residentialViewOpen = computed(() => userCategory.value === "居民用电" && catalogType.value !== "geo-grid");
const activeAreaSelection = computed<PriceAreaAdministrativeSelection|null>(previous => {
  if(!residentialViewOpen.value)return administrativeSelection.value;
  const location = administrativeSelection.value ?? (()=>{
    const region=knownRegions.value.find(r=>r.regionCode===regionCode.value);
    if(!region?.objectId)return null;
    if(region.level==='PROVINCE')return {provinceObjectId:region.objectId,cityObjectId:null,countyObjectId:null};
    if(region.level==='CITY'&&region.parentObjectId)return {provinceObjectId:region.parentObjectId,cityObjectId:region.objectId,countyObjectId:null};
    const parent=knownRegions.value.find(r=>r.objectId===region.parentObjectId);
    return parent?.parentObjectId?{provinceObjectId:parent.parentObjectId,cityObjectId:parent.objectId!,countyObjectId:region.objectId}:null;
  })();
  // GEO metadata is refreshed independently. Equal administrative identities
  // must not look like a location change and clear a verified area/draft.
  if(location && previous && location.provinceObjectId===previous.provinceObjectId
    && location.cityObjectId===previous.cityObjectId && location.countyObjectId===previous.countyObjectId)return previous;
  return location;
});
const residentialContext = computed(() => ({countryCode:countryCode.value,year:year.value,month:month.value,
  location:activeAreaSelection.value,groupBindings:residentialGeo.value?.residentialGroupBindings,regions:residentialGeo.value?.regions??[],priceAreaObjectId:selectedPriceAreaId.value,
  priceAreas:formalMaintenanceAreas.value.filter(a=>actualPriceAreas.value.some(option=>option.objectId===a.objectId))}));
const userType = ref("");
const voltage = ref("");
const billingMode = ref("");
const capacityBand = ref("");
const detailPage = ref(1);
const loadedDetailPage = ref(1);
const detailPageSize = 100;
const detailTotal = ref(0);
const detailRevision = ref<string | null>(null);
const priceTier = ref<"sharp" | "peak" | "flat" | "valley" | "deepValley">("flat");
const selectedTariffSpecKey = ref("");

const labels: Record<CatalogImportType, string> = { "geo-grid": "行政区与电网", "tou-plans": "分时时段", "proxy-tariffs": "代理购电价" };
const reviewStateLabels = { PUBLISHED: "已发布", DRAFT_PENDING: "草稿", SOURCE_CANDIDATE: "待核对" } as const;
const filteringRegions = computed(() => Boolean(classification.value || severity.value));
const guangdongAreaOrder = ["珠三角5市", "珠三角6市", "深圳市", "惠州市", "江门市", "深汕特别合作区", "东西两翼地区", "粤北地区"];
function displayedAreaName(area: { provinceCode: string; displayName: string }) {
  if (area.provinceCode !== "44") return area.displayName;
  return ({ 深圳电网: "深圳市", 粤北山区: "粤北地区" } as Record<string, string>)[area.displayName] ?? area.displayName;
}
function touSourceLabel(objectId: string) {
  const area = publishedAreaOptions.value.find(item => item.objectId === objectId);
  return area?.provinceCode === "44" && area.displayName === "广东省网（不含深圳）"
    ? "广东统一分时表"
    : area?.displayName ?? objectId;
}
const actualPriceAreas = computed(() => {
  if (catalogType.value === "geo-grid" || !activeProvinceRegionCode.value) return [];
  if(proxyNavigationEnabled.value) return (proxyNavigation.value?.priceAreas??[]).map(a=>({...a,cityNames:a.cities.map(c=>c.label),isDefault:false})).sort((a,b)=>a.label.localeCompare(b.label,'zh-CN')||a.objectId.localeCompare(b.objectId));
  if(residentialViewOpen.value){
    const ids=new Set(residentialGeo.value?.countryCode===countryCode.value?residentialAreaIds(residentialGeo.value,activeAreaSelection.value):[]);
    return publishedAreaOptions.value.filter(a=>ids.has(a.objectId)).map(a=>({objectId:a.objectId,label:a.displayName,cityNames:a.cityNames,isDefault:false}));
  }
  if (formalRegionNavigation.value) return publishedAreaOptions.value.filter(area => verifiedCountryAreaIds.value.has(area.objectId)).map(area => ({ objectId: area.objectId,
    label: area.displayName, cityNames: area.cityNames, isDefault: area.isDefault }));
  const provinceCode = activeProvinceRegionCode.value?.match(/(\d{2})$/)?.[1];
  return publishedAreaOptions.value.filter(area => (area.provinceCode === provinceCode)
    && !(countryCode.value === "CN" && provinceCode === "44" && area.displayName === "广东省网（不含深圳）"))
    .map(area => ({ objectId: area.objectId, label: displayedAreaName(area), cityNames: area.cityNames, isDefault: area.isDefault }))
    .sort((left, right) => provinceCode === "44"
      ? guangdongAreaOrder.indexOf(left.label) - guangdongAreaOrder.indexOf(right.label)
      : left.label.localeCompare(right.label, "zh-CN"));
});
watch([countryCode, activeAreaSelection, activeProvinceRegionCode, year, month, formalRegionNavigation], () => {
  proxyNavigation.value=null;
  countryAreaAbort?.abort(); ++countryAreaRequest;
  if (formalRegionNavigation.value) {
    areaSelectionAbort?.abort();
    ++areaSelectionRequest;
    retailEffective.value = null;
    sourceViewOpen.value = false;
  }
}, { flush: "sync" });
watch([countryCode, activeAreaSelection, activeProvinceRegionCode, year, month, publishedAreaOptions, formalRegionNavigation,residentialGeo,
  () => countryCode.value === 'CN' ? formalRegions.value : null, navigationRefreshToken], async () => {
  countryAreaAbort?.abort();
  const request = ++countryAreaRequest;
  verifiedCountryAreaIds.value = new Set();
  if(residentialViewOpen.value){
    countryAreaLoading.value=false;
    const ids=actualPriceAreas.value.map(a=>a.objectId);
    selectedPriceAreaId.value=ids.length===1?ids[0]!:ids.includes(selectedPriceAreaId.value??'')?selectedPriceAreaId.value:null;
    return;
  }
  const location = activeAreaSelection.value;
  if (!formalRegionNavigation.value || !activeProvinceRegionCode.value || !location || !publishedAreaOptions.value.length) {
    countryAreaLoading.value = false; return;
  }
  const selectedCountry = countryCode.value;
  const queryMonth = [year.value,month.value || '01'].join('-');
  const queryMonths = month.value ? [queryMonth] : Array.from({length:12},(_,i)=>[year.value,String(i+1).padStart(2,'0')].join('-'));
  const candidates = publishedAreaOptions.value;
  const abort = new AbortController(); countryAreaAbort = abort; countryAreaLoading.value = true;
  priceAreaOptionsError.value = '';
  try {
    // A year is a union of explicit monthly navigation results, never a guessed month.
    const annualResolve = !month.value
      ? createPriceAreaYearResolver(Number(year.value),selectedCountry,fetch,abort.signal,proxyNavigationEnabled.value,catalogType.value === "tou-plans" ? "tou-plans" : "proxy-tariffs") : null;
    navigationResolver = annualResolve ? { key: annualResolverKey(), resolve: annualResolve } : null;
    const results = await Promise.all(queryMonths.map(m=>annualResolve
      ? annualResolve(location,m,null)
      : resolvePublishedPriceArea(location,m,selectedCountry,null,fetch,abort.signal,proxyNavigationEnabled.value,catalogType.value === "tou-plans" ? "tou-plans" : "proxy-tariffs")));
    let result = results[0]!;
    if (results.every(r=>r.navigation)) {
      const areas = new Map<string,PriceAreaNavigation['priceAreas'][number]>();
      for (const r of results) for (const area of r.navigation!.priceAreas) {
        const previous=areas.get(area.objectId);
        areas.set(area.objectId,{...area,compatible:area.compatible||Boolean(previous?.compatible),
          cities:[...new Map([...(previous?.cities??[]),...area.cities].map(c=>[c.objectId,c])).values()]
            .sort((a,b)=>a.label.localeCompare(b.label,'zh-CN')||a.objectId.localeCompare(b.objectId))});
      }
      result={...result,navigation:{...result.navigation!,priceAreas:[...areas.values()]}};
    }
    if (request !== countryAreaRequest || abort.signal.aborted) return;
    let checks: (string | null)[] = [];
    if (result.status === 'RESOLVED') {
      if (!candidates.some(area => area.objectId === result.priceAreaObjectId))
        throw new Error('所选地区没有对应的电价区域。');
      checks = results.filter(r=>r.status==='RESOLVED').map(r=>r.priceAreaObjectId);
    } else if (result.status === 'AMBIGUOUS_MATCH' && !result.navigation) {
      checks = await Promise.all(candidates.map(async area => {
        const match = await resolvePublishedPriceArea(location, queryMonth, selectedCountry, area.objectId, fetch, abort.signal, false, catalogType.value === "tou-plans" ? "tou-plans" : "proxy-tariffs");
        return match.status === 'RESOLVED' && match.priceAreaObjectId === area.objectId ? area.objectId : null;
      }));
    } else if (!['AMBIGUOUS_MATCH', 'STOPPED', 'MISSING', 'NO_EFFECTIVE_RELEASE', 'INCOMPATIBLE_ADMIN_PATH', 'EXPLICIT_PRICE_AREA_INCOMPATIBLE'].includes(result.status)) {
      throw new Error('电价区域暂时无法读取，请重试。');
    }
    if (request === countryAreaRequest && !abort.signal.aborted) {
      proxyNavigation.value=result.navigation??null;
      const verified = new Set(result.navigation ? result.navigation.priceAreas.filter(a=>a.compatible).map(a=>a.objectId)
        : checks.filter((item): item is string => item !== null));
      verifiedCountryAreaIds.value = verified;
      const available=actualPriceAreas.value.filter(a=>verified.has(a.objectId));
      const requested=requestedIndustrialAreaId.value;
      const retained=requested && verified.has(requested) ? requested : null;
      if(requested && !retained) requestedIndustrialAreaId.value=null;
      const resolvedIds=[...new Set(results.filter(r=>r.status==='RESOLVED').map(r=>r.priceAreaObjectId))];
      selectedPriceAreaId.value=retained ?? (resolvedIds.length===1 && verified.has(resolvedIds[0]!)
        ? resolvedIds[0]! : available[0]?.objectId ?? null);
      // An ambiguous scope uses the visible deterministic default.
      // One-area-per-month history keeps its existing monthly stitching.
      if(!requestedIndustrialAreaId.value && selectedPriceAreaId.value
        && results.some(r=>r.status==='AMBIGUOUS_MATCH')) requestedIndustrialAreaId.value=selectedPriceAreaId.value;
      priceAreaOptionsError.value = "";
      if (selectedCountry === 'CN' && annualReadInvalidated) {
        annualReadInvalidated = false;
        timelineRefreshToken.value += 1;
      }
    }
  } catch (value) {
    if (request === countryAreaRequest && !abort.signal.aborted) {
      priceAreaOptionsError.value = value instanceof Error ? value.message : "电价区域暂时无法读取，请重试。";
      effectiveTimelineAbort?.abort(); publishedTariffAbort?.abort();
      ++effectiveTimelineRequest; ++publishedTariffRequest;
      effectiveTimeline.value = null; publishedTariffYear.value = null;
      effectiveTimelineLoading.value = false; publishedTariffLoading.value = false;
      annualReadInvalidated = true;
    }
  } finally { if (request === countryAreaRequest) countryAreaLoading.value = false; }
});
const cityDefaultAreaIds = computed(() => {
  const name = administrativeSelection.value?.cityName;
  if (!name) return [];
  const direct = actualPriceAreas.value.filter(area => area.cityNames.includes(name)).map(area => area.objectId);
  return direct.length ? direct : actualPriceAreas.value.filter(area => area.isDefault).map(area => area.objectId);
});
watch(actualPriceAreas, areas => {
  if (catalogType.value === "geo-grid") return;
  if (formalRegionNavigation.value) {
    if (!countryAreaLoading.value && selectedPriceAreaId.value && !areas.some(area => area.objectId === selectedPriceAreaId.value))
      selectedPriceAreaId.value = null;
    return;
  }
  if (administrativeSelection.value) return;
  if (selectedPriceAreaId.value && areas.some(area => area.objectId === selectedPriceAreaId.value)) return;
  selectedPriceAreaId.value = (areas.find(area => area.isDefault) ?? areas[0])?.objectId ?? null;
  sourceViewOpen.value = false;
});
const officialTouView = computed(() => !residentialViewOpen.value && !retailViewOpen.value && catalogType.value === "tou-plans"
  && Boolean(countryCode.value === "CN" ? selectedPriceAreaId.value || administrativeSelection.value : selectedPriceAreaId.value)
  && !sourceViewOpen.value && !editing.value);
const officialTariffView = computed(() => !residentialViewOpen.value && !retailViewOpen.value && countryCode.value === "CN" && catalogType.value === "proxy-tariffs" && !sourceViewOpen.value && !editing.value);
const officialCatalogView = computed(() => officialTouView.value || officialTariffView.value);
const retailRates = computed(() => {
  const data = retailEffective.value?.record?.data;
  return Array.isArray(data?.rates) ? data.rates.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null) : [];
});
function retailRate(tier: string) {
  const value = retailRates.value.find(row => row.tierCode === tier)?.energyPrice;
  return value === null || value === undefined ? "—" : String(value);
}
watch([countryCode, selectedPriceAreaId, year, month, retailVoltageBand, retailViewOpen], async () => {
  retailAbort?.abort();
  const request = ++retailRequest;
  retailEffective.value = null; retailError.value = "";
  if (!retailViewOpen.value || countryCode.value !== "VN" || !selectedPriceAreaId.value || !month.value) { retailLoading.value = false; return; }
  const abort = new AbortController(); retailAbort = abort; retailLoading.value = true;
  try {
    const result = await fetchRetailTouEffective(countryCode.value, selectedPriceAreaId.value,
      `${year.value}-${month.value}`, retailVoltageBand.value, fetch, abort.signal);
    if (request === retailRequest) retailEffective.value = result;
  } catch (value) {
    if (request === retailRequest && !abort.signal.aborted) retailError.value = value instanceof Error ? value.message : "零售分时电价读取失败，请重试。";
  } finally { if (request === retailRequest) retailLoading.value = false; }
});
const displayedPriceAreaId = computed(() => {
  if (residentialViewOpen.value) return selectedPriceAreaId.value;
  if (countryCode.value !== "CN") return selectedPriceAreaId.value;
  if (formalMonthUnavailable.value) return null;
  if (selectedPriceAreaId.value) return selectedPriceAreaId.value;
  const monthlyAreas = catalogType.value === "tou-plans" ? effectiveTimeline.value?.resolvedPriceAreaByMonth : publishedTariffYear.value?.resolvedPriceAreaByMonth;
  if (!monthlyAreas) return null;
  const current = new Date();
  const viewedMonth = month.value || (Number(year.value) === current.getFullYear() ? String(current.getMonth() + 1).padStart(2, "0") : "12");
  return monthlyAreas[`${year.value}-${viewedMonth}`] ?? null;
});
const officialTouPeriods = computed(() => (visibleEffectiveTimeline.value?.months.flatMap(item => item.status === "RESOLVED" ? item.periods : []) ?? [])
  .map((period, index) => ({ ...period, order: index + 1 })));
const officialTouWarnings = computed(() => (visibleEffectiveTimeline.value?.months ?? [])
  .filter(entry => entry.status === "RESOLVED" && (!month.value || entry.simulationMonth.endsWith(`-${month.value}`)))
  .flatMap(entry => (entry.sourceIssues ?? []).filter(issue => issue.severity === "WARNING")
    .map(issue => ({ month: entry.simulationMonth, code: issue.code,
      text: issue.code === "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF"
        ? "该月分时时段的生效时间与政策文件不一致，请核对。"
        : `该月分时时段需要核对。` })))
  .filter((item, index, all) => all.findIndex(other => other.month === item.month && other.code === item.code) === index));
const officialTouProjectionIssue = computed(() => projectTouMatrix({ periods: officialTouPeriods.value }).issue);
const displayedTouPeriods=computed(()=>viewedPolicy.value?(viewedPolicy.value.data.periods as typeof officialTouPeriods.value):officialTouPeriods.value);
const displayedTouProjectionIssue=computed(()=>projectTouMatrix({periods:displayedTouPeriods.value}).issue);
const timelineRefreshToken = ref(0);
// Formal catalog mutations can change monthly availability while GEO identities stay equal.
function invalidateFormalCatalogReads() {
  countryAreaAbort?.abort(); ++countryAreaRequest;
  if (formalRegionNavigation.value && !residentialViewOpen.value) {
    countryAreaLoading.value = true;
    proxyNavigation.value = null;
  }
  navigationRefreshToken.value += 1;
  timelineRefreshToken.value += 1;
}
async function selectPriceArea(objectId: string) {
  if (editing.value || residentialGuard.value) return;
  const area = actualPriceAreas.value.find(item => item.objectId === objectId);
  const provinceCode = activeProvinceRegionCode.value;
  if (!area || (countryCode.value === "CN" && !provinceCode)) return;
  if(proxyNavigationEnabled.value && proxyNavigation.value){
    const option=proxyNavigation.value.priceAreas.find(a=>a.objectId===objectId);
    if(!option||!allowDiscardDirty())return;
    if(selectedPriceAreaId.value===objectId&&proxyNavigation.value.priceAreas.filter(a=>a.compatible).length===1){sourceViewOpen.value=false;return;}
    requestedIndustrialAreaId.value=objectId;
    selectedPriceAreaId.value=objectId;
    if(option.compatible){selectedPriceAreaId.value=objectId;priceAreaOptionsError.value='';sourceViewOpen.value=false;}
    const currentCity=administrativeSelection.value?.cityObjectId;
    if(!option.compatible || (!currentCity && option.cities.length===1)){
      const target=option.cities.find(c=>c.objectId===currentCity) ?? (option.cities.length===1 ? option.cities[0] : undefined);
      externalRegionSelection.value={requestId:++regionRequestId,provinceCode:provinceCode!,
        ...(target?{cityObjectId:target.objectId}:{})};
    }
    return;
  }
  if(residentialViewOpen.value){selectedPriceAreaId.value=objectId;priceAreaOptionsError.value='';sourceViewOpen.value=false;return;}
  if (formalRegionNavigation.value) {
    if (selectedPriceAreaId.value === objectId) { sourceViewOpen.value = false; return; }
    const location = activeAreaSelection.value;
    if (!location || !month.value) return;
    areaSelectionAbort?.abort();
    const abort = new AbortController();
    areaSelectionAbort = abort;
    const request = ++areaSelectionRequest;
    const selectedCountry = countryCode.value;
    const selectedLocation = location;
    const selectedYear = year.value;
    const selectedMonth = month.value;
    try {
      const result = await resolvePublishedPriceArea(location, `${selectedYear}-${selectedMonth}`,
        selectedCountry, objectId, fetch, abort.signal, false, catalogType.value === "tou-plans" ? "tou-plans" : "proxy-tariffs");
      if (request !== areaSelectionRequest || selectedCountry !== countryCode.value
        || selectedLocation !== activeAreaSelection.value || selectedYear !== year.value
        || selectedMonth !== month.value || abort.signal.aborted) return;
      if (result.status !== "RESOLVED" || result.priceAreaObjectId !== objectId) {
        priceAreaOptionsError.value = "这个电价区域不适用于所选地区和月份。";
        return;
      }
      selectedPriceAreaId.value = objectId;
      if (countryCode.value === 'CN') requestedIndustrialAreaId.value = objectId;
      priceAreaOptionsError.value = "";
      sourceViewOpen.value = false;
    } catch (value) {
      if (request === areaSelectionRequest && !abort.signal.aborted)
        priceAreaOptionsError.value = value instanceof Error ? value.message : "电价区域暂时无法读取，请重试。";
    }
    return;
  }
  selectedPriceAreaId.value = objectId;
  sourceViewOpen.value = false;
  if (!provinceCode) return;
  externalRegionSelection.value = {
    requestId: ++regionRequestId,
    provinceCode,
    ...(area.cityNames.length === 1 ? { cityName: area.cityNames[0] } : {}),
    ...(area.cityNames.length > 1 ? { cityNames: area.cityNames } : {}),
  };
  const matching = items.value.find(item => item.priceAreaObjectId === objectId);
  if (catalogType.value !== "proxy-tariffs" && matching && selectedSummary.value?.candidateId !== matching.candidateId) void choose(matching);
}
function openSourceVersions() {
  sourceViewOpen.value = true;
  if (!selectedSummary.value) {
    const first = defaultSource(items.value);
    if (first) void choose(first);
  }
}
function returnToEffective() {
  if (editing.value) return;
  sourceViewOpen.value = false;
  if (catalogType.value === "proxy-tariffs") clearIncompatibleTariffFilters();
}
async function refreshEffectiveTouTimeline(): Promise<TouEffectiveYear | null> {
  closeTouDelete();
  const objectId = annualPriceAreaId.value;
  const location = administrativeSelection.value;
  const selectedYear = year.value;
  const selectedCountry = countryCode.value;
  const type = catalogType.value;
  effectiveTimelineAbort?.abort();
  const request = ++effectiveTimelineRequest;
  effectiveTimeline.value = null;
  effectiveTimelineError.value = "";
  if (residentialViewOpen.value || type !== "tou-plans" || (!objectId && !location)
    || (selectedCountry !== "CN" && (!objectId || !month.value))) { effectiveTimelineLoading.value = false; return null; }
  // A month-specific area check can select the unique area asynchronously.
  // Start the annual query once that selection is settled, not once before it
  // and again afterward. Aborting the first fetch cannot undo server CPU work.
  if (formalAreaValidationPending.value) { effectiveTimelineLoading.value = true; return null; }
  const abort = new AbortController();
  effectiveTimelineAbort = abort;
  effectiveTimelineLoading.value = true;
  try {
    const result = location && selectedCountry === "CN"
      ? await loadTouYearForAdministrativeSelection(location, Number(selectedYear), objectId,
        sharedAnnualResolver(abort.signal),
        (areaId, queryYear) => fetchTouEffectiveYear(areaId, queryYear, selectedCountry, fetch, abort.signal), cityDefaultAreaIds.value)
      : await fetchTouEffectiveYear(objectId!, Number(selectedYear), selectedCountry, fetch, abort.signal);
    if (request === effectiveTimelineRequest) { effectiveTimeline.value = result; return result; }
  } catch (value) {
    if (request === effectiveTimelineRequest && !(value instanceof DOMException && value.name === "AbortError")) effectiveTimelineError.value = value instanceof Error ? value.message : "分时时段读取失败，请重试。";
  } finally {
    if (request === effectiveTimelineRequest) effectiveTimelineLoading.value = false;
  }
  return null;
}
watch([annualPriceAreaId, administrativeSelection, year, catalogType, timelineRefreshToken, residentialViewOpen, formalAreaValidationPending], () => {
  void refreshEffectiveTouTimeline();
}, { flush: "post" });
async function handleTouCurrentDeleted() {
  const selectedMonth = touDeleteMonth.value;
  const deletedIdentityKey = touDeleteIdentityKey.value;
  closeTouDelete();
  if (!selectedMonth || !deletedIdentityKey || deletedIdentityKey !== currentTouIdentityKey()) {
    message.value = "已删除。您已切换到其他地区或月份，请回到原位置核对。";
    return;
  }
  message.value = "已删除，正在刷新…";
  const result = await refreshEffectiveTouTimeline();
  const entry = result?.months.find(item => item.simulationMonth === selectedMonth);
  if (deletedIdentityKey !== currentTouIdentityKey()) message.value = "已删除。您已切换到其他地区或月份，请回到原位置核对。";
  else if (entry?.status === "STOPPED") message.value = `${selectedMonth} 分时时段已停用。`;
  else if (entry?.status === "MISSING") message.value = `${selectedMonth} 分时时段已删除。`;
  else message.value = `已提交删除，但 ${selectedMonth} 仍能读到时段，请刷新后核对。`;
}
async function handleTouMonthlyStopped(stoppedMonth: string) {
  const identityKey = touStopIdentityKey.value;
  closeTouStop();
  if (!identityKey || identityKey !== currentTouIdentityKey()) {
    message.value = "已停用。您已切换到其他地区或月份，请回到原位置核对。";
    return;
  }
  message.value = "已停用，正在刷新…";
  const result = await refreshEffectiveTouTimeline();
  const entry = result?.months.find(item => item.simulationMonth === stoppedMonth);
  message.value = identityKey !== currentTouIdentityKey()
    ? "已停用。您已切换到其他地区或月份，请回到原位置核对。"
    : entry?.status === "STOPPED"
      ? `${stoppedMonth} 起已停用，以前的月份保留。`
      : `${stoppedMonth} 起的停用已提交，但还没有读到结果，请刷新后核对。`;
}
watch([annualPriceAreaId, administrativeSelection, year, catalogType, timelineRefreshToken, residentialViewOpen, formalAreaValidationPending], async ([objectId, location, selectedYear, type]) => {
  publishedTariffAbort?.abort();
  const request = ++publishedTariffRequest;
  publishedTariffYear.value = null;
  publishedTariffError.value = "";
  if (residentialViewOpen.value || type !== "proxy-tariffs" || (!objectId && !location)) { publishedTariffLoading.value = false; return; }
  if (formalAreaValidationPending.value) { publishedTariffLoading.value = true; return; }
  const abort = new AbortController();
  publishedTariffAbort = abort;
  publishedTariffLoading.value = true;
  const selectedCountry = countryCode.value;
  try {
    const result = location
      ? await loadTariffYearForAdministrativeSelection(location, Number(selectedYear), objectId,
        sharedAnnualResolver(abort.signal),
        (areaId, queryYear) => fetchPublishedTariffYear(areaId, queryYear, actorId, fetch, abort.signal), cityDefaultAreaIds.value)
      : await fetchPublishedTariffYear(objectId!, Number(selectedYear), actorId, fetch, abort.signal);
    if (request === publishedTariffRequest) publishedTariffYear.value = result;
  } catch (value) {
    if (request === publishedTariffRequest && !(value instanceof DOMException && value.name === "AbortError")) publishedTariffError.value = value instanceof Error ? value.message : "代理购电价读取失败，请重试。";
  } finally {
    if (request === publishedTariffRequest) publishedTariffLoading.value = false;
  }
}, { flush: "post" });
let areaMismatchRetriedFor = -1;
watch(annualMonthAreaMismatch, async mismatch => {
  if (!mismatch) return;
  // Let an already scheduled annual read clear the old snapshot first. A
  // binding change observed between the two reads gets one fresh annual read,
  // never an unbounded retry; a persisting disagreement remains undisplayed.
  await nextTick();
  if (annualMonthAreaMismatch.value && areaMismatchRetriedFor !== countryAreaRequest) {
    areaMismatchRetriedFor = countryAreaRequest;
    timelineRefreshToken.value += 1;
  }
}, { flush: 'post' });
onBeforeUnmount(() => { effectiveTimelineAbort?.abort(); publishedTariffAbort?.abort(); retailAbort?.abort(); countryAreaAbort?.abort(); emit('residentialGuardChange',false); });

function sourceStateLabel(item: CatalogImportCandidateSummary) {
  return item.classification === "MISSING" ? "缺失" : reviewStateLabels[item.reviewState];
}

function sourcePriority(item: CatalogImportCandidateSummary) {
  if (item.classification === "MISSING") return 3;
  return item.reviewState === "PUBLISHED" ? 0 : item.reviewState === "DRAFT_PENDING" ? 1 : 2;
}

function defaultSource(candidates: readonly CatalogImportCandidateSummary[]) {
  return candidates.reduce<CatalogImportCandidateSummary | null>(
    (current, candidate) => current === null || sourcePriority(candidate) < sourcePriority(current) ? candidate : current,
    null,
  );
}

const defaultSourceNotice = computed(() => {
  const item = selectedSummary.value;
  if (!item || item.reviewState === "PUBLISHED") return "";
  const selectedLabel = item.classification === "MISSING" ? "缺失数据的空表结构" : reviewStateLabels[item.reviewState];
  const hasPublishedSource = (summary.value.reviewStateCounts?.PUBLISHED ?? 0) > 0;
  if (hasPublishedSource) return `当前正在查看${selectedLabel}；已发布版本仍可在版本或日期中选择。`;
  if (item.classification === "MISSING") return "当前筛选暂无已发布版本，正在展示缺失数据的空表结构。";
  return item.reviewState === "DRAFT_PENDING"
    ? "当前筛选暂无已发布版本，正在展示待审核草稿。"
    : "当前筛选暂无已发布版本，正在展示来源候选。";
});

function normalizedProvinceCode(region: CatalogRegion) {
  const source = String(region.provinceCode ?? region.regionCode);
  return source.match(/(\d{2})$/)?.[1] ?? source;
}

const visibleProvinces = computed(() => {
  if (!filteringRegions.value || matchingProvinceCounts.value === null) return provinces.value;
  const matching = new Set(Object.keys(matchingProvinceCounts.value));
  return provinces.value.filter(region => matching.has(normalizedProvinceCode(region)));
});

function baseFilters(type: CatalogImportType = catalogType.value) {
  return {
    targetCatalogType: type,
    ...(regionCode.value ? { viewRegionCode: regionCode.value } : {}),
    classification: classification.value,
    issueSeverity: severity.value,
  };
}

function currentListScopeKey() { return catalogReviewRequestKey(baseFilters()); }

function filters(type: CatalogImportType = catalogType.value) {
  const scopeKey = catalogReviewRequestKey(baseFilters(type));
  const expectedGeneration = page.value > 1 && listGenerationScopeKey.value === scopeKey ? listGeneration.value : null;
  return {
    ...baseFilters(type),
    ...(expectedGeneration ? { expectedGeneration } : {}),
    page: page.value,
    pageSize,
  };
}

function resetListPaging() {
  page.value = 1;
  loadedPage.value = 1;
  listGeneration.value = null;
  listGenerationScopeKey.value = "";
}

function clearListForScopeChange() {
  items.value = [];
  total.value = 0;
  summary.value = { candidateCount: 0, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {} };
  matchingProvinceCounts.value = null;
}

function resetDetailPaging() {
  detailPage.value = 1;
  loadedDetailPage.value = 1;
  detailTotal.value = 0;
  detailRevision.value = null;
}

function resetDetail() {
  requestCoordinator.invalidate("detail");
  requestCoordinator.invalidate("candidate");
  requestCoordinator.invalidate("publication");
  requestCoordinator.invalidate("save");
  requestCoordinator.invalidate("publish");
  selectedSummary.value = null;
  selected.value = null;
  draft.value = null;
  publicationPreview.value = null;
  publicationReviewStale.value = false;
  publicationMonthError.value = "";
  working.value = null;
  editing.value = false;
  busy.value = false;
  publicationLoading.value = false;
  interactionLoading.value = false;
  interactionSessionToken += 1;
  editBaseline = "";
  editSessionToken += 1;
  resetDetailPaging();
}

function beginInteraction() {
  interactionLoading.value = true;
  interactionSessionToken += 1;
  return interactionSessionToken;
}

function finishInteraction(token: number) {
  if (token === interactionSessionToken) interactionLoading.value = false;
}

function currentListKey() { return catalogReviewRequestKey(filters()); }

async function loadMetadata() {
  metadataRefreshing.value = true;
  const selectedCountry = countryCode.value;
  const provincesFirst = selectedCountry === "CN" && catalogType.value !== "geo-grid" && formalRegionNavigation.value && !residentialViewOpen.value;
  const selectedMonth = month.value ? `${year.value}-${month.value}` : undefined;
  const requestKey = catalogReviewRequestKey({ catalogType: catalogType.value, regionCode: selectedCountry, businessMonth: selectedMonth });
  const handle = requestCoordinator.begin("metadata", requestKey, 0);
  try {
    const [formalGeo, snapshot] = await Promise.all([
      fetchPublishedGeoOptions(selectedCountry, selectedCountry === 'CN' || residentialViewOpen.value ? undefined : selectedMonth, fetch, handle.signal,
        ...(provincesFirst ? [{ regionScope: "PROVINCES" }] as const : [])),
      selectedCountry === "CN" && !legacyUnavailable.value && !residentialViewOpen.value && !spotViewOpen.value
        ? getCatalogUiSnapshot(catalogType.value, actorId, fetch, handle.signal).catch(value => {
            if (value instanceof CatalogImportApiError && value.status === 503) closeLegacyImport();
            return null;
          })
        : Promise.resolve(null),
    ]);
    requestCoordinator.commit(handle, requestKey, 0, () => {
      countryOptions.value = formalGeo.countries;
      residentialGeo.value=residentialViewOpen.value?formalGeo:null;
      formalMaintenanceAreas.value = formalGeo.priceAreas.map(area=>({objectId:area.priceAreaObjectId,releaseId:area.priceAreaReleaseId,label:area.displayName}));
      const nextRegions = projectRegions(formalGeo, selectedCountry);
      clearProvinceRegions();
      if (JSON.stringify(formalRegions.value) !== JSON.stringify(nextRegions)) formalRegions.value = nextRegions;
      const formalProvinces = formalGeo.regions.filter(item => item.level === "PROVINCE").map(item => ({
        regionCode: item.regionCode, objectId: item.regionObjectId, parentObjectId: item.parentRegionObjectId,
        displayName: item.displayName, level: "PROVINCE" as const, parentRegionCode: selectedCountry,
        provinceCode: item.regionCode, hasChildren: true,
      }));
      if (JSON.stringify(provinces.value) !== JSON.stringify(formalProvinces)) provinces.value = formalProvinces;
      regionGroups.value = snapshot?.regionGroups ?? [];
      const nextAreas = snapshot ? snapshot.priceAreas : formalGeo.priceAreas.map(area => ({
        provinceCode: "", objectId: area.priceAreaObjectId, displayName: area.displayName, cityNames: [], isDefault: false,
      }));
      if(JSON.stringify(publishedAreaOptions.value)!==JSON.stringify(nextAreas))publishedAreaOptions.value=nextAreas;
      priceAreaOptionsError.value = "";
      metadataStale.value = snapshot?.stale ? { generation: snapshot.generation, sourceUpdatedAt: snapshot.sourceUpdatedAt } : null;
    });
  } catch (value) {
    if (!(value instanceof DOMException && value.name === "AbortError") && requestCoordinator.isCurrent(handle, requestKey, 0)) {
      priceAreaOptionsError.value = value instanceof Error ? value.message : "地区读取失败，请重试。";
      error.value = priceAreaOptionsError.value;
    }
  } finally {
    if (requestCoordinator.isCurrent(handle, requestKey, 0)) metadataRefreshing.value = false;
  }
}

async function load() {
  if (legacyUnavailable.value || residentialViewOpen.value || spotViewOpen.value) return;
  listLoading.value = true;
  error.value = "";
  message.value = "";
  const requestKey = currentListKey();
  const scopeKey = currentListScopeKey();
  const previousPage = loadedPage.value;
  const session = editSessionToken;
  const handle = requestCoordinator.begin("list", requestKey, session);
  try {
    const result = await listCatalogImportCandidates(filters(), actorId, fetch, handle.signal);
    const resultSummary = result.summary ?? await getCatalogImportSummary(filters(), actorId);
    const normalizedItems = result.items.map(item => {
      const legacy = item as unknown as CatalogImportCandidate;
      if (legacy.rawPayload) {
        legacyFullCandidates.set(legacy.candidateId, legacy);
        return {
          candidateId: legacy.candidateId,
          targetCatalogType: legacy.targetCatalogType,
          targetCategoryCode: legacy.targetCategoryCode,
          regionCode: String(legacy.rawPayload.regionCode ?? legacy.sourceRecordKey),
          regionDisplayName: String(legacy.rawPayload.displayName ?? legacy.rawPayload.provinceName ?? legacy.sourceRecordKey),
          provinceCode: legacy.provinceCode,
          gridAreaCode: legacy.gridAreaCode,
          priceAreaObjectId: legacy.rawPayload.priceAreaObjectId == null ? null : String(legacy.rawPayload.priceAreaObjectId),
          classification: legacy.classification,
          candidateStatus: legacy.candidateStatus,
          reviewState: legacy.reviewState ?? "SOURCE_CANDIDATE",
          highestIssueSeverity: legacy.issues.find(issue => issue.severity === "BLOCK")?.severity ?? legacy.issues.find(issue => issue.severity === "WARNING")?.severity ?? legacy.issues[0]?.severity ?? null,
          sourceVersion: legacy.sourceVersion,
          candidateRevision: legacy.revision,
          draftRevision: legacy.reviewDraft?.revision ?? null,
          scopeLabel: legacy.scopeLabel ?? "来源范围",
          capabilities: { canEditDraft: legacy.candidateStatus === "ACTIVE" && legacy.classification !== "MISSING", canPublish: legacy.candidateStatus === "ACTIVE" && legacy.classification !== "MISSING" },
        } satisfies CatalogImportCandidateSummary;
      }
      return item;
    });
    const committed = requestCoordinator.commit(handle, requestKey, session, () => {
      items.value = normalizedItems;
      total.value = result.total;
      loadedPage.value = result.page;
      page.value = result.page;
      listGeneration.value = result.listGeneration;
      listGenerationScopeKey.value = scopeKey;
      summary.value = resultSummary;
      matchingProvinceCounts.value = filteringRegions.value ? resultSummary.provinceCodeCounts ?? {} : null;
      if (selectedSummary.value && !normalizedItems.some(item => item.candidateId === selectedSummary.value?.candidateId)) resetDetail();
    });
    if (!committed) return;
    const automaticSource = result.page === 1 && !selectedSummary.value && catalogType.value !== "proxy-tariffs" ? defaultSource(normalizedItems) : null;
    if (automaticSource) {
      listLoading.value = false;
      await choose(automaticSource);
    }
  } catch (value) {
    if (!(value instanceof DOMException && value.name === "AbortError") && requestCoordinator.isCurrent(handle, requestKey, session)) {
      if (value instanceof CatalogImportApiError && value.status === 503) {
        closeLegacyImport(); error.value = ""; return;
      }
      if (value instanceof CatalogImportApiError && value.code === "CATALOG_REVIEW_REFRESH_REQUIRED") page.value = previousPage;
      error.value = value instanceof CatalogImportApiError && value.code === "CATALOG_REVIEW_REFRESH_REQUIRED" ? "数据已更新，请刷新当前结果。" : value instanceof Error ? value.message : "数据读取失败，请重试。";
    }
  } finally {
    if (requestCoordinator.isCurrent(handle, requestKey, session)) listLoading.value = false;
  }
}

function sourcePayload(item: CatalogImportCandidate) { return item.rawPayload as Record<string, unknown>; }
function normalizeTier(value: unknown) {
  const tier = String(value ?? "").toUpperCase();
  return ["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"].includes(tier) ? tier : null;
}

function touPayload(source: Record<string, unknown>): Record<string, unknown> | null {
  const representation = String(source.scheduleRepresentation ?? (Array.isArray(source.months) ? "MONTH_HOUR_12X24" : ""));
  const base = {
    catalogType: "tou-plans",
    scheduleRepresentation: representation,
    provinceCode: String(selected.value?.provinceCode ?? ""),
    gridAreaCode: selected.value?.gridAreaCode == null ? null : String(selected.value.gridAreaCode),
    priceAreaObjectId: source.priceAreaObjectId == null ? null : String(source.priceAreaObjectId),
    effectiveFrom: source.effectiveFrom == null ? null : String(source.effectiveFrom),
    effectiveTo: source.effectiveTo == null ? null : String(source.effectiveTo),
    applicableCities: Array.isArray(source.applicableCities) ? source.applicableCities : [],
    applicableUserCategories: Array.isArray(source.applicableUserCategories) ? source.applicableUserCategories : [],
    applicableUserTypes: Array.isArray(source.applicableUserTypes) ? source.applicableUserTypes : [],
  };
  if (representation === "MONTH_HOUR_12X24" && Array.isArray(source.months)) return { ...base, months: source.months.map(row => Array.isArray(row) ? row.map(normalizeTier) : []) };
  if (representation === "MINUTE_INTERVALS" && Array.isArray(source.periods)) return { ...base, periods: source.periods.map(row => ({ ...row })) };
  return null;
}

function tariffPayload(source: Record<string, unknown>): Record<string, unknown> | null {
  if (!Array.isArray(source.rows)) return null;
  const nullableString = (value: unknown) => value == null || String(value).trim() === "" ? null : String(value);
  return {
    catalogType: "proxy-tariffs",
    provinceCode: String(selected.value?.provinceCode ?? ""),
    gridAreaCode: selected.value?.gridAreaCode == null ? null : String(selected.value.gridAreaCode),
    priceAreaObjectId: source.priceAreaObjectId == null ? null : String(source.priceAreaObjectId),
    effectiveFrom: source.effectiveFrom == null ? null : String(source.effectiveFrom),
    effectiveTo: source.effectiveTo == null ? null : String(source.effectiveTo),
    rows: source.rows.map(value => {
      const row = value as Record<string, unknown>;
      return {
        rowKey: String(row.rowKey ?? ""), city: nullableString(row.city), gridZone: nullableString(row.gridZone), priceAreaObjectId: nullableString(row.priceAreaObjectId), billingPeriod: nullableString(row.billingPeriod),
        userCategory: nullableString(row.userCategory), userType: nullableString(row.userType), voltageLevel: nullableString(row.voltageLevel), billingMode: nullableString(row.billingMode),
        capacityBand: row.capacityBand == null ? null : String(row.capacityBand), pricesCnyPerKwh: row.pricesCnyPerKwh ?? { sharp: null, peak: null, flat: null, valley: null, deepValley: null },
        capacityPriceCnyPerKvaMonth: row.capacityPriceCnyPerKvaMonth == null ? null : String(row.capacityPriceCnyPerKvaMonth),
        demandPriceCnyPerKwMonth: row.demandPriceCnyPerKwMonth == null ? null : String(row.demandPriceCnyPerKwMonth), componentsCnyPerKwh: row.componentsCnyPerKwh ?? {},
        taxIncluded: typeof row.taxIncluded === "boolean" ? row.taxIncluded : true, priceComponent: row.priceComponent == null ? null : String(row.priceComponent),
        dataStatus: row.dataStatus == null ? null : String(row.dataStatus), sourceLevel: row.sourceLevel == null ? null : String(row.sourceLevel), sourceName: row.sourceName == null ? null : String(row.sourceName),
        sourceUrl: row.sourceUrl == null ? null : String(row.sourceUrl), publishDate: row.publishDate == null ? null : String(row.publishDate), collectDate: row.collectDate == null ? null : String(row.collectDate),
      };
    }),
  };
}

function applyTariffDefaults(rows: readonly Record<string, unknown>[], projected: unknown) {
  const firstProjected = Array.isArray(projected) ? projected[0] as Record<string, unknown> | undefined : undefined;
  const first = firstProjected ?? rows[0];
  if (!first) return;
  if (!year.value) year.value = String(first.billingPeriod ?? "").slice(0, 4);
  if (!city.value) city.value = String(first.city ?? "");
  if (!grid.value) grid.value = String(first.gridZone ?? "");
  if (!userCategory.value) userCategory.value = String(first.userCategory ?? "");
  if (!userType.value) userType.value = String(first.userType ?? "");
  if (!voltage.value) voltage.value = String(first.voltageLevel ?? "");
  if (!billingMode.value) billingMode.value = String(first.billingMode ?? "");
  if (!capacityBand.value) capacityBand.value = String(first.capacityBand ?? "");
  if (pendingArea.value?.kind === "city") { city.value = pendingArea.value.value; grid.value = ""; }
  if (pendingArea.value?.kind === "grid") { grid.value = pendingArea.value.value; city.value = ""; }
  pendingArea.value = null;
}

function geoPayload(source: Record<string, unknown>): Record<string, unknown> | null {
  if (!selected.value) return null;
  const raw = selected.value.rawPayload;
  return {
    catalogType: "geo-grid",
    regionCode: String(raw.regionCode ?? selected.value.sourceRecordKey),
    displayName: String(source.displayName ?? ""),
    level: String(raw.level ?? source.level ?? ""),
    parentRegionCode: raw.parentRegionCode == null ? null : String(raw.parentRegionCode),
    active: source.active !== false,
  };
}

function hasDirtyEdit() { return editing.value && working.value !== null && JSON.stringify(working.value) !== editBaseline; }
function allowDiscardDirty() { return !residentialGuard.value && (!hasDirtyEdit() || window.confirm("有未保存的修改。确定放弃并继续吗？")); }

function detailFilters() {
  return {
    page: detailPage.value,
    pageSize: detailPageSize,
    ...(detailPage.value > 1 && detailRevision.value ? { expectedDetailRevision: detailRevision.value } : {}),
    ...(year.value ? { year: Number(year.value) } : {}),
    ...(month.value ? { month: Number(month.value) } : {}),
    ...(city.value ? { city: city.value } : {}),
    ...(grid.value ? { grid: grid.value } : {}),
    ...(userCategory.value ? { userCategory: userCategory.value } : {}),
    ...(userType.value ? { userType: userType.value } : {}),
    ...(billingMode.value ? { billingMode: billingMode.value } : {}),
    ...(voltage.value ? { voltageLevel: voltage.value } : {}),
    ...(capacityBand.value ? { capacityBand: capacityBand.value } : {}),
  };
}

function workingFromView(type: CatalogImportType, rows: readonly Readonly<Record<string, unknown>>[]) {
  if (type === "tou-plans") {
    if (rows.some(row => Array.isArray(row.hourTiers))) {
      const months = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => null as string | null));
      for (const row of rows) {
        const selectedMonth = Number(row.month);
        if (selectedMonth >= 1 && selectedMonth <= 12 && Array.isArray(row.hourTiers)) months[selectedMonth - 1] = [...row.hourTiers] as (string | null)[];
      }
      return { scheduleRepresentation: "MONTH_HOUR_12X24", months };
    }
    if (rows.length > 0) return { scheduleRepresentation: "MINUTE_INTERVALS", periods: rows.map(row => ({ ...row })) };
    return {};
  }
  if (type === "proxy-tariffs") return { rows: rows.map(row => ({ ...row })) };
  return rows[0] ? { ...rows[0] } : {};
}

async function completeTouCandidateView(candidateId: string, signal: AbortSignal): Promise<CatalogCandidateViewPage> {
  const pageSize = 500;
  const baseFilters = { ...detailFilters(), pageSize };
  const first = await getCatalogCandidateView(candidateId, { ...baseFilters, page: 1 }, actorId, fetch, signal);
  const items = [...first.items];
  for (let page = 2; items.length < first.total; page += 1) {
    const next = await getCatalogCandidateView(candidateId, { ...baseFilters, page, expectedDetailRevision: first.detailRevision }, actorId, fetch, signal);
    if (next.detailRevision !== first.detailRevision || !next.items.length) throw new Error("分时时段明细分页发生变化，请重新读取。");
    items.push(...next.items);
  }
  return { ...first, items, page: 1, pageSize: items.length };
}

async function choose(item: CatalogImportCandidateSummary) {
  if (!allowDiscardDirty()) return;
  if (selectedSummary.value?.candidateId !== item.candidateId) resetDetailPaging();
  const session = ++editSessionToken;
  requestCoordinator.invalidate("publication");
  requestCoordinator.invalidate("save");
  requestCoordinator.invalidate("publish");
  busy.value = false;
  selectedSummary.value = item;
  selected.value = null;
  detailOpen.value = false;
  publicationOpen.value = false;
  draft.value = null;
  publicationPreview.value = null;
  publicationReviewStale.value = false;
  publicationMonthError.value = "";
  working.value = null;
  reviewNote.value = "";
  error.value = "";
  message.value = "";
  editing.value = false;
  tariffStructureValid.value = true;
  detailLoading.value = true;
  const requestKey = catalogReviewRequestKey({ candidateId: item.candidateId, ...detailFilters() });
  const handle = requestCoordinator.begin("detail", requestKey, session);
  try {
    const legacy = legacyFullCandidates.get(item.candidateId);
    const view = legacy
      ? { items: item.targetCatalogType === "tou-plans"
          ? Array.isArray(legacy.rawPayload.months) ? (legacy.rawPayload.months as unknown[]).map((hourTiers, index) => ({ month: index + 1, hourTiers })) : (legacy.rawPayload.periods as Readonly<Record<string, unknown>>[] | undefined) ?? []
          : item.targetCatalogType === "proxy-tariffs" ? (legacy.rawPayload.rows as Readonly<Record<string, unknown>>[] | undefined) ?? [] : [legacy.rawPayload],
          detailRevision: `legacy:${legacy.revision}:${legacy.reviewDraft?.revision ?? 0}`,
          total: item.targetCatalogType === "proxy-tariffs" ? ((legacy.rawPayload.rows as unknown[] | undefined)?.length ?? 0) : item.targetCatalogType === "tou-plans" ? ((legacy.rawPayload.months as unknown[] | undefined)?.length ?? (legacy.rawPayload.periods as unknown[] | undefined)?.length ?? 0) : 1,
          page: 1 }
      : item.targetCatalogType === "tou-plans"
        ? await completeTouCandidateView(item.candidateId, handle.signal)
        : await getCatalogCandidateView(item.candidateId, detailFilters(), actorId, fetch, handle.signal);
    requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
      working.value = workingFromView(item.targetCatalogType, view.items);
      detailRevision.value = view.detailRevision;
      detailTotal.value = view.total;
      detailPage.value = view.page;
      loadedDetailPage.value = view.page;
      editBaseline = JSON.stringify(working.value);
      if (item.targetCatalogType === "proxy-tariffs") applyTariffDefaults(rawTariffRows.value, undefined);
    });
  } catch (value) {
    if (value instanceof CatalogImportApiError && value.code === "CATALOG_DETAIL_REFRESH_REQUIRED") detailPage.value = loadedDetailPage.value;
    if (!(value instanceof DOMException && value.name === "AbortError") && selectedSummary.value?.candidateId === item.candidateId) error.value = value instanceof CatalogImportApiError && value.code === "CATALOG_DETAIL_REFRESH_REQUIRED" ? "数据已更新，请刷新当前明细。" : value instanceof Error ? value.message : "详细内容读取失败，请重试。";
  } finally {
    if (requestCoordinator.isCurrent(handle, requestKey, editSessionToken)) detailLoading.value = false;
  }
}

async function previousDetailPage() {
  if (detailPage.value <= 1 || !selectedSummary.value || editing.value) return;
  detailPage.value -= 1;
  await choose(selectedSummary.value);
}

async function nextDetailPage() {
  if (detailPage.value >= Math.max(1, Math.ceil(detailTotal.value / detailPageSize)) || !selectedSummary.value || editing.value) return;
  detailPage.value += 1;
  await choose(selectedSummary.value);
}

async function chooseSource(candidateId: string) {
  const candidate = items.value.find(item => item.candidateId === candidateId);
  if (candidate) await choose(candidate);
}

async function loadFullCandidate(item: CatalogImportCandidateSummary, withDraft: boolean) {
  const session = editSessionToken;
  const requestKey = catalogReviewRequestKey({ candidateId: item.candidateId, candidateRevision: item.candidateRevision, withDraft });
  const handle = requestCoordinator.begin("candidate", requestKey, session);
  const legacy = legacyFullCandidates.get(item.candidateId);
  const [full, loadedDraft] = await Promise.all([
    legacy ? Promise.resolve(legacy) : getCatalogImportCandidate(item.candidateId, actorId, fetch, handle.signal),
    withDraft ? getCatalogImportReviewDraft(item.candidateId, actorId, fetch, handle.signal) : Promise.resolve(null),
  ]);
  const committed = requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
    selected.value = full;
    if (withDraft) draft.value = loadedDraft;
  });
  return committed ? full : null;
}

async function openDetail(item: CatalogImportCandidateSummary) {
  detailReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (selectedSummary.value?.candidateId !== item.candidateId) await choose(item);
  if (selectedSummary.value?.candidateId !== item.candidateId) return;
  if (selected.value?.candidateId !== item.candidateId && !await loadFullCandidate(item, false)) return;
  editing.value = false;
  detailOpen.value = true;
}

async function enterEdit(item: CatalogImportCandidateSummary) {
  if (interactionLoading.value || !item.capabilities.canEditDraft || !allowDiscardDirty()) return;
  const interaction = beginInteraction();
  requestCoordinator.invalidate("publication");
  publicationLoading.value = false;
  publicationOpen.value = false;
  publicationPreview.value = null;
  try {
    if (selectedSummary.value?.candidateId !== item.candidateId) await choose(item);
    if (selectedSummary.value?.candidateId !== item.candidateId) return;
    const full = await loadFullCandidate(item, true);
    if (!full || selectedSummary.value?.candidateId !== item.candidateId) return;
    reviewNote.value = draft.value?.reviewNote ?? "";
    const source = draft.value?.draftPayload ?? sourcePayload(full);
    working.value = item.targetCatalogType === "tou-plans" ? touPayload(source) : item.targetCatalogType === "proxy-tariffs" ? tariffPayload(source) : geoPayload(source);
    editing.value = true;
    editBaseline = JSON.stringify(working.value);
    if (item.targetCatalogType !== "geo-grid" && !publishedPriceAreas.value.length) void loadPublishedPriceAreas();
  } finally {
    finishInteraction(interaction);
  }
}

async function loadPublishedPriceAreas() {
  if (priceAreasLoading.value) return;
  const request = ++priceAreaRequest;
  priceAreasLoading.value = true;
  const selectedCountry = countryCode.value;
  try {
    const [records, formalGeo] = await Promise.all([listAdminCatalog("geo-grid", actorId), fetchPublishedGeoOptions(selectedCountry, month.value ? `${year.value}-${month.value}` : undefined)]);
    if (request !== priceAreaRequest || selectedCountry !== countryCode.value) return;
    const permitted = new Set(formalGeo.priceAreas.map(area => area.priceAreaObjectId));
    const latest = new Map<string, { version: number; status: string; label: string }>();
    for (const record of records) {
      if (record.release.categoryCode !== "PRICE_AREA" || !["PUBLISHED", "INACTIVE"].includes(String(record.release.status))) continue;
      const objectId = String(record.release.objectId ?? "");
      if (!objectId || !permitted.has(objectId)) continue;
      const version = Number(record.release.version ?? 0);
      if (version < (latest.get(objectId)?.version ?? -1)) continue;
      latest.set(objectId, { version, status: String(record.release.status), label: `${String(record.data.displayName ?? record.data.priceAreaCode ?? objectId)} · ${String(record.data.priceAreaCode ?? objectId)}` });
    }
    publishedPriceAreas.value = [...latest].filter(([, value]) => value.status === "PUBLISHED").map(([objectId, value]) => ({ objectId, label: value.label })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
  } catch (value) {
    if (request === priceAreaRequest && selectedCountry === countryCode.value) error.value = value instanceof Error ? `实际电价区域列表加载失败：${value.message}` : "实际电价区域列表加载失败。";
  } finally {
    if (request === priceAreaRequest) priceAreasLoading.value = false;
  }
}

function setPriceAreaObjectId(event: Event) {
  if (!working.value) return;
  const priceAreaObjectId = (event.target as HTMLSelectElement).value || null;
  working.value = { ...working.value, priceAreaObjectId };
}

async function openGeoEdit(item: CatalogImportCandidateSummary) {
  detailReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  await enterEdit(item);
  detailOpen.value = true;
}

async function preparePublication(item: CatalogImportCandidateSummary) {
  if (interactionLoading.value || editing.value || !item.capabilities.canPublish) return;
  if (publicationPreview.value?.candidateId === item.candidateId && publicationPreview.value.publication && selected.value?.candidateId === item.candidateId) {
    publicationOpen.value = true;
    return;
  }
  const interaction = beginInteraction();
  requestCoordinator.invalidate("candidate");
  publicationLoading.value = true;
  error.value = "";
  publicationOpen.value = false;
  publicationPreview.value = null;
  publicationReviewStale.value = false;
  publicationMonthError.value = "";
  try {
    if (selectedSummary.value?.candidateId !== item.candidateId) await choose(item);
    if (selectedSummary.value?.candidateId !== item.candidateId) return;
    const session = editSessionToken;
    const requestKey = catalogReviewRequestKey({ candidateId: item.candidateId, candidateRevision: item.candidateRevision });
    const handle = requestCoordinator.begin("publication", requestKey, session);
    const legacy = legacyFullCandidates.get(item.candidateId);
    const [full, preview] = await Promise.all([
      legacy ? Promise.resolve(legacy) : getCatalogImportCandidate(item.candidateId, actorId, fetch, handle.signal),
      getCatalogPublicationPreview(item.candidateId, actorId, fetch, handle.signal),
    ]);
    if (!requestCoordinator.isCurrent(handle, requestKey, editSessionToken)) return;
    const loadedDraft = preview.targetCatalogType === "tou-plans" && preview.draftRevision !== null && !preview.publication
      ? await getCatalogImportReviewDraft(item.candidateId, actorId, fetch, handle.signal)
      : null;
    requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
      selected.value = full;
      draft.value = loadedDraft;
      publicationPreview.value = preview;
      publicationOpen.value = true;
    });
  } catch (value) {
    if (!(value instanceof DOMException && value.name === "AbortError") && selectedSummary.value?.candidateId === item.candidateId) error.value = value instanceof Error ? value.message : "发布前核对失败，请重试。";
  } finally {
    if (interaction === interactionSessionToken) publicationLoading.value = false;
    finishInteraction(interaction);
  }
}

async function openGeoPublication(item: CatalogImportCandidateSummary) { await preparePublication(item); }

async function openSelectedDetail() {
  if (!selectedSummary.value) return;
  const item = selectedSummary.value;
  detailReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!selected.value && !await loadFullCandidate(item, false)) return;
  if (selectedSummary.value?.candidateId !== item.candidateId) return;
  detailOpen.value = true;
}

async function closeDetail() {
  detailOpen.value = false;
  editing.value = false;
  await nextTick();
  detailReturnFocus?.focus();
  detailReturnFocus = null;
}

async function cancelGeoEdit() {
  if (!selectedSummary.value) return;
  const item = selectedSummary.value;
  await choose(item);
  if (!await loadFullCandidate(item, false)) return;
  detailOpen.value = true;
}

async function save() {
  if (!selected.value || !working.value || !tariffStructureValid.value) return;
  const permitted = new Set(publishedPriceAreas.value.map(area => area.objectId));
  const areaIds = [working.value.priceAreaObjectId, ...(Array.isArray(working.value.rows) ? working.value.rows.map(row => (row as Record<string, unknown>).priceAreaObjectId) : [])]
    .filter((value): value is string => typeof value === "string" && value.length > 0);
  if (priceAreasLoading.value || areaIds.some(objectId => !permitted.has(objectId))) {
    error.value = "草稿里有不属于这个国家的电价区域，请改选后再保存。";
    return;
  }
  const candidateId = selected.value.candidateId;
  const candidateRevision = selected.value.revision;
  const expectedDraftRevision = draft.value?.revision ?? 0;
  const session = editSessionToken;
  const requestKey = catalogReviewRequestKey({ candidateId, candidateRevision, expectedDraftRevision });
  const handle = requestCoordinator.begin("save", requestKey, session);
  const payload = JSON.parse(JSON.stringify(working.value)) as Record<string, unknown>;
  const note = reviewNote.value || null;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    const savedDraft = await saveCatalogImportReviewDraft(candidateId, {
      baseCandidateRevision: candidateRevision,
      expectedDraftRevision,
      draftPayload: payload,
      reviewNote: note,
    }, actorId, fetch, handle.signal);
    requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
      draft.value = savedDraft;
      items.value = items.value.map(item => item.candidateId === candidateId ? { ...item, draftRevision: savedDraft?.revision ?? null, reviewState: "DRAFT_PENDING" as const } : item);
      selectedSummary.value = items.value.find(item => item.candidateId === candidateId) ?? selectedSummary.value;
      editing.value = false;
      editBaseline = JSON.stringify(working.value);
      message.value = `草稿已保存，发布后才会生效。`;
    });
  } catch (value) {
    if (!(value instanceof DOMException && value.name === "AbortError") && selectedSummary.value?.candidateId === candidateId) error.value = value instanceof CatalogImportApiError && value.status === 409 ? "其他人刚刚改过这份草稿，请重新打开后再保存。" : value instanceof Error ? value.message : "草稿保存失败。";
  } finally {
    if (requestCoordinator.isCurrent(handle, requestKey, editSessionToken)) busy.value = false;
  }
}

async function openPublication() { if (selectedSummary.value) await preparePublication(selectedSummary.value); }
function closePublication() {
  if (busy.value) return;
  publicationOpen.value = false;
  requestCoordinator.invalidate("publication");
}
async function updatePublicationEffectiveMonth(effectiveMonth: string) {
  if (!publicationOpen.value || !selected.value || !publicationPreview.value || publicationPreview.value.targetCatalogType !== "tou-plans" || publicationPreview.value.publication || busy.value) return;
  const previouslyStale = publicationReviewStale.value;
  publicationReviewStale.value = true;
  publicationMonthError.value = "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth)) {
    publicationMonthError.value = "请选择从哪个月开始生效。";
    return;
  }
  const candidateId = selected.value.candidateId;
  const candidateRevision = selected.value.revision;
  const expectedDraftRevision = draft.value?.revision ?? 0;
  const previewDraftRevision = publicationPreview.value.draftRevision;
  const retrySavedMonth = previouslyStale && draft.value !== null && previewDraftRevision !== draft.value.revision && draft.value.draftPayload.effectiveFrom === effectiveMonth;
  if (previewDraftRevision !== (draft.value?.revision ?? null) && !previouslyStale) {
    publicationMonthError.value = "其他人刚刚改过这份草稿，请关闭窗口后重新打开。";
    return;
  }
  const payload = touPayload(draft.value?.draftPayload ?? sourcePayload(selected.value));
  if (!payload) {
    publicationMonthError.value = "分时时段还没有填写完整，请核对后再保存。";
    return;
  }
  const session = editSessionToken;
  const requestKey = catalogReviewRequestKey({ candidateId, candidateRevision, expectedDraftRevision, effectiveMonth });
  const handle = requestCoordinator.begin("publication", requestKey, session);
  busy.value = true;
  try {
    const savedDraft = retrySavedMonth ? draft.value : await saveCatalogImportReviewDraft(candidateId, {
        baseCandidateRevision: candidateRevision,
        expectedDraftRevision,
        draftPayload: { ...payload, effectiveFrom: effectiveMonth },
        reviewNote: draft.value?.reviewNote ?? null,
      }, actorId, fetch, handle.signal);
    if (!savedDraft || savedDraft.candidateId !== candidateId) throw new Error("草稿没有保存成功，请重新打开后再试。");
    if (!requestCoordinator.isCurrent(handle, requestKey, editSessionToken)) return;
    requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
      draft.value = savedDraft;
      if (working.value) working.value = { ...working.value, effectiveFrom: effectiveMonth };
      items.value = items.value.map(item => item.candidateId === candidateId ? { ...item, draftRevision: savedDraft.revision, reviewState: "DRAFT_PENDING" as const } : item);
      selectedSummary.value = items.value.find(item => item.candidateId === candidateId) ?? selectedSummary.value;
    });
    const refreshed = await getCatalogPublicationPreview(candidateId, actorId, fetch, handle.signal);
    if (refreshed.candidateId !== candidateId || refreshed.candidateRevision !== candidateRevision || refreshed.draftRevision !== savedDraft.revision) throw new Error("草稿刚刚有变化，请重新打开后再发布。");
    requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
      publicationPreview.value = refreshed;
      publicationReviewStale.value = false;
    });
  } catch (value) {
    if (!(value instanceof DOMException && value.name === "AbortError") && requestCoordinator.isCurrent(handle, requestKey, editSessionToken) && publicationOpen.value) {
      publicationMonthError.value = value instanceof CatalogImportApiError && value.status === 409 ? "其他人刚刚改过这份草稿，请关闭窗口后重新打开。" : value instanceof Error ? value.message : "生效月份没有保存成功，请重试。";
    }
  } finally {
    if (requestCoordinator.isCurrent(handle, requestKey, editSessionToken)) busy.value = false;
  }
}
async function confirmPublication() {
  if (!selected.value || !publicationOpen.value || publicationReviewStale.value || !publicationPreview.value?.canPublish || busy.value) return;
  const candidateId = selected.value.candidateId;
  const preview = publicationPreview.value;
  const session = editSessionToken;
  const requestKey = catalogReviewRequestKey({ candidateId, candidateRevision: preview.candidateRevision, draftRevision: preview.draftRevision, validationSha256: preview.validationSha256 });
  const handle = requestCoordinator.begin("publish", requestKey, session);
  busy.value = true; error.value = ""; message.value = "";
  try {
    const result = await publishCatalogImportCandidate(candidateId, { candidateRevision: preview.candidateRevision, draftRevision: preview.draftRevision, validationSha256: preview.validationSha256 }, actorId, fetch, handle.signal);
    if (!requestCoordinator.commit(handle, requestKey, editSessionToken, () => { publicationOpen.value = false; })) return;
    invalidateFormalCatalogReads();
    resetListPaging();
    await Promise.all([loadMetadata(), load()]);
    if (selectedSummary.value?.candidateId !== candidateId && !items.value.some(item => item.candidateId === candidateId)) return;
    selectedSummary.value = items.value.find(item => item.candidateId === candidateId) ?? selectedSummary.value;
    const refreshed = await getCatalogPublicationPreview(candidateId, actorId, fetch, handle.signal);
    requestCoordinator.commit(handle, requestKey, editSessionToken, () => {
      publicationPreview.value = refreshed;
      message.value = `已发布 ${result.releaseCount} 条，新的测算会使用，已保存的项目不变。`;
    });
  } catch (value) {
    if (!(value instanceof DOMException && value.name === "AbortError") && selectedSummary.value?.candidateId === candidateId) error.value = value instanceof CatalogImportApiError && value.status === 409 ? "内容刚刚有变化，请重新打开后再发布。" : value instanceof Error ? value.message : "发布没有成功，请重试。";
  } finally { if (requestCoordinator.isCurrent(handle, requestKey, editSessionToken)) busy.value = false; }
}

async function switchType() {
  if (!allowDiscardDirty()) return;
  retailViewOpen.value = false;
  selectedPriceAreaId.value = null;
  requestedIndustrialAreaId.value = null;
  annualReadInvalidated = false;
  sourceViewOpen.value = false;
  resetListPaging();
  clearListForScopeChange();
  resetDetail();
  await Promise.all([loadMetadata(), load()]);
}

async function switchCountry(nextCountry: string) {
  if (nextCountry === countryCode.value || !countryOptions.value.some(item => item.countryCode === nextCountry) || !allowDiscardDirty()) return;
  effectiveTimelineAbort?.abort(); publishedTariffAbort?.abort(); areaSelectionAbort?.abort(); ++areaSelectionRequest;
  countryAreaAbort?.abort(); ++countryAreaRequest; verifiedCountryAreaIds.value = new Set();
  effectiveTimeline.value = null; publishedTariffYear.value = null;
  retailAbort?.abort(); retailViewOpen.value = false; retailEffective.value = null;
  selectedPriceAreaId.value = null; administrativeSelection.value = null;
  requestedIndustrialAreaId.value = null;
  annualReadInvalidated = false;
  countryCode.value = nextCountry;
  formalMaintenanceAreas.value=[];
  if (nextCountry !== "CN" && catalogType.value === "proxy-tariffs") catalogType.value = "tou-plans";
  ++priceAreaRequest; priceAreasLoading.value = false;
  regionCode.value = nextCountry === "CN" ? undefined : nextCountry;
  activeProvinceRegionCode.value = undefined;
  externalRegionSelection.value = { requestId: ++regionRequestId, provinceCode: "" };
  provinces.value = []; formalRegions.value = []; clearProvinceRegions(); publishedAreaOptions.value = []; publishedPriceAreas.value = []; regionGroups.value = []; pendingArea.value = null;
  sourceViewOpen.value = false;
  resetListPaging(); clearListForScopeChange(); clearIncompatibleTariffFilters(); resetDetail();
  if(spotViewOpen.value)return;
  await Promise.all([loadMetadata(), load()]);
}

async function selectCatalogType(value: "tou-plans" | "proxy-tariffs") {
  if (catalogType.value === value && !retailViewOpen.value) return;
  retailViewOpen.value = false;
  catalogType.value = value;
  await switchType();
}
async function selectRetailView() {
  if (countryCode.value !== "VN" || !allowDiscardDirty()) return;
  if (catalogType.value !== "tou-plans") { catalogType.value = "tou-plans"; await switchType(); }
  retailViewOpen.value = true;
}

function clearIncompatibleTariffFilters() {
  city.value = ""; grid.value = ""; if(!residentialViewOpen.value)userCategory.value = ""; userType.value = ""; voltage.value = ""; billingMode.value = ""; capacityBand.value = "";
}

async function changeRegion(code: string | undefined, provinceCode: string | undefined, location: PriceAreaAdministrativeSelection | null, origin?: "external") {
  if (!allowDiscardDirty()) return;
  if(code===regionCode.value&&provinceCode===activeProvinceRegionCode.value&&JSON.stringify(location)===JSON.stringify(administrativeSelection.value))return;
  if (origin !== "external") {
    const chosen=proxyNavigation.value?.priceAreas.find(a=>a.objectId===requestedIndustrialAreaId.value);
    const keep=proxyNavigationEnabled.value&&provinceCode===activeProvinceRegionCode.value&&chosen
      &&location?.countyObjectId===administrativeSelection.value?.countyObjectId
      &&(!location?.cityObjectId||chosen.cities.some(c=>c.objectId===location.cityObjectId));
    selectedPriceAreaId.value = null; if(!keep)requestedIndustrialAreaId.value = null;
  }
  annualReadInvalidated = false;
  administrativeSelection.value = location;
  sourceViewOpen.value = false;
  regionCode.value = code ?? (countryCode.value === "CN" ? undefined : countryCode.value);
  activeProvinceRegionCode.value = provinceCode;
  resetListPaging();
  clearListForScopeChange();
  clearIncompatibleTariffFilters();
  resetDetail();
  await load();
}

function selectTariffRegion(selection: RegionSelection) {
  requestedIndustrialAreaId.value=null;
  selectedPriceAreaId.value = null;
  if (selection.kind === "city") pendingArea.value = { kind: "city", value: selection.value };
  else if (selection.kind === "grid") pendingArea.value = { kind: "grid", value: selection.value };
  else pendingArea.value = null;
  externalRegionSelection.value = {
    requestId: ++regionRequestId,
    provinceCode: selection.provinceCode,
    ...(selection.cityNames ? { cityNames: selection.cityNames } : {}),
    ...(selection.kind === "city" && !selection.cityNames ? { cityName: selection.value } : {}),
  };
}
const stopOpening = watch(() => props.openProvince && shellReady.value && countryCode.value === "CN" ? visibleProvinces.value : [], rows => {
  const province = rows.length ? openingProvince(rows) : undefined;
  if (!province) return;
  stopOpening();
  if (!activeProvinceRegionCode.value) selectTariffRegion({ kind: "province", provinceCode: province.regionCode, value: province.displayName });
});
watch(() => activeProvinceRegionCode.value, code => { if (props.openProvince && countryCode.value === "CN") rememberProvince(code); });
function selectLinkedCity(cityName: string | LinkedPriceAreaCity) {
  if (!activeProvinceRegionCode.value || editing.value) return;
  if(typeof cityName!=='string'){
    const linked=proxyNavigation.value?.priceAreas.find(a=>a.objectId===selectedPriceAreaId.value)?.cities.find(c=>c.objectId===cityName.objectId);
    if(!linked||linked.provinceCode!==activeProvinceRegionCode.value)return;
    if(administrativeSelection.value?.cityObjectId===linked.objectId)return;
    externalRegionSelection.value={requestId:++regionRequestId,provinceCode:linked.provinceCode,cityObjectId:linked.objectId};
    return;
  }
  selectTariffRegion({ kind: "city", provinceCode: activeProvinceRegionCode.value, value: cityName });
}

async function filterChanged() {
  if (!allowDiscardDirty()) return;
  resetListPaging();
  clearListForScopeChange();
  resetDetail();
  await load();
  if (filteringRegions.value && activeProvinceRegionCode.value && !visibleProvinces.value.some(region => region.regionCode === activeProvinceRegionCode.value)) {
    externalRegionSelection.value = { requestId: ++regionRequestId, provinceCode: "" };
  }
}
const canEdit = computed(() => selectedSummary.value?.capabilities.canEditDraft === true && working.value !== null);
const canOpenPublication = computed(() => selectedSummary.value?.capabilities.canPublish === true);
const publicationLabel = computed(() => publicationPreview.value?.publication ? `已发布 · ${publicationPreview.value.releaseCount} 条` : "");
// The empty 12 x 24 matrix is presentation scaffolding only. It is never copied
// into a review draft or Platform Catalog when the candidate has no content.
const emptyTouMonths: readonly (readonly null[])[] = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => null));
const touMonths = computed(() => (working.value?.months as (string | null)[][] | undefined) ?? []);
const touPeriods = computed(() => (working.value?.periods as Record<string, unknown>[] | undefined) ?? []);
const touRepresentation = computed(() => String(working.value?.scheduleRepresentation ?? ""));
const touEffectiveMonth = computed(() => {
  if (!editing.value && selectedSummary.value?.reviewState === "PUBLISHED") {
    const publishedMonth = selectedSummary.value.publishedEffectiveMonth ?? "";
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(publishedMonth)) return publishedMonth;
  }
  const value = String(working.value?.effectiveFrom ?? "");
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : "";
});
const touLegacySourceDate = computed(() => {
  const value = String(working.value?.effectiveFrom ?? "");
  return value && !touEffectiveMonth.value ? value : "";
});
const touSourceEffectiveTo = computed(() => String((selected.value?.rawPayload as Record<string, unknown> | undefined)?.effectiveTo ?? ""));
const touEffectiveToExact = computed(() => {
  const value = String(working.value?.effectiveTo ?? "");
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00Z`;
  return value.includes("T") ? value : "等待确认发布";
});
const touPeriodProjectionIssue = computed(() => touRepresentation.value === "MINUTE_INTERVALS" ? projectTouMatrix({ periods: touPeriods.value }).issue : null);
function setMonths(value: (string | null)[][]) { if (working.value) working.value = { ...working.value, months: value }; }
function setTouEffectiveMonth(event: Event) {
  if (working.value) working.value = { ...working.value, effectiveFrom: (event.target as HTMLInputElement).value || null };
}
function setPeriods(value: Record<string, unknown>[]) {
  if (!working.value) return;
  const { months: _months, ...other } = working.value;
  working.value = { ...other, scheduleRepresentation: "MINUTE_INTERVALS", periods: value };
}
function setGeoDisplayName(value: string) { if (working.value) working.value = { ...working.value, displayName: value }; }

const rawTariffRows = computed(() => (working.value?.rows as Record<string, unknown>[] | undefined) ?? []);
const publishedTariffRows = computed(() => (formalMonthUnavailable.value ? [] : publishedTariffYear.value?.items ?? []).map(projectPublishedTariffRow));
const stoppedTariffRows = computed(() => (formalMonthUnavailable.value ? [] : publishedTariffYear.value?.stoppedItems ?? []).map(projectPublishedTariffRow)
  .filter(row => !month.value || row.billingPeriod === `${year.value}-${month.value}`));
const simplifiedV22 = computed(() => officialTariffView.value && publishedTariffRows.value.some(row => Boolean(row.sourceWorkbookSha256)));
watch(simplifiedV22, isV22 => {
  if (isV22 && !userCategory.value) userCategory.value = "工商业用电";
});
const classificationRows = computed(() => catalogType.value === "proxy-tariffs" ? (officialTariffView.value ? publishedTariffRows.value : rawTariffRows.value) : tariffPreviewRows.value);
const filterValues = computed(() => ({ year: year.value, month: month.value, city: city.value, grid: grid.value, userCategory: userCategory.value, userType: userType.value, billingMode: billingMode.value, voltage: voltage.value, capacityBand: capacityBand.value }));
function matchesTariffBusinessDimension(value: unknown, selected: string): boolean {
  return !selected || (officialTariffView.value
    ? normalizeTariffDimension(value) === normalizeTariffDimension(selected)
    : String(value ?? "") === selected);
}
function updateTariffFilter(key: TariffFilterKey, value: string) {
  if (residentialGuard.value) return;
  const wasResidential = residentialViewOpen.value;
  const targets = { year, month, city, grid, userCategory, userType, billingMode, voltage, capacityBand };
  if(targets[key].value===value)return;
  targets[key].value = value;
  if(key==='userCategory' && (wasResidential || residentialViewOpen.value)) {
    retailViewOpen.value=false;sourceViewOpen.value=false;resetDetail();
    userType.value='';voltage.value='';billingMode.value='';capacityBand.value='';
    void loadMetadata();
    if(!residentialViewOpen.value)void load();
    return;
  }
  if(residentialViewOpen.value)return;
  if (!editing.value && selectedSummary.value && !officialCatalogView.value && ["year", "month", "city", "grid", "userCategory", "userType", "billingMode", "voltage", "capacityBand"].includes(key)) {
    resetDetailPaging();
    void choose(selectedSummary.value);
  }
}
const tariffRows = computed(() => (officialTariffView.value ? publishedTariffRows.value : rawTariffRows.value)
  .map((row, index) => ({ ...row, __draftIndex: index }) as Record<string, unknown>)
  .filter(row => (!year.value || String(row.billingPeriod ?? "").startsWith(year.value))
    && (!month.value || String(row.billingPeriod ?? "").endsWith(`-${month.value}`))
    && (!city.value || String(row.city ?? "") === city.value)
    && (officialTariffView.value || !grid.value || String(row.gridZone ?? "") === grid.value)
    && matchesTariffBusinessDimension(row.userCategory, userCategory.value)
    && matchesTariffBusinessDimension(row.userType, userType.value)
    && matchesTariffBusinessDimension(row.voltageLevel, voltage.value)
    && matchesTariffBusinessDimension(row.billingMode, billingMode.value)
    && (simplifiedV22.value || matchesTariffBusinessDimension(row.capacityBand, capacityBand.value))));
const officialTariffGroups = computed(() => {
  const groups = new Map<string, { key: string; label: string; priceComponent: string; rows: Record<string, unknown>[] }>();
  for (const row of tariffRows.value) {
    const dimensions = ["city", "userCategory", "userType", "billingMode", "voltageLevel", "capacityBand", "priceComponent"] as const;
    const key = JSON.stringify(dimensions.map(dimension => ["userCategory", "userType", "billingMode", "voltageLevel", "capacityBand"].includes(dimension)
      ? normalizeTariffDimension(row[dimension]) : row[dimension] ?? null));
    let group = groups.get(key);
    if (!group) {
      const mode = row.billingMode === "CAPACITY_OR_DEMAND" ? "容量/需量计价" : row.billingMode === "ENERGY_ONLY" ? "仅电度计价" : String(row.billingMode ?? "");
      const priceComponent = String(row.priceComponent ?? "");
      const componentLabel = priceComponent === "TOTAL_RETAIL_TOU" ? "主电价（分时总价）" : priceComponent ? `独立组成项：${priceComponent}` : "主电价";
      const parts = [componentLabel, row.city, normalizeTariffDimension(row.userCategory), normalizeTariffDimension(row.userType), mode, normalizeTariffDimension(row.voltageLevel), normalizeTariffDimension(row.capacityBand), row.gridZone ? `电网说明：${row.gridZone}` : null].filter(value => value !== null && value !== undefined && value !== "");
      group = { key, label: parts.map(String).join(" · "), priceComponent, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()].sort((left, right) => {
    const mainRank = (component: string) => component === "TOTAL_RETAIL_TOU" || !component ? 0 : 1;
    const rank = mainRank(left.priceComponent) - mainRank(right.priceComponent);
    const leftPremium = left.label.includes("1.5倍") ? 1 : 0;
    const rightPremium = right.label.includes("1.5倍") ? 1 : 0;
    const monthCoverage = (rows: readonly Record<string, unknown>[]) => new Set(rows.map(row => String(row.billingPeriod ?? ""))).size;
    return rank || leftPremium - rightPremium || monthCoverage(right.rows) - monthCoverage(left.rows) || left.label.localeCompare(right.label, "zh-CN");
  });
});
const selectedTariffSpec = computed(() => officialTariffGroups.value.find(group => group.key === selectedTariffSpecKey.value) ?? officialTariffGroups.value[0] ?? null);
const tariffAreas = (ids: readonly (string | null | undefined)[]) => formalMaintenanceAreas.value.filter(area => ids.includes(area.objectId));
function tariffCreateTarget(billingPeriod: string) {
  // Area resolution skips areas without prices, so an empty month has no answer
  // of its own. Use the explicit choice, or the one area that fills this year.
  const shown = publishedTariffYear.value;
  const areas = tariffAreas([shown?.resolvedPriceAreaByMonth?.[billingPeriod] ?? requestedIndustrialAreaId.value ?? selectedPriceAreaId.value ?? shown?.priceAreaObjectId]);
  return areas.length ? { month: billingPeriod, areas } : null;
}
const newTariffTarget = ref<NewTariffTarget | null>(null);
const newTariffLoading = ref(false);
async function openNewTariff() {
  if (!month.value || newTariffLoading.value) return;
  const billingPeriod = `${year.value}-${month.value}`, location = administrativeSelection.value, country = countryCode.value;
  let target: NewTariffTarget | null = tariffCreateTarget(billingPeriod);
  if (!target) {
    // A year without any price yet: offer the areas this place used last year,
    // otherwise every published area. The administrator always makes the choice.
    newTariffLoading.value = true;
    try {
      const last = Number(year.value) - 1;
      const resolve = createPriceAreaYearResolver(last, country);
      const months = Array.from({ length: 12 }, (_, index) => `${last}-${String(index + 1).padStart(2, "0")}`);
      const answers = location && last >= 2023 ? await Promise.all(months.map(item => resolve(location, item, null))) : [];
      const previous = tariffAreas(answers.map(answer => answer.status === "RESOLVED" ? answer.priceAreaObjectId : null));
      target = { month: billingPeriod, areas: previous.length ? previous : formalMaintenanceAreas.value };
    } catch { target = { month: billingPeriod, areas: formalMaintenanceAreas.value }; }
    finally { newTariffLoading.value = false; }
    if (countryCode.value !== country || administrativeSelection.value !== location || `${year.value}-${month.value}` !== billingPeriod) return;
  }
  newTariffTarget.value = target;
}
watch([countryCode, administrativeSelection, year, month, catalogType], () => { newTariffTarget.value = null; });
function tariffRowChanged(text: string) { newTariffTarget.value = null; message.value = text; invalidateFormalCatalogReads(); }
const uniqueSeries = computed(() => {
  const rows = tariffRows.value;
  const dimensions = new Set(rows.map(row => [row.city, row.gridZone, row.userCategory, row.userType, row.voltageLevel, row.billingMode, row.capacityBand].join("|")));
  const periods = new Set(rows.map(row => String(row.billingPeriod)));
  return rows.length > 0 && dimensions.size === 1 && periods.size === rows.length;
});
function setTariffRows(rows: Record<string, unknown>[]) {
  if (!working.value) return;
  const next = rawTariffRows.value.map(row => ({ ...row }));
  for (const row of rows) {
    const index = Number(row.__draftIndex);
    if (Number.isInteger(index) && next[index]) {
      const { __draftIndex: _index, ...clean } = row;
      next[index] = clean;
    }
  }
  working.value = { ...working.value, rows: next };
}

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
async function previousPage() { if (page.value > 1 && allowDiscardDirty()) { page.value -= 1; resetDetail(); await load(); } }
async function nextPage() { if (page.value < totalPages.value && allowDiscardDirty()) { page.value += 1; resetDetail(); await load(); } }

watch(() => props.initialCatalogType, value => { catalogType.value = value; void switchType(); });
onMounted(async () => {
  shellReady.value = true;
  performance.mark("catalog-review-shell-mount");
  requestAnimationFrame(() => {
    performance.mark("catalog-review-shell-first-paint");
    performance.measure("catalog-review-shell", "catalog-review-shell-mount", "catalog-review-shell-first-paint");
  });
  await Promise.all([loadMetadata(), load()]);
});
</script>

<template>
  <section class="review-workbench" :data-shell-ready="shellReady">
    <RegionCascadeFilter v-if="!spotViewOpen" :actor-id="actorId" :country-code="countryCode" :countries="countryOptions" :country-disabled="!countryOptions.length" :province-row="false" :provinces="provinces" :formal-regions="formalRegionNavigation ? knownRegions : undefined" :load-regions="loadProvinceRegions" :external-selection="externalRegionSelection" :disabled="editing || interactionLoading || residentialGuard" @country="switchCountry" @change="changeRegion">
    <TariffClassificationFilter
      v-if="!mechanismViewOpen && catalogType !== 'geo-grid'"
      :provinces="visibleProvinces"
      :region-groups="regionGroups"
      :selected-region-code="regionCode"
      :selected-province-code="activeProvinceRegionCode"
      :filtering-regions="filteringRegions"
      :disabled="editing || interactionLoading || residentialGuard"
      :include-residential="true"
      :residential-selected="residentialViewOpen"
      :normalize-dimensions="officialTariffView"
      :simplified-v22="simplifiedV22"
      :grid-zone-is-informational="officialTariffView"
      :rows="classificationRows"
      :actual-price-areas="actualPriceAreas"
      :show-actual-price-area-row="proxyNavigationEnabled"
      :actual-price-area-status="!activeProvinceRegionCode ? '请选择省份' : countryAreaLoading ? (month ? '正在读取…' : '正在读取…') : priceAreaOptionsError ? (month ? '本月价区读取失败' : '全年价区读取失败') : (month ? '本月没有电价区域' : '本年没有电价区域')"
      :selected-price-area-id="displayedPriceAreaId"
      :selected-administrative-city-name="administrativeSelection?.cityName ?? null"
      :selected-administrative-city-id="administrativeSelection?.cityObjectId ?? null"
      :values="filterValues"
      @change="updateTariffFilter"
      @select-region="selectTariffRegion"
      @select-price-area="selectPriceArea"
      @select-linked-city="selectLinkedCity"
    />
    </RegionCascadeFilter>
    <template v-if="!spotViewOpen&&!mechanismViewOpen">
    <p v-if="catalogType !== 'geo-grid' && activeProvinceRegionCode && priceAreaOptionsError" class="notice notice--error" role="alert">{{ priceAreaOptionsError }}</p>
    <p v-if="annualMonthAreaMismatch" class="notice notice--warning" role="alert">所选月份的电价区域有变化，请重新选择地区。</p>
    <p v-if="countryCode === 'VN' && catalogType !== 'geo-grid' && activeProvinceRegionCode && !month" class="notice" role="status">请选择月份。</p>
    <p v-if="countryCode === 'VN' && catalogType !== 'geo-grid' && activeProvinceRegionCode && month && countryAreaLoading" class="notice" role="status">正在读取…</p>
    <div v-if="countryCode === 'VN' && catalogType !== 'geo-grid' && !residentialViewOpen" class="catalog-switches" role="group" aria-label="越南电价数据类型">
      <button v-if="!retailViewOpen" type="button" data-retail-view-switch @click="selectRetailView">查看零售分时电价</button>
      <button v-else type="button" data-return-from-retail @click="retailViewOpen = false">返回分时时段</button>
    </div>

    <ReviewStatusSummary v-if="!legacyUnavailable && !officialTariffView && !retailViewOpen && !residentialViewOpen" :summary="summary"/>
    <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p><p v-if="message" class="notice" role="status">{{ message }}</p><p v-if="metadataRefreshing" class="notice" role="status">正在更新…</p><p v-if="metadataStale" class="notice notice--warning" role="status">筛选项更新失败，显示的是上一次读取的内容。</p><p v-if="listLoading" class="notice" role="status">正在读取…</p><p v-if="detailLoading" class="notice" role="status">正在读取当前月份的具体内容…</p><p v-if="interactionLoading" class="notice" role="status">正在准备当前操作，请稍候…</p>

    </template>
    <SpotPriceLibrary v-if="spotViewOpen" :country-code="countryCode" :countries="countryOptions" @country="switchCountry" :actor-id="actorId" @guard-change="residentialGuard=$event"/>
    <ResidentialTariffAdminView v-else-if="residentialViewOpen" class="content-card" :context="residentialContext" @guard-change="residentialGuard=$event" />
    <section v-else-if="retailViewOpen" class="content-card" data-retail-tou-view>
      <header><div><h3>零售分时电价</h3><p>越南 · 生产用电</p></div></header>
      <label class="retail-voltage-picker">电压等级<select v-model="retailVoltageBand" data-retail-voltage-select><option v-for="band in retailVoltageBands" :key="band.code" :value="band.code">{{ band.label }}</option></select></label>
      <p v-if="!month" class="empty-state">请选择月份。</p>
      <p v-else-if="!selectedPriceAreaId" class="empty-state">请选择省级区域及适用的实际电价区域。</p>
      <p v-else-if="retailLoading" role="status">正在读取…</p>
      <p v-if="retailError" class="notice notice--error" role="alert">{{ retailError }}</p>
      <p v-if="retailEffective?.status === 'MISSING'" class="empty-state">这个区域、月份和电压等级还没有零售分时电价。</p>
      <p v-if="retailEffective?.status === 'AMBIGUOUS_MATCH'" class="notice notice--warning" role="alert">这个条件下有多份价格，请核对后只保留一份。</p>
      <table v-if="retailEffective?.status === 'RESOLVED' && retailEffective.record" class="retail-rates-table">
        <caption>{{ retailEffective.billingPeriod }} · {{ retailEffective.record.data.voltageBandLabel }} · {{ retailEffective.record.data.energyUnit }}</caption>
        <thead><tr><th scope="col">尖</th><th scope="col">峰</th><th scope="col">平</th><th scope="col">谷</th><th scope="col">深谷</th></tr></thead>
        <tbody><tr><td>{{ retailRate('SHARP') }}</td><td>{{ retailRate('PEAK') }}</td><td>{{ retailRate('FLAT') }}</td><td>{{ retailRate('VALLEY') }}</td><td>{{ retailRate('DEEP_VALLEY') }}</td></tr></tbody>
      </table>
    </section>
    <section v-else class="content-card">
      <header>
        <h3>{{ labels[catalogType] }}</h3>
        <div class="content-head-actions">
          <span v-if="!officialTariffView && !legacyUnavailable">{{ total }} 条待核对</span>
          <span v-else-if="publishedTariffLoading || (industrialMonthCheck && countryAreaLoading)" role="status">正在读取…</span>
          <span v-else-if="publishedTariffError || priceAreaOptionsError">读取失败</span>
          <span v-else-if="annualMonthAreaMismatch">价区归属待核对</span>
          <span v-else-if="tariffRows.length">{{ tariffRows.length }} 条</span>
        </div>
      </header>
      <p v-if="!officialCatalogView && !listLoading && !items.length" class="empty-state">请先选择省份和电价区域。</p>
      <GeoReviewTable v-if="catalogType === 'geo-grid' && items.length" :items="items" :busy="interactionLoading || publicationLoading" @select="openDetail" @edit="openGeoEdit" @publish="openGeoPublication"/>

      <main v-else-if="catalogType !== 'geo-grid'" class="business-content">
        <div class="content-meta">
          <button v-if="items.length && officialCatalogView" type="button" data-open-source-versions @click="openSourceVersions">查看待核对的导入数据</button>
          <button v-if="sourceViewOpen && !editing" type="button" data-return-to-effective @click="returnToEffective">返回已发布的数据</button>
          <div v-if="items.length && !officialCatalogView" class="source-version-buttons" role="group" aria-label="版本或日期单独查看"><strong>导入批次</strong><button v-for="item in items" :key="item.candidateId" type="button" :data-source-version-button="item.candidateId" :disabled="editing || interactionLoading || publicationLoading" :aria-pressed="selectedSummary?.candidateId === item.candidateId" @click="chooseSource(item.candidateId)">{{ item.regionDisplayName }} · {{ item.sourceVersion }} · {{ sourceStateLabel(item) }}</button></div>
          <template v-if="selectedSummary && !officialCatalogView"><span>{{ selectedSummary.scopeLabel ?? "来源范围" }}</span><span>{{ {VERIFIED_PUBLISHABLE:'可以发布',PENDING_REVIEW:'待核对',MISSING:'缺少数据'}[selectedSummary.classification] }}</span><span v-if="draft">有草稿</span><span v-if="publicationLabel" class="publication-status">{{ publicationLabel }}</span><button type="button" @click="openSelectedDetail">查看来源和待核对的问题</button></template>
        </div>
        <p v-if="defaultSourceNotice && !officialCatalogView" data-default-source-notice class="notice notice--warning" role="status">{{ defaultSourceNotice }}</p>
        <div v-if="selectedSummary && !officialCatalogView" class="price-area-scope" data-price-area-scope>
          <label v-if="editing" class="price-area-picker">实际电价区域<select data-price-area-select :value="String(working?.priceAreaObjectId ?? '')" @change="setPriceAreaObjectId"><option value="">按行政区域使用已发布省级默认区域</option><option v-if="working?.priceAreaObjectId && !publishedPriceAreas.some(area => area.objectId === working?.priceAreaObjectId)" :value="String(working.priceAreaObjectId)">当前指定区域 · {{ working.priceAreaObjectId }}</option><option v-for="area in publishedPriceAreas" :key="area.objectId" :value="area.objectId">{{ area.label }}</option></select><small v-if="catalogType === 'proxy-tariffs'">行内单独指定的区域优先；可在电价明细逐行修改。</small></label>
          <span v-else>实际电价区域：{{ draft?.draftPayload?.priceAreaObjectId ?? selected?.rawPayload?.priceAreaObjectId ?? '按行政区域使用省级默认区域' }}</span>
          <span v-if="priceAreasLoading && editing">正在读取已发布区域…</span>
          <span v-if="selected?.gridAreaCode || selected?.rawPayload?.gridZone">来源电网说明：{{ selected?.rawPayload?.gridZone ?? selected?.gridAreaCode }}（不参与匹配或发布判断）</span>
        </div>

        <template v-if="catalogType === 'tou-plans'">
          <div v-if="officialTouView" data-official-tou-timeline>
            <p v-if="effectiveTimelineLoading || (industrialMonthCheck && countryAreaLoading)" role="status">正在读取 {{ year }} 年分时时段…</p>
            <p v-if="effectiveTimelineError" class="notice notice--error" role="alert">{{ effectiveTimelineError }}</p>
            <p v-for="warning in officialTouWarnings" :key="`${warning.month}:${warning.code}`" class="notice notice--warning" role="status" data-formal-tou-warning>{{ warning.month }}：{{ warning.text }}</p>
            <p v-if="viewedPolicy" data-tou-policy-source>{{viewedPolicy.data.displayName}}</p>
            <TouReviewMatrix v-if="visibleEffectiveTimeline && !displayedTouProjectionIssue" :periods="displayedTouPeriods as any" :editable="false" :selected-month="viewedPolicy ? null : month ? Number(month) : null"/>
            <template v-else-if="visibleEffectiveTimeline"><p class="notice notice--warning" role="alert">{{ displayedTouProjectionIssue }} 下面按原始时间段显示。</p><TouIntervalTable :periods="displayedTouPeriods" :editable="false" :selected-month="viewedPolicy ? null : month ? Number(month) : null"/></template>
            <p v-if="visibleEffectiveTimeline?.sourcePriceAreaObjectId && visibleEffectiveTimeline.sourcePriceAreaObjectId !== visibleEffectiveTimeline.priceAreaObjectId" class="notice" data-shared-tou-source>这个区域使用“{{ touSourceLabel(visibleEffectiveTimeline.sourcePriceAreaObjectId) }}”的分时时段，请在那里修改。</p>
            <div v-if="visibleEffectiveTimeline" class="tou-policy-toolbar"><button data-tou-policy-default type="button" @click="viewedPolicy=null">查看当前使用的时段</button><button type="button" @click="policyEditor?.openNew(countryCode,visibleEffectiveTimeline.sourcePriceAreaObjectId??visibleEffectiveTimeline.priceAreaObjectId)">新增时段</button></div>
            <p v-if="policyError" role="alert">{{policyError}}</p>
            <table v-if="policies.length" class="tou-policy-list" aria-label="分时政策有效期列表"><thead><tr><th>适用时间</th><th>政策文件</th><th>状态</th><th>操作</th></tr></thead><tbody>
              <tr v-for="policy in policies" :key="String(policy.release.releaseId)" data-tou-policy-row><td><button type="button" :data-tou-policy-view="policy.release.releaseId" :aria-pressed="viewedPolicy?.release.releaseId===policy.release.releaseId" @click="viewedPolicy=policy">{{policyPeriod(policy)}}</button></td><td>{{policy.data.displayName}}</td><td>已发布<span v-if="typeof policy.release.stoppedFromMonth==='string'">；{{policy.release.stoppedFromMonth}} 起停用</span></td><td class="tou-policy-actions">
                <button type="button" @click="policyEditor?.openPolicy(policy,countryCode,'EDIT')">编辑</button><button type="button" @click="policyStopTarget=policy;policyStopInput=''" class="danger">停用</button><button type="button" @click="openTouDelete({status:'RESOLVED',releaseId:String(policy.release.releaseId),simulationMonth:String(policy.release.businessMonth)})" class="danger">删除</button>
              </td></tr></tbody></table>
            <section v-if="policyStopTarget" aria-label="选择政策停用月份"><label>从哪个月开始停用<input type="month" v-model="policyStopInput"/></label><button type="button" @click="previewPolicyStop">下一步</button><button type="button" @click="policyStopTarget=null">取消</button></section>
            <TouAreaPlanEditor ref="policyEditor" :actor-id="actorId" embedded @changed="invalidateFormalCatalogReads();loadMetadata();load()"/>
            <TouMonthlyStopPanel v-if="touStopReleaseId" :key="`${touStopReleaseId}:${touStopMonth}`" :release-id="touStopReleaseId" :month="touStopMonth" :actor-id="actorId" :area-labels="publishedAreaOptions" @cancel="closeTouStop" @stopped="handleTouMonthlyStopped"/>
            <TouCurrentDeletePanel v-if="touDeleteReleaseId" :key="`${touDeleteReleaseId}:${touDeleteMonth}`" :release-id="touDeleteReleaseId" :month="touDeleteMonth" :actor-id="actorId" :area-labels="publishedAreaOptions" @cancel="closeTouDelete" @deleted="handleTouCurrentDeleted"/>
          </div>
          <div v-if="!officialTouView && selectedSummary" class="tou-validity">
            <label v-if="editing">生效年月<input data-tou-effective-month type="month" :value="touEffectiveMonth" @change="setTouEffectiveMonth"/></label>
            <span v-else>生效年月：{{ touEffectiveMonth || '待确认' }}</span>
            <span v-if="!touEffectiveMonth" class="validity-warning">请在发布前选择从哪个月开始生效。</span>
            <span v-if="touLegacySourceDate" class="validity-warning">文件日期为 {{ touLegacySourceDate }}，生效月份需要您确认。</span>
            <span v-if="touSourceEffectiveTo" data-tou-source-effective-to>文件写明的截止时间：{{ touSourceEffectiveTo }}</span>
            <span v-if="touEffectiveToExact" data-tou-valid-to-exact>截止时间：{{ touEffectiveToExact }}（不含该时刻）</span>
          </div>
          <div v-if="officialTouView || selectedSummary" class="legend"><i class="sharp"/>尖<i class="peak"/>峰<i class="flat"/>平<i class="valley"/>谷<i class="deep"/>深谷</div>
          <TouReviewMatrix v-if="!officialTouView && selectedSummary && touRepresentation === 'MONTH_HOUR_12X24'" :months="touMonths as any" :editable="editing" :selected-month="month ? Number(month) : null" @update:months="setMonths as any" @update:periods="setPeriods"/>
          <TouReviewMatrix v-else-if="!officialTouView && touRepresentation === 'MINUTE_INTERVALS' && !touPeriodProjectionIssue" :periods="touPeriods" :editable="editing" :selected-month="month ? Number(month) : null" @update:periods="setPeriods"/>
          <template v-else-if="!officialTouView && touRepresentation === 'MINUTE_INTERVALS'"><p class="notice notice--warning" role="alert">{{ touPeriodProjectionIssue }} 下面按原始时间段显示。</p><TouIntervalTable :periods="touPeriods" :editable="false" :selected-month="month ? Number(month) : null"/></template>
          <template v-else-if="!officialTouView">
            <p v-if="items.length" class="empty-state">这里还没有分时时段。</p>
          </template>
          <aside v-if="!officialTouView && selectedSummary?.sourceDataScope === 'STANDARD_DAY_BASE'" data-tou-base-note class="notice tou-base-note">
            这是普通日期的分时时段，节假日等特殊日期的规则没有参与测算。
            <p v-if="selectedSummary.applicabilitySource">适用范围：{{ selectedSummary.applicabilitySource }}</p>
            <p v-if="selectedSummary.specialDateRules">特殊日期规则：{{ selectedSummary.specialDateRules }}</p>
          </aside>
        </template>
        <template v-else>
          <section v-if="officialTariffView" data-official-tariff-year>
            <p v-if="!selectedPriceAreaId && !administrativeSelection" class="empty-state">请先选择省份和电价区域。</p>
            <template v-else>
              <div v-if="countryCode === 'CN'" class="tariff-create-toolbar"><button type="button" data-tariff-create-other :disabled="!month || newTariffLoading || !formalMaintenanceAreas.length" @click="openNewTariff">{{ newTariffLoading ? "正在读取电价区域…" : "新增电价" }}</button><span>{{ month ? `录入 ${year}-${month} 的一条新电价` : "先在上方选择月份，再新增。" }}</span></div>
              <TariffMoreDrawer v-if="newTariffTarget" :month="newTariffTarget.month" :groups="[]" mode="CREATE" :actor-id="actorId" :country-code="countryCode" :create-target="newTariffTarget" @close="newTariffTarget = null" @published="tariffRowChanged('电价已发布，列表已刷新。')"/>
              <p v-if="publishedTariffLoading" role="status">正在读取 {{ year }} 年代理购电价…</p>
              <p v-if="publishedTariffError" class="notice notice--error" role="alert">{{ publishedTariffError }}</p>
              <p v-if="publishedTariffYear && !countryAreaLoading && !priceAreaOptionsError && !annualMonthAreaMismatch && !officialTariffGroups.length" class="empty-state">这个区域在所选{{ month ? '月份' : '年度' }}还没有电价，可以点“新增电价”补充。</p>
              <StoppedTariffList v-if="stoppedTariffRows.length" :rows="stoppedTariffRows" :actor-id="actorId" :country-code="countryCode" @restored="tariffRowChanged('电价已恢复，列表已刷新。')"/>
              <section v-if="selectedTariffSpec" :key="selectedTariffSpec.key" class="tariff-spec-group" data-official-tariff-spec>
                <TariffMonthlyMatrix :rows="selectedTariffSpec.rows" :year="year" :month="month" :editable="false" :actor-id="actorId" :country-code="countryCode" :create-target-for="tariffCreateTarget" @published="tariffRowChanged('电价已发布，列表已刷新。')" @stopped="tariffRowChanged('电价已停用，列表已刷新。')"/>
                <div data-tariff-summary>
                  <div class="official-tariff-toolbar">
                    <label>具体规格（{{ officialTariffGroups.length }}）<select :value="selectedTariffSpec.key" data-tariff-spec-select @change="selectedTariffSpecKey = ($event.target as HTMLSelectElement).value"><option v-for="group in officialTariffGroups" :key="group.key" :value="group.key">{{ group.label }}</option></select></label>
                    <label>趋势价格档<select v-model="priceTier"><option value="sharp">尖</option><option value="peak">峰</option><option value="flat">平</option><option value="valley">谷</option><option value="deepValley">深谷</option></select></label>
                  </div>
                  <h4>{{ selectedTariffSpec.label }}</h4>
                  <TariffTrendChart :rows="selectedTariffSpec.rows" :tier="priceTier"/>
                </div>
                <TariffComponentTable v-if="!simplifiedV22" :rows="selectedTariffSpec.rows" :year="year" :month="month"/>
              </section>
            </template>
          </section>
          <template v-else>
            <div class="trend-toolbar"><label>趋势价格档<select v-model="priceTier"><option value="sharp">尖</option><option value="peak">峰</option><option value="flat">平</option><option value="valley">谷</option><option value="deepValley">深谷</option></select></label></div>
            <TariffTrendChart v-if="uniqueSeries" :rows="tariffRows" :tier="priceTier"/><p v-else class="empty-state">选定用电分类、电压和计价方式后，这里显示价格趋势。</p>
            <TariffMonthlyMatrix :rows="tariffRows" :year="year" :month="month" :editable="editing" @change="setTariffRows"/>
            <V5TariffDisputeReview v-if="selectedSummary?.sourceVersion === 'V5-20260925' && selectedSummary.candidateStatus === 'ACTIVE' && !editing" :candidate-id="selectedSummary.candidateId" :actor-id="actorId" :year="year" :month="month" @published="message = '电价已发布，已保存的项目不变。'; invalidateFormalCatalogReads()" />
            <TariffReviewTable :key="selectedSummary?.candidateId ?? 'empty'" :rows="tariffRows" :price-areas="publishedPriceAreas" :editable="editing" @change="setTariffRows" @validity-change="tariffStructureValid = $event"/>
          </template>
        </template>

        <div v-if="selectedSummary && catalogType !== 'tou-plans' && !officialCatalogView && detailTotal > detailPageSize && !editing" class="pagination detail-pagination"><button type="button" :disabled="detailPage === 1 || detailLoading" @click="previousDetailPage">上一页明细</button><span>明细第 {{ detailPage }} / {{ Math.ceil(detailTotal / detailPageSize) }} 页</span><button data-next-detail-page type="button" :disabled="detailPage >= Math.ceil(detailTotal / detailPageSize) || detailLoading" @click="nextDetailPage">下一页明细</button></div>

        <div v-if="selectedSummary && !officialCatalogView && (canEdit || canOpenPublication)" class="draft-actions"><button v-if="canEdit && !editing" type="button" :disabled="interactionLoading || publicationLoading" @click="enterEdit(selectedSummary!)">编辑</button><template v-if="editing"><label>备注<textarea v-model="reviewNote" rows="2" placeholder="选填"/></label><button type="button" :disabled="busy || !tariffStructureValid" @click="save">保存草稿</button><button class="secondary" type="button" @click="choose(selectedSummary!)">取消修改</button><span v-if="!tariffStructureValid" class="structure-block" role="alert">价格组成填写有误，请核对后再保存。</span></template><button v-if="canOpenPublication && !editing" type="button" data-open-publication :disabled="interactionLoading || publicationLoading" @click="openPublication">{{ publicationPreview?.publication ? '查看发布结果' : '发布' }}</button></div>
      </main>

      <footer v-if="total > pageSize" class="pagination"><button type="button" :disabled="loadedPage === 1 || listLoading" @click="previousPage">上一页</button><span>第 {{ loadedPage }} / {{ totalPages }} 页</span><button data-next-page type="button" :disabled="loadedPage >= totalPages || listLoading" @click="nextPage">下一页</button></footer>
    </section>
    <ProxyTariffRulesPanel v-if="catalogType==='proxy-tariffs'&&!spotViewOpen&&!residentialViewOpen&&!retailViewOpen" :country-code="countryCode" :actor-id="actorId" follow-province :province-object-id="activeProvinceRegionCode ? formalRegions.find(r=>r.regionCode===activeProvinceRegionCode)?.objectId : undefined" @guard-change="residentialGuard=$event" />
    <ReviewDetailDrawer v-if="selected && detailOpen" :candidate="selected" :draft="draft" :editing="editing" :display-name="String(working?.displayName ?? '')" :busy="busy || interactionLoading || publicationLoading" :can-edit="canEdit" :can-publish="canOpenPublication" :publication-label="publicationLabel" @close="closeDetail" @edit="editing = true" @update:display-name="setGeoDisplayName" @save="save" @cancel="cancelGeoEdit" @publish="openPublication"/>
    <PublicationReviewDialog v-if="selected && publicationPreview && publicationOpen" :candidate="selected" :preview="publicationPreview" :busy="busy" :preflight-current="!publicationReviewStale" :month-error="publicationMonthError" @close="closePublication" @confirm="confirmPublication" @update:effective-month="updatePublicationEffectiveMonth"/>
  </section>
</template>

<style scoped>
.range-tools{margin:0 0 .75rem}.range-tools>summary{cursor:pointer;color:var(--yhc-blue-action);font-size:var(--yhc-density-body-font)}.tariff-create-toolbar{display:flex;align-items:center;gap:.75rem;margin:0 0 .65rem;color:var(--yhc-text-muted)}.tariff-create-toolbar button{min-height:var(--yhc-density-control-height);padding:.3rem .8rem;color:#fff;background:var(--yhc-blue-action);border:1px solid var(--yhc-blue-action);border-radius:var(--yhc-radius-control);font:inherit;cursor:pointer}.tariff-create-toolbar button:disabled{opacity:.55;cursor:not-allowed}
.tou-policy-toolbar,.tou-policy-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin:.75rem 0}.tou-policy-list{width:100%;border-collapse:collapse;margin:.75rem 0}.tou-policy-list th,.tou-policy-list td{text-align:left;padding:.65rem;border:1px solid var(--yhc-line);vertical-align:top}.tou-policy-list th{background:var(--yhc-paper)}.tou-policy-list button,.tou-policy-toolbar button{font:inherit;padding:.45rem .7rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:var(--yhc-text);cursor:pointer}.tou-policy-list button[aria-pressed=true]{background:var(--yhc-primary);color:white}.tou-policy-list button:focus-visible,.tou-policy-toolbar button:focus-visible{outline:3px solid var(--yhc-primary);outline-offset:2px}
.review-workbench{width:min(100%,100rem);margin:0 auto;color:var(--yhc-text);font-size:var(--yhc-density-body-font)}
.workbench-head{display:flex;justify-content:space-between;gap:1.25rem;align-items:flex-start;margin-bottom:.75rem}
.workbench-head h2{margin:.25rem 0 .5rem;font-size:clamp(1.5rem,2.5vw,1.625rem);font-weight:700;letter-spacing:-.025em}
.workbench-head p{color:var(--yhc-text-muted)}
.eyebrow{margin:0;color:var(--yhc-blue-700);font:750 .7rem/1 var(--yhc-font-mono);letter-spacing:.1em}
.text-button{min-height:var(--yhc-density-control-height);margin-bottom:.65rem;padding:0;color:var(--yhc-blue-action);background:none;border:0;cursor:pointer}
.review-only{padding:.4rem .65rem;color:var(--yhc-blue-700);font-weight:750;background:var(--yhc-selected-soft);border:1px solid #b9d2e7;border-radius:999px}
.guardrail{display:flex;gap:.65rem;margin-bottom:.75rem;padding:.6rem .75rem;background:var(--yhc-info-bg);border-left:.3rem solid var(--yhc-blue-600);border-radius:var(--yhc-radius-control)}
.guardrail span{color:var(--yhc-text-muted)}
.draft-actions label,.trend-toolbar label,.source-selector{display:grid;gap:.35rem;color:#354b64;font-size:.78rem;font-weight:700}
.draft-actions textarea,.trend-toolbar select,.source-selector select{min-height:var(--yhc-density-control-height);padding:.35rem .55rem;color:var(--yhc-text);font-size:var(--yhc-density-body-font);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
.notice{padding:.55rem .75rem;color:var(--yhc-info);background:var(--yhc-info-bg);border:1px solid #bfd9e6;border-radius:var(--yhc-radius-control)}
.notice--error{color:var(--yhc-danger);background:var(--yhc-danger-bg);border-color:var(--yhc-danger-line)}
.notice--warning{color:#76520d;background:#fff8df;border-color:#e5cb7b}
.tou-base-note{margin-top:.65rem}.tou-base-note p{margin:.3rem 0 0}
.content-card{margin-top:.75rem;padding:var(--yhc-density-panel-padding);background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);box-shadow:var(--yhc-shadow-card)}
.content-card>header{display:flex;justify-content:space-between;gap:.75rem;align-items:end;margin-bottom:.65rem}
.content-card h3{margin:.2rem 0;font-size:1.125rem}
.content-head-actions{display:flex;gap:.75rem;align-items:center}.content-head-actions>span{color:var(--yhc-text-muted)}
.catalog-switches{display:flex;padding:.2rem;background:#eaf3f8;border-radius:var(--yhc-radius-control)}
.catalog-switches button{min-height:var(--yhc-density-control-height);padding:.3rem .7rem;color:#354b64;font-size:var(--yhc-density-body-font);cursor:pointer;background:transparent;border:0;border-radius:7px}
.catalog-switches button[aria-pressed="true"]{color:#fff;background:var(--yhc-blue-700);box-shadow:0 2px 7px rgba(14,42,68,.12)}
.empty-state{padding:1rem;color:var(--yhc-text-muted);text-align:center;background:var(--yhc-paper);border:1px dashed var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
.business-content{min-width:0}.content-meta,.legend{display:flex;gap:.45rem;align-items:center;flex-wrap:wrap;margin-bottom:.55rem}
.content-meta>span{padding:.3rem .5rem;color:#526d80;background:var(--yhc-paper);border-radius:.35rem;font-size:.72rem}
.content-meta>button{min-height:var(--yhc-density-control-height);margin-left:auto;padding:.3rem .6rem;color:var(--yhc-blue-action);font-size:var(--yhc-density-body-font);cursor:pointer;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
.source-version-buttons{display:flex;flex:1 1 100%;gap:.35rem;align-items:center;flex-wrap:wrap}.source-version-buttons strong{margin-right:.25rem;color:#526d80;font-size:var(--yhc-density-caption-font)}.source-version-buttons button{min-height:var(--yhc-density-control-height);padding:.25rem .55rem;color:#526d80;font-size:var(--yhc-density-caption-font);cursor:pointer;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control)}.source-version-buttons button[aria-pressed="true"]{color:#fff;background:var(--yhc-blue-700);border-color:var(--yhc-blue-700)}.source-version-buttons button:disabled{cursor:not-allowed;opacity:.5}.source-version-buttons button:focus-visible,.content-meta>button:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
.effective-month-versions{display:flex;gap:.3rem;flex-wrap:wrap;margin:.45rem 0 .6rem}.effective-month-versions span{padding:.2rem .4rem;color:#526d80;font-size:var(--yhc-density-caption-font);background:var(--yhc-paper);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control)}
.tou-current-delete-actions{display:flex;gap:.35rem;flex-wrap:wrap;margin:.3rem 0}.tou-current-delete-actions button{padding:.25rem .55rem;background:#fff;color:#9b2831;border:1px solid #d9b7ba;border-radius:var(--yhc-radius-control);cursor:pointer;font-size:var(--yhc-density-caption-font)}.tou-current-delete-actions button[aria-pressed="true"]{background:#fff2f2;border-color:#a6262b}
.tariff-spec-group{margin:.7rem 0 1rem;padding:.6rem;background:var(--yhc-paper);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}.tariff-spec-group h4{margin:.15rem 0 .6rem;color:var(--yhc-text-strong);font-size:var(--yhc-density-body-font)}.tariff-spec-group .trend{margin-bottom:.6rem}
.official-tariff-toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(9rem,12rem);gap:.6rem;margin:.6rem 0}.official-tariff-toolbar label{display:grid;gap:.25rem;color:var(--yhc-text-muted);font-size:var(--yhc-density-caption-font);font-weight:700}.official-tariff-toolbar select{width:100%;min-height:var(--yhc-density-control-height);padding:.3rem .5rem;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}@media(max-width:46rem){.official-tariff-toolbar{grid-template-columns:1fr}}
.source-selector{display:flex;align-items:center;grid-auto-flow:column}.source-selector select{min-width:16rem}
.legend i{width:.8rem;height:.8rem;border-radius:.2rem}.legend .sharp{background:#f9d4d7}.legend .peak{background:#ffe3bd}.legend .flat{background:#fff6bf}.legend .valley{background:#dff1dc}.legend .deep{background:#d9e9f5}
.tou-validity{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap;margin-bottom:.55rem;padding:.35rem .55rem;color:var(--yhc-text);font-size:var(--yhc-density-body-font);background:var(--yhc-paper);border-radius:var(--yhc-radius-control)}
.price-area-scope{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap;margin-bottom:.55rem;padding:.35rem .55rem;color:var(--yhc-text);font-size:var(--yhc-density-body-font);background:var(--yhc-paper);border-radius:var(--yhc-radius-control)}.price-area-picker{display:flex;gap:.45rem;align-items:center;font-weight:700}.price-area-picker select{min-height:var(--yhc-density-control-height);max-width:24rem;padding:.25rem .4rem;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
.tou-validity label{display:flex;gap:.45rem;align-items:center;font-weight:700}.tou-validity input{min-height:var(--yhc-density-control-height);padding:.25rem .4rem;font:inherit;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
.tou-validity input:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}.validity-warning{color:#76520d}
.trend-toolbar{display:flex;justify-content:flex-end;margin-bottom:.65rem}.trend-toolbar label{grid-template-columns:auto 9rem;align-items:center}
.draft-actions{display:flex;gap:.6rem;align-items:end;margin-top:.75rem;padding-top:.75rem;border-top:1px solid var(--yhc-line)}.draft-actions label{flex:1}
.draft-actions button{min-height:var(--yhc-density-control-height);padding:.35rem .75rem;color:#fff;font-size:var(--yhc-density-body-font);background:var(--yhc-blue-action);border:1px solid var(--yhc-blue-action);border-radius:var(--yhc-radius-control);cursor:pointer}
.draft-actions .secondary{color:var(--yhc-blue-action);background:var(--yhc-surface);border-color:var(--yhc-control-line)}
.structure-block{color:var(--yhc-danger);font-size:.78rem;font-weight:700}
.head-actions{display:grid;justify-items:end;gap:.6rem}.head-actions button,.pagination button{min-height:var(--yhc-control-height);padding:.55rem .75rem;color:var(--yhc-blue-action);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);cursor:pointer}
.pagination{display:flex;justify-content:center;gap:.75rem;align-items:center;margin-top:1rem}.pagination button:disabled{cursor:not-allowed;opacity:.5}.pagination span{color:var(--yhc-text-muted);font-size:.8rem}
@media(max-width:55rem){.workbench-head,.content-card>header{display:block}.head-actions{justify-items:start;margin-top:1rem}.content-head-actions{justify-content:space-between;margin-top:.75rem}.content-meta{align-items:stretch;flex-direction:column}.content-meta>button{margin-left:0}.source-selector{display:grid;grid-auto-flow:row}.source-selector select{min-width:0}}
@media(max-width:34rem){.draft-actions,.content-head-actions{align-items:stretch;flex-direction:column}.guardrail{flex-direction:column}.catalog-switches{width:100%}.catalog-switches button{flex:1}}
</style>
