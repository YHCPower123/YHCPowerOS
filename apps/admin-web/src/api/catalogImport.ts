import { catalogFetch, acceptanceTransport } from '../lib/acceptanceSession';
export type CatalogImportType = "geo-grid" | "tou-plans" | "proxy-tariffs";
export type CatalogImportClassification = "VERIFIED_PUBLISHABLE" | "PENDING_REVIEW" | "MISSING";
export type CatalogImportIssueSeverity = "BLOCK" | "WARNING" | "INFO";
export type CatalogImportIssue = Readonly<{ severity: CatalogImportIssueSeverity; code: string; message: string; fieldPath: string }>;
export type CatalogScopeRelation = "EXACT" | "PROVINCE_SCOPE" | "GRID_SCOPE" | "UNRESOLVED";
export type CatalogRegion = Readonly<{ regionCode: string; objectId?: string; parentObjectId?: string | null; displayName: string; level: "COUNTRY" | "PROVINCE" | "CITY" | "DISTRICT" | "COUNTY"; parentRegionCode: string | null; provinceCode: string | null; hasChildren: boolean }>;
export type CatalogRegionGroup = Readonly<{ groupCode: string; displayName: string; aliases: readonly string[]; provinceCode: string; provinceRegionCode: string; cityRegionCodes: readonly string[]; cityNames: readonly string[]; mappingStatus: "USER_CONFIRMED_REVIEW_ASSOCIATION" }>;
export type SelectedCatalogRegion = CatalogRegion & Readonly<{ path: readonly string[] }>;
export type CatalogReviewDraft = Readonly<{ candidateId: string; baseCandidateRevision: number; draftPayload: Readonly<Record<string, unknown>>; reviewNote: string | null; revision: number; createdAt?: string; createdBy?: string; updatedAt?: string; updatedBy?: string }>;
export type CatalogImportCandidate = Readonly<{
  candidateId: string; batchId: string; targetCatalogType: CatalogImportType; targetCategoryCode: string;
  sourceAssetId: string; sourceLocator: string; sourceVersion: string; sourceSha256: string; sourceRecordKey: string;
  provinceCode: string | null; gridAreaCode: string | null; classification: CatalogImportClassification; candidateStatus: "ACTIVE" | "INVALIDATED";
  rawPayload: Readonly<Record<string, unknown>>; mappedPayload: Readonly<Record<string, unknown>> | null; projectedPayload?: Readonly<Record<string, unknown>> | null;
  scopeRelation?: CatalogScopeRelation; scopeLabel?: string; reviewDraft?: CatalogReviewDraft | null;
  reviewPublication?: CatalogPublishedRevision | null; reviewState?: "SOURCE_CANDIDATE" | "DRAFT_PENDING" | "PUBLISHED";
  conflictGroup: string | null; blockerCodes: readonly string[]; issues: readonly CatalogImportIssue[]; revision: number;
}>;
export type CatalogImportSummary = Readonly<{ candidateCount: number; classificationCounts: Readonly<Record<CatalogImportClassification, number>>; catalogTypeCounts: Readonly<Record<string, number>>; issueSeverityCounts: Readonly<Record<string, number>>; reviewStateCounts?: Readonly<Record<"PUBLISHED" | "DRAFT_PENDING" | "SOURCE_CANDIDATE", number>>; provinceCodeCounts?: Readonly<Record<string, number>> }>;
export type CatalogImportCandidateSummary = Readonly<{
  candidateId: string; targetCatalogType: CatalogImportType; targetCategoryCode: string; regionCode: string | null; regionDisplayName: string;
  provinceCode: string | null; gridAreaCode: string | null; classification: CatalogImportClassification; candidateStatus: "ACTIVE" | "INVALIDATED";
  reviewState: "SOURCE_CANDIDATE" | "DRAFT_PENDING" | "PUBLISHED"; highestIssueSeverity: CatalogImportIssueSeverity | null;
  sourceVersion: string; candidateRevision: number; draftRevision: number | null; scopeLabel: string;
  sourceDataScope?: "STANDARD_DAY_BASE" | null; applicabilitySource?: string | null; specialDateRules?: string | null;
  publishedEffectiveMonth?: string | null;
  priceAreaObjectId?: string | null;
  capabilities: Readonly<{ canEditDraft: boolean; canPublish: boolean }>;
}>;
export type CatalogImportFilters = Readonly<{ targetCatalogType?: CatalogImportType; classification?: CatalogImportClassification | ""; provinceCode?: string; gridAreaCode?: string; issueSeverity?: CatalogImportIssueSeverity | ""; candidateStatus?: "ACTIVE" | "INVALIDATED"; viewRegionCode?: string; expectedGeneration?: string; page?: number; pageSize?: number }>;
export type CatalogImportPage = Readonly<{ items: readonly CatalogImportCandidateSummary[]; total: number; page: number; pageSize: number; summary: CatalogImportSummary; listGeneration: string; selectedRegion: SelectedCatalogRegion | null }>;
export type CatalogUiSnapshot = Readonly<{
  catalogType: CatalogImportType; generation: number; sourceUpdatedAt: string;
  provinces: readonly Readonly<{ regionCode: string; displayName: string }>[];
  regionGroups: readonly CatalogRegionGroup[]; summary: CatalogImportSummary;
  priceAreas: readonly Readonly<{ provinceCode: string; objectId: string; displayName: string; cityNames: readonly string[]; isDefault: boolean }>[];
  stale: boolean; refreshFailed: boolean;
}>;
export type CatalogCandidateViewFilters = Readonly<{
  page?: number; pageSize?: number; expectedDetailRevision?: string; year?: number; month?: number;
  city?: string; grid?: string; userCategory?: string; userType?: string; billingMode?: string; voltageLevel?: string; capacityBand?: string;
}>;
export type CatalogCandidateViewPage = Readonly<{
  candidateId: string; catalogType: CatalogImportType; candidateRevision: number; draftRevision: number | null; detailRevision: string;
  page: number; pageSize: number; total: number; items: readonly Readonly<Record<string, unknown>>[];
}>;
export type SaveCatalogReviewDraft = Readonly<{ baseCandidateRevision: number; expectedDraftRevision: number; draftPayload: Readonly<Record<string, unknown>>; reviewNote: string | null }>;
export type CatalogPublishedRevision = Readonly<{
  publicationId: string; releaseIds: readonly string[]; releaseCount: number; status: "PUBLISHED"; publishedAt: string; publishedBy: string; resolvedBlockerCodes: readonly string[];
  publicationScope?: "CANDIDATE" | "ADMIN_REGION_SUBTREE" | "HIERARCHY_SEMANTICS_RECONCILIATION"; scopeRootRegionCode?: string | null;
  candidateCount?: number; draftCount?: number; descendantDraftCount?: number;
}>;
export type CatalogPublicationPreview = Readonly<{
  candidateId: string; candidateRevision: number; draftRevision: number | null; sourceSha256: string;
  targetCatalogType: CatalogImportType; canPublish: boolean; releaseCount: number; regionLabel: string; regionLevel?: "COUNTRY" | "PROVINCE" | "CITY" | "COUNTY" | null;
  sourceVersion: string; validFrom: string | null; validTo: string | null; validationSha256: string;
  issues: readonly CatalogImportIssue[]; resolvedBlockerCodes: readonly string[];
  publication: CatalogPublishedRevision | null;
  publicationScope?: "CANDIDATE" | "ADMIN_REGION_SUBTREE"; scopeRootRegionCode?: string | null;
  candidateCount?: number; draftCount?: number; descendantDraftCount?: number;
}>;
export type CatalogPublicationResult = Readonly<{ publicationId: string; releaseIds: readonly string[]; releaseCount: number; status: "PUBLISHED"; publishedAt: string; publishedBy: string; idempotent: boolean; resolvedBlockerCodes: readonly string[] }>;
export type V5TariffChoiceOption = Readonly<{
  rowKey: string; sourceLocator: string; pricesCnyPerKwh: Readonly<Record<string, string | null>>;
  capacityPriceCnyPerKvaMonth: string | null; demandPriceCnyPerKwMonth: string | null;
  priceComponent: string | null; gridZone: string | null;
}>;
export type V5TariffChoice = Readonly<{
  businessKey: string; billingPeriod: string; priceAreaCode: string; priceAreaName: string;
  mainPriceConflict: boolean; pendingComponentCodes: readonly string[]; publicationRevision: number;
  publishedRowKey: string | null;
  rowOptions: readonly V5TariffChoiceOption[];
  componentOptions: Readonly<Record<string, readonly Readonly<{ index: number; rowKey: string; energyPrice: string; sourceLocator: string }>[]>>;
}>;
export type V5TariffChoicePage = Readonly<{
  candidateId: string; candidateRevision: number; page: number; pageSize: number; total: number;
  items: readonly V5TariffChoice[];
}>;
export type PublishV5TariffChoice = Readonly<{
  candidateRevision: number; businessKey: string; expectedPublicationRevision: number;
  selectedRowKey: string | null; componentChoices: Readonly<Record<string, number>>;
}>;

