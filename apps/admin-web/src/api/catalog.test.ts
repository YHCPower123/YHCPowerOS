import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogAction, confirmProvincePriceAreaBaseline, countryForFormalPriceArea, createCatalogDraft, deleteGeoBindingCurrentExact, deleteTouCurrentExact, fetchPublishedGeoOptions, fetchPublishedTariffYear, fetchRetailTouEffective, fetchTouEffectiveYear, getAdminCatalog, getCatalogValidation, listAdminCatalog, previewGeoBindingCurrentDelete, previewProvincePriceAreaBaseline, previewTouCurrentDelete, resolvePublishedPriceArea, restoreCatalogRecord, stopCatalogRecord, updateCatalogDraft } from "./catalog";

const actor = "00000000-0000-4000-8000-000000000009";
afterEach(() => vi.unstubAllGlobals());

describe("catalog API client", () => {
  it("derives a price area's country from published GEO ancestors rather than a UI default", () => {
    const geo = [
      { release: { categoryCode: "ADMIN_REGION", status: "PUBLISHED", objectId: "vn", releaseId: "vn-r", version: 1 }, data: { regionCode: "VN", level: "COUNTRY", active: true, parentRegionReleaseId: null } },
      { release: { categoryCode: "ADMIN_REGION", status: "PUBLISHED", objectId: "hn", releaseId: "hn-r", version: 1 }, data: { regionCode: "VN_HN", level: "PROVINCE", active: true, parentRegionReleaseId: "vn-r" } },
      { release: { categoryCode: "REGION_PRICE_AREA_BINDING", status: "PUBLISHED", objectId: "binding", releaseId: "binding-r", version: 1 }, data: { regionObjectId: "hn", priceAreaObjectId: "area-vn" } },
    ];
    expect(countryForFormalPriceArea(geo, "area-vn")).toBe("VN");
    expect(countryForFormalPriceArea(geo, "missing")).toBeNull();
    expect(countryForFormalPriceArea([...geo, { release: { categoryCode: "REGION_PRICE_AREA_BINDING", status: "INACTIVE", objectId: "binding", releaseId: "binding-stopped", version: 2 }, data: { regionObjectId: "hn", priceAreaObjectId: "area-vn" } }], "area-vn")).toBeNull();
    expect(countryForFormalPriceArea(geo.map(item => item.release.categoryCode === "REGION_PRICE_AREA_BINDING"
      ? { ...item, release: { ...item.release, validTo: "2020-01-01T00:00:00Z" } } : item), "area-vn")).toBeNull();
    expect(countryForFormalPriceArea([...geo, { release: { categoryCode: "REGION_PRICE_AREA_BINDING", status: "PUBLISHED", objectId: "binding", releaseId: "binding-future", version: 2, validFrom: "2099-01-01T00:00:00Z" }, data: { regionObjectId: "hn", priceAreaObjectId: "area-vn" } }], "area-vn")).toBe("VN");
  });
  it("loads only formal country and area options for the requested country", async () => {
    const body = { contractVersion: "2.0.0", countryCode: "VN", status: "RESOLVED",
      countries: [{ countryCode: "CN", displayName: "中国", regionObjectId: "cn", regionReleaseId: "cn-r" },
        { countryCode: "VN", displayName: "越南", regionObjectId: "vn", regionReleaseId: "vn-r" }],
      regions: [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", regionObjectId: "hn", regionReleaseId: "hn-r", parentRegionObjectId: "vn" }],
      priceAreas: [{ priceAreaCode: "VN_HANOI", displayName: "河内供电区域", priceAreaObjectId: "area", priceAreaReleaseId: "area-r" }] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    expect(await fetchPublishedGeoOptions("VN", "2026-01", fetchMock)).toEqual(body);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v2/catalog/geo-grid/options?countryCode=VN&businessMonth=2026-01");
  });
  it("resolves a county from the formal area catalog for the exact billing month", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ contractVersion: "2.0.0", status: "RESOLVED", priceAreaObjectId: "area-1" }), { status: 200 }));
    await resolvePublishedPriceArea({ provinceObjectId: "province-1", cityObjectId: "city-1", countyObjectId: "county-1" }, "2026-08", "VN", null, fetchMock);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v2/catalog/geo-grid/resolve");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ contractVersion: "2.0.0", countryCode: "VN", businessMonth: "2026-08", scope: { scopeType: "GLOBAL", ownerOemId: null }, provinceObjectId: "province-1", cityObjectId: "city-1", countyObjectId: "county-1", priceAreaObjectId: null });
  });
  it("sends the audit actor header and never treats it as authentication", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await listAdminCatalog("tou-plans", actor);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/admin/catalog/tou-plans", expect.objectContaining({ headers: expect.objectContaining({ "X-YHCPower-Actor-Id": actor }) }));
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty("authorization");
  });

  it("surfaces structured BLOCK issues from failed publication", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ contractVersion: "1.0.0", code: "SCHEMA_INVALID", message: "blocked", details: [{ code: "TOU_PERIOD_OVERLAP", message: "overlap", fieldPath: "/data/periods" }] }), { status: 422, headers: { "content-type": "application/json" } })));
    await expect(catalogAction("tou-plans", "00000000-0000-4000-8000-000000000002", "publish", actor)).rejects.toMatchObject({ code: "SCHEMA_INVALID", issues: [expect.objectContaining({ severity: "BLOCK" })] });
  });

  it("supports detail, draft update and deterministic validation reads", async () => {
    const record = { release: { releaseId: "release-1" }, data: {} };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(record), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(record), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ record, issues: [{ severity: "WARNING", code: "PARTIAL", message: "partial", fieldPath: "/data" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await getAdminCatalog("tou-plans", "release-1", actor);
    await updateCatalogDraft("tou-plans", "release-1", { data: {} }, actor);
    expect(await getCatalogValidation("tou-plans", "release-1", actor)).toEqual([expect.objectContaining({ severity: "WARNING" })]);
  });

  it("creates drafts without inserting real policy data", async () => {
    const body = { categoryCode: "TOU_PLAN", objectId: null, scopeType: "GLOBAL", ownerOemId: null, validFrom: "2026-01-01T00:00:00Z", validTo: null, sourceRefs: [], data: {} };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ release: { releaseId: "x" }, data: {} }), { status: 201, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await createCatalogDraft("tou-plans", body, actor);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual(body);
  });

  it("routes versioned price-area drafts to the v2 admin API", async () => {
    const body = { categoryCode: "REGION_PRICE_AREA_BINDING", objectId: null, data: { regionObjectId: "province", priceAreaObjectId: "price-area" } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ release: { releaseId: "x", schemaVersion: "2.0.0" }, data: body.data }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await createCatalogDraft("geo-grid", body, actor, "2.0.0");
    expect(fetchMock).toHaveBeenCalledWith("/api/v2/admin/catalog/geo-grid?schemaVersion=2.0.0", expect.objectContaining({ method: "POST" }));
  });

  it("separates baseline preview from one explicit batch publication request", async () => {
    const preview = { fingerprint: "a".repeat(64), provinceCount: 34, pendingCount: 34, publishedCount: 0, conflictCount: 0, items: [] };
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(preview), { status: 200 })).mockResolvedValueOnce(new Response(JSON.stringify({ releaseCount: 68, publishedProvinceCount: 34 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await previewProvincePriceAreaBaseline(actor)).pendingCount).toBe(34);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await confirmProvincePriceAreaBaseline(preview.fingerprint, actor);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v2/admin/catalog/geo-grid/province-price-area-baseline/publish");
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ fingerprint: preview.fingerprint });
  });

  it("reads twelve effective TOU months by exact price area and year", async () => {
    const areaId = "00000000-0000-4000-8000-000000000700";
    const months = Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2025-${String(index + 1).padStart(2, "0")}`, status: "MISSING", releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] }));
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ priceAreaObjectId: areaId, year: 2025, months }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchTouEffectiveYear(areaId, 2025, "VN");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/v2/catalog/tou-plans/effective-year?priceAreaObjectId=${areaId}&year=2025&countryCode=VN`);
    expect(result.months).toHaveLength(12);
  });

  it("queries independent VN retail TOU by country, area, month, purpose and voltage", async () => {
    const body = { contractVersion: "1.0.0", countryCode: "VN", priceAreaObjectId: "area-vn", billingPeriod: "2025-07",
      usePurpose: "PRODUCTION", voltageBand: "LT_6_KV", status: "RESOLVED",
      record: { release: { releaseId: "retail-r" }, data: { currency: "VND", energyUnit: "VND/kWh", rates: [{ tierCode: "PEAK", energyPrice: "0" }] } } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    expect(await fetchRetailTouEffective("VN", "area-vn", "2025-07", "LT_6_KV", fetchMock)).toEqual(body);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/catalog/retail-tou-tariffs/effective?countryCode=VN&priceAreaObjectId=area-vn&billingPeriod=2025-07&usePurpose=PRODUCTION&voltageBand=LT_6_KV");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty("X-YHCPower-Actor-Id");
  });

  it("reads all published tariff specifications for an area and year without source-candidate paging", async () => {
    const areaId = "00000000-0000-4000-8000-000000000700";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ priceAreaObjectId: areaId, year: 2026, items: [{ data: { billingPeriod: "2026-01", pricesCnyPerKwh: { flat: "0" } } }] }), { status: 200 }));
    const result = await fetchPublishedTariffYear(areaId, 2026, actor, fetchMock);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/v2/admin/catalog/proxy-tariffs/published-year?priceAreaObjectId=${areaId}&year=2026`);
    expect(fetchMock.mock.calls[0]?.[1]?.headers["X-YHCPower-Actor-Id"]).toBe(actor);
    expect(result.items[0]?.data.pricesCnyPerKwh).toEqual({ flat: "0" });
  });

  it("previews the exact current TOU release under local unlock before deleting", async () => {
    const release = "00000000-0000-4000-8000-000000000731";
    const preview = { targetReleaseId: release, targetObjectId: "00000000-0000-4000-8000-000000000733", fingerprint: "b".repeat(32), blocked: false,
      sourcePriceAreaObjectId: "00000000-0000-4000-8000-000000000732",
      validFrom: "2026-07-01T00:00:00Z", validTo: null, gapValidTo: null,
      periodCount: 24, affectedTargetPriceAreaObjectIds: [], monthlyStops: [], references: { proxyTariffV3: 0, reviewRelease: 0, reviewCandidate: 0, v22Base: 0 } };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(preview), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "DELETED", targetReleaseId: release }), { status: 200 }));
    expect((await previewTouCurrentDelete(release, actor, "local-secret", fetchMock)).periodCount).toBe(24);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/v2/admin/catalog/tou-plans/${release}/current-delete/preview`);
    expect(fetchMock.mock.calls[0]?.[1]?.headers.Authorization).toMatch(/^Basic /);
    await deleteTouCurrentExact(release, preview.fingerprint, actor, "local-secret", fetchMock);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("DELETE");
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ expectedFingerprint: preview.fingerprint });
  });

  it("publishes a TOU policy with one JSON content type, so the server can read the body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await catalogAction("tou-plans", "00000000-0000-4000-8000-000000000731", "publish", actor, fetchMock, { countryCode: "CN", operation: "CORRECTION" } as never);
    const init = fetchMock.mock.calls[0]?.[1];
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ countryCode: "CN", operation: "CORRECTION" });
  });

  it("fails closed when a TOU delete preview omits its impact range", async () => {
    const release = "00000000-0000-4000-8000-000000000731";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ targetReleaseId: release, fingerprint: "a".repeat(32), blocked: false, affectedTargetPriceAreaObjectIds: [] }), { status: 200 }));
    await expect(previewTouCurrentDelete(release, actor, "local-secret", fetchMock)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
  it("fails closed when a TOU delete preview omits any dependent-reference count", async () => {
    const release = "00000000-0000-4000-8000-000000000731";
    const preview = { targetReleaseId: release, targetObjectId: "00000000-0000-4000-8000-000000000733",
      fingerprint: "a".repeat(32), blocked: false, sourcePriceAreaObjectId: "00000000-0000-4000-8000-000000000732",
      validFrom: "2026-07-01T00:00:00Z", validTo: null, gapValidTo: null, periodCount: 24,
      affectedTargetPriceAreaObjectIds: [], monthlyStops: [], references: { proxyTariffV3: 0, reviewRelease: 0, reviewCandidate: 0 } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(preview), { status: 200 }));
    await expect(previewTouCurrentDelete(release, actor, "local-secret", fetchMock)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
  it("stops from a month and restores without a delete password", async () => {
    const release = "00000000-0000-4000-8000-000000000731";
    const answer = (month: string | null) => new Response(JSON.stringify({ targetReleaseId: release, stoppedFromMonth: month }), { status: 200 });
    const fetchMock = vi.fn().mockResolvedValueOnce(answer("2026-07")).mockResolvedValueOnce(answer(null)).mockResolvedValueOnce(answer("2026-08"));
    await stopCatalogRecord("tou-plans", release, "2026-07", actor, fetchMock);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/v2/admin/catalog/tou-plans/${release}/stop`);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ effectiveMonth: "2026-07" });
    await restoreCatalogRecord("storage-revenue-references", release, actor, fetchMock);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/v2/admin/catalog/storage-revenue-references/${release}/restore`);
    await expect(stopCatalogRecord("tou-plans", release, "2026-07", actor, fetchMock)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
  it("uses the guarded exact GEO binding delete contract and rejects incomplete previews", async () => {
    const release = "00000000-0000-4000-8000-000000000741";
    const preview = { targetReleaseId: release, targetObjectId: "00000000-0000-4000-8000-000000000742",
      regionObjectId: "00000000-0000-4000-8000-000000000743", priceAreaObjectId: "00000000-0000-4000-8000-000000000744",
      coverageType: "COMBINATION", validFrom: "2026-07-01T00:00:00Z", validTo: null, gapValidTo: null,
      nextFormalValidFrom: null, otherObjectReleases: [], references: { reviewRelease: 0, reviewCandidate: 0, v22Base: 0 },
      blocked: false, fingerprint: "c".repeat(32) };
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(preview), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "DELETED", targetReleaseId: release }), { status: 200 }));
    expect((await previewGeoBindingCurrentDelete(release, actor, "local-secret", fetchMock)).regionObjectId).toBe(preview.regionObjectId);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/v2/admin/catalog/geo-grid/bindings/${release}/current-delete/preview`);
    expect(fetchMock.mock.calls[0]?.[1]?.headers.Authorization).toMatch(/^Basic /);
    await deleteGeoBindingCurrentExact(release, preview.fingerprint, actor, "local-secret", fetchMock);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("DELETE");
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ expectedFingerprint: preview.fingerprint });
    const invalid = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...preview, references: { reviewRelease: 0 } }), { status: 200 }));
    await expect(previewGeoBindingCurrentDelete(release, actor, "local-secret", invalid)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    const missingVersionIdentity = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...preview,
      otherObjectReleases: [{ status: "PUBLISHED", validFrom: "2026-01-01T00:00:00Z" }] }), { status: 200 }));
    await expect(previewGeoBindingCurrentDelete(release, actor, "local-secret", missingVersionIdentity)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
