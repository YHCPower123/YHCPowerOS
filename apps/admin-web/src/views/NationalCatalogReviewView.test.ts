import { mount, flushPromises } from "@vue/test-utils";
import { beforeEach, expect, it, vi } from "vitest";

import { CatalogImportApiError } from "../api/catalogImport";
import TouCurrentDeletePanel from "../components/catalog-import/TouCurrentDeletePanel.vue";
import NationalCatalogReviewView from "./NationalCatalogReviewView.vue";

const api = vi.hoisted(() => ({
  listCatalogImportCandidates: vi.fn(), listCatalogImportRegions: vi.fn(), listCatalogImportRegionGroups: vi.fn(), getCatalogImportSummary: vi.fn(), getCatalogUiSnapshot: vi.fn(), getCatalogCandidateView: vi.fn(), getCatalogImportCandidate: vi.fn(), getCatalogImportReviewDraft: vi.fn(), saveCatalogImportReviewDraft: vi.fn(), getCatalogPublicationPreview: vi.fn(), publishCatalogImportCandidate: vi.fn(),
}));
const catalogApi = vi.hoisted(() => ({ createPriceAreaYearResolver: vi.fn(), listAdminCatalog: vi.fn(), fetchPublishedGeoOptions: vi.fn(), fetchTouEffectiveYear: vi.fn(), fetchRetailTouEffective: vi.fn(), fetchPublishedTariffYear: vi.fn(), resolvePublishedPriceArea: vi.fn() }));
let formalCnProvinces: readonly { regionCode: string; displayName: string }[] | null = null;
function useFormalCnProvinces(...provinces: { regionCode: string; displayName: string }[]) { formalCnProvinces = provinces; }
vi.mock("../api/catalogImport", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api/catalogImport")>()), ...api }));
vi.mock("../api/catalog", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api/catalog")>()), ...catalogApi }));
vi.mock("../lib/localAuditActor", () => ({ getOrCreateLocalAuditActor: () => "00000000-0000-4000-8000-000000000009" }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((completed, failed) => { resolve = completed; reject = failed; });
  return { promise, resolve, reject };
}

function legacyTouCandidate(candidateId = "tou-interaction") {
  return {
    candidateId, batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: `TOU:${candidateId}`,
    provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", displayName: "旧地区", scheduleRepresentation: "MONTH_HOUR_12X24", months: Array.from({ length: 12 }, () => Array(24).fill("FLAT")) },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 3,
  };
}

function candidateSummary(
  candidateId: string,
  reviewState: "SOURCE_CANDIDATE" | "DRAFT_PENDING" | "PUBLISHED",
  targetCatalogType: "tou-plans" | "proxy-tariffs" = "tou-plans",
) {
  return {
    candidateId,
    targetCatalogType,
    targetCategoryCode: targetCatalogType === "tou-plans" ? "TOU_PLAN" : "PROXY_TARIFF",
    regionCode: `${targetCatalogType}:${candidateId}`,
    regionDisplayName: `${candidateId}地区`,
    provinceCode: "44",
    gridAreaCode: null,
    classification: "PENDING_REVIEW",
    candidateStatus: "ACTIVE",
    reviewState,
    highestIssueSeverity: null,
    sourceVersion: `${candidateId}-v1`,
    candidateRevision: 1,
    draftRevision: reviewState === "DRAFT_PENDING" ? 1 : null,
    scopeLabel: "来源范围",
    capabilities: { canEditDraft: true, canPublish: true },
  } as const;
}

beforeEach(() => { vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
  // Component tests inject month decisions; catalogGeoBatch tests the real batch transport.
  catalogApi.createPriceAreaYearResolver.mockImplementation((_year, country, fetcher, signal) =>
    (selection: unknown, month: string, requested: string | null) => catalogApi.resolvePublishedPriceArea(selection, month, country, requested, fetcher, signal));
  formalCnProvinces = null;
  catalogApi.listAdminCatalog.mockReset().mockResolvedValue([]);
  catalogApi.fetchPublishedGeoOptions.mockReset().mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "country-cn", regionReleaseId: "country-cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "country-vn", regionReleaseId: "country-vn-r" }],
    regions: countryCode === "VN" ? [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "country-vn" }]
      : (formalCnProvinces ?? ((await api.listCatalogImportRegions("CN", "00000000-0000-4000-8000-000000000009")) as { regionCode: string; displayName: string }[]))
        .map(region => ({ regionCode: region.regionCode, displayName: region.displayName, level: "PROVINCE", regionObjectId: region.regionCode,
          regionReleaseId: `${region.regionCode}-r`, parentRegionObjectId: "country-cn" })),
    priceAreas: countryCode === "CN" ? ((await catalogApi.listAdminCatalog("geo-grid")) as { release: { categoryCode: string; objectId: string }; data: { displayName: string; priceAreaCode: string } }[])
      .filter(item => item.release.categoryCode === "PRICE_AREA").map(item => ({ priceAreaCode: item.data.priceAreaCode, displayName: item.data.displayName, priceAreaObjectId: item.release.objectId, priceAreaReleaseId: "test-release" })) : [] }));
  catalogApi.fetchTouEffectiveYear.mockReset();
  catalogApi.fetchRetailTouEffective.mockReset();
  catalogApi.fetchPublishedTariffYear.mockReset();
  catalogApi.resolvePublishedPriceArea.mockReset();
  api.listCatalogImportCandidates.mockReset().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:1" });
  api.listCatalogImportRegions.mockReset().mockResolvedValue([]);
  api.listCatalogImportRegionGroups.mockReset().mockResolvedValue([]);
  api.getCatalogImportSummary.mockReset().mockResolvedValue({ candidateCount: 0, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {} });
  api.getCatalogUiSnapshot.mockReset().mockImplementation(async (catalogType: string) => ({
    catalogType, generation: 1, sourceUpdatedAt: "2026-09-24T00:00:00Z",
    provinces: (await api.listCatalogImportRegions("CN", "00000000-0000-4000-8000-000000000009")).map((item: { regionCode: string; displayName: string }) => ({ regionCode: item.regionCode, displayName: item.displayName })),
    regionGroups: await api.listCatalogImportRegionGroups(undefined, "00000000-0000-4000-8000-000000000009"),
    priceAreas: [],
    summary: await api.getCatalogImportSummary({ targetCatalogType: catalogType }, "00000000-0000-4000-8000-000000000009"),
  }));
  api.getCatalogCandidateView.mockReset().mockImplementation(async (candidateId: string) => ({ candidateId, catalogType: "tou-plans", candidateRevision: 1, draftRevision: null, detailRevision: "detail-1", page: 1, pageSize: 500, total: 0, items: [] }));
  api.getCatalogImportCandidate.mockReset();
  api.getCatalogImportReviewDraft.mockReset().mockResolvedValue(null);
  api.saveCatalogImportReviewDraft.mockReset();
  api.getCatalogPublicationPreview.mockReset().mockResolvedValue({ candidateId: "c1", candidateRevision: 1, draftRevision: null, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: false, releaseCount: 0, regionLabel: "44", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [{ severity: "BLOCK", code: "REGION_RELEASE_NOT_PUBLISHED", message: "省级行政区尚未发布", fieldPath: "/region" }], resolvedBlockerCodes: [], publication: null });
  api.publishCatalogImportCandidate.mockReset();
});

it("offers formal countries, defaults to CN, and clears the old province when switching to VN", async () => {
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN"
    ? [{ regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true }]
    : []);
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  const country = wrapper.get<HTMLSelectElement>('[data-country-select]');
  expect(country.element.value).toBe("CN");
  expect(country.findAll("option").map(option => option.element.value)).toEqual(["CN", "VN"]);
  await wrapper.get('[data-region-cascade] select').setValue("CN_P_44");
  await country.setValue("VN");
  await flushPromises();
  expect(catalogApi.fetchPublishedGeoOptions).toHaveBeenCalledWith("VN", undefined, expect.anything(), expect.any(AbortSignal));
  expect(wrapper.get<HTMLSelectElement>('[data-region-cascade] select').element.value).toBe("");
  expect(wrapper.get('[data-region-cascade]').text()).toContain("河内市");
  expect(wrapper.get('[data-region-cascade]').text()).not.toContain("广东省");
});

it("shows VN retail TOU as its own formal view and preserves zero without a CN proxy fallback", async () => {
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
    regions: countryCode === "VN" ? [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" }] : [],
    priceAreas: countryCode === "VN" ? [{ priceAreaCode: "VN_HANOI", displayName: "河内供电区域", priceAreaObjectId: "area-vn", priceAreaReleaseId: "area-r" }] : [] }));
  catalogApi.resolvePublishedPriceArea.mockResolvedValue({ status: "RESOLVED", priceAreaObjectId: "area-vn" });
  catalogApi.fetchRetailTouEffective.mockResolvedValue({ contractVersion: "1.0.0", countryCode: "VN", priceAreaObjectId: "area-vn",
    billingPeriod: "2025-07", usePurpose: "PRODUCTION", voltageBand: "LT_6_KV", status: "RESOLVED",
    record: { release: { sourceRefs: [{ locator: "secret-source-locator" }] }, data: { voltageBandLabel: "不足 6 kV", energyUnit: "VND/kWh", rates: [{ tierCode: "PEAK", energyPrice: "0" }, { tierCode: "FLAT", energyPrice: "1987" }] } } });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  await wrapper.get('[data-region-cascade] select').setValue("VN_HN"); await flushPromises();
  await wrapper.get('[data-retail-view-switch]').trigger("click"); await flushPromises();
  expect(wrapper.get('[data-retail-tou-view]').text()).toContain("请选择查询月份");
  const yearRow = wrapper.findAll('.filter-row').find(row => row.text().includes('查询年度'))!;
  await yearRow.findAll('button').find(button => button.text() === '2025')!.trigger('click');
  const monthRow = wrapper.findAll('.filter-row').find(row => row.text().includes('查询月份'))!;
  await monthRow.findAll('button').find(button => button.text() === '7月')!.trigger('click'); await flushPromises();
  expect(wrapper.get('[data-actual-price-area="area-vn"]').attributes('aria-pressed')).toBe('true');
  expect(catalogApi.fetchRetailTouEffective).toHaveBeenCalledWith("VN", "area-vn", "2025-07", "LT_6_KV", expect.anything(), expect.any(AbortSignal));
  expect(wrapper.get('[data-retail-tou-view]').text()).toContain("0");
  expect(wrapper.get('[data-retail-tou-view]').text()).toContain("1987");
  expect(wrapper.get('[data-retail-tou-view]').text()).toContain("VND/kWh");
  expect(wrapper.text()).not.toContain("secret-source-locator");
  expect(catalogApi.fetchPublishedTariffYear).not.toHaveBeenCalled();
  await wrapper.get('[data-country-select]').setValue("CN"); await flushPromises();
  expect(wrapper.find('[data-actual-price-area="area-vn"]').exists()).toBe(false);
  expect(wrapper.find('[data-retail-tou-view]').exists()).toBe(false);
});

it("keeps formal VN provinces available when the CN-only review snapshot fails", async () => {
  api.getCatalogUiSnapshot.mockRejectedValue(new Error("CN snapshot unavailable"));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  expect(wrapper.get('[data-region-cascade]').text()).toContain("河内市");
  expect(api.listCatalogImportRegions).not.toHaveBeenCalledWith("VN", expect.anything());
});

it("uses formal VN city identities without reading candidate region children", async () => {
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
    regions: countryCode === "VN" ? [
      { regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" },
      { regionCode: "VN_HN_C", displayName: "河内城区", level: "CITY", regionObjectId: "hn-city", regionReleaseId: "hn-city-r", parentRegionObjectId: "hn" },
    ] : [], priceAreas: countryCode === "VN" ? [{ priceAreaCode: "VN_HANOI", displayName: "河内供电区域", priceAreaObjectId: "area-vn", priceAreaReleaseId: "area-r" }] : [] }));
  catalogApi.resolvePublishedPriceArea.mockResolvedValue({ status: "NO_EFFECTIVE_RELEASE", priceAreaObjectId: null });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  await wrapper.findAll('[data-region-cascade] select')[0]!.setValue("VN_HN"); await flushPromises();
  expect(wrapper.get('[data-region-cascade]').text()).toContain("河内城区");
  await wrapper.findAll('[data-region-cascade] select')[1]!.setValue("VN_HN_C"); await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).not.toHaveBeenCalled();
  const monthRow = wrapper.findAll('.filter-row').find(row => row.text().includes('查询月份'))!;
  await monthRow.findAll('button').find(button => button.text() === '6月')!.trigger('click'); await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledWith({ provinceObjectId: "hn", cityObjectId: "hn-city", countyObjectId: null, cityName: "河内城区" }, "2026-06", "VN", null, expect.anything(), expect.any(AbortSignal));
  expect(api.listCatalogImportRegions).not.toHaveBeenCalledWith("VN_HN", expect.anything());
});

it("resolves a province-only VN TOU area without city children", async () => {
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
    regions: countryCode === "VN" ? [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" }] : [],
    priceAreas: countryCode === "VN" ? [{ priceAreaCode: "VN_HANOI", displayName: "河内供电区域", priceAreaObjectId: "vn-area", priceAreaReleaseId: "area-r" }] : [] }));
  catalogApi.resolvePublishedPriceArea.mockResolvedValue({ status: "RESOLVED", priceAreaObjectId: "vn-area" });
  catalogApi.fetchTouEffectiveYear.mockResolvedValue({ priceAreaObjectId: "vn-area", year: 2026, months: [] });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  await wrapper.findAll('[data-region-cascade] select')[0]!.setValue("VN_HN"); await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).not.toHaveBeenCalled();
  const monthRow = wrapper.findAll('.filter-row').find(row => row.text().includes('查询月份'))!;
  await monthRow.findAll('button').find(button => button.text() === '6月')!.trigger('click'); await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledWith({ provinceObjectId: "hn", cityObjectId: null, countyObjectId: null }, "2026-06", "VN", null, expect.anything(), expect.any(AbortSignal));
  await wrapper.get('[data-actual-price-area="vn-area"]').trigger('click'); await flushPromises();
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenCalledWith("vn-area", 2026, "VN", expect.anything(), expect.any(AbortSignal));
});

it("ignores an old-country summary failure after switching countries", async () => {
  const old = deferred<Awaited<ReturnType<typeof api.getCatalogImportSummary>>>();
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 1, sourceUpdatedAt: "2026-09-24T00:00:00Z", provinces: [], regionGroups: [], priceAreas: [], summary: {} });
  api.getCatalogImportSummary.mockImplementationOnce(() => old.promise).mockResolvedValue({ candidateCount: 0, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {} });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  old.reject(new Error("old CN summary failed")); await flushPromises();
  expect(wrapper.get<HTMLSelectElement>('[data-country-select]').element.value).toBe("VN");
  expect(wrapper.text()).not.toContain("old CN summary failed");
});

it("does not offer a country-wide VN area before a province or city is selected", async () => {
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
    regions: countryCode === "VN" ? [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" }] : [],
    priceAreas: countryCode === "VN" ? [{ priceAreaCode: "VN_HANOI", displayName: "河内供电区域", priceAreaObjectId: "area-vn", priceAreaReleaseId: "area-vn-r" }] : [] }));
  catalogApi.fetchTouEffectiveYear.mockResolvedValue({ priceAreaObjectId: "area-vn", year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] })) });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  expect(wrapper.find('[data-actual-price-area="area-vn"]').exists()).toBe(false);
  expect(catalogApi.fetchTouEffectiveYear.mock.calls.some(call => call[2] === "VN")).toBe(false);
});

