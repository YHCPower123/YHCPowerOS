import { catalogFetch, acceptanceTransport } from '../lib/acceptanceSession';
export type CatalogType = "geo-grid" | "tou-plans" | "proxy-tariffs";
type MaintainableCatalogType = CatalogType | "proxy-tariff-rules" | "retail-tou-tariffs" | "mechanism-prices" | "province-carbon-references" | "esg-market-references" | "storage-revenue-references";
export type IssueSeverity = "BLOCK" | "WARNING" | "INFO";
export type CatalogIssue = Readonly<{ severity: IssueSeverity; code: string; message: string; fieldPath: string }>;
export type CatalogRecord = Readonly<{ release: Readonly<Record<string, unknown>>; data: Readonly<Record<string, unknown>> }>;
export type CatalogDraftPayload = Readonly<Record<string, unknown>>;
export type CatalogMonthRange = Readonly<{ countryCode: string; month: string; scopeType: "GLOBAL" | "OEM"; ownerOemId: string | null; priceAreaObjectIds: readonly string[]; dimensions: Readonly<Record<string, readonly (string | boolean | null)[]>> }>;
export type CatalogRangePreview = Readonly<{ fingerprint: string; targetCount: number; changeCount: number; impactedPriceAreaObjectIds: readonly string[]; missingPriceAreaObjectIds?: readonly string[] }>;
export type CatalogRangeGroup = Readonly<{ groupId: string; fingerprint: string; catalogType: string; operation: "CREATE" | "UPDATE"; range: CatalogMonthRange; members: readonly Readonly<{ sourceReleaseId: string | null; record: CatalogRecord }>[] }>;
export type CatalogCreateRow = Readonly<{ schemaVersion: "3.0.0"; draft: CatalogDraftPayload }>;