type Fetcher = typeof fetch;
export class CatalogImportApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); this.name = "CatalogImportApiError"; }
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function requestHeaders(actorId: string, json = false): Record<string, string> { return { accept: "application/json", ...(json ? { "Content-Type": "application/json" } : {}), "X-YHCPower-Actor-Id": actorId }; }
function query(filters: object): string { const params = new URLSearchParams(); for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== "") params.set(key, String(value)); return params.toString(); }
async function decode(response: Response): Promise<unknown> {
  let body: unknown;
  try { body = await response.json(); } catch { throw new CatalogImportApiError("审查区返回了无法解析的响应。", response.status); }
  if (!response.ok) {
    const message = isRecord(body) && typeof body.message === "string" ? body.message : "审查区请求失败。";
    const code = isRecord(body) && typeof body.code === "string" ? body.code : undefined;
    throw new CatalogImportApiError(message, response.status, code);
  }
  return body;
}
export async function listV5TariffChoices(candidateId: string, filters: { page: number; pageSize: number; year?: number; month?: number }, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<V5TariffChoicePage> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/v5-tariff-choices?${query(filters)}`, { headers: requestHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || body.candidateId !== candidateId || !Array.isArray(body.items) || typeof body.total !== "number" || typeof body.candidateRevision !== "number") throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as V5TariffChoicePage;
}
export async function publishV5TariffChoice(candidateId: string, choice: PublishV5TariffChoice, actorId: string, fetcher: Fetcher = catalogFetch): Promise<Readonly<{ businessKey: string; releaseId: string; publicationRevision: number; status: "PUBLISHED"; pendingComponentCodes: readonly string[] }>> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/v5-tariff-choices/publish`, {
    method: "POST", headers: requestHeaders(actorId, true), body: JSON.stringify(choice),
  }));
  if (!isRecord(body) || body.businessKey !== choice.businessKey || body.status !== "PUBLISHED" || typeof body.releaseId !== "string") throw new Error("读取的数据不完整，请刷新后重试。");
  return body as Readonly<{ businessKey: string; releaseId: string; publicationRevision: number; status: "PUBLISHED"; pendingComponentCodes: readonly string[] }>;
}
export async function listCatalogImportCandidates(filters: CatalogImportFilters, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogImportPage> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates?${query(filters)}`, { headers: requestHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || !Array.isArray(body.items) || typeof body.total !== "number" || typeof body.page !== "number" || typeof body.pageSize !== "number" || !isRecord(body.summary) || typeof body.listGeneration !== "string") throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as CatalogImportPage;
}
export async function getCatalogUiSnapshot(catalogType: CatalogImportType, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogUiSnapshot> {
  const response = await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/ui-snapshot?catalogType=${encodeURIComponent(catalogType)}`, { headers: requestHeaders(actorId), cache: "no-cache", ...(signal ? { signal } : {}) });
  const stale = response.headers.get("X-YHCPower-Snapshot-Refresh") === "failed" || response.headers.get("Warning")?.startsWith("110") === true;
  const body = await decode(response);
  if (!isRecord(body) || body.catalogType !== catalogType || typeof body.generation !== "number" || typeof body.sourceUpdatedAt !== "string" || !Array.isArray(body.provinces) || !Array.isArray(body.regionGroups) || !Array.isArray(body.priceAreas) || !isRecord(body.summary)) throw new Error("读取的数据不完整，请刷新后重试。");
  return { ...(body as unknown as Omit<CatalogUiSnapshot, "stale" | "refreshFailed">), stale, refreshFailed: stale };
}
export async function getCatalogCandidateView(candidateId: string, filters: CatalogCandidateViewFilters, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogCandidateViewPage> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/view?${query(filters)}`, { headers: requestHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || body.candidateId !== candidateId || !Array.isArray(body.items) || typeof body.detailRevision !== "string" || typeof body.total !== "number") throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as CatalogCandidateViewPage;
}
export async function listCatalogImportRegions(parentRegionCode: string, actorId: string, fetcher: Fetcher = catalogFetch): Promise<readonly CatalogRegion[]> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/regions?parentRegionCode=${encodeURIComponent(parentRegionCode)}`, { headers: requestHeaders(actorId) }));
  if (!isRecord(body) || !Array.isArray(body.items)) throw new Error("读取的数据不完整，请刷新后重试。");
  return body.items as CatalogRegion[];
}
export async function listCatalogImportRegionGroups(provinceCode: string | undefined, actorId: string, fetcher: Fetcher = catalogFetch): Promise<readonly CatalogRegionGroup[]> {
  const suffix = provinceCode ? `?provinceCode=${encodeURIComponent(provinceCode)}` : "";
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/region-groups${suffix}`, { headers: requestHeaders(actorId) }));
  if (!isRecord(body) || !Array.isArray(body.items)) throw new Error("读取的数据不完整，请刷新后重试。");
  return body.items as CatalogRegionGroup[];
}
export async function getCatalogImportSummary(filters: CatalogImportFilters, actorId: string, fetcher: Fetcher = catalogFetch): Promise<CatalogImportSummary> {
  const { page: _page, pageSize: _pageSize, ...summaryFilters } = filters;
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/summary?${query(summaryFilters)}`, { headers: requestHeaders(actorId) }));
  if (!isRecord(body) || typeof body.candidateCount !== "number") throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as CatalogImportSummary;
}
export async function getCatalogImportCandidate(candidateId: string, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogImportCandidate> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}`, { headers: requestHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || typeof body.candidateId !== "string") throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as CatalogImportCandidate;
}
export async function getCatalogImportReviewDraft(candidateId: string, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogReviewDraft | null> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/review-draft`, { headers: requestHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || !(body.draft === null || isRecord(body.draft))) throw new Error("读取的数据不完整，请刷新后重试。");
  return body.draft as CatalogReviewDraft | null;
}
export async function saveCatalogImportReviewDraft(candidateId: string, payload: SaveCatalogReviewDraft, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogReviewDraft | null> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/review-draft`, { method: "PUT", headers: requestHeaders(actorId, true), body: JSON.stringify(payload), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || !isRecord(body.draft)) throw new Error("读取的数据不完整，请刷新后重试。");
  return body.draft as CatalogReviewDraft;
}
export async function getCatalogPublicationPreview(candidateId: string, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogPublicationPreview> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/publication-preview`, { headers: requestHeaders(actorId), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || typeof body.canPublish !== "boolean" || !Array.isArray(body.issues) || !Array.isArray(body.resolvedBlockerCodes) || !(body.publication === null || isRecord(body.publication))) throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as CatalogPublicationPreview;
}
export async function publishCatalogImportCandidate(candidateId: string, payload: Readonly<{ candidateRevision: number; draftRevision: number | null; validationSha256: string }>, actorId: string, fetcher: Fetcher = catalogFetch, signal?: AbortSignal): Promise<CatalogPublicationResult> {
  const body = await decode(await acceptanceTransport(fetcher)(`/api/v1/admin/catalog-import/candidates/${encodeURIComponent(candidateId)}/publish`, { method: "POST", headers: requestHeaders(actorId, true), body: JSON.stringify(payload), ...(signal ? { signal } : {}) }));
  if (!isRecord(body) || body.status !== "PUBLISHED" || !Array.isArray(body.releaseIds) || !Array.isArray(body.resolvedBlockerCodes)) throw new Error("读取的数据不完整，请刷新后重试。");
  return body as unknown as CatalogPublicationResult;
}