it.each(['unique', 'ambiguous'])("offers only the formal VN area and probes candidates only for %s resolution", async (resolution) => {
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
    regions: countryCode === "VN" ? [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE",
      regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" }] : [],
    priceAreas: countryCode === "VN" ? [{ priceAreaCode: "VN_HANOI", displayName: "河内供电区域",
      priceAreaObjectId: "area-vn", priceAreaReleaseId: "area-vn-r" }, { priceAreaCode: "VN_OTHER", displayName: "其他省供电区域",
      priceAreaObjectId: "area-other", priceAreaReleaseId: "area-other-r" }] : [] }));
  catalogApi.resolvePublishedPriceArea.mockImplementation(async (_location: unknown, _month: string, _country: string, requested: string | null) =>
    requested === null && resolution === 'ambiguous' ? { status: 'AMBIGUOUS_MATCH', priceAreaObjectId: null }
      : requested === "area-vn" || requested === null ? { status: "RESOLVED", priceAreaObjectId: "area-vn" }
      : { status: "NO_EFFECTIVE_RELEASE", priceAreaObjectId: null });
  catalogApi.fetchTouEffectiveYear.mockResolvedValue({ priceAreaObjectId: "area-vn", year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`,
      status: index === 5 ? "RESOLVED" : "MISSING", releaseId: index === 5 ? "tou-june" : null, sourceVersion: null,
      effectiveMonth: null, validFrom: null, publishedAt: null, periods: [],
      sourceIssues: index === 5 ? [{ severity: "WARNING", code: "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF", sourceId: "source-safe" }] : [] })) });
  catalogApi.fetchRetailTouEffective.mockResolvedValue({ countryCode: "VN", priceAreaObjectId: "area-vn", billingPeriod: "2026-06",
    usePurpose: "PRODUCTION", voltageBand: "LT_6_KV", status: "RESOLVED",
    record: { release: {}, data: { voltageBandLabel: "不足 6 kV", energyUnit: "VND/kWh", rates: [
      { tierCode: "FLAT", energyPrice: "1987" }, { tierCode: "PEAK", energyPrice: "3640" },
      { tierCode: "VALLEY", energyPrice: "1300" }, { tierCode: "SHARP", energyPrice: "0" },
    ] } } });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  await wrapper.findAll('[data-region-cascade] select')[0]!.setValue("VN_HN"); await flushPromises();
  expect(wrapper.find('[data-actual-price-area="area-vn"]').exists()).toBe(false);
  expect(catalogApi.resolvePublishedPriceArea.mock.calls.filter(call => call[2] === "VN")).toHaveLength(0);
  const monthRow = wrapper.findAll('.filter-row').find(row => row.text().includes('查询月份'))!;
  await monthRow.findAll('button').find(button => button.text() === '6月')!.trigger('click'); await flushPromises();
  const juneCalls = catalogApi.resolvePublishedPriceArea.mock.calls.filter(call => call[2] === "VN");
  expect(juneCalls).toHaveLength(resolution === 'unique' ? 1 : 3);
  expect(juneCalls.every(call => call[1] === "2026-06")).toBe(true);
  expect(juneCalls[0]![3]).toBe(null);
  expect(wrapper.get('[data-actual-price-area="area-vn"]').text()).toContain("河内供电区域");
  expect(wrapper.find('[data-actual-price-area="area-other"]').exists()).toBe(false);
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledWith({ provinceObjectId: "hn", cityObjectId: null,
    countyObjectId: null }, expect.any(String), "VN", null, expect.anything(), expect.any(AbortSignal));
  await wrapper.get('[data-actual-price-area="area-vn"]').trigger("click"); await flushPromises();
  // The unique verified area is already selected; clicking it again is local.
  expect(catalogApi.resolvePublishedPriceArea.mock.calls.filter(call => call[2] === "VN")).toHaveLength(resolution === 'unique' ? 1 : 3);
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenCalledWith("area-vn", 2026, "VN", expect.anything(), expect.any(AbortSignal));
  expect(wrapper.get('[data-formal-tou-warning]').text()).toContain("确认生效时间与公开说明存在差异");
  expect(wrapper.text()).not.toContain("source-safe");
  await wrapper.get('[data-retail-view-switch]').trigger('click'); await flushPromises();
  expect(wrapper.get('[data-retail-tou-view]').text()).not.toContain('请选择省级区域及适用的实际电价区域');
  for (const price of ['1987', '3640', '1300', '0']) expect(wrapper.get('[data-retail-tou-view]').text()).toContain(price);
  await wrapper.get('[data-return-from-retail]').trigger('click'); await flushPromises();
  await monthRow.findAll('button').find(button => button.text() === '7月')!.trigger('click'); await flushPromises();
  await wrapper.get('[data-actual-price-area="area-vn"]').trigger("click"); await flushPromises();
  expect(wrapper.find('[data-formal-tou-warning]').exists()).toBe(false);
});

it("clears a selected VN area before querying a new month where its binding no longer applies", async () => {
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
      { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
    regions: countryCode === "VN" ? [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" }] : [],
    priceAreas: countryCode === "VN" ? [{ priceAreaCode: "VN_OLD", displayName: "原河内区域", priceAreaObjectId: "area-old", priceAreaReleaseId: "area-old-r" }] : [] }));
  catalogApi.resolvePublishedPriceArea.mockImplementation(async (_location: unknown, queryMonth: string, _country: string, requested: string | null) =>
    queryMonth === "2026-07" && (requested === null || requested === "area-old") ? { status: "RESOLVED", priceAreaObjectId: "area-old" }
      : { status: "NO_EFFECTIVE_RELEASE", priceAreaObjectId: null });
  catalogApi.fetchRetailTouEffective.mockResolvedValue({ countryCode: "VN", priceAreaObjectId: "area-old", billingPeriod: "2026-07",
    usePurpose: "PRODUCTION", voltageBand: "LT_6_KV", status: "RESOLVED",
    record: { release: {}, data: { energyUnit: "VND/kWh", rates: [{ tierCode: "FLAT", energyPrice: "1987" }] } } });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-country-select]').setValue("VN"); await flushPromises();
  await wrapper.get('[data-region-cascade] select').setValue("VN_HN"); await flushPromises();
  const monthRow = wrapper.findAll('.filter-row').find(row => row.text().includes('查询月份'))!;
  await monthRow.findAll('button').find(button => button.text() === '7月')!.trigger('click'); await flushPromises();
  await wrapper.get('[data-actual-price-area="area-old"]').trigger('click'); await flushPromises();
  await wrapper.get('[data-retail-view-switch]').trigger('click'); await flushPromises();
  expect(wrapper.get('[data-retail-tou-view]').text()).toContain("1987");
  await monthRow.findAll('button').find(button => button.text() === '6月')!.trigger('click'); await flushPromises();
  const lateJulySelection = deferred<{ status: string; priceAreaObjectId: string | null }>();
  catalogApi.resolvePublishedPriceArea.mockImplementationOnce(() => lateJulySelection.promise);
  await monthRow.findAll('button').find(button => button.text() === '7月')!.trigger('click'); await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenLastCalledWith({ provinceObjectId: "hn", cityObjectId: null,
    countyObjectId: null }, "2026-07", "VN", null, expect.anything(), expect.any(AbortSignal));
  await monthRow.findAll('button').find(button => button.text() === '8月')!.trigger('click'); await flushPromises();
  lateJulySelection.resolve({ status: "RESOLVED", priceAreaObjectId: "area-old" }); await flushPromises();
  expect(wrapper.find('[data-actual-price-area="area-old"]').exists()).toBe(false);
  expect(wrapper.get('[data-retail-tou-view]').text()).not.toContain("1987");
  expect(catalogApi.fetchRetailTouEffective.mock.calls.some(call => call[2] === "2026-08" && call[1] === "area-old")).toBe(false);
});

it("resolves a selected city through formal monthly areas and shows its published tariffs", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_44", displayName: "广东省" });
  const province = "00000000-0000-4000-8000-000000000044";
  const city = "00000000-0000-4000-8000-000000004401";
  const five = "00000000-0000-4000-8000-000000000451";
  const six = "00000000-0000-4000-8000-000000000461";
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "proxy-tariffs", generation: 4, sourceUpdatedAt: "2026-09-28T00:00:00Z", provinces: [{ regionCode: "CN_P_44", displayName: "广东省" }], regionGroups: [], summary: { candidateCount: 0 }, priceAreas: [
    { provinceCode: "44", objectId: five, displayName: "珠三角5市", cityNames: ["广州市"], isDefault: true },
    { provinceCode: "44", objectId: six, displayName: "珠三角6市", cityNames: ["广州市"], isDefault: false },
  ] });
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN_P_44" ? [
    { regionCode: "CN_C_4401", objectId: city, parentObjectId: province, displayName: "广州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true },
  ] : []);
  catalogApi.resolvePublishedPriceArea.mockImplementation(async (_selection: unknown, month: string) => ({ status: "RESOLVED", priceAreaObjectId: month < "2026-08" ? five : six }));
  catalogApi.fetchPublishedTariffYear.mockImplementation(async (areaId: string) => ({ priceAreaObjectId: areaId, year: 2026, items: ["2026-07", "2026-08"].map(month => ({ release: { releaseId: `${areaId}-${month}` }, data: {
    priceAreaObjectId: areaId, billingPeriod: month, userCategory: "工商业用电", userType: "常规代理购电", billingMode: "两部制", voltageLevel: "10千伏", agencyPurchasePriceCnyPerKwh: areaId === five ? 0.5 : 0.6, rates: [{ tierCode: "FLAT", energyPrice: areaId === five ? 0.7 : 0.8 }], components: [], taxIncluded: true,
  } })) }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_44");
  await flushPromises();
  await wrapper.findAll("[data-region-cascade] select")[1]!.setValue("CN_C_4401");
  await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledWith({ provinceObjectId: province, cityObjectId: city, countyObjectId: null, cityName: "广州市" }, "2026-08", "CN", null, expect.anything(), expect.any(AbortSignal));
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("0.7");
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("0.8");
  const monthRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询月份"))!;
  await monthRow.findAll("button").find(button => button.text() === "7月")!.trigger("click");
  expect(wrapper.get(`[data-actual-price-area="${five}"]`).attributes("aria-pressed")).toBe("true");
  await monthRow.findAll("button").find(button => button.text() === "8月")!.trigger("click");
  expect(wrapper.get(`[data-actual-price-area="${six}"]`).attributes("aria-pressed")).toBe("true");
});

it("reverse-selects one associated city or leaves a multi-city area awaiting city choice", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_44", displayName: "广东省" });
  const one = "00000000-0000-4000-8000-000000000431";
  const many = "00000000-0000-4000-8000-000000000432";
  const province = "00000000-0000-4000-8000-000000000044";
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "proxy-tariffs", generation: 4, sourceUpdatedAt: "2026-09-28T00:00:00Z", provinces: [{ regionCode: "CN_P_44", displayName: "广东省" }], regionGroups: [], summary: { candidateCount: 0 }, priceAreas: [
    { provinceCode: "44", objectId: one, displayName: "惠州市", cityNames: ["惠州市"], isDefault: false },
    { provinceCode: "44", objectId: many, displayName: "东西两翼地区", cityNames: ["汕头市", "潮州市"], isDefault: true },
  ] });
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN_P_44" ? [
    { regionCode: "CN_C_4413", objectId: "city-hz", parentObjectId: province, displayName: "惠州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true },
    { regionCode: "CN_C_4451", objectId: "city-cz", parentObjectId: province, displayName: "潮州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true },
  ] : []);
  catalogApi.fetchPublishedTariffYear.mockResolvedValue({ priceAreaObjectId: one, year: 2026, items: [] });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_44");
  await flushPromises();
  await wrapper.get(`[data-actual-price-area="${one}"]`).trigger("click");
  await flushPromises();
  expect(wrapper.findAll<HTMLSelectElement>("[data-region-cascade] select")[1]!.element.value).toBe("CN_C_4413");
  await wrapper.get(`[data-actual-price-area="${many}"]`).trigger("click");
  await flushPromises();
  expect(wrapper.findAll<HTMLSelectElement>("[data-region-cascade] select")[1]!.element.value).toBe("");
  expect(wrapper.findAll("[data-region-cascade] select")[1]!.text()).toContain("待选择");
  expect(wrapper.get(`[data-actual-price-area="${many}"]`).attributes("aria-pressed")).toBe("true");
});

it("uses the selected county identity for formal TOU and never requires a city-area prompt", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_44", displayName: "广东省" });
  const province = "00000000-0000-4000-8000-000000000044";
  const city = "00000000-0000-4000-8000-000000004407";
  const county = "00000000-0000-4000-8000-000000440701";
  const area = "00000000-0000-4000-8000-000000000451";
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 4, sourceUpdatedAt: "2026-09-28T00:00:00Z", provinces: [{ regionCode: "CN_P_44", displayName: "广东省" }], regionGroups: [], summary: { candidateCount: 0 }, priceAreas: [
    { provinceCode: "44", objectId: area, displayName: "江门市", cityNames: ["江门市"], isDefault: true },
  ] });
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN_P_44" ? [{ regionCode: "CN_C_4407", objectId: city, parentObjectId: province, displayName: "江门市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true }]
    : parent === "CN_C_4407" ? [{ regionCode: "CN_D_440701", objectId: county, parentObjectId: city, displayName: "蓬江区", level: "COUNTY", parentRegionCode: "CN_C_4407", provinceCode: "44", hasChildren: false }] : []);
  catalogApi.resolvePublishedPriceArea.mockImplementation(async (_selection: unknown, _month: string, _country: string, requested: string | null) => requested === area ? { status: "RESOLVED", priceAreaObjectId: area } : { status: "AMBIGUOUS_MATCH", priceAreaObjectId: null });
  catalogApi.fetchTouEffectiveYear.mockResolvedValue({ priceAreaObjectId: area, year: 2026, months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "RESOLVED", releaseId: "tou-release", sourceVersion: "tou-release", effectiveMonth: null, validFrom: null, publishedAt: null, periods: [{ month: index + 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "FLAT" }] })) });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_44");
  await flushPromises();
  await wrapper.findAll("[data-region-cascade] select")[1]!.setValue("CN_C_4407");
  await flushPromises();
  expect(wrapper.find("[data-administrative-area-guidance]").exists()).toBe(false);
  expect(wrapper.get("[data-official-tou-timeline]").text()).toContain("tou-release");
  await wrapper.get('[data-tou-current-delete="2026-01"]').trigger("click");
  expect(wrapper.get('[aria-label="精确删除正式分时时段"]').text()).toContain("2026-01");
  expect(wrapper.get('[aria-label="精确删除正式分时时段"]').text()).toContain("tou-release");
  const priorTimeline = await catalogApi.fetchTouEffectiveYear.mock.results.at(-1)?.value;
  catalogApi.fetchTouEffectiveYear.mockResolvedValueOnce({ ...priorTimeline, months: priorTimeline.months.map((entry: { simulationMonth: string }) => entry.simulationMonth === "2026-01" ? { ...entry, status: "MISSING", releaseId: null, periods: [] } : entry) });
  wrapper.getComponent(TouCurrentDeletePanel).vm.$emit("deleted");
  await flushPromises();
  expect(wrapper.text()).toContain("2026-01 正式分时时段已删除并核对为缺失");
  expect(wrapper.find('[data-tou-current-delete="2026-01"]').exists()).toBe(false);
  catalogApi.resolvePublishedPriceArea.mockImplementation(async (selection: { countyObjectId: string | null }) => selection.countyObjectId === county ? { status: "RESOLVED", priceAreaObjectId: area } : { status: "AMBIGUOUS_MATCH", priceAreaObjectId: null });
  await wrapper.findAll("[data-region-cascade] select")[2]!.setValue("CN_D_440701");
  await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledWith({ provinceObjectId: province, cityObjectId: city, countyObjectId: county, cityName: "江门市" }, "2026-09", "CN", null, expect.anything(), expect.any(AbortSignal));
  expect(wrapper.get("[data-official-tou-timeline]").text()).toContain("tou-release");
  await wrapper.get('[data-tou-current-delete="2026-01"]').trigger("click");
  wrapper.getComponent(TouCurrentDeletePanel).vm.$emit("deleted");
  await flushPromises();
  expect(wrapper.text()).toContain("正式缺失状态尚未核实");
  expect(wrapper.text()).not.toContain("2026-01 正式分时时段已删除并核对为缺失");
  const lateReadback = deferred<unknown>();
  catalogApi.fetchTouEffectiveYear.mockResolvedValueOnce(lateReadback.promise);
  await wrapper.get('[data-tou-current-delete="2026-01"]').trigger("click");
  wrapper.getComponent(TouCurrentDeletePanel).vm.$emit("deleted");
  await wrapper.findAll('[data-tariff-classification-filter] button').find(button => button.text() === "2025")!.trigger("click");
  lateReadback.resolve({ ...priorTimeline, months: priorTimeline.months.map((entry: { simulationMonth: string }) => entry.simulationMonth === "2026-01" ? { ...entry, status: "MISSING", releaseId: null, periods: [] } : entry) });
  await flushPromises();
  expect(wrapper.text()).toContain("筛选位置已改变");
  expect(wrapper.text()).not.toContain("2026-01 正式分时时段已删除并核对为缺失");
});

it("shows V22 values once in the annual matrix and more drawer", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_13", displayName: "河北省" });
  const areaId = "00000000-0000-4000-8000-000000000131";
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "proxy-tariffs", generation: 4, sourceUpdatedAt: "2026-09-27T00:00:00Z",
    provinces: [{ regionCode: "CN_P_13", displayName: "河北省" }], regionGroups: [], summary: { candidateCount: 0 },
    priceAreas: [{ provinceCode: "13", objectId: areaId, displayName: "河北南网", cityNames: [], isDefault: true }],
  });
  catalogApi.fetchPublishedTariffYear.mockResolvedValue({ priceAreaObjectId: areaId, year: 2026, items: [{
    release: { releaseId: "00000000-0000-4000-8000-000000000701", status: "PUBLISHED" },
    data: { priceAreaObjectId: areaId, billingPeriod: "2026-01", sourceWorkbookSha256: "a".repeat(64), sourceSheetRow: 42,
      sourcePriceAreaName: "河北南网", provinceCode: "CN_P_13", userCategory: "工商业用电", userType: "常规代理购电",
      billingMode: "两部制", voltageLevel: "10千伏", agencyPurchasePriceCnyPerKwh: 0.3,
      rates: [{ tierCode: "FLAT", energyPrice: 0.6 }], components: [{ componentCode: "TRANSMISSION_DISTRIBUTION_FEE", energyPrice: 0.2 }],
      capacityPriceCnyPerKvaMonth: 20, demandPriceCnyPerKwMonth: 30, taxIncluded: true },
  }] });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_13");
  await flushPromises();
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("0.3");
  const specification = wrapper.get("[data-official-tariff-spec]");
  const heading = specification.get("[data-tariff-matrix-title]").element;
  const priceTable = specification.get(".v22-table").element;
  const controls = specification.get("[data-tariff-summary]").element;
  expect(heading.compareDocumentPosition(priceTable) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(priceTable.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(wrapper.find("[data-tariff-component-table]").exists()).toBe(false);
  await wrapper.get('[data-tariff-more="2026-01"]').trigger("click");
  expect(wrapper.get('[role="dialog"]').text()).toContain("输配电费");
});

it("shows published annual tariff by actual area and specification while keeping source candidates separate", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_13", displayName: "河北省" });
  const areaId = "00000000-0000-4000-8000-000000000131";
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "proxy-tariffs", generation: 3, sourceUpdatedAt: "2026-09-26T00:00:00Z", stale: false,
    provinces: [{ regionCode: "CN_P_13", displayName: "河北省" }], regionGroups: [], summary: { candidateCount: 1 },
    priceAreas: [{ provinceCode: "13", objectId: areaId, displayName: "河北南部", cityNames: [], isDefault: true }],
  });
  api.listCatalogImportCandidates.mockResolvedValue({ items: [{ ...candidateSummary("V5-many-sources", "SOURCE_CANDIDATE", "proxy-tariffs"), provinceCode: "13", priceAreaObjectId: areaId }], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "proxy:1" });
  api.getCatalogCandidateView.mockResolvedValue({ candidateId: "V5-many-sources", catalogType: "proxy-tariffs", candidateRevision: 1, draftRevision: null, detailRevision: "legacy-1", page: 1, pageSize: 100, total: 1,
    items: [{ billingPeriod: "2026-01", userCategory: "旧来源分类", userType: "旧来源类型", gridZone: "旧电网说明", voltageLevel: "35千伏", billingMode: "CAPACITY_OR_DEMAND", capacityBand: null, pricesCnyPerKwh: { flat: 1 } }] });
  catalogApi.fetchPublishedTariffYear.mockImplementation(async (_areaId: string, selectedYear: number) => ({ priceAreaObjectId: areaId, year: selectedYear, items: [
    { release: { releaseId: "regular", status: "PUBLISHED" }, data: { priceAreaObjectId: areaId, billingPeriod: `${selectedYear}-01`, userCategory: "工商业代理购电", userType: "常规代理购电用户", gridZone: "电网说明甲", voltageLevel: "10千伏", billingMode: "ENERGY_ONLY", capacityBand: null, priceComponent: "TOTAL_RETAIL_TOU", rates: [{ tierCode: "FLAT", energyPrice: 0 }], components: [{ componentCode: "AGENCY_PURCHASE_PRICE", energyPrice: 0.3 }, { componentCode: "TRANSMISSION_DISTRIBUTION_PRICE", energyPrice: 0.2 }], taxIncluded: true } },
    { release: { releaseId: "regular-feb", status: "PUBLISHED" }, data: { priceAreaObjectId: areaId, billingPeriod: `${selectedYear}-02`, userCategory: "工商业 代理购电（）", userType: "常规代理购电用户", gridZone: "电网说明乙", voltageLevel: "10 千伏", billingMode: "ENERGY_ONLY", capacityBand: null, priceComponent: "TOTAL_RETAIL_TOU", rates: [{ tierCode: "FLAT", energyPrice: 0.1 }], components: [{ componentCode: "AGENCY_PURCHASE_PRICE", energyPrice: 0.31 }], taxIncluded: true } },
    { release: { releaseId: "separate-fee", status: "PUBLISHED" }, data: { priceAreaObjectId: areaId, billingPeriod: `${selectedYear}-01`, userCategory: "工商业代理购电", userType: "常规代理购电用户", voltageLevel: "10千伏", billingMode: "ENERGY_ONLY", capacityBand: null, priceComponent: "LINE_LOSS_FEE", rates: [{ tierCode: "FLAT", energyPrice: 0.01 }], components: [], taxIncluded: true } },
    { release: { releaseId: "premium", status: "PUBLISHED" }, data: { priceAreaObjectId: areaId, billingPeriod: `${selectedYear}-01`, userCategory: "工商业代理购电", userType: "1.5倍代理购电用户", voltageLevel: "10千伏", billingMode: "ENERGY_ONLY", capacityBand: null, rates: [{ tierCode: "FLAT", energyPrice: 0.5 }], components: [{ componentCode: "AGENCY_PURCHASE_PRICE", energyPrice: 0.45 }], taxIncluded: true } },
  ] }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  expect(wrapper.findAll("[data-source-version-button]")).toHaveLength(0);
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_13");
  await flushPromises();
  expect(wrapper.get("[data-actual-price-area]").text()).toContain("河北南部");
  expect(catalogApi.fetchPublishedTariffYear).toHaveBeenCalledWith(areaId, 2026, expect.anything(), expect.anything(), expect.any(AbortSignal));
  expect(wrapper.get("[data-official-tariff-year]").text()).toContain("0.3");
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("主电价");
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("0.2");
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("0.31");
  expect(wrapper.get<HTMLSelectElement>("[data-tariff-spec-select]").findAll("option")).toHaveLength(3);
  expect(wrapper.find("[data-business-region-row]").exists()).toBe(false);
  expect(api.getCatalogCandidateView).not.toHaveBeenCalled();
  const premium = wrapper.get<HTMLSelectElement>("[data-tariff-spec-select]").findAll("option").find(option => option.text().includes("1.5倍"))!;
  await wrapper.get("[data-tariff-spec-select]").setValue(premium.attributes("value"));
  expect(wrapper.get("[data-official-tariff-year]").text()).toContain("0.45");
  expect(wrapper.find(".conflict").exists()).toBe(false);
  expect(wrapper.findAll("[data-source-version-button]")).toHaveLength(0);
  await wrapper.get("[data-open-source-versions]").trigger("click");
  expect(wrapper.findAll("[data-source-version-button]")).toHaveLength(1);
  await flushPromises();
  expect(api.getCatalogCandidateView).toHaveBeenCalled();
  await wrapper.get("[data-return-to-effective]").trigger("click");
  expect(wrapper.get("[data-official-tariff-spec]").text()).toContain("0.45");
  expect(wrapper.get("[data-tariff-spec-select]").text()).not.toContain("旧来源分类");
});

it("renders every month of a TOU source when its 132 intervals span two detail pages", async () => {
  const item = candidateSummary("tou-132", "PUBLISHED");
  const periods = Array.from({ length: 12 }, (_, month) => Array.from({ length: 11 }, (_, index) => ({
    month: month + 1, dayTypeCode: "ALL_DAYS", startMinute: index * 60,
    endMinute: index === 10 ? 1440 : (index + 1) * 60, tierCode: "PEAK", order: month * 11 + index + 1,
  }))).flat();
  api.listCatalogImportCandidates.mockResolvedValue({ items: [item], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:132" });
  api.getCatalogCandidateView.mockImplementation(async (candidateId: string, filters: { page: number; pageSize: number }) => ({
    candidateId, catalogType: "tou-plans", candidateRevision: 1, draftRevision: null, detailRevision: "tou-detail-132",
    page: filters.page, pageSize: filters.pageSize, total: periods.length,
    items: periods.slice((filters.page - 1) * filters.pageSize, filters.page * filters.pageSize),
  }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.get<HTMLSelectElement>('[data-tou-review-matrix] select[aria-label="12月23时"]').element.value).toBe("PEAK");
  expect(wrapper.find("[data-next-detail-page]").exists()).toBe(false);
});

it("shows河北和内蒙古的实际电价区域并按年月切换正式版本，来源按钮只切换审查视图", async () => {
  api.listCatalogImportRegions.mockResolvedValue([{ regionCode: "CN_P_13", displayName: "河北省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "CN_P_13", hasChildren: true }]);
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 2, sourceUpdatedAt: "2026-09-25T00:00:00Z", stale: false, refreshFailed: false,
    provinces: [{ regionCode: "CN_P_13", displayName: "河北省" }], regionGroups: [], summary: { candidateCount: 2 },
    priceAreas: [{ provinceCode: "13", objectId: "00000000-0000-4000-8000-000000000131", displayName: "河北南网", cityNames: [], isDefault: true }, { provinceCode: "13", objectId: "00000000-0000-4000-8000-000000000132", displayName: "冀北电网", cityNames: [], isDefault: false }],
  });
  const south = { ...candidateSummary("河北南网", "PUBLISHED"), provinceCode: "13", regionDisplayName: "河北南网", priceAreaObjectId: "00000000-0000-4000-8000-000000000131" };
  const north = { ...candidateSummary("冀北电网", "PUBLISHED"), provinceCode: "13", regionDisplayName: "冀北电网", priceAreaObjectId: "00000000-0000-4000-8000-000000000132" };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [south, north], total: 2, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:2" });
  catalogApi.fetchTouEffectiveYear.mockImplementation(async (areaId: string, selectedYear: number) => ({ priceAreaObjectId: areaId, year: selectedYear,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `${selectedYear}-${String(index + 1).padStart(2, "0")}`, status: "RESOLVED", releaseId: selectedYear < 2025 || (selectedYear === 2025 && index < 5) ? "release-A" : "release-B", sourceVersion: selectedYear < 2025 || (selectedYear === 2025 && index < 5) ? "A" : "B", effectiveMonth: selectedYear < 2025 || (selectedYear === 2025 && index < 5) ? "2023-01" : "2025-06", validFrom: null, publishedAt: null, periods: [{ month: index + 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: selectedYear < 2025 || (selectedYear === 2025 && index < 5) ? "FLAT" : "PEAK", order: 1 }] })) }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_13");
  await flushPromises();
  expect(wrapper.findAll("[data-actual-price-area]").map(chip => chip.text())).toEqual(expect.arrayContaining(["河北南网", "冀北电网"]));
  const yearRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询年度"))!;
  await yearRow.findAll("button").find(button => button.text() === "2024")!.trigger("click");
  await flushPromises();
  expect(wrapper.findAll(".effective-month-versions span").every(item => item.text().endsWith("A"))).toBe(true);
  await yearRow.findAll("button").find(button => button.text() === "2025")!.trigger("click");
  await flushPromises();
  expect(wrapper.findAll(".effective-month-versions span").filter(item => item.text().endsWith("A"))).toHaveLength(5);
  expect(wrapper.findAll(".effective-month-versions span").filter(item => item.text().endsWith("B"))).toHaveLength(7);
  expect(wrapper.find('[data-official-tou-timeline] [role="alert"]').exists()).toBe(false);
  expect(wrapper.get<HTMLSelectElement>('[data-official-tou-timeline] select[aria-label="6月0时"]').element.value).toBe("PEAK");
  const touGrid = wrapper.get('[data-official-tou-timeline] [data-tou-review-matrix]').element;
  const monthVersions = wrapper.get('[data-official-tou-timeline] .effective-month-versions').element;
  expect(touGrid.compareDocumentPosition(monthVersions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(wrapper.get('[data-official-tou-timeline] .notice').element.compareDocumentPosition(touGrid) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  const monthRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询月份"))!;
  await monthRow.findAll("button").find(button => button.text() === "4月")!.trigger("click");
  expect(wrapper.findAll(".effective-month-versions span").map(item => item.text())).toEqual(["4月：A"]);
  await monthRow.findAll("button").find(button => button.text() === "6月")!.trigger("click");
  expect(wrapper.findAll(".effective-month-versions span").map(item => item.text())).toEqual(["6月：B"]);
  await wrapper.get('[data-actual-price-area="00000000-0000-4000-8000-000000000132"]').trigger("click");
  await flushPromises();
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenLastCalledWith(north.priceAreaObjectId, 2025, "CN", expect.anything(), expect.any(AbortSignal));
  await wrapper.get("[data-open-source-versions]").trigger("click");
  expect(wrapper.find("[data-official-tou-timeline]").exists()).toBe(false);
  expect(wrapper.findAll("[data-source-version-button]")).toHaveLength(2);
  await wrapper.get('[data-source-version-button="河北南网"]').trigger("click");
  await flushPromises();
  await wrapper.get("[data-return-to-effective]").trigger("click");
  expect(wrapper.find("[data-official-tou-timeline]").exists()).toBe(true);
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenLastCalledWith(north.priceAreaObjectId, 2025, "CN", expect.anything(), expect.any(AbortSignal));
});

it("does not reconstruct price areas from a candidate page when published area metadata is unavailable", async () => {
  api.listCatalogImportRegions.mockResolvedValue([{ regionCode: "CN_P_15", displayName: "内蒙古自治区", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "CN_P_15", hasChildren: true }]);
  api.listCatalogImportCandidates.mockResolvedValue({ items: [{ ...candidateSummary("candidate-west", "PUBLISHED"), provinceCode: "15", priceAreaObjectId: "area-west" }], total: 2, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:2" });
  api.getCatalogUiSnapshot.mockRejectedValue(new Error("区域元数据读取失败"));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_15");
  await flushPromises();
  expect(wrapper.findAll("[data-actual-price-area]")).toHaveLength(0);
  expect(catalogApi.fetchTouEffectiveYear).not.toHaveBeenCalled();
});

it("gets every actual price area from published administrative coverage even without current candidate rows", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_15", displayName: "内蒙古自治区" });
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 2, sourceUpdatedAt: "2026-09-25T00:00:00Z", stale: false, refreshFailed: false,
    provinces: [{ regionCode: "CN_P_15", displayName: "内蒙古自治区" }], regionGroups: [], summary: { candidateCount: 0 },
    priceAreas: [{ provinceCode: "15", objectId: "area-west", displayName: "蒙西电网", cityNames: ["包头市"], isDefault: true }, { provinceCode: "15", objectId: "area-east", displayName: "蒙东电网", cityNames: ["通辽市"], isDefault: false }],
  });
  catalogApi.fetchTouEffectiveYear.mockImplementation(async (areaId: string) => ({ priceAreaObjectId: areaId, year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] })) }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_15");
  await flushPromises();
  expect(wrapper.findAll("[data-actual-price-area]").map(chip => chip.text())).toEqual(expect.arrayContaining(["蒙西电网", "蒙东电网"]));
  expect(wrapper.get("[data-actual-price-area-cities]").text()).toContain("包头市");
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenCalledWith("area-west", 2026, "CN", expect.anything(), expect.any(AbortSignal));
  await wrapper.get('[data-actual-price-area="area-east"]').trigger("click");
  await flushPromises();
  expect(wrapper.get("[data-actual-price-area-cities]").text()).toContain("通辽市");
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenCalledWith("area-east", 2026, "CN", expect.anything(), expect.any(AbortSignal));
});

it("orders Guangdong business areas, hides the technical TOU source, and links city buttons to the administrative selector", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_44", displayName: "广东省" });
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 3, sourceUpdatedAt: "2026-09-28T00:00:00Z", stale: false, refreshFailed: false,
    provinces: [{ regionCode: "CN_P_44", displayName: "广东省" }], regionGroups: [], summary: { candidateCount: 0 },
    priceAreas: [
      { provinceCode: "44", objectId: "north", displayName: "粤北山区", cityNames: ["韶关市"], isDefault: false },
      { provinceCode: "44", objectId: "grid", displayName: "广东省网（不含深圳）", cityNames: [], isDefault: true },
      { provinceCode: "44", objectId: "east", displayName: "东西两翼地区", cityNames: ["潮州市"], isDefault: false },
      { provinceCode: "44", objectId: "shenzhen", displayName: "深圳电网", cityNames: ["深圳市"], isDefault: false },
      { provinceCode: "44", objectId: "five", displayName: "珠三角5市", cityNames: ["广州市"], isDefault: false },
      { provinceCode: "44", objectId: "six", displayName: "珠三角6市", cityNames: ["广州市"], isDefault: false },
      { provinceCode: "44", objectId: "huizhou", displayName: "惠州市", cityNames: ["惠州市"], isDefault: false },
      { provinceCode: "44", objectId: "jiangmen", displayName: "江门市", cityNames: ["江门市"], isDefault: false },
      { provinceCode: "44", objectId: "shenshan", displayName: "深汕特别合作区", cityNames: [], isDefault: false },
    ],
  });
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN_P_44" ? [
    { regionCode: "CN_C_4401", displayName: "广州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: false },
  ] : []);
  catalogApi.fetchTouEffectiveYear.mockImplementation(async (areaId: string) => ({ priceAreaObjectId: areaId, year: 2026, months: [] }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_44");
  await flushPromises();
  expect(wrapper.findAll("[data-actual-price-area]").map(chip => chip.text())).toEqual(["珠三角5市", "珠三角6市", "深圳市", "惠州市", "江门市", "深汕特别合作区", "东西两翼地区", "粤北地区"]);
  await wrapper.get('[data-actual-price-area="five"]').trigger("click");
  await flushPromises();
  await wrapper.get('[data-actual-price-area-city="广州市"]').trigger("click");
  await flushPromises();
  expect(wrapper.findAll("[data-region-cascade] select")[1]!.element).toHaveProperty("value", "CN_C_4401");
});

it("shows the one formal TOU source when a Guangdong price area shares its schedule", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_44", displayName: "广东省" });
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 3, sourceUpdatedAt: "2026-09-28T00:00:00Z", stale: false, refreshFailed: false,
    provinces: [{ regionCode: "CN_P_44", displayName: "广东省" }], regionGroups: [], summary: { candidateCount: 0 },
    priceAreas: [{ provinceCode: "44", objectId: "gd-grid", displayName: "广东省网（不含深圳）", cityNames: [], isDefault: true }, { provinceCode: "44", objectId: "shenshan", displayName: "深汕特别合作区", cityNames: [], isDefault: false }],
  });
  catalogApi.fetchTouEffectiveYear.mockImplementation(async (areaId: string) => ({ priceAreaObjectId: areaId, sourcePriceAreaObjectId: "gd-grid", year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] })) }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_44");
  await flushPromises();
  await wrapper.get('[data-actual-price-area="shenshan"]').trigger("click");
  await flushPromises();
  expect(wrapper.get("[data-shared-tou-source]").text()).toContain("广东统一分时表");
});

it("reselects an actual price area when switching to another province", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_13", displayName: "河北省" }, { regionCode: "CN_P_15", displayName: "内蒙古自治区" });
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 2, sourceUpdatedAt: "2026-09-25T00:00:00Z", stale: false, refreshFailed: false,
    provinces: [{ regionCode: "CN_P_13", displayName: "河北省" }, { regionCode: "CN_P_15", displayName: "内蒙古自治区" }], regionGroups: [], summary: { candidateCount: 0 },
    priceAreas: [{ provinceCode: "13", objectId: "area-south", displayName: "河北南部", cityNames: [], isDefault: true }, { provinceCode: "15", objectId: "area-west", displayName: "蒙西地区", cityNames: [], isDefault: true }],
  });
  catalogApi.fetchTouEffectiveYear.mockImplementation(async (areaId: string) => ({ priceAreaObjectId: areaId, year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] })) }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_13");
  await flushPromises();
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenLastCalledWith("area-south", 2026, "CN", expect.anything(), expect.any(AbortSignal));
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_15");
  await flushPromises();
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenLastCalledWith("area-west", 2026, "CN", expect.anything(), expect.any(AbortSignal));
});

it("shows original minute intervals when a published official month is not representable in half-hour cells", async () => {
  useFormalCnProvinces({ regionCode: "CN_P_35", displayName: "福建省" });
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 2, sourceUpdatedAt: "2026-09-25T00:00:00Z", stale: false, refreshFailed: false,
    provinces: [{ regionCode: "CN_P_35", displayName: "福建省" }], regionGroups: [], summary: { candidateCount: 0 },
    priceAreas: [{ provinceCode: "35", objectId: "area-fujian", displayName: "福建省", cityNames: [], isDefault: true }],
  });
  catalogApi.fetchTouEffectiveYear.mockResolvedValue({ priceAreaObjectId: "area-fujian", year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "RESOLVED", releaseId: "r1", sourceVersion: "FJ", effectiveMonth: "2024-01", validFrom: null, publishedAt: null,
      periods: [{ month: index + 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 15, tierCode: "PEAK", order: 1 }] })) });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-region-cascade] select").setValue("CN_P_35");
  await flushPromises();
  expect(wrapper.get("[data-official-tou-timeline] [role=alert]").text()).toContain("原始分钟区间仍可查看");
  expect(wrapper.findAll("[data-official-tou-timeline] .intervals tbody tr")).toHaveLength(12);
});

it("shows the approved ordinary-day table limitation and source special-day text below the TOU matrix", async () => {
  const summary = { ...candidateSummary("approved-base", "PUBLISHED"), sourceDataScope: "STANDARD_DAY_BASE" as const,
    applicabilitySource: "大工业两部制", specialDateRules: "节假日深谷需逐日叠加", publishedEffectiveMonth: "2023-01" };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [summary], total: 1, page: 1, pageSize: 25,
    selectedRegion: null, listGeneration: "tou-plans:2" });
  api.getCatalogCandidateView.mockResolvedValue({ candidateId: summary.candidateId, catalogType: "tou-plans",
    candidateRevision: 1, draftRevision: null, detailRevision: "detail-1", page: 1, pageSize: 500,
    total: 1, items: [{ month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 60, tierCode: "FLAT", order: 1 }] });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.get("[data-tou-base-note]").text()).toContain("特定日期规则本轮未纳入测算");
  expect(wrapper.get("[data-tou-base-note]").text()).toContain("节假日深谷需逐日叠加");
  expect(wrapper.text()).toContain("生效年月：2023-01");
  expect(wrapper.text()).not.toContain("生效年月待确认");
  expect(wrapper.text()).toContain("分时时段");
});

it("lets an administrator select the published actual price area and preserves it in a TOU review draft", async () => {
  const candidate = legacyTouCandidate("tou-price-area");
  Object.assign(candidate.rawPayload, { priceAreaObjectId: "00000000-0000-4000-8000-000000000041" });
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  catalogApi.listAdminCatalog.mockResolvedValue([
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000041", releaseId: "r1", version: 1 }, data: { displayName: "广东省网", priceAreaCode: "GD-1" } },
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000042", releaseId: "r2", version: 2 }, data: { displayName: "珠三角五市", priceAreaCode: "PRD-5" } },
  ]);
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: {}, reviewNote: null, revision: 1 });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  expect(wrapper.get("[data-price-area-select]").findAll("option").some(option => option.text().includes("珠三角五市"))).toBe(true);
  await wrapper.get("[data-price-area-select]").setValue("00000000-0000-4000-8000-000000000042");
  await wrapper.findAll("button").find(button => button.text() === "保存审核草稿")!.trigger("click");
  await flushPromises();
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.priceAreaObjectId).toBe("00000000-0000-4000-8000-000000000042");
});

it("does not offer another country's published area in the review editor", async () => {
  const candidate = legacyTouCandidate("tou-country-area");
  Object.assign(candidate.rawPayload, { priceAreaObjectId: "area-vn" });
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  catalogApi.listAdminCatalog.mockResolvedValue([
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "area-cn", releaseId: "cn-r", version: 1 }, data: { displayName: "中国电价区域", priceAreaCode: "CN_A" } },
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "area-vn", releaseId: "vn-r", version: 1 }, data: { displayName: "越南电价区域", priceAreaCode: "VN_A" } },
  ]);
  catalogApi.fetchPublishedGeoOptions.mockImplementation(async (countryCode: string) => ({ countryCode, status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" }], regions: [],
    priceAreas: [{ priceAreaCode: "CN_A", displayName: "中国电价区域", priceAreaObjectId: "area-cn", priceAreaReleaseId: "cn-a-r" }] }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click"); await flushPromises();
  const options = wrapper.get("[data-price-area-select]").findAll("option").map(option => option.text());
  expect(options.some(label => label.includes("中国电价区域"))).toBe(true);
  expect(options.some(label => label.includes("越南电价区域"))).toBe(false);
  await wrapper.findAll("button").find(button => button.text() === "保存审核草稿")!.trigger("click"); await flushPromises();
  expect(api.saveCatalogImportReviewDraft).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain("不属于所选国家正式目录");
});

it("does not offer an older published price area after its latest release is inactive", async () => {
  const candidate = legacyTouCandidate("tou-inactive-area");
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  catalogApi.listAdminCatalog.mockResolvedValue([
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000042", releaseId: "r1", version: 1 }, data: { displayName: "旧珠三角", priceAreaCode: "PRD-5" } },
    { release: { categoryCode: "PRICE_AREA", status: "INACTIVE", objectId: "00000000-0000-4000-8000-000000000042", releaseId: "r2", version: 2 }, data: { displayName: "已停用", priceAreaCode: "PRD-5" } },
  ]);
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  expect(wrapper.get("[data-price-area-select]").findAll("option").some(option => option.text().includes("旧珠三角"))).toBe(false);
});

it("lets an administrator set a tariff row price area without silently changing other row mappings", async () => {
  const candidate = {
    ...legacyTouCandidate("tariff-price-area"), targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF",
    rawPayload: { provinceCode: "44", priceAreaObjectId: "00000000-0000-4000-8000-000000000041", rows: [{ rowKey: "r1", priceAreaObjectId: "00000000-0000-4000-8000-000000000041", billingPeriod: "2026-01", pricesCnyPerKwh: { flat: 0 } }, { rowKey: "r2", priceAreaObjectId: "00000000-0000-4000-8000-000000000041", billingPeriod: "2026-02", pricesCnyPerKwh: { flat: 0 } }] },
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  catalogApi.listAdminCatalog.mockResolvedValue([
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000041", releaseId: "r1", version: 1 }, data: { displayName: "广东省网", priceAreaCode: "GD-1" } },
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000042", releaseId: "r2", version: 2 }, data: { displayName: "珠三角五市", priceAreaCode: "PRD-5" } },
  ]);
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: {}, reviewNote: null, revision: 1 });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  await wrapper.get("[data-tariff-row-price-area]").setValue("00000000-0000-4000-8000-000000000042");
  await wrapper.findAll("button").find(button => button.text() === "保存审核草稿")!.trigger("click");
  await flushPromises();
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.rows[0].priceAreaObjectId).toBe("00000000-0000-4000-8000-000000000042");
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.rows[1].priceAreaObjectId).toBe("00000000-0000-4000-8000-000000000041");
});

it("shows the review-only boundary, business filters and honest empty state", async () => {
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.text()).toContain("全国基础数据审查");
  expect(wrapper.text()).toContain("人工审核后发布，不自动发布");
  expect(wrapper.find('[data-region-cascade]').exists()).toBe(true);
  expect(wrapper.find('[data-status-summary]').exists()).toBe(true);
  expect(wrapper.text()).toContain("当前筛选下没有候选数据");
  expect(wrapper.text()).not.toContain("保存并发布");
});

it("selects the published source by default and labels every source state", async () => {
  const source = candidateSummary("来源候选", "SOURCE_CANDIDATE");
  const published = candidateSummary("正式版本", "PUBLISHED");
  const draft = candidateSummary("待审核草稿", "DRAFT_PENDING");
  api.listCatalogImportCandidates.mockResolvedValue({
    items: [source, published, draft], total: 3, page: 1, pageSize: 25, selectedRegion: null,
    summary: { candidateCount: 3, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 3, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 3 }, issueSeverityCounts: {}, reviewStateCounts: { PUBLISHED: 1, DRAFT_PENDING: 1, SOURCE_CANDIDATE: 1 } },
    listGeneration: "tou-plans:1",
  });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  expect(wrapper.get(`[data-source-version-button="${published.candidateId}"]`).attributes("aria-pressed")).toBe("true");
  expect(api.getCatalogCandidateView).toHaveBeenCalledWith(published.candidateId, expect.any(Object), expect.any(String), expect.any(Function), expect.any(AbortSignal));
  expect(wrapper.get(".source-version-buttons").text()).toContain("已审核发布");
  expect(wrapper.get(".source-version-buttons").text()).toContain("待审核草稿");
  expect(wrapper.get(".source-version-buttons").text()).toContain("来源候选");
  expect(wrapper.text()).not.toContain("当前筛选暂无已审核发布版本");

  await wrapper.get(`[data-source-version-button="${source.candidateId}"]`).trigger("click");
  await flushPromises();
  expect(wrapper.get("[data-default-source-notice]").text()).toContain("当前正在查看来源候选");
  expect(wrapper.get("[data-default-source-notice]").text()).toContain("已审核发布版本仍可在来源版本中选择");
  expect(wrapper.get("[data-default-source-notice]").text()).not.toContain("暂无已审核发布版本");
});

it("uses the full filtered scope when a published source is on another page", async () => {
  const published = candidateSummary("page-one-published", "PUBLISHED");
  const laterDraft = candidateSummary("page-two-draft", "DRAFT_PENDING");
  const scopeSummary = {
    candidateCount: 26,
    classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 26, MISSING: 0 },
    catalogTypeCounts: { "tou-plans": 26 },
    issueSeverityCounts: {},
    reviewStateCounts: { PUBLISHED: 1, DRAFT_PENDING: 1, SOURCE_CANDIDATE: 24 },
  };
  api.listCatalogImportCandidates.mockImplementation(async (filters: { page?: number }) => ({
    items: filters.page === 2 ? [laterDraft] : [published],
    total: 26,
    page: filters.page ?? 1,
    pageSize: 25,
    selectedRegion: null,
    summary: scopeSummary,
    listGeneration: "tou-plans:1",
  }));

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-next-page]").trigger("click");
  await flushPromises();
  await wrapper.get(`[data-source-version-button="${laterDraft.candidateId}"]`).trigger("click");
  await flushPromises();

  expect(wrapper.get("[data-default-source-notice]").text()).toContain("已审核发布版本仍可在来源版本中选择");
  expect(wrapper.get("[data-default-source-notice]").text()).not.toContain("暂无已审核发布版本");
});

it("preserves a manually selected source during an ordinary post-publication refresh", async () => {
  const published = { ...legacyTouCandidate("published-choice"), reviewState: "PUBLISHED" as const };
  const manualDraft = { ...legacyTouCandidate("manual-draft"), reviewState: "DRAFT_PENDING" as const };
  api.listCatalogImportCandidates.mockResolvedValue({
    items: [published, manualDraft], total: 2, page: 1, pageSize: 25, selectedRegion: null,
    summary: {
      candidateCount: 2,
      classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 2, MISSING: 0 },
      catalogTypeCounts: { "tou-plans": 2 },
      issueSeverityCounts: {},
      reviewStateCounts: { PUBLISHED: 1, DRAFT_PENDING: 1, SOURCE_CANDIDATE: 0 },
    },
    listGeneration: "tou-plans:1",
  });
  const preview = {
    candidateId: manualDraft.candidateId, candidateRevision: 3, draftRevision: null,
    sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true,
    releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null,
    validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null,
  };
  api.getCatalogPublicationPreview.mockResolvedValueOnce(preview).mockResolvedValueOnce({
    ...preview,
    publication: { publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-24T00:00:00Z", publishedBy: "actor", resolvedBlockerCodes: [] },
  });
  api.publishCatalogImportCandidate.mockResolvedValue({ publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-24T00:00:00Z", publishedBy: "actor", idempotent: false, resolvedBlockerCodes: [] });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get(`[data-source-version-button="${manualDraft.candidateId}"]`).trigger("click");
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  await wrapper.get("[data-confirm-publication]").trigger("click");
  await flushPromises();

  expect(wrapper.get(`[data-source-version-button="${manualDraft.candidateId}"]`).attributes("aria-pressed")).toBe("true");
});

it("falls back to a pending tariff draft and explicitly says no published source exists", async () => {
  const source = candidateSummary("来源候选", "SOURCE_CANDIDATE", "proxy-tariffs");
  const draft = candidateSummary("待审核草稿", "DRAFT_PENDING", "proxy-tariffs");
  api.listCatalogImportCandidates.mockResolvedValue({
    items: [source, draft], total: 2, page: 1, pageSize: 25, selectedRegion: null,
    summary: { candidateCount: 2, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 2, MISSING: 0 }, catalogTypeCounts: { "proxy-tariffs": 2 }, issueSeverityCounts: {} },
    listGeneration: "proxy-tariffs:1",
  });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");

  expect(wrapper.get(`[data-source-version-button="${draft.candidateId}"]`).attributes("aria-pressed")).toBe("true");
  expect(api.getCatalogCandidateView).toHaveBeenCalledWith(draft.candidateId, expect.any(Object), expect.any(String), expect.any(Function), expect.any(AbortSignal));
  expect(wrapper.get("[data-default-source-notice]").text()).toContain("当前筛选暂无已审核发布版本，正在展示待审核草稿");
});

it("renders the fixed UI shell before snapshot and list requests complete", async () => {
  let resolveSnapshot!: (value: unknown) => void;
  let resolveList!: (value: unknown) => void;
  api.getCatalogUiSnapshot.mockReturnValue(new Promise(resolve => { resolveSnapshot = resolve; }));
  api.listCatalogImportCandidates.mockReturnValue(new Promise(resolve => { resolveList = resolve; }));

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await wrapper.vm.$nextTick();

  expect(wrapper.attributes("data-shell-ready")).toBe("true");
  expect(wrapper.text()).toContain("全国基础数据审查");
  expect(wrapper.text()).toContain("正在读取当前筛选的候选摘要");
  expect(wrapper.find("[data-status-filter]").exists()).toBe(true);

  resolveSnapshot({ catalogType: "tou-plans", generation: 1, sourceUpdatedAt: "2026-09-24T00:00:00Z", provinces: [], regionGroups: [], priceAreas: [], summary: { candidateCount: 0, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {} } });
  resolveList({ items: [], total: 0, page: 1, pageSize: 25, selectedRegion: null, summary: { candidateCount: 0, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {} } });
  await flushPromises();
});

it("reloads the same page when a status filter is selected", async () => {
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "geo-grid" } });
  await flushPromises();
  await wrapper.get('[data-status-filter]').setValue("MISSING");
  await flushPromises();
  expect(api.listCatalogImportCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ classification: "MISSING", page: 1 }), expect.any(String), expect.any(Function), expect.any(AbortSignal));
});

it("clears the previous scope while a new data type is still loading", async () => {
  const oldCandidate = legacyTouCandidate("old-scope");
  const nextList = deferred<unknown>();
  api.listCatalogImportCandidates.mockImplementation((filters: { targetCatalogType?: string }) => filters.targetCatalogType === "proxy-tariffs"
    ? nextList.promise
    : Promise.resolve({ items: [oldCandidate], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:1" }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.text()).toContain("旧地区");

  await wrapper.get("[data-catalog-type-select]").setValue("proxy-tariffs");
  await wrapper.vm.$nextTick();
  expect(wrapper.text()).toContain("代理购电价");
  expect(wrapper.text()).not.toContain("旧地区");
  expect(wrapper.text()).toContain("正在读取当前筛选的候选摘要");

  nextList.resolve({ items: [{ candidateId: "new-scope", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF", regionCode: "TARIFF:13", regionDisplayName: "新地区", provinceCode: "13", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE", reviewState: "SOURCE_CANDIDATE", highestIssueSeverity: null, sourceVersion: "v2", candidateRevision: 1, draftRevision: null, scopeLabel: "来源范围", capabilities: { canEditDraft: true, canPublish: true } }], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "proxy-tariffs:2" });
  await flushPromises();
  expect(wrapper.text()).not.toContain("新地区");
  await wrapper.get("[data-open-source-versions]").trigger("click");
  expect(wrapper.text()).toContain("新地区");
});

it("keeps publication disabled until an edit request finishes", async () => {
  const candidate = legacyTouCandidate("edit-first");
  const draftRequest = deferred<unknown>();
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:1" });
  api.getCatalogImportReviewDraft.mockReturnValue(draftRequest.promise);
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  const editButton = wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!;
  await editButton.trigger("click");
  await wrapper.vm.$nextTick();
  expect(wrapper.get("[data-open-publication]").attributes("disabled")).toBeDefined();
  await wrapper.get("[data-open-publication]").trigger("click");
  expect(api.getCatalogPublicationPreview).not.toHaveBeenCalled();

  draftRequest.resolve(null);
  await flushPromises();
  expect(wrapper.text()).toContain("保存审核草稿");
  expect(api.getCatalogPublicationPreview).not.toHaveBeenCalled();
});

it("disables every scope selector while a draft is being edited", async () => {
  const candidate = legacyTouCandidate("editing-scope-lock");
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:1" });
  api.getCatalogImportReviewDraft.mockResolvedValue(null);
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();

  expect(wrapper.get("[data-catalog-type-select]").attributes("disabled")).toBeDefined();
  expect(wrapper.get("[data-status-filter]").attributes("disabled")).toBeDefined();
  expect(wrapper.get("[data-severity-filter]").attributes("disabled")).toBeDefined();
  expect(wrapper.get("[data-region-cascade]").attributes("disabled")).toBeDefined();
  expect(wrapper.get("[data-source-version-button]").attributes("disabled")).toBeDefined();
  expect(wrapper.findAll("[data-catalog-switch]").every(button => button.attributes("disabled") !== undefined)).toBe(true);
  expect(wrapper.findAll("[data-tariff-classification-filter] button").every(button => button.attributes("disabled") !== undefined)).toBe(true);
});

it("keeps editing disabled until a publication preview request finishes", async () => {
  const candidate = legacyTouCandidate("publish-first");
  const previewRequest = deferred<unknown>();
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null, listGeneration: "tou-plans:1" });
  api.getCatalogPublicationPreview.mockReturnValue(previewRequest.promise);
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  await wrapper.get("[data-open-publication]").trigger("click");
  await wrapper.vm.$nextTick();
  const editButton = wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!;
  expect(editButton.attributes("disabled")).toBeDefined();
  await editButton.trigger("click");
  expect(api.getCatalogImportReviewDraft).not.toHaveBeenCalled();

  previewRequest.resolve({ candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: null, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null });
  await flushPromises();
  expect(wrapper.text()).toContain("审核并发布省级候选");
  expect(api.getCatalogImportReviewDraft).not.toHaveBeenCalled();
});

it("edits an administrative region name in the drawer and previews one-click descendant publication", async () => {
  const candidate = {
    candidateId: "geo-country", batchId: "b1", targetCatalogType: "geo-grid", targetCategoryCode: "ADMIN_REGION",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "CN",
    provinceCode: null, gridAreaCode: null, classification: "VERIFIED_PUBLISHABLE", candidateStatus: "ACTIVE",
    rawPayload: { regionCode: "CN", displayName: "中国", level: "COUNTRY", parentRegionCode: null, active: true },
    projectedPayload: null, mappedPayload: { regionCode: "CN", displayName: "中国", level: "COUNTRY", parentRegionReleaseId: null, active: true },
    conflictGroup: null, blockerCodes: [], issues: [], revision: 1, reviewDraft: null, reviewPublication: null, reviewState: "SOURCE_CANDIDATE",
  };
  const preview = {
    candidateId: candidate.candidateId, candidateRevision: 1, draftRevision: null, sourceSha256: "a".repeat(64),
    targetCatalogType: "geo-grid", canPublish: true, releaseCount: 3636, regionLabel: "中国", regionLevel: "COUNTRY", sourceVersion: "v1",
    validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null,
    publicationScope: "ADMIN_REGION_SUBTREE", scopeRootRegionCode: "CN", candidateCount: 3636, draftCount: 3, descendantDraftCount: 3,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 1, PENDING_REVIEW: 0, MISSING: 0 }, catalogTypeCounts: { "geo-grid": 1 }, issueSeverityCounts: {} });
  api.getCatalogPublicationPreview.mockResolvedValue(preview);
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: candidate.candidateId, baseCandidateRevision: 1, draftPayload: {}, reviewNote: null, revision: 1 });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "geo-grid" } });
  await flushPromises();

  await wrapper.get("[data-edit-geo]").trigger("click");
  await flushPromises();
  expect(wrapper.find("[data-geo-display-name]").exists()).toBe(true);
  await wrapper.get("[data-geo-display-name]").setValue("");
  await wrapper.get("[data-save-geo-draft]").trigger("click");
  await flushPromises();
  expect(api.saveCatalogImportReviewDraft).toHaveBeenCalledWith(candidate.candidateId, expect.objectContaining({
    draftPayload: { catalogType: "geo-grid", regionCode: "CN", displayName: "", level: "COUNTRY", parentRegionCode: null, active: true },
  }), expect.any(String), expect.any(Function), expect.any(AbortSignal));
  expect(wrapper.text()).toContain("待审核草稿 r1");

  await wrapper.get("[aria-label='关闭详情']").trigger("click");
  await wrapper.get("[data-publish-geo]").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("本次区域总数");
  expect(wrapper.text()).toContain("3636 条");
  expect(wrapper.text()).toContain("下级有 3 个待审核草稿");
  expect(wrapper.text()).toContain("中国");
  expect(wrapper.text()).toContain("行政层级国家");
  expect(wrapper.text()).toContain("全国及全部省、市、区县");
});

it("shows only provinces matching the selected data status in the lower region filter", async () => {
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN" ? [
    { regionCode: "CN_P_13", displayName: "河北省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "13", hasChildren: true },
    { regionCode: "CN_P_15", displayName: "内蒙古自治区", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "15", hasChildren: true },
    { regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true },
  ] : []);
  api.getCatalogImportSummary.mockImplementation(async (filters: { classification?: string }) => filters.classification === "MISSING"
    ? { candidateCount: 2, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 2 }, catalogTypeCounts: { "tou-plans": 2 }, issueSeverityCounts: {}, provinceCodeCounts: { "13": 1, "44": 1 } }
    : { candidateCount: 3, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 2 }, catalogTypeCounts: { "tou-plans": 3 }, issueSeverityCounts: {}, provinceCodeCounts: { "13": 1, "15": 1, "44": 1 } });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  await wrapper.get("[data-status-filter]").setValue("MISSING");
  await flushPromises();

  const lowerRegionFilter = wrapper.get("[data-tariff-classification-filter]");
  expect(lowerRegionFilter.text()).toContain("省份（2）");
  expect(lowerRegionFilter.find('[data-region-chip="CN_P_13"]').exists()).toBe(true);
  expect(lowerRegionFilter.find('[data-region-chip="CN_P_44"]').exists()).toBe(true);
  expect(lowerRegionFilter.find('[data-region-chip="CN_P_15"]').exists()).toBe(false);
});

it("returns to nationwide scope when the selected province does not match a new status", async () => {
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN" ? [
    { regionCode: "CN_P_13", displayName: "河北省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "13", hasChildren: true },
    { regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true },
  ] : []);
  api.getCatalogImportSummary.mockImplementation(async (filters: { classification?: string }) => filters.classification === "MISSING"
    ? { candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 1 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: {}, provinceCodeCounts: { "13": 1 } }
    : { candidateCount: 2, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 1 }, catalogTypeCounts: { "tou-plans": 2 }, issueSeverityCounts: {}, provinceCodeCounts: { "13": 1, "44": 1 } });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get('[data-region-chip="CN_P_44"]').trigger("click");
  await flushPromises();
  expect(wrapper.get<HTMLSelectElement>('[data-region-cascade] select').element.value).toBe("CN_P_44");

  await wrapper.get("[data-status-filter]").setValue("MISSING");
  await flushPromises();
  await flushPromises();

  expect(wrapper.get<HTMLSelectElement>('[data-region-cascade] select').element.value).toBe("");
  expect(api.listCatalogImportCandidates).toHaveBeenLastCalledWith(expect.not.objectContaining({ viewRegionCode: expect.anything() }), expect.any(String), expect.any(Function), expect.any(AbortSignal));
});

it("exposes pagination so national candidates beyond page one remain reachable", async () => {
  api.listCatalogImportCandidates.mockResolvedValue({ items: [], total: 34, page: 1, pageSize: 25, selectedRegion: null });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.text()).toContain("第 1 / 2 页");
  await wrapper.get("[data-next-page]").trigger("click");
  await flushPromises();
  expect(api.listCatalogImportCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }), expect.any(String), expect.any(Function), expect.any(AbortSignal));
});

it("shows only the data type its menu page opened", async () => {
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.find("[data-catalog-type-select]").exists()).toBe(false);
  expect(wrapper.find("[data-catalog-switch]").exists()).toBe(false);
  expect(wrapper.find("[data-official-tou-timeline]").exists() || wrapper.text().includes("分时时段")).toBe(true);
});

it("returns focus to the detail trigger after the review dialog closes", async () => {
  const candidate = {
    candidateId: "focus-candidate", batchId: "b1", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TARIFF:44",
    provinceCode: "44", gridAreaCode: "PROVINCE_44", classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", rows: [] }, projectedPayload: null, mappedPayload: null,
    conflictGroup: null, blockerCodes: [], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  const wrapper = mount(NationalCatalogReviewView, { attachTo: document.body, props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");

  const trigger = wrapper.findAll<HTMLButtonElement>("button").find(button => button.text() === "查看来源与问题")!;
  trigger.element.focus();
  await trigger.trigger("click");
  await flushPromises();
  expect(document.activeElement).toBe(wrapper.get("[role='dialog']").element);

  await wrapper.get("button[aria-label='关闭详情']").trigger("click");
  await flushPromises();
  expect(document.activeElement).toBe(trigger.element);
  wrapper.unmount();
});

it("synchronizes a lower province chip with the upper region cascade", async () => {
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN" ? [{
    regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "CN_P_44", hasChildren: true,
  }] : []);
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();

  const provinceChip = wrapper.get('[data-region-chip="CN_P_44"]');
  await provinceChip.trigger("click");
  await flushPromises();
  expect(wrapper.get<HTMLSelectElement>('[data-region-cascade] select').element.value).toBe("CN_P_44");
  expect(wrapper.findComponent({ name: "TariffClassificationFilter" }).props("selectedProvinceCode")).toBe("CN_P_44");
  expect(api.listCatalogImportCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ viewRegionCode: "CN_P_44" }), expect.any(String), expect.any(Function), expect.any(AbortSignal));

  await wrapper.get<HTMLSelectElement>('[data-region-cascade] select').setValue("");
  await flushPromises();
  expect(wrapper.get('[data-region-chip="CN_P_44"]').attributes("aria-pressed")).toBe("false");
});

it("keeps a lower city chip selected after the upper cascade reloads that region", async () => {
  api.listCatalogImportRegions.mockImplementation(async (parent: string) => parent === "CN" ? [{
    regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "CN_P_44", hasChildren: true,
  }] : parent === "CN_P_44" ? [{
    regionCode: "CN_C_4413", displayName: "惠州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "CN_P_44", hasChildren: true,
  }] : []);
  const row = { rowKey: "44|2026-01", city: "惠州市", gridZone: "PROVINCE_44:惠州市", billingPeriod: "2026-01", userCategory: "工商业", userType: "两部制", voltageLevel: "10千伏", billingMode: "ENERGY_ONLY", capacityBand: "ALL", pricesCnyPerKwh: { sharp: null, peak: "1", flat: "0.6", valley: "0.2", deepValley: null }, componentsCnyPerKwh: {}, taxIncluded: null };
  const candidate = { candidateId: "city-link", batchId: "b1", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF", sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TARIFF:44", provinceCode: "44", gridAreaCode: "PROVINCE_44", classification: "PENDING_REVIEW", candidateStatus: "ACTIVE", rawPayload: { provinceCode: "44", rows: [row] }, projectedPayload: { rows: [row] }, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 1 };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");
  await wrapper.get('[data-region-chip="CN_P_44"]').trigger("click");
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");
  await wrapper.findAll("[data-business-area]").find(button => button.text() === "惠州市")!.trigger("click");
  await flushPromises();
  expect(wrapper.findAll<HTMLSelectElement>('[data-region-cascade] select')[1]!.element.value).toBe("CN_C_4413");
  await wrapper.get("[data-open-source-versions]").trigger("click");
  expect(wrapper.findAll("[data-business-area]").find(button => button.text() === "惠州市")!.attributes("aria-pressed")).toBe("true");
});

it("builds a saveable tariff draft without carrying source-only row fields", async () => {
  catalogApi.listAdminCatalog.mockResolvedValue([
    { release: { categoryCode: "PRICE_AREA", status: "PUBLISHED", objectId: "00000000-0000-4000-8000-000000000041", releaseId: "r1", version: 1 }, data: { displayName: "广东省网", priceAreaCode: "GD-1" } },
  ]);
  const row = {
    rowKey: "44|2026-01", city: "深圳市", gridZone: "PROVINCE_44", billingPeriod: "2026-01",
    userCategory: "工商业", userType: "两部制", voltageLevel: "10千伏", billingMode: "CAPACITY_OR_DEMAND", capacityBand: "ALL",
    pricesCnyPerKwh: { sharp: null, peak: "1.0", flat: "0.6", valley: "0.2", deepValley: null },
    capacityPriceCnyPerKvaMonth: "23", demandPriceCnyPerKwMonth: "36", componentsCnyPerKwh: { proxyPurchase: "0.45", adjustment: "-0.01" },
    priceComponent: null, dataStatus: "parsed", sourceLevel: "official", sourceName: "source", sourceUrl: null, publishDate: null, collectDate: null,
    provinceCode: "44",
  };
  const secondRow = { ...row, rowKey: "44|2026-02", billingPeriod: "2026-02", city: "广州市" };
  const candidate = {
    candidateId: "c1", batchId: "b1", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TARIFF:44",
    provinceCode: "44", gridAreaCode: "PROVINCE_44", classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", gridZone: "PROVINCE_44", priceAreaObjectId: "00000000-0000-4000-8000-000000000041", effectiveFrom: null, effectiveTo: null, rows: [{ ...row, priceAreaObjectId: "00000000-0000-4000-8000-000000000041" }, secondRow] }, projectedPayload: { provinceCode: "44", rows: [row] }, mappedPayload: null,
    conflictGroup: null, blockerCodes: [], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "proxy-tariffs": 1 }, issueSeverityCounts: {} });
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: "c1", baseCandidateRevision: 1, draftPayload: {}, reviewNote: null, revision: 1 });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");
  expect(wrapper.find(".candidate-list").exists()).toBe(false);
  expect(wrapper.find("[data-tariff-classification-filter]").exists()).toBe(true);
  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(12);
  expect(wrapper.get("[data-tariff-monthly-matrix]").text()).toContain("代理购电价");
  expect(wrapper.get("[data-tariff-monthly-matrix]").text()).toContain("0.45");
  await wrapper.findAll("button").find(button => button.text()==="进入草稿编辑")!.trigger("click");
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text()==="保存审核草稿")!.trigger("click");
  await flushPromises();
  const payload = api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.rows[0];
  expect(payload.taxIncluded).toBe(true);
  expect(payload).not.toHaveProperty("provinceCode");
  expect(payload.componentsCnyPerKwh.adjustment).toBe("-0.01");
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.rows).toHaveLength(2);
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload).toMatchObject({ provinceCode: "44", gridAreaCode: "PROVINCE_44" });
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.priceAreaObjectId).toBe("00000000-0000-4000-8000-000000000041");
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.rows[0].priceAreaObjectId).toBe("00000000-0000-4000-8000-000000000041");
});

it("binds a real-shape TOU draft scope to the immutable candidate instead of raw gridZone", async () => {
  const candidate = {
    candidateId: "tou-44", batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:44",
    provinceCode: "44", gridAreaCode: "PROVINCE_44", classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", gridZone: "PROVINCE_44", scheduleRepresentation: "MONTH_HOUR_12X24", months: Array.from({ length: 12 }, () => Array(24).fill("FLAT")) },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: {} });
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: "tou-44", baseCandidateRevision: 1, draftPayload: {}, reviewNote: null, revision: 1 });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text()==="进入草稿编辑")!.trigger("click");
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text()==="保存审核草稿")!.trigger("click");
  await flushPromises();
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload).toMatchObject({ provinceCode: "44", gridAreaCode: "PROVINCE_44", scheduleRepresentation: "MONTH_HOUR_12X24" });
});

it("saves a split-hour TOU draft as nationwide minute intervals without changing other months", async () => {
  const candidate = legacyTouCandidate("tou-half-hour");
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: {} });
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: {}, reviewNote: null, revision: 1 });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  await wrapper.get('button[aria-label="展开10时的半小时列"]').trigger("click");
  await wrapper.get('select[aria-label="7月10时30分"]').setValue("PEAK");
  await wrapper.findAll("button").find(button => button.text() === "保存审核草稿")!.trigger("click");
  await flushPromises();

  const payload = api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload;
  expect(payload.scheduleRepresentation).toBe("MINUTE_INTERVALS");
  expect(payload).not.toHaveProperty("months");
  expect(payload.periods.find((period: { month: number; startMinute: number }) => period.month === 7 && period.startMinute === 630)).toMatchObject({ endMinute: 660, tierCode: "PEAK", dayTypeCode: "ALL_DAYS" });
  expect(payload.periods.find((period: { month: number; startMinute: number }) => period.month === 6 && period.startMinute === 630)).toMatchObject({ endMinute: 660, tierCode: "FLAT" });
});

it("keeps a missing policy effective month blank until the administrator explicitly enters it", async () => {
  const candidate = legacyTouCandidate("tou-effective-month");
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: {} });
  api.saveCatalogImportReviewDraft.mockResolvedValue({ candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: {}, reviewNote: null, revision: 1 });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.text()).toContain("生效年月待确认");
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  const monthInput = wrapper.get<HTMLInputElement>("[data-tou-effective-month]");
  expect(monthInput.element.value).toBe("");
  await monthInput.setValue("2026-07");
  await wrapper.findAll("button").find(button => button.text() === "保存审核草稿")!.trigger("click");
  await flushPromises();
  expect(api.saveCatalogImportReviewDraft.mock.calls[0]![1].draftPayload.effectiveFrom).toBe("2026-07");
});

it("saves a month chosen in the publication dialog, rechecks the new draft, then publishes only with its fresh preview", async () => {
  const candidate = legacyTouCandidate("tou-modal-month");
  (candidate.rawPayload as Record<string, unknown>).effectiveFrom = "2026-07-01";
  const sourceMonths = (candidate.rawPayload.months as string[][]).map(row => [...row]);
  sourceMonths[0]![0] = "PEAK";
  const existingDraft = { candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: { ...candidate.rawPayload, months: sourceMonths }, reviewNote: "人工核对", revision: 3 };
  const summary = { ...candidateSummary(candidate.candidateId, "DRAFT_PENDING"), candidateRevision: 3, draftRevision: 3 };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [summary], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportCandidate.mockResolvedValue(candidate);
  api.getCatalogImportReviewDraft.mockResolvedValue(existingDraft);
  const blocked = { candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: 3, sourceSha256: candidate.sourceSha256, targetCatalogType: "tou-plans", canPublish: false, releaseCount: 0, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [{ severity: "BLOCK", code: "EFFECTIVE_MONTH_INVALID", message: "Confirm YYYY-MM", fieldPath: "/draftPayload/effectiveFrom" }], resolvedBlockerCodes: [], publication: null };
  const ready = { ...blocked, draftRevision: 4, canPublish: true, releaseCount: 1, validFrom: "2026-06-30T16:00:00Z", validationSha256: "c".repeat(64), issues: [] };
  api.getCatalogPublicationPreview.mockResolvedValueOnce(blocked).mockResolvedValueOnce(ready);
  api.saveCatalogImportReviewDraft.mockImplementation(async (_id: string, payload: { draftPayload: Record<string, unknown> }) => ({ ...existingDraft, revision: 4, draftPayload: payload.draftPayload }));
  api.publishCatalogImportCandidate.mockResolvedValue({ publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-24T00:00:00Z", publishedBy: "actor", idempotent: false, resolvedBlockerCodes: [] });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  await wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]").setValue("2026-07");
  await flushPromises();

  const saved = api.saveCatalogImportReviewDraft.mock.calls[0]![1];
  expect(saved.baseCandidateRevision).toBe(3);
  expect(saved.expectedDraftRevision).toBe(3);
  expect(saved.reviewNote).toBe("人工核对");
  expect(saved.draftPayload.effectiveFrom).toBe("2026-07");
  expect(saved.draftPayload.months[0][0]).toBe("PEAK");
  expect((candidate.rawPayload as Record<string, unknown>).effectiveFrom).toBe("2026-07-01");
  expect(api.getCatalogPublicationPreview).toHaveBeenCalledTimes(2);
  expect(wrapper.get("[data-confirm-publication]").attributes("disabled")).toBeUndefined();

  await wrapper.get("[data-confirm-publication]").trigger("click");
  await flushPromises();
  expect(api.publishCatalogImportCandidate.mock.calls[0]![1]).toEqual({ candidateRevision: 3, draftRevision: 4, validationSha256: "c".repeat(64) });
});

it("keeps confirmation disabled after a month save failure even when the previous preview was publishable", async () => {
  const candidate = legacyTouCandidate("tou-month-save-failure");
  const summary = { ...candidateSummary(candidate.candidateId, "DRAFT_PENDING"), candidateRevision: 3, draftRevision: 3 };
  const oldDraft = { candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: { ...candidate.rawPayload, effectiveFrom: "2026-06" }, reviewNote: null, revision: 3 };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [summary], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportCandidate.mockResolvedValue(candidate);
  api.getCatalogImportReviewDraft.mockResolvedValue(oldDraft);
  api.getCatalogPublicationPreview.mockResolvedValue({ candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: 3, sourceSha256: candidate.sourceSha256, targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: "2026-05-31T16:00:00Z", validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null });
  api.saveCatalogImportReviewDraft.mockRejectedValue(new Error("保存失败"));

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  await wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]").setValue("2026-07");
  await flushPromises();
  expect(wrapper.get("[role='alert']").text()).toContain("保存失败");
  expect(wrapper.get("[data-confirm-publication]").attributes("disabled")).toBeDefined();
  await wrapper.get("[data-confirm-publication]").trigger("click");
  expect(api.publishCatalogImportCandidate).not.toHaveBeenCalled();
});

it("retries a failed month preflight against the saved draft without saving another revision", async () => {
  const candidate = legacyTouCandidate("tou-month-preflight-retry");
  const summary = { ...candidateSummary(candidate.candidateId, "DRAFT_PENDING"), candidateRevision: 3, draftRevision: 3 };
  const oldDraft = { candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: { ...candidate.rawPayload, effectiveFrom: "2026-07-01" }, reviewNote: null, revision: 3 };
  const blocked = { candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: 3, sourceSha256: candidate.sourceSha256, targetCatalogType: "tou-plans", canPublish: false, releaseCount: 0, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [{ severity: "BLOCK", code: "EFFECTIVE_MONTH_INVALID", message: "Confirm YYYY-MM", fieldPath: "/draftPayload/effectiveFrom" }], resolvedBlockerCodes: [], publication: null };
  const ready = { ...blocked, draftRevision: 4, canPublish: true, releaseCount: 1, validFrom: "2026-06-30T16:00:00Z", validationSha256: "c".repeat(64), issues: [] };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [summary], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportCandidate.mockResolvedValue(candidate);
  api.getCatalogImportReviewDraft.mockResolvedValue(oldDraft);
  api.getCatalogPublicationPreview.mockResolvedValueOnce(blocked).mockRejectedValueOnce(new Error("预检暂时失败")).mockResolvedValueOnce(ready);
  api.saveCatalogImportReviewDraft.mockImplementation(async (_id: string, payload: { draftPayload: Record<string, unknown> }) => ({ ...oldDraft, revision: 4, draftPayload: payload.draftPayload }));

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  const month = wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]");
  await month.setValue("2026-07");
  await flushPromises();
  expect(wrapper.get("[role='alert']").text()).toContain("预检暂时失败");
  expect(wrapper.get("[data-confirm-publication]").attributes("disabled")).toBeDefined();
  await month.trigger("change");
  await flushPromises();
  expect(api.saveCatalogImportReviewDraft).toHaveBeenCalledTimes(1);
  expect(api.getCatalogPublicationPreview).toHaveBeenCalledTimes(3);
  expect(wrapper.get("[data-confirm-publication]").attributes("disabled")).toBeUndefined();
});

it.each(["resolved", "rejected"])("discards an in-flight month result (%s) when a different candidate is selected", async (outcome) => {
  const first = legacyTouCandidate("tou-month-first");
  const second = legacyTouCandidate("tou-month-second");
  const summaries = [first, second].map(candidate => ({ ...candidateSummary(candidate.candidateId, "SOURCE_CANDIDATE"), candidateRevision: 3 }));
  const pendingSave = deferred<unknown>();
  api.listCatalogImportCandidates.mockResolvedValue({ items: summaries, total: 2, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportCandidate.mockImplementation(async (id: string) => id === first.candidateId ? first : second);
  api.getCatalogPublicationPreview.mockImplementation(async (id: string) => ({ candidateId: id, candidateRevision: 3, draftRevision: null, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: false, releaseCount: 0, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null }));
  api.saveCatalogImportReviewDraft.mockReturnValue(pendingSave.promise);

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  await wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]").setValue("2026-07");
  await wrapper.get(`[data-source-version-button="${second.candidateId}"]`).trigger("click");
  await flushPromises();
  if (outcome === "resolved") pendingSave.resolve({ candidateId: first.candidateId, baseCandidateRevision: 3, draftPayload: { ...first.rawPayload, effectiveFrom: "2026-07" }, reviewNote: null, revision: 1 });
  else pendingSave.reject(new Error("旧候选保存失败"));
  await flushPromises();
  expect(wrapper.get(`[data-source-version-button="${second.candidateId}"]`).attributes("aria-pressed")).toBe("true");
  expect(wrapper.find("[data-confirm-publication]").exists()).toBe(false);
  expect(wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.attributes("disabled")).toBeUndefined();
  expect(api.publishCatalogImportCandidate).not.toHaveBeenCalled();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]").attributes("disabled")).toBeUndefined();
  expect(wrapper.get('[aria-label="关闭发布确认"]').attributes("disabled")).toBeUndefined();
  await wrapper.get('[aria-label="关闭发布确认"]').trigger("click");
  expect(wrapper.find("[data-tou-effective-month-input]").exists()).toBe(false);
});

it("exposes a source cutoff date and its exact right-open time beside the TOU matrix", async () => {
  const candidate = legacyTouCandidate("tou-source-cutoff");
  (candidate.rawPayload as Record<string, unknown>).effectiveTo = "2026-09-30";
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: {} });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.find("[data-tou-validity-guidance]").exists()).toBe(false);
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  expect(wrapper.get("[data-tou-source-effective-to]").text()).toContain("2026-09-30");
  expect(wrapper.get("[data-tou-valid-to-exact]").text()).toContain("2026-09-30T00:00:00Z");
  expect(wrapper.get("[data-tou-validity-guidance]").text()).toContain("整月选版不返回");
});

it("keeps the publication entry visible even when a technical preflight issue exists", async () => {
  const candidate = {
    candidateId: "tou-entry-44", batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:44",
    provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", scheduleRepresentation: "MONTH_HOUR_12X24", months: Array.from({ length: 12 }, () => Array(24).fill(null)) },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: {} });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.get("[data-open-publication]").text()).toBe("审核发布");
  await wrapper.get("[data-open-publication]").trigger("click");
  expect(wrapper.text()).toContain("REGION_RELEASE_NOT_PUBLISHED");
  expect(wrapper.get("[data-confirm-publication]").attributes("disabled")).toBeDefined();
});

it("opens a manual publication confirmation and persistently shows the published revision", async () => {
  const candidate = {
    candidateId: "tou-publish-44", batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:44",
    provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", scheduleRepresentation: "MONTH_HOUR_12X24", applicableCities: ["ALL"], applicableUserCategories: ["工商业用电"], applicableUserTypes: ["两部制"], months: Array.from({ length: 12 }, () => Array(24).fill("FLAT")) },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 3,
  };
  api.listCatalogImportCandidates.mockImplementation(async (filters: { targetCatalogType?: string }) => filters.targetCatalogType === "tou-plans" ? { items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null } : { items: [], total: 0, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportReviewDraft.mockResolvedValue({ candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: candidate.rawPayload, reviewNote: "已核对", revision: 2 });
  api.getCatalogPublicationPreview.mockResolvedValueOnce({ candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: 2, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: "2026-09-23T00:00:00Z", validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null }).mockResolvedValueOnce({ candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: 2, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: "2026-09-23T00:00:00Z", validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: { publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-23T00:00:00Z", publishedBy: "actor", resolvedBlockerCodes: [] } });
  api.publishCatalogImportCandidate.mockResolvedValue({ publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-23T00:00:00Z", publishedBy: "actor", idempotent: false, resolvedBlockerCodes: [] });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("既有项目不会自动切换");
  expect(wrapper.text()).toContain("广东省");
  expect(wrapper.text()).toContain("分时时段");
  expect(wrapper.text()).toContain("v1");
  expect(wrapper.text()).toContain("source");
  expect(wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]").element.value).toBe("2026-09");
  expect(wrapper.get("[data-tou-published-at-review]").text()).toBe("确认后记录");
  expect(wrapper.text()).toContain("a".repeat(64));
  await wrapper.get("[data-confirm-publication]").trigger("click");
  await flushPromises();
  expect(api.publishCatalogImportCandidate).toHaveBeenCalledWith(candidate.candidateId, { candidateRevision: 3, draftRevision: 2, validationSha256: "b".repeat(64) }, expect.any(String), expect.any(Function), expect.any(AbortSignal));
  expect(wrapper.text()).toContain("正式记录已供分类 API 使用");
  expect(wrapper.text()).toContain("已审核发布 · 1 条正式记录");
  expect(wrapper.get("[data-open-publication]").text()).toBe("查看发布结果");
  await wrapper.get("[data-open-publication]").trigger("click");
  expect(wrapper.text()).toContain("该候选当前修订已审核发布");
  expect(wrapper.find("[data-confirm-publication]").exists()).toBe(false);
});

it("clears the previous publication state when switching to a candidate whose preview fails", async () => {
  const first = {
    candidateId: "tou-first", batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source-first", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:FIRST",
    provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", scheduleRepresentation: "MONTH_HOUR_12X24", months: Array.from({ length: 12 }, () => Array(24).fill("FLAT")) },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 1,
  };
  const second = { ...first, candidateId: "tou-second", sourceLocator: "source-second", sourceRecordKey: "TOU:SECOND", provinceCode: "45" };
  api.listCatalogImportCandidates.mockImplementation(async (filters: { targetCatalogType?: string }) => filters.targetCatalogType === "tou-plans"
    ? { items: [first, second], total: 2, page: 1, pageSize: 25, selectedRegion: null }
    : { items: [], total: 0, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogPublicationPreview
    .mockResolvedValueOnce({ candidateId: first.candidateId, candidateRevision: 1, draftRevision: null, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: { publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-23T00:00:00Z", publishedBy: "actor", resolvedBlockerCodes: [] } })
    .mockRejectedValueOnce(new Error("preview failed"));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(api.getCatalogPublicationPreview).not.toHaveBeenCalled();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("已审核发布 · 1 条正式记录");
  await wrapper.get("[aria-label='关闭发布确认']").trigger("click");

  await wrapper.get(`[data-source-version-button="${second.candidateId}"]`).trigger("click");
  await flushPromises();

  expect(api.getCatalogPublicationPreview).toHaveBeenCalledTimes(1);
  expect(wrapper.find(".publication-status").exists()).toBe(false);
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();

  expect(wrapper.text()).toContain("preview failed");
  expect(wrapper.find(".publication-status").exists()).toBe(false);
  expect(wrapper.find("[data-open-publication]").exists()).toBe(true);
  expect(api.publishCatalogImportCandidate).not.toHaveBeenCalled();
});

it("says plainly that periods are missing, without a scaffold or draft data", async () => {
  const candidate = {
    candidateId: "tou-missing-13", batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:13",
    provinceCode: "13", gridAreaCode: null, classification: "MISSING", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "13", scheduleRepresentation: "UNSUPPORTED_POLICY_REPRESENTATION" },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: ["AUTHORITATIVE_MONTH_HOUR_POLICY_NOT_MACHINE_VERIFIED"], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 1 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: { BLOCK: 1 } });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  expect(wrapper.find("[data-tou-review-matrix]").exists()).toBe(false);
  expect(wrapper.findAll("button").some(button => button.text() === "进入草稿编辑")).toBe(false);
  expect(api.saveCatalogImportReviewDraft).not.toHaveBeenCalled();
});

it("renders a twelve-month empty tariff table and fixed years for a missing tariff candidate", async () => {
  const candidate = {
    candidateId: "tariff-missing-15", batchId: "b1", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TARIFF:15",
    provinceCode: "15", gridAreaCode: null, classification: "MISSING", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "15" }, projectedPayload: null, mappedPayload: null,
    conflictGroup: null, blockerCodes: ["SOURCE_WORKBOOK_HAS_NO_TARIFF_ROWS"], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 0, MISSING: 1 }, catalogTypeCounts: { "proxy-tariffs": 1 }, issueSeverityCounts: { BLOCK: 1 } });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");

  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(12);
  expect(wrapper.get("[data-tariff-monthly-matrix]").text()).toContain("2026年代理购电价");
  const yearRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询年度"))!;
  expect(yearRow.findAll("button").map(button => button.text())).toEqual(["2023", "2024", "2025", "2026"]);
  const monthRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询月份"))!;
  await monthRow.findAll("button").find(button => button.text() === "4月")!.trigger("click");
  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(1);
  expect(wrapper.get("[data-tariff-month-row]").text()).toContain("4月");
});

it("pins list paging to the first page generation and preserves the loaded page on refresh conflict", async () => {
  const item = (index: number) => ({ candidateId: `summary-${index}`, targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN", regionCode: `TOU:${index}`, regionDisplayName: `地区${index}`, provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE", reviewState: "SOURCE_CANDIDATE", highestIssueSeverity: null, sourceVersion: "v1", candidateRevision: 1, draftRevision: null, scopeLabel: "来源范围", capabilities: { canEditDraft: true, canPublish: true } });
  const summary = { candidateCount: 26, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 26, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 26 }, issueSeverityCounts: {} };
  api.listCatalogImportCandidates.mockImplementation(async (filters: { page: number; expectedGeneration?: string }) => {
    if (filters.page === 2) throw new CatalogImportApiError("changed", 409, "CATALOG_REVIEW_REFRESH_REQUIRED");
    return { items: Array.from({ length: 25 }, (_, index) => item(index)), total: 26, page: 1, pageSize: 25, selectedRegion: null, summary, listGeneration: "tou-plans:7" };
  });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get("[data-next-page]").trigger("click");
  await flushPromises();
  expect(api.listCatalogImportCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, expectedGeneration: "tou-plans:7" }), expect.any(String), expect.any(Function), expect.any(AbortSignal));
  expect(wrapper.text()).toContain("第 1 / 2 页");
  expect(wrapper.text()).toContain("数据已更新，请刷新当前结果");
  expect(wrapper.text()).toContain("地区0");
});

it("does not let a late candidate detail response overwrite the latest selection", async () => {
  const summaryItem = (candidateId: string, name: string) => ({ candidateId, targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN", regionCode: candidateId, regionDisplayName: name, provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE", reviewState: "SOURCE_CANDIDATE", highestIssueSeverity: null, sourceVersion: "v1", candidateRevision: 1, draftRevision: null, scopeLabel: "来源范围", capabilities: { canEditDraft: true, canPublish: true } });
  const first = summaryItem("late-a", "候选A");
  const second = summaryItem("current-b", "候选B");
  api.listCatalogImportCandidates.mockResolvedValue({ items: [first, second], total: 2, page: 1, pageSize: 25, selectedRegion: null, summary: { candidateCount: 2, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 2, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 2 }, issueSeverityCounts: {} }, listGeneration: "tou-plans:1" });
  let resolveFirst!: (value: unknown) => void;
  api.getCatalogCandidateView.mockImplementation((candidateId: string) => candidateId === first.candidateId
    ? new Promise(resolve => { resolveFirst = resolve; })
    : Promise.resolve({ candidateId, catalogType: "tou-plans", candidateRevision: 1, draftRevision: null, detailRevision: "b:1", page: 1, pageSize: 100, total: 1, items: [{ month: 1, hourTiers: Array(24).fill("PEAK") }] }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  await wrapper.get(`[data-source-version-button="${first.candidateId}"]`).trigger("click");
  await wrapper.get(`[data-source-version-button="${second.candidateId}"]`).trigger("click");
  await flushPromises();
  resolveFirst({ candidateId: first.candidateId, catalogType: "tou-plans", candidateRevision: 1, draftRevision: null, detailRevision: "a:1", page: 1, pageSize: 100, total: 1, items: [{ month: 1, hourTiers: Array(24).fill("VALLEY") }] });
  await flushPromises();
  expect(wrapper.get(`[data-source-version-button="${second.candidateId}"]`).attributes("aria-pressed")).toBe("true");
  expect(wrapper.findAll<HTMLSelectElement>("[data-tou-review-matrix] tbody select")[0]?.element.value).toBe("PEAK");
});

it("binds detail paging and grid filters to one detail revision", async () => {
  const item = { candidateId: "tariff-page", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF", regionCode: "TARIFF:44", regionDisplayName: "广东省", provinceCode: "44", gridAreaCode: "PROVINCE_44", classification: "PENDING_REVIEW", candidateStatus: "ACTIVE", reviewState: "SOURCE_CANDIDATE", highestIssueSeverity: null, sourceVersion: "v1", candidateRevision: 1, draftRevision: null, scopeLabel: "来源范围", capabilities: { canEditDraft: true, canPublish: true } };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [item], total: 1, page: 1, pageSize: 25, selectedRegion: null, summary: { candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "proxy-tariffs": 1 }, issueSeverityCounts: {} }, listGeneration: "proxy-tariffs:2" });
  api.getCatalogCandidateView.mockImplementation(async (candidateId: string, filters: { page: number }) => ({ candidateId, catalogType: "proxy-tariffs", candidateRevision: 1, draftRevision: null, detailRevision: "detail-fixed", page: filters.page, pageSize: 100, total: 101, items: [{ rowKey: `row-${filters.page}`, gridZone: "PROVINCE_44", billingPeriod: "2026-01" }] }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");
  await wrapper.get(`[data-source-version-button="${item.candidateId}"]`).trigger("click");
  await flushPromises();
  await wrapper.get("[data-next-detail-page]").trigger("click");
  await flushPromises();
  expect(api.getCatalogCandidateView).toHaveBeenLastCalledWith(item.candidateId, expect.objectContaining({ page: 2, pageSize: 100, expectedDetailRevision: "detail-fixed" }), expect.any(String), expect.any(Function), expect.any(AbortSignal));
});

it("labels a stale metadata snapshot with its exact generation", async () => {
  api.getCatalogUiSnapshot.mockResolvedValue({ catalogType: "tou-plans", generation: 9, sourceUpdatedAt: "2026-09-24T01:02:03Z", provinces: [], regionGroups: [], priceAreas: [], summary: { candidateCount: 0 }, stale: true, refreshFailed: true });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.text()).toContain("当前显示上次已确认版本");
  expect(wrapper.text()).toContain("generation 9");
  expect(wrapper.text()).toContain("未把旧数据标记为新版本");
});

it("does not draw a unique trend when one billing period has conflicting rows", async () => {
  const base = {
    city: "深圳市", gridZone: "PROVINCE_44", billingPeriod: "2026-01", userCategory: "工商业", userType: "两部制",
    voltageLevel: "10千伏", billingMode: "ENERGY_ONLY", capacityBand: "ALL",
    pricesCnyPerKwh: { sharp: null, peak: "1.0", flat: "0.6", valley: "0.2", deepValley: null },
    capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null, componentsCnyPerKwh: {}, taxIncluded: null,
    priceComponent: null, dataStatus: "parsed", sourceLevel: "official", sourceName: "source", sourceUrl: null, publishDate: null, collectDate: null,
  };
  const candidate = {
    candidateId: "c2", batchId: "b1", targetCatalogType: "proxy-tariffs", targetCategoryCode: "PROXY_TARIFF",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TARIFF:44",
    provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", rows: [{ ...base, rowKey: "duplicate" }, { ...base, rowKey: "duplicate", pricesCnyPerKwh: { ...base.pricesCnyPerKwh, flat: "0.7" } }] },
    projectedPayload: null, mappedPayload: null, conflictGroup: "conflict", blockerCodes: [], issues: [], revision: 1,
  };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportSummary.mockResolvedValue({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "proxy-tariffs": 1 }, issueSeverityCounts: {} });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "proxy-tariffs" } });
  await flushPromises();
  await wrapper.get("[data-open-source-versions]").trigger("click");
  expect(wrapper.find("figure.trend").exists()).toBe(false);
  expect(wrapper.text()).toContain("形成唯一业务序列后再绘制趋势");
  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(12);
  expect(wrapper.get("[data-tariff-monthly-matrix]").text()).toContain("同月存在 2 条冲突记录");
});

it("loads draft and publication data only after their explicit user actions", async () => {
  const candidate = {
    candidateId: "tou-consistent", batchId: "b1", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    sourceAssetId: "asset", sourceLocator: "source", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:44",
    provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
    rawPayload: { provinceCode: "44", scheduleRepresentation: "MONTH_HOUR_12X24", months: Array.from({ length: 12 }, () => Array(24).fill("FLAT")) },
    projectedPayload: null, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 3,
  };
  const currentDraft = { candidateId: candidate.candidateId, baseCandidateRevision: 3, draftPayload: candidate.rawPayload, reviewNote: "当前草稿", revision: 2 };
  api.listCatalogImportCandidates.mockResolvedValue({ items: [candidate], total: 1, page: 1, pageSize: 25, selectedRegion: null });
  api.getCatalogImportReviewDraft.mockResolvedValue(currentDraft);
  api.getCatalogPublicationPreview.mockResolvedValue({ candidateId: candidate.candidateId, candidateRevision: 3, draftRevision: 2, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "c".repeat(64), issues: [], resolvedBlockerCodes: [], publication: null });

  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();

  expect(api.getCatalogImportReviewDraft).not.toHaveBeenCalled();
  expect(api.getCatalogPublicationPreview).not.toHaveBeenCalled();
  await wrapper.findAll("button").find(button => button.text() === "进入草稿编辑")!.trigger("click");
  await flushPromises();
  expect(api.getCatalogImportReviewDraft).toHaveBeenCalledTimes(1);
  expect(api.getCatalogPublicationPreview).not.toHaveBeenCalled();
  await wrapper.findAll("button").find(button => button.text() === "取消修改")!.trigger("click");
  await flushPromises();
  await wrapper.get("[data-open-publication]").trigger("click");
  await flushPromises();
  expect(api.getCatalogPublicationPreview).toHaveBeenCalledTimes(1);
  expect(wrapper.get("[data-open-publication]").text()).toBe("审核发布");
});

it.each(["tou-plans", "proxy-tariffs"] as const)("loads %s annual facts independently of monthly navigation and keeps loaded filters local", async type => {
  const closed = new CatalogImportApiError("Legacy scope is not ready", 503, "CATALOG_LEGACY_SCOPE_NOT_READY");
  api.getCatalogUiSnapshot.mockRejectedValue(closed);
  api.listCatalogImportCandidates.mockRejectedValue(closed);
  catalogApi.fetchPublishedGeoOptions.mockResolvedValue({ countryCode: "CN", status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" }],
    regions: [{ regionCode: "CN_P_13", displayName: "河北省", level: "PROVINCE", regionObjectId: "province", regionReleaseId: "province-r", parentRegionObjectId: "cn" },
      { regionCode: "CN_C_1301", displayName: "石家庄市", level: "CITY", regionObjectId: "city", regionReleaseId: "city-r", parentRegionObjectId: "province" }],
    priceAreas: [{ priceAreaObjectId: "formal-area", priceAreaReleaseId: "formal-area-r", priceAreaCode: "SYNTHETIC", displayName: "正式价区" }] });
  catalogApi.createPriceAreaYearResolver.mockClear().mockImplementation(() => async () => ({ status: "RESOLVED", priceAreaObjectId: "formal-area" }));
  catalogApi.fetchTouEffectiveYear.mockResolvedValue({ priceAreaObjectId: "formal-area", year: 2026,
    months: Array.from({ length: 12 }, (_, i) => ({ simulationMonth: `2026-${String(i+1).padStart(2,"0")}`, status: "MISSING", releaseId: null, periods: [] })) });
  catalogApi.fetchPublishedTariffYear.mockResolvedValue({ priceAreaObjectId: "formal-area", year: 2026, items: [] });
  const pending = deferred<{ status: string; priceAreaObjectId: string }>();
  catalogApi.resolvePublishedPriceArea.mockReturnValueOnce(pending.promise).mockResolvedValue({ status: "RESOLVED", priceAreaObjectId: "formal-area" });
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: type } });
  await flushPromises();
  const filters = wrapper.findComponent({ name: "TariffClassificationFilter" });
  filters.vm.$emit("change", "month", "07"); await flushPromises();
  await wrapper.get('[data-region-cascade] select').setValue("CN_P_13"); await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledTimes(1);
  expect(catalogApi.createPriceAreaYearResolver).toHaveBeenCalledTimes(1);
  pending.resolve({ status: "RESOLVED", priceAreaObjectId: "formal-area" }); await flushPromises();
  expect(catalogApi.createPriceAreaYearResolver).toHaveBeenCalledTimes(1);
  const fetchYear = type === "tou-plans" ? catalogApi.fetchTouEffectiveYear : catalogApi.fetchPublishedTariffYear;
  expect(fetchYear).toHaveBeenCalledTimes(1);
  await wrapper.get('[data-actual-price-area="formal-area"]').trigger("click"); await flushPromises();
  for (const key of ["userType", "billingMode", "voltage", "capacityBand"]) filters.vm.$emit("change", key, "SYNTHETIC");
  await flushPromises();
  expect(catalogApi.resolvePublishedPriceArea).toHaveBeenCalledTimes(1);
  expect(catalogApi.createPriceAreaYearResolver).toHaveBeenCalledTimes(1);
  expect(fetchYear).toHaveBeenCalledTimes(1);
  const pendingCity = deferred<{ status: string; priceAreaObjectId: string }>();
  catalogApi.resolvePublishedPriceArea.mockReturnValueOnce(pendingCity.promise);
  await wrapper.findAll('[data-region-cascade] select')[1]!.setValue("CN_C_1301"); await flushPromises();
  expect(catalogApi.createPriceAreaYearResolver).toHaveBeenCalledTimes(2);
  pendingCity.resolve({ status: "RESOLVED", priceAreaObjectId: "formal-area" }); await flushPromises();
  expect(catalogApi.createPriceAreaYearResolver).toHaveBeenCalledTimes(2);
  filters.vm.$emit("change", "month", "08"); await flushPromises();
  expect(catalogApi.createPriceAreaYearResolver).toHaveBeenCalledTimes(2);
  expect(fetchYear).toHaveBeenCalledTimes(2);
  wrapper.findComponent({ name: "CatalogRangeMaintenancePanel" }).vm.$emit("changed"); await flushPromises();
  expect(fetchYear).toHaveBeenCalledTimes(3);
  wrapper.unmount();
});

it("keeps CN formal maintenance usable when legacy candidate and snapshot APIs are closed", async () => {
  const closed = new CatalogImportApiError("Legacy scope is not ready", 503, "CATALOG_LEGACY_SCOPE_NOT_READY");
  api.getCatalogUiSnapshot.mockRejectedValue(closed);
  api.listCatalogImportCandidates.mockRejectedValue(closed);
  api.listCatalogImportRegions.mockRejectedValue(closed);
  catalogApi.fetchPublishedGeoOptions.mockResolvedValue({ countryCode: "CN", status: "RESOLVED",
    countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" }],
    regions: [{ regionCode: "CN_P_13", displayName: "河北省", level: "PROVINCE", regionObjectId: "province", regionReleaseId: "province-r", parentRegionObjectId: "cn" },
      { regionCode: "CN_C_1301", displayName: "石家庄市", level: "CITY", regionObjectId: "city", regionReleaseId: "city-r", parentRegionObjectId: "province" }],
    priceAreas: [{ priceAreaObjectId: "formal-area", priceAreaReleaseId: "formal-area-r", priceAreaCode: "SYNTHETIC", displayName: "正式价区" }] });
  catalogApi.resolvePublishedPriceArea.mockResolvedValue({ status: "RESOLVED", priceAreaObjectId: "formal-area" });
  let published = false;
  const periods = [{ month: 7, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "FLAT", order: 1 }];
  const group = { groupId: "group", fingerprint: "saved", catalogType: "tou-plans", operation: "UPDATE",
    range: { countryCode: "CN", month: "2026-07", scopeType: "GLOBAL", ownerOemId: null, priceAreaObjectIds: ["formal-area"], dimensions: {} },
    members: [{ sourceReleaseId: "old", record: { release: { releaseId: "draft" }, data: { displayName: "正式时段", periods } } }] };
  const transport = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.endsWith("/drafts")) {
      const patch = body.memberPatches?.draft;
      if (patch) Object.assign(group.members[0]!.record.data, patch);
      return Response.json(group);
    }
    if (url.endsWith("/preview")) return Response.json({ fingerprint: "impact", targetCount: 1, changeCount: 1, impactedPriceAreaObjectIds: ["formal-area"] });
    if (url.endsWith("/publish")) { published = true; return new Response(null, { status: 204 }); }
    throw new Error(`Unexpected maintenance request ${url}`);
  });
  vi.stubGlobal("fetch", transport);
  catalogApi.fetchTouEffectiveYear.mockImplementation(async () => ({ priceAreaObjectId: "formal-area", sourcePriceAreaObjectId: "formal-area", year: 2026,
    months: Array.from({ length: 12 }, (_, i) => ({ simulationMonth: `2026-${String(i+1).padStart(2,"0")}`, status: published && i === 6 ? "RESOLVED" : "MISSING", releaseId: published && i === 6 ? "published-release" : null, periods: published && i === 6 ? group.members[0]!.record.data.periods : [] })) }));
  const wrapper = mount(NationalCatalogReviewView, { props: { initialCatalogType: "tou-plans" } });
  await flushPromises();
  expect(wrapper.text()).toContain("来源导入暂不可用");
  const filters = wrapper.findComponent({ name: "TariffClassificationFilter" });
  filters.vm.$emit("change", "month", "07"); await flushPromises();
  await wrapper.get('[data-region-cascade] select').setValue("CN_P_13"); await flushPromises();
  expect(wrapper.get('[data-region-cascade]').text()).toContain("石家庄市");
  expect(wrapper.get('[data-actual-price-area="formal-area"]').text()).toBe("正式价区");
  expect(wrapper.get('[data-range-edit]').attributes("disabled")).toBeUndefined();
  expect(api.listCatalogImportRegions).not.toHaveBeenCalled();
  expect(api.listCatalogImportCandidates).toHaveBeenCalledTimes(1);
  expect(api.getCatalogUiSnapshot.mock.calls.length).toBeLessThanOrEqual(1);
  expect(catalogApi.fetchTouEffectiveYear).toHaveBeenCalled();
  await wrapper.get('[data-range-edit]').trigger("click"); await flushPromises();
  await wrapper.get('[data-range-maintenance] fieldset select').setValue("VALLEY");
  await wrapper.get('[data-range-save]').trigger("click"); await flushPromises();
  const saveCall = transport.mock.calls.filter(([url]) => url.endsWith("/drafts")).at(-1)!;
  expect(JSON.parse(String(saveCall[1]!.body)).memberPatches.draft.periods[0].tierCode).toBe("VALLEY");
  await wrapper.findAll("button").find(button => button.text() === "预览发布影响")!.trigger("click"); await flushPromises();
  expect(published).toBe(false);
  await wrapper.get('[data-range-confirm]').trigger("click"); await flushPromises();
  expect(published).toBe(true);
  expect(wrapper.get('.effective-month-versions').text()).toContain("published-release");
  expect(wrapper.findComponent({ name: "TouReviewMatrix" }).props("periods")).toEqual(group.members[0]!.record.data.periods);
  expect(catalogApi.fetchTouEffectiveYear.mock.calls.length).toBeGreaterThan(1);
  expect(api.listCatalogImportCandidates).toHaveBeenCalledTimes(1);
  expect(wrapper.findAll('[role="alert"]').map(node => node.text()).join()).not.toContain("Legacy scope");
  wrapper.unmount();
  vi.unstubAllGlobals();
});