async function rangeRequest(type: "tou-plans" | "proxy-tariffs", suffix: string, method: string, actorId: string, payload?: unknown, unlockSecret?: string, fetcher: Fetcher = catalogFetch): Promise<unknown> {
  const response = await acceptanceTransport(fetcher)(`/api/v2/admin/catalog/${type}/month-range${suffix}`, { method, headers: unlockSecret ? localDeleteHeaders(actorId, unlockSecret) : actorHeaders(actorId), ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  if (response.ok && response.status === 204) return undefined;
  return decode(response);
}
export async function previewCatalogRange(type: "tou-plans" | "proxy-tariffs", range: CatalogMonthRange, operation: "UPDATE" | "DELETE" | "STOP" | "RESTORE", actorId: string): Promise<CatalogRangePreview> {
  return await rangeRequest(type, "/preview", "POST", actorId, { range, operation, patch: {} }) as CatalogRangePreview;
}
export async function saveCatalogRangeGroup(type: "tou-plans" | "proxy-tariffs", range: CatalogMonthRange, fingerprint: string, actorId: string, groupId?: string, memberPatches?: Readonly<Record<string, unknown>>): Promise<CatalogRangeGroup> {
  return await rangeRequest(type, "/drafts", "POST", actorId, { range, expectedFingerprint: fingerprint, patch: {}, ...(groupId ? { groupId, memberPatches } : {}) }) as CatalogRangeGroup;
}
export async function createCatalogRangeGroup(type: "tou-plans" | "proxy-tariffs", range: CatalogMonthRange, rows: readonly CatalogCreateRow[], actorId: string): Promise<CatalogRangeGroup> {
  return await rangeRequest(type, "/create", "POST", actorId, { range, rows }) as CatalogRangeGroup;
}
export async function getCatalogRangeGroup(type: "tou-plans" | "proxy-tariffs", groupId: string, actorId: string): Promise<CatalogRangeGroup> {
  return await rangeRequest(type, `/drafts/${encodeURIComponent(groupId)}`, "GET", actorId) as CatalogRangeGroup;
}
export async function previewCatalogRangePublication(type: "tou-plans" | "proxy-tariffs", groupId: string, actorId: string): Promise<CatalogRangePreview> {
  return await rangeRequest(type, `/drafts/${encodeURIComponent(groupId)}/publication/preview`, "POST", actorId) as CatalogRangePreview;
}
export async function publishCatalogRangeGroup(type: "tou-plans" | "proxy-tariffs", groupId: string, fingerprint: string, actorId: string): Promise<void> {
  await rangeRequest(type, `/drafts/${encodeURIComponent(groupId)}/publish`, "POST", actorId, { expectedFingerprint: fingerprint });
}
export async function abandonCatalogRangeGroup(type: "tou-plans" | "proxy-tariffs", groupId: string, fingerprint: string, actorId: string): Promise<void> {
  await rangeRequest(type, `/drafts/${encodeURIComponent(groupId)}`, "DELETE", actorId, { expectedFingerprint: fingerprint });
}
export async function confirmCatalogRange(type: "tou-plans" | "proxy-tariffs", range: CatalogMonthRange, operation: "DELETE" | "STOP" | "RESTORE", fingerprint: string, actorId: string, unlockSecret?: string): Promise<void> {
  await rangeRequest(type, operation === "DELETE" ? "" : `/${operation.toLowerCase()}`, operation === "DELETE" ? "DELETE" : "POST", actorId, { range, expectedFingerprint: fingerprint }, unlockSecret);
}
export type ProvincePriceAreaBaselineItem = Readonly<{ provinceObjectId: string; provinceReleaseId: string; provinceCode: string; provinceName: string; priceAreaObjectId: string; priceAreaCode: string | null; bindingObjectId: string; status: "PENDING" | "PUBLISHED" | "CONFLICT" }>;
export type ProvincePriceAreaBaselinePreview = Readonly<{ fingerprint: string; provinceCount: number; pendingCount: number; publishedCount: number; conflictCount: number; items: readonly ProvincePriceAreaBaselineItem[] }>;
export type TouEffectiveMonth = Readonly<{ simulationMonth: string; status: "RESOLVED" | "MISSING" | "STOPPED"; matchType?: "EXACT_COMBINATION" | "AREA_DEFAULT" | null; releaseId: string | null; sourceVersion: string | null; effectiveMonth: string | null; validFrom: string | null; publishedAt: string | null; periods: readonly Readonly<Record<string, unknown>>[]; dataScope?: string | null;
  sourceIssues?: readonly Readonly<{ severity: "BLOCK" | "WARNING" | "INFO"; code: string; sourceId?: string }>[] }>;
export type TouEffectiveYear = Readonly<{ priceAreaObjectId: string; sourcePriceAreaObjectId?: string; resolvedPriceAreaByMonth?: Readonly<Record<string, string | null>>; year: number; months: readonly TouEffectiveMonth[] }>;
export type PublishedTariffYear = Readonly<{ priceAreaObjectId: string; resolvedPriceAreaByMonth?: Readonly<Record<string, string | null>>; year: number; items: readonly CatalogRecord[]; stoppedItems?: readonly CatalogRecord[] }>;
export type RetailTouEffective = Readonly<{ contractVersion: "1.0.0"; countryCode: string; priceAreaObjectId: string;
  billingPeriod: string; usePurpose: "PRODUCTION"; voltageBand: string; status: "RESOLVED" | "MISSING" | "AMBIGUOUS_MATCH";
  record: CatalogRecord | null }>;
export type ResidentialPriceAreaReference = Readonly<{ fromMonth:string; toMonthExclusive:string|null; priceAreaReleaseId:string }>;
export type ResidentialEffective = Readonly<{ status: "RESOLVED" | "MISSING"; record: CatalogRecord | null; priceAreaReference?:ResidentialPriceAreaReference }>;
export type PriceAreaAdministrativeSelection = Readonly<{ provinceObjectId: string; cityObjectId: string | null; countyObjectId: string | null; cityName?: string }>;
export type LinkedPriceAreaCity = Readonly<{ objectId:string;regionCode:string;label:string;provinceObjectId:string;provinceCode:string }>;
export type PriceAreaNavigation = Readonly<{ countryCode:string;businessMonth:string;provinceObjectId:string;
  priceAreas:readonly Readonly<{objectId:string;label:string;compatible:boolean;cities:readonly LinkedPriceAreaCity[]}>[] }>;
export type PriceAreaResolution = Readonly<{ status: "RESOLVED" | "AMBIGUOUS_MATCH" | "NO_EFFECTIVE_RELEASE" | string; priceAreaObjectId: string | null; navigation?:PriceAreaNavigation }>;
export type ResidentialGroupBinding = Readonly<{countryCode:string;objectId:string;regionObjectIds:readonly string[];excludedRegionObjectIds:readonly string[];qualification:string}>;
export type PublishedGeoOptions = Readonly<{ countryCode: string; status: "RESOLVED" | "MISSING";
  residentialGroupBindings?: readonly ResidentialGroupBinding[];
  residentialAreaBindings?: readonly Readonly<{regionObjectId:string;priceAreaObjectId:string;coverageType:'PROVINCE_DEFAULT'|'COMBINATION'}>[];
  countries: readonly Readonly<{ countryCode: string; displayName: string; regionObjectId: string; regionReleaseId: string }>[];
  regions: readonly Readonly<{ regionCode: string; displayName: string; level: "PROVINCE" | "CITY" | "DISTRICT" | "COUNTY";
    regionObjectId: string; regionReleaseId: string; parentRegionObjectId: string | null }>[];
  priceAreas: readonly Readonly<{ priceAreaCode: string; displayName: string; priceAreaObjectId: string; priceAreaReleaseId: string }>[] }>;

export function countryForFormalPriceArea(records: readonly CatalogRecord[], priceAreaObjectId: string): string | null {
  const now = Date.now();
  const effective = (item: CatalogRecord) => {
    const start = item.release.validFrom == null ? null : Date.parse(String(item.release.validFrom));
    const end = item.release.validTo == null ? null : Date.parse(String(item.release.validTo));
    return (start === null || (Number.isFinite(start) && start <= now))
      && (end === null || (Number.isFinite(end) && now < end));
  };
  const regionByRelease = new Map(records.filter(item => item.release.categoryCode === "ADMIN_REGION")
    .map(item => [String(item.release.releaseId), String(item.release.objectId)]));
  const latest = new Map<string, CatalogRecord>();
  for (const item of records.filter(item => ["PUBLISHED", "INACTIVE"].includes(String(item.release.status)) && effective(item))) {
    const key = `${String(item.release.categoryCode)}:${String(item.release.objectId)}`;
    if (Number(item.release.version ?? 0) >= Number(latest.get(key)?.release.version ?? -1)) latest.set(key, item);
  }
  const published = [...latest.values()].filter(item => item.release.status === "PUBLISHED");
  const regions = new Map<string, CatalogRecord>();
  for (const item of published.filter(item => item.release.categoryCode === "ADMIN_REGION")) regions.set(String(item.release.objectId), item);
  const countries = new Set<string>();
  for (const binding of published.filter(item => item.release.categoryCode === "REGION_PRICE_AREA_BINDING"
    && item.data.priceAreaObjectId === priceAreaObjectId)) {
    let regionId = String(binding.data.regionObjectId);
    const seen = new Set<string>();
    while (regionId && !seen.has(regionId)) {
      seen.add(regionId);
      const region = regions.get(regionId);
      if (!region || region.data.active !== true) break;
      if (region.data.level === "COUNTRY") {
        const code = region.data.regionCode;
        if (typeof code === "string" && /^[A-Z]{2}$/.test(code)) countries.add(code);
        break;
      }
      regionId = regionByRelease.get(String(region.data.parentRegionReleaseId)) ?? "";
    }
  }
  return countries.size === 1 ? [...countries][0]! : null;
}

export class CatalogApiError extends Error {
  readonly code: string;
  readonly issues: readonly CatalogIssue[];
  constructor(code: string, message: string, issues: readonly CatalogIssue[]) {
    super(message); this.name = "CatalogApiError"; this.code = code; this.issues = issues;
  }
}

type Fetcher = typeof fetch;
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function actorHeaders(actorId: string): Record<string, string> { return { accept: "application/json", "content-type": "application/json", "X-YHCPower-Actor-Id": actorId }; }
async function decode(response: Response): Promise<unknown> {
  let body: unknown;
  try { body = await response.json(); } catch { throw new CatalogApiError("INVALID_RESPONSE", "后台返回了无法解析的响应。", []); }
  if (!response.ok) {
    const value = isRecord(body) ? body : {};
    const rawDetails = Array.isArray(value.details) ? value.details : [];
    const issues = rawDetails.filter(isRecord).map((detail) => ({ severity: "BLOCK" as const, code: String(detail.code ?? "REQUEST_FAILED"), message: String(detail.message ?? "后台请求失败。"), fieldPath: String(detail.fieldPath ?? "/") }));
    const code = response.status === 401 ? "LOCAL_UNLOCK_REQUIRED" : typeof value.code === "string" ? value.code : "REQUEST_FAILED";
    const message = response.status === 401 ? "删除密码不正确，请重新输入。" :
      typeof value.message === "string" ? value.message :
      value.detail === "Local catalog deletion is unavailable." ? "这台电脑没有开启永久删除。" : "后台请求失败。";
    throw new CatalogApiError(code, message, issues);
  }
  return body;
}

export type CatalogReadScope = Readonly<{countryCode:string;priceAreaObjectId:string;schemaVersion:string;fromMonth:string;toMonthExclusive:string}>;
export async function listAdminCatalog(type: MaintainableCatalogType, actorId: string, fetcher: Fetcher = catalogFetch, signal?:AbortSignal, scope?:CatalogReadScope): Promise<readonly CatalogRecord[]> {
  const query=scope?`?${new URLSearchParams(scope)}`:'';
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog/${type}${query}`, { headers: actorHeaders(actorId),...(signal?{signal}:{}) }));
  if (!isRecord(body) || !Array.isArray(body.items)) throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body.items as CatalogRecord[];
}
/** Without a scope the whole country is returned. Provinces alone, or one province's tree, load far faster. */
export type GeoRegionScope = Readonly<{ regionScope: "PROVINCES" } | { provinceObjectId: string }>;
export async function fetchPublishedGeoOptions(countryCode: string, businessMonth?: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal, scope?: GeoRegionScope): Promise<PublishedGeoOptions> {
  if (businessMonth !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth)) throw new CatalogApiError("INVALID_MONTH", "请选择正确的月份。", []);
  const params = new URLSearchParams({ countryCode, ...(businessMonth ? { businessMonth } : {}), ...scope });
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v2/catalog/geo-grid/options?${params}`, { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || body.countryCode !== countryCode || !Array.isArray(body.countries) || !Array.isArray(body.regions) || !Array.isArray(body.priceAreas))
    throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body as PublishedGeoOptions;
}
export async function fetchTouEffectiveYear(priceAreaObjectId: string, year: number, countryCode: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal, classification?: Readonly<{ userCategory: string; userType: string; billingMode: string; voltageLevel: string }>): Promise<TouEffectiveYear> {
  const params = new URLSearchParams({ priceAreaObjectId, year: String(year), countryCode });
  if (classification) for (const [key, value] of Object.entries(classification)) params.set(key, value);
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v2/catalog/tou-plans/effective-year?${params}`, { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || !Array.isArray(body.months) || body.months.length !== 12) throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body as TouEffectiveYear;
}
export async function fetchRetailTouEffective(countryCode: string, priceAreaObjectId: string, billingPeriod: string,
  voltageBand: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<RetailTouEffective> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(billingPeriod)) throw new CatalogApiError("INVALID_MONTH", "请选择正确的月份。", []);
  const params = new URLSearchParams({ countryCode, priceAreaObjectId, billingPeriod, usePurpose: "PRODUCTION", voltageBand });
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/catalog/retail-tou-tariffs/effective?${params}`,
    { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || body.countryCode !== countryCode || body.priceAreaObjectId !== priceAreaObjectId
    || body.billingPeriod !== billingPeriod || body.usePurpose !== "PRODUCTION" || body.voltageBand !== voltageBand
    || !["RESOLVED", "MISSING", "AMBIGUOUS_MATCH"].includes(String(body.status))
    || (body.status === "RESOLVED" && !isRecord(body.record)))
    throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body as RetailTouEffective;
}
function residentialReferenceMatches(data:Record<string,unknown>, selected:unknown, month:string):boolean {
  if (!('priceAreaReferences' in data)) return selected === undefined;
  const refs=data.priceAreaReferences;
  const yearMonth=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
  if (!Array.isArray(refs)||!refs.length||!refs.every((r):r is ResidentialPriceAreaReference=>isRecord(r)
    &&Object.keys(r).length===3&&yearMonth(r.fromMonth)&&(r.toMonthExclusive===null||yearMonth(r.toMonthExclusive)&&r.toMonthExclusive>r.fromMonth)
    &&typeof r.priceAreaReleaseId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.priceAreaReleaseId)))return false;
  const first=refs[0]!,last=refs[refs.length-1]!;
  if(first.priceAreaReleaseId!==data.priceAreaReleaseId||typeof data.effectiveFromMonth!=='string'||first.fromMonth>data.effectiveFromMonth
    ||refs.some((r,i)=>i>0&&refs[i-1]!.toMonthExclusive!==r.fromMonth)
    ||last.toMonthExclusive!==null&&(typeof data.effectiveToMonthExclusive!=='string'||last.toMonthExclusive<data.effectiveToMonthExclusive))return false;
  const expected=refs.find(r=>r.fromMonth<=month&&(r.toMonthExclusive===null||month<r.toMonthExclusive));
  return Boolean(expected&&isRecord(selected)&&Object.keys(selected).length===3&&selected.fromMonth===expected.fromMonth
    &&selected.toMonthExclusive===expected.toMonthExclusive&&selected.priceAreaReleaseId===expected.priceAreaReleaseId);
}

export async function fetchResidentialEffective(countryCode: string, priceAreaObjectId: string, businessMonth: string,
  schemeCode: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<ResidentialEffective> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth)) throw new CatalogApiError("INVALID_MONTH", "请选择正确的月份。", []);
  // This catalog has one residential voltage band (LT_1_KV), not a customer meter input.
  const params = new URLSearchParams({ countryCode, priceAreaObjectId, businessMonth, schemeCode, voltageKv: "0.22" });
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v2/catalog/retail-tou-tariffs/residential/effective?${params}`,
    { headers: { accept: "application/json" }, ...(signal ? { signal } : {}) }));
  return validateResidentialEffective(body,countryCode,priceAreaObjectId,businessMonth,schemeCode);
}
function validateResidentialEffective(body:unknown,countryCode:string,priceAreaObjectId:string,businessMonth:string,schemeCode:string):ResidentialEffective {
  if (isRecord(body) && body.status === "MISSING" && body.record === null) return { status: "MISSING", record: null };
  if (isRecord(body) && body.status === "RESOLVED" && isRecord(body.record)) {
    const { release, data } = body.record;
    if (isRecord(release) && isRecord(data) && release.schemaVersion === "2.0.0"
      && release.categoryCode === "RETAIL_TOU_TARIFF" && release.status === "PUBLISHED" && release.scopeType === "GLOBAL"
      && data.countryCode === countryCode && data.priceAreaObjectId === priceAreaObjectId && data.schemeCode === schemeCode
      && data.usePurpose === "RESIDENTIAL" && data.voltageBand === "LT_1_KV"
      && residentialReferenceMatches(data,body.priceAreaReference,businessMonth)
      && typeof data.effectiveFromMonth === "string" && data.effectiveFromMonth <= businessMonth
      && (data.effectiveToMonthExclusive === null || (typeof data.effectiveToMonthExclusive === "string" && businessMonth < data.effectiveToMonthExclusive)))
      return body as ResidentialEffective;
  }
  throw new CatalogApiError("INVALID_RESPONSE", "居民电价响应与当前国家、地区、月份或方案不一致。", []);
}
export async function fetchResidentialMonths(countryCode:string,priceAreaObjectId:string,businessMonths:readonly string[],schemeCode:string,fetcher:Fetcher=catalogFetch,signal?:AbortSignal):Promise<{months:readonly (ResidentialEffective&{businessMonth:string})[]}> {
  if(!businessMonths.length||businessMonths.length>12||businessMonths.some(m=>!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)))throw new CatalogApiError('INVALID_MONTH','请选择正确的月份。',[]);
  const params=new URLSearchParams({countryCode,priceAreaObjectId,schemeCode,voltageKv:'0.22'});
  businessMonths.forEach(month=>params.append('businessMonths',month));
  const body=await decode(await acceptanceTransport(fetcher)(`/api/v2/catalog/retail-tou-tariffs/residential/effective?${params}`,{headers:{accept:'application/json'},...(signal?{signal}:{})}));
  if(!isRecord(body)||!Array.isArray(body.months)||body.months.length!==businessMonths.length)throw new CatalogApiError('INVALID_RESPONSE','居民电价月份响应不完整。',[]);
  return {months:body.months.map((item:unknown,index:number)=>{
    const month=businessMonths[index]!;
    if(!isRecord(item)||item.businessMonth!==month)throw new CatalogApiError('INVALID_RESPONSE','居民电价月份顺序不一致。',[]);
    return {businessMonth:month,...validateResidentialEffective(item,countryCode,priceAreaObjectId,month,schemeCode)};
  })};
}
function validatePriceAreaNavigation(body: Record<string, unknown>, countryCode: string, billingMonth: string, provinceObjectId: string) {
  const n=body.navigation;
  if(!isRecord(n)||n.countryCode!==countryCode||n.businessMonth!==billingMonth||n.provinceObjectId!==provinceObjectId||!Array.isArray(n.priceAreas)
    || n.priceAreas.some((a:unknown)=>!isRecord(a)||typeof a.objectId!=='string'||typeof a.label!=='string'||typeof a.compatible!=='boolean'||!Array.isArray(a.cities)
      ||a.cities.some((c:unknown)=>!isRecord(c)||c.provinceObjectId!==provinceObjectId||['objectId','regionCode','label','provinceCode'].some(k=>typeof c[k]!=='string')))
    ||new Set(n.priceAreas.map((a:any)=>a.objectId)).size!==n.priceAreas.length)
    throw new CatalogApiError('INVALID_RESPONSE','实际价区导航与当前国家、地区或月份不一致。',[]);
}
/** Maintenance also finds months whose prices are still incomplete or stopped; users never calculate with those. */
export type GeoCatalogType = 'proxy-tariffs' | 'proxy-tariffs-maintenance' | 'tou-plans';
function geoResolvePath(includeNavigation: boolean, catalogType: GeoCatalogType): string {
  const query = new URLSearchParams();
  if (includeNavigation) query.set('includeNavigation', 'true');
  if (catalogType !== 'proxy-tariffs') query.set('catalogType', catalogType);
  return '/api/v2/catalog/geo-grid/resolve' + (query.size ? '?' + query : '');
}
export async function resolvePublishedPriceArea(selection: PriceAreaAdministrativeSelection, billingMonth: string, countryCode: string, requestedAreaId: string | null = null, fetcher: Fetcher = catalogFetch, signal?: AbortSignal, includeNavigation = false, catalogType: GeoCatalogType = 'proxy-tariffs'): Promise<PriceAreaResolution> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth)) throw new CatalogApiError("INVALID_MONTH", "请选择正确的月份。", []);
  const { provinceObjectId, cityObjectId, countyObjectId } = selection;
  const body = await decode(await acceptanceTransport(fetcher)(geoResolvePath(includeNavigation, catalogType), {
    method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ contractVersion: "2.0.0", countryCode, businessMonth: billingMonth, scope: { scopeType: "GLOBAL", ownerOemId: null }, provinceObjectId, cityObjectId, countyObjectId, gridAreaObjectId: null, priceAreaObjectId: requestedAreaId }),
    ...(signal ? { signal } : {}),
  }));
  if (!isRecord(body) || typeof body.status !== "string" || !(typeof body.priceAreaObjectId === "string" || body.priceAreaObjectId === null)) throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  if(includeNavigation) validatePriceAreaNavigation(body,countryCode,billingMonth,provinceObjectId);
  return body as PriceAreaResolution;
}

/** One interaction's annual resolver. It holds only in-flight/results for this caller's signal. */
export function createPriceAreaYearResolver(year: number, countryCode: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal, includeNavigation = false, catalogType: GeoCatalogType = 'proxy-tariffs') {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const requests = new Map<string, Promise<Map<string, PriceAreaResolution>>>();
  return async (selection: PriceAreaAdministrativeSelection, month: string, requestedAreaId: string | null): Promise<PriceAreaResolution> => {
    if (!months.includes(month)) throw new CatalogApiError('INVALID_MONTH', '查询月份不在本次年度范围内。', []);
    const { provinceObjectId, cityObjectId, countyObjectId } = selection;
    const key = JSON.stringify([provinceObjectId, cityObjectId, countyObjectId, requestedAreaId]);
    let pending = requests.get(key);
    if (!pending) {
      pending = (async () => {
        const body = await decode(await acceptanceTransport(fetcher)(geoResolvePath(includeNavigation, catalogType), {
          method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ contractVersion: '2.0.0', countryCode, businessMonths: months,
            scope: { scopeType: 'GLOBAL', ownerOemId: null }, provinceObjectId, cityObjectId, countyObjectId,
            gridAreaObjectId: null, priceAreaObjectId: requestedAreaId }), ...(signal ? { signal } : {}),
        }));
        const invalid = () => new CatalogApiError('INVALID_RESPONSE', '年度实际电价区域响应与当前国家或月份不一致。', []);
        if (!isRecord(body) || body.contractVersion !== '2.0.0' || body.countryCode !== countryCode
          || !Array.isArray(body.months) || body.months.length !== months.length) throw invalid();
        const results = new Map<string, PriceAreaResolution>();
        for (const item of body.months) {
          if (!isRecord(item) || typeof item.businessMonth !== 'string' || !months.includes(item.businessMonth)
            || results.has(item.businessMonth) || !['RESOLVED', 'STOPPED', 'MISSING', 'NO_EFFECTIVE_RELEASE',
              'AMBIGUOUS_MATCH', 'INCOMPATIBLE_ADMIN_PATH', 'EXPLICIT_PRICE_AREA_INCOMPATIBLE'].includes(String(item.status))
            || !(typeof item.priceAreaObjectId === 'string' || item.priceAreaObjectId === null)
            || (item.status === 'RESOLVED' && typeof item.priceAreaObjectId !== 'string')) throw invalid();
          if(includeNavigation) validatePriceAreaNavigation(item,countryCode,item.businessMonth,provinceObjectId);
          results.set(item.businessMonth, item as PriceAreaResolution);
        }
        return results;
      })();
      requests.set(key, pending);
    }
    return (await pending).get(month)!;
  };
}
export async function fetchPublishedTariffYear(priceAreaObjectId: string, year: number, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<PublishedTariffYear> {
  const params = new URLSearchParams({ priceAreaObjectId, year: String(year) });
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v2/admin/catalog/proxy-tariffs/published-year?${params}`, { headers: actorHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || !Array.isArray(body.items)) throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body as PublishedTariffYear;
}
function localDeleteHeaders(actorId: string, unlockSecret: string): Record<string, string> {
  if (!unlockSecret) throw new CatalogApiError("LOCAL_UNLOCK_REQUIRED", "请输入删除密码。", []);
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(`local-admin:${unlockSecret}`)));
  return { ...actorHeaders(actorId), Authorization: `Basic ${encoded}` };
}
export type TouCurrentDeletePreview = Readonly<{
  targetReleaseId: string; targetObjectId: string; sourcePriceAreaObjectId: string;
  validFrom: string; validTo: string | null; gapValidTo: string | null;
  periodCount: number; affectedTargetPriceAreaObjectIds: readonly string[];
  monthlyStops: readonly Readonly<{ stopId: string; validFrom: string; stoppedAt: string }>[];
  references: Readonly<Record<string, number>>; blocked: boolean; fingerprint: string;
}>;
const touCurrentDeleteBase = "/api/v2/admin/catalog/tou-plans";
export async function stopTouMonthly(releaseId: string, effectiveMonth: string, expectedFingerprint: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<Readonly<{ status: "STOPPED"; targetReleaseId: string; effectiveMonth: string }>> {
  const body = await decode(await acceptanceTransport(fetcher)(`${touCurrentDeleteBase}/${encodeURIComponent(releaseId)}/monthly-stop`, {
    method: "POST", headers: localDeleteHeaders(actorId, unlockSecret), body: JSON.stringify({ effectiveMonth, expectedFingerprint }),
  }));
  if (!isRecord(body) || body.status !== "STOPPED" || body.targetReleaseId !== releaseId || body.effectiveMonth !== effectiveMonth)
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
  return body as Readonly<{ status: "STOPPED"; targetReleaseId: string; effectiveMonth: string }>;
}
export type StoppableCatalogType = "tou-plans" | "storage-revenue-references";
async function changeStop(type: StoppableCatalogType, releaseId: string, month: string | null, actorId: string, fetcher: Fetcher): Promise<void> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v2/admin/catalog/${type}/${encodeURIComponent(releaseId)}/${month ? "stop" : "restore"}`, {
    method: "POST", headers: actorHeaders(actorId), ...(month ? { body: JSON.stringify({ effectiveMonth: month }) } : {}) }));
  if (!isRecord(body) || body.targetReleaseId !== releaseId || body.stoppedFromMonth !== month)
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
}
export const stopCatalogRecord = (type: StoppableCatalogType, releaseId: string, month: string, actorId: string, fetcher: Fetcher = catalogFetch) => changeStop(type, releaseId, month, actorId, fetcher);
export const restoreCatalogRecord = (type: StoppableCatalogType, releaseId: string, actorId: string, fetcher: Fetcher = catalogFetch) => changeStop(type, releaseId, null, actorId, fetcher);
export async function fetchTouSharedAreas(releaseId: string, actorId: string, fetcher: Fetcher = catalogFetch): Promise<readonly string[]> {
  const body = await decode(await acceptanceTransport(fetcher)(`${touCurrentDeleteBase}/${encodeURIComponent(releaseId)}/shared-areas`, { headers: actorHeaders(actorId) }));
  if (!isRecord(body) || !Array.isArray(body.priceAreaObjectIds)) throw new CatalogApiError("INVALID_RESPONSE", "共用区域没有读到，请刷新后重试。", []);
  return body.priceAreaObjectIds as readonly string[];
}
export function stopErrorText(cause: unknown, fallback: string): string {
  const code = cause instanceof CatalogApiError ? cause.code : "";
  return code === "CATALOG_STOP_INVALID_MONTH" ? "停用月份要在这条数据的有效时间内，请重新选择。"
    : code === "VERSION_CONFLICT" ? "内容刚刚有变化，请刷新后重试。" : fallback;
}
export async function previewTouCurrentDelete(releaseId: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<TouCurrentDeletePreview> {
  const body = await decode(await acceptanceTransport(fetcher)(`${touCurrentDeleteBase}/${encodeURIComponent(releaseId)}/current-delete/preview`, { headers: localDeleteHeaders(actorId, unlockSecret) }));
  const validInstant = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
  const validOptionalInstant = (value: unknown) => value === null || validInstant(value);
  const validUuid = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
  const requiredReferenceKeys = ["proxyTariffV3", "reviewRelease", "reviewCandidate", "v22Base"];
  const references = isRecord(body) && isRecord(body.references) ? body.references : null;
  if (!isRecord(body) || body.targetReleaseId !== releaseId || !validUuid(body.targetObjectId) ||
    !/^[0-9a-f]{32}$/.test(String(body.fingerprint)) || typeof body.blocked !== "boolean" ||
    !validUuid(body.sourcePriceAreaObjectId) || !validInstant(body.validFrom) ||
    !validOptionalInstant(body.validTo) || !validOptionalInstant(body.gapValidTo) ||
    !Number.isInteger(body.periodCount) || (body.periodCount as number) < 0 ||
    !Array.isArray(body.monthlyStops) || !body.monthlyStops.every(item => isRecord(item) && validUuid(item.stopId) && validInstant(item.validFrom) && validInstant(item.stoppedAt)) ||
    !Array.isArray(body.affectedTargetPriceAreaObjectIds) || !body.affectedTargetPriceAreaObjectIds.every(validUuid) ||
    !references || !requiredReferenceKeys.every(key => Number.isInteger(references[key]) && (references[key] as number) >= 0) ||
    !Object.values(references).every(value => Number.isInteger(value) && (value as number) >= 0))
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
  return body as TouCurrentDeletePreview;
}
export async function deleteTouCurrentExact(releaseId: string, expectedFingerprint: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<Readonly<{ status: "DELETED"; targetReleaseId: string }>> {
  const body = await decode(await acceptanceTransport(fetcher)(`${touCurrentDeleteBase}/${encodeURIComponent(releaseId)}/current-delete`, {
    method: "DELETE", headers: localDeleteHeaders(actorId, unlockSecret), body: JSON.stringify({ expectedFingerprint }),
  }));
  if (!isRecord(body) || body.status !== "DELETED" || body.targetReleaseId !== releaseId)
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
  return body as Readonly<{ status: "DELETED"; targetReleaseId: string }>;
}
export type TouV4StopPreview = Readonly<{
  targetReleaseId: string; targetPriceAreaObjectId: string; userCategory: string;
  userType: string; billingMode: string; voltageLevel: string;
  effectiveMonth: string; nextFormalValidFrom: string | null;
  blocked: boolean; fingerprint: string;
}>;
export type TouV4DeletePreview = Readonly<{
  targetReleaseId: string; targetObjectId: string; targetPriceAreaObjectId: string;
  userCategory: string; userType: string; billingMode: string; voltageLevel: string;
  validFrom: string; nextFormalValidFrom: string | null;
  dependencies: readonly Readonly<Record<string, unknown>>[];
  reviewReleases: readonly Readonly<Record<string, unknown>>[];
  reviewCandidates: readonly Readonly<Record<string, unknown>>[];
  v5Memberships: readonly Readonly<Record<string, unknown>>[];
  blockedReasons: readonly string[]; blocked: boolean; fingerprint: string;
}>;
function validV4Preview(body: unknown, releaseId: string): body is Record<string, unknown> {
  return isRecord(body) && body.targetReleaseId === releaseId &&
    typeof body.targetPriceAreaObjectId === "string" &&
    ["userCategory", "userType", "billingMode", "voltageLevel"].every(key => typeof body[key] === "string") &&
    typeof body.blocked === "boolean" && /^[0-9a-f]{32}$/.test(String(body.fingerprint));
}
export async function previewTouV4MonthlyStop(releaseId: string, effectiveMonth: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<TouV4StopPreview> {
  const query = new URLSearchParams({ effectiveMonth });
  const body = await decode(await acceptanceTransport(fetcher)(`${touCurrentDeleteBase}/${encodeURIComponent(releaseId)}/monthly-stop/preview?${query}`, { headers: localDeleteHeaders(actorId, unlockSecret) }));
  if (!validV4Preview(body, releaseId) || body.effectiveMonth !== effectiveMonth || !(body.nextFormalValidFrom === null || typeof body.nextFormalValidFrom === "string"))
    throw new CatalogApiError("INVALID_RESPONSE", "分类例外停用预览与所选记录或月份不一致。", []);
  return body as TouV4StopPreview;
}
export async function previewTouV4CurrentDelete(releaseId: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<TouV4DeletePreview> {
  const body = await decode(await acceptanceTransport(fetcher)(`${touCurrentDeleteBase}/${encodeURIComponent(releaseId)}/current-delete/preview`, { headers: localDeleteHeaders(actorId, unlockSecret) }));
  if (!validV4Preview(body, releaseId) || typeof body.targetObjectId !== "string" || typeof body.validFrom !== "string" ||
    !(body.nextFormalValidFrom === null || typeof body.nextFormalValidFrom === "string") ||
    !["dependencies", "reviewReleases", "reviewCandidates", "v5Memberships", "blockedReasons"].every(key => Array.isArray(body[key])))
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
  return body as TouV4DeletePreview;
}
export type GeoBindingCurrentDeletePreview = Readonly<{
  targetReleaseId: string; targetObjectId: string; regionObjectId: string; priceAreaObjectId: string;
  coverageType: string; validFrom: string; validTo: string | null; gapValidTo: string | null;
  nextFormalValidFrom: string | null; otherObjectReleases: readonly Readonly<{ releaseId: string; status: string; validFrom: string }>[];
  references: Readonly<Record<string, number>>; blocked: boolean; fingerprint: string;
}>;
const geoBindingDeleteBase = "/api/v2/admin/catalog/geo-grid/bindings";
export async function previewGeoBindingCurrentDelete(releaseId: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<GeoBindingCurrentDeletePreview> {
  const body = await decode(await acceptanceTransport(fetcher)(`${geoBindingDeleteBase}/${encodeURIComponent(releaseId)}/current-delete/preview`, { headers: localDeleteHeaders(actorId, unlockSecret) }));
  const validUuid = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
  const validInstant = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
  const validOptionalInstant = (value: unknown) => value === null || validInstant(value);
  const references = isRecord(body) && isRecord(body.references) ? body.references : null;
  if (!isRecord(body) || body.targetReleaseId !== releaseId || !validUuid(body.targetObjectId) ||
    !validUuid(body.regionObjectId) || !validUuid(body.priceAreaObjectId) ||
    !["PROVINCE_DEFAULT", "COMBINATION"].includes(String(body.coverageType)) || !validInstant(body.validFrom) ||
    !validOptionalInstant(body.validTo) || !validOptionalInstant(body.gapValidTo) ||
    !validOptionalInstant(body.nextFormalValidFrom) || !Array.isArray(body.otherObjectReleases) ||
    !body.otherObjectReleases.every(item => isRecord(item) && validUuid(item.releaseId) &&
      ["PUBLISHED", "INACTIVE", "DRAFT"].includes(String(item.status)) && validInstant(item.validFrom)) ||
    !references || !["reviewRelease", "reviewCandidate", "v22Base"].every(key => Number.isInteger(references[key]) && (references[key] as number) >= 0) ||
    !Object.values(references).every(value => Number.isInteger(value) && (value as number) >= 0) ||
    typeof body.blocked !== "boolean" || !/^[0-9a-f]{32}$/.test(String(body.fingerprint)))
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
  return body as GeoBindingCurrentDeletePreview;
}
export async function deleteGeoBindingCurrentExact(releaseId: string, expectedFingerprint: string, actorId: string, unlockSecret: string, fetcher: Fetcher = catalogFetch): Promise<Readonly<{ status: "DELETED"; targetReleaseId: string }>> {
  const body = await decode(await acceptanceTransport(fetcher)(`${geoBindingDeleteBase}/${encodeURIComponent(releaseId)}/current-delete`, {
    method: "DELETE", headers: localDeleteHeaders(actorId, unlockSecret), body: JSON.stringify({ expectedFingerprint }),
  }));
  if (!isRecord(body) || body.status !== "DELETED" || body.targetReleaseId !== releaseId)
    throw new CatalogApiError("INVALID_RESPONSE", "内容刚刚有变化，请刷新后重试。", []);
  return body as Readonly<{ status: "DELETED"; targetReleaseId: string }>;
}
export async function createCatalogDraft(type: MaintainableCatalogType, payload: CatalogDraftPayload, actorId: string, schemaVersion: "1.0.0" | "2.0.0" | "3.0.0" | "4.0.0" | "5.0.0" = "1.0.0", fetcher: Fetcher = catalogFetch): Promise<CatalogRecord> {
  const url = schemaVersion === "1.0.0" ? `/api/v1/admin/catalog/${type}` : `/api/v2/admin/catalog/${type}?schemaVersion=${schemaVersion}`;
  return await decode(await acceptanceTransport(fetcher)(url, { method: "POST", headers: actorHeaders(actorId), body: JSON.stringify(payload) })) as CatalogRecord;
}
export async function getAdminCatalog(type: MaintainableCatalogType, releaseId: string, actorId: string, fetcher: Fetcher = catalogFetch): Promise<CatalogRecord> {
  return await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog/${type}/${releaseId}`, { headers: actorHeaders(actorId) })) as CatalogRecord;
}
export async function updateCatalogDraft(type: MaintainableCatalogType, releaseId: string, payload: CatalogDraftPayload, actorId: string, fetcher: Fetcher = catalogFetch): Promise<CatalogRecord> {
  return await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog/${type}/${releaseId}`, { method: "PUT", headers: actorHeaders(actorId), body: JSON.stringify(payload) })) as CatalogRecord;
}
export async function getCatalogValidation(type: MaintainableCatalogType, releaseId: string, actorId: string, fetcher: Fetcher = catalogFetch): Promise<readonly CatalogIssue[]> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog/${type}/${releaseId}/validation`, { headers: actorHeaders(actorId) }));
  if (!isRecord(body) || !Array.isArray(body.issues)) throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body.issues as CatalogIssue[];
}
export type CatalogPolicyPublicationContext={countryCode:string;operation:'NEW'|'CORRECTION';expectedSource:CatalogRecord|null};
export async function catalogAction(type: MaintainableCatalogType, releaseId: string, action: "copy" | "publish" | "inactivate", actorId: string, fetcher: Fetcher = catalogFetch, policyContext?:CatalogPolicyPublicationContext): Promise<CatalogRecord> {
  if(policyContext&&(type!=='tou-plans'||action!=='publish'))throw new CatalogApiError('SCHEMA_INVALID','政策上下文只能用于分时政策发布。',[]);
  return await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog/${type}/${releaseId}/${action}`, { method: "POST", headers: actorHeaders(actorId),...(policyContext?{body:JSON.stringify(policyContext)}:{}) })) as CatalogRecord;
}
export async function previewProvincePriceAreaBaseline(actorId: string, fetcher: Fetcher = catalogFetch): Promise<ProvincePriceAreaBaselinePreview> {
  const body = await decode(await acceptanceTransport(fetcher)("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/preview", { headers: actorHeaders(actorId) }));
  if (!isRecord(body) || !Array.isArray(body.items) || typeof body.fingerprint !== "string") throw new CatalogApiError("INVALID_RESPONSE", "读取的数据不完整，请刷新后重试。", []);
  return body as ProvincePriceAreaBaselinePreview;
}
export async function confirmProvincePriceAreaBaseline(fingerprint: string, actorId: string, fetcher: Fetcher = catalogFetch): Promise<Readonly<{ releaseCount: number; publishedProvinceCount: number }>> {
  return await decode(await acceptanceTransport(fetcher)("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/publish", { method: "POST", headers: actorHeaders(actorId), body: JSON.stringify({ fingerprint }) })) as Readonly<{ releaseCount: number; publishedProvinceCount: number }>;
}
