import { afterEach, expect, it, vi } from "vitest";
import {
  getCatalogImportCandidate,
  getCatalogCandidateView,
  getCatalogPublicationPreview,
  getCatalogImportReviewDraft,
  getCatalogImportSummary,
  getCatalogUiSnapshot,
  listCatalogImportCandidates,
  listCatalogImportRegionGroups,
  listCatalogImportRegions,
  publishCatalogImportCandidate,
  saveCatalogImportReviewDraft,
} from "./catalogImport";

afterEach(() => vi.unstubAllGlobals());
const actor = "00000000-0000-4000-8000-000000000009";

it("queries the isolated admin review API with scope and paging", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], total: 0, page: 2, pageSize: 10, selectedRegion: null, summary: { candidateCount: 0 }, listGeneration: "tou-plans:2" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const result = await listCatalogImportCandidates({ targetCatalogType: "tou-plans", classification: "MISSING", viewRegionCode: "4403", issueSeverity: "BLOCK", page: 2, pageSize: 10 }, actor);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toContain("/api/v1/admin/catalog-import/candidates?");
  expect(String(url)).toContain("targetCatalogType=tou-plans");
  expect(String(url)).toContain("classification=MISSING");
  expect(String(url)).toContain("issueSeverity=BLOCK");
  expect(String(url)).toContain("viewRegionCode=4403");
  expect(String(url)).toContain("page=2");
  expect(init.headers).toMatchObject({ "X-YHCPower-Actor-Id": actor });
  expect(result).toMatchObject({ total: 0, page: 2, pageSize: 10 });
});

it("reads fixed-key UI snapshot with no-cache and pages read-only detail", async () => {
  const snapshot = { catalogType: "tou-plans", generation: 3, sourceUpdatedAt: "2026-09-24T00:00:00Z", provinces: [], regionGroups: [], priceAreas: [], summary: { candidateCount: 0 } };
  const detail = { candidateId: "c1", catalogType: "tou-plans", candidateRevision: 1, draftRevision: null, detailRevision: "1:0:hash", page: 1, pageSize: 1, total: 1, items: [{ month: 1, hourTiers: [0, null, ""] }] };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(snapshot), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }));
  const controller = new AbortController();

  expect(await getCatalogUiSnapshot("tou-plans", actor, fetchMock, controller.signal)).toMatchObject({ generation: 3, stale: false, refreshFailed: false });
  expect((await getCatalogCandidateView("c1", { year: 2026, month: 1, grid: "PROVINCE_44", page: 1, pageSize: 1 }, actor, fetchMock, controller.signal)).items[0]).toEqual({ month: 1, hourTiers: [0, null, ""] });
  expect(fetchMock.mock.calls[0]![0]).toBe("/api/v1/admin/catalog-import/ui-snapshot?catalogType=tou-plans");
  expect(fetchMock.mock.calls[0]![1]).toMatchObject({ cache: "no-cache", signal: controller.signal });
  expect(String(fetchMock.mock.calls[1]![0])).toContain("/candidates/c1/view?year=2026&month=1&grid=PROVINCE_44&page=1&pageSize=1");
});

it("surfaces a stale snapshot response instead of presenting it as current", async () => {
  const snapshot = { catalogType: "tou-plans", generation: 7, sourceUpdatedAt: "2026-09-24T00:00:00Z", provinces: [], regionGroups: [], priceAreas: [], summary: { candidateCount: 0 } };
  const response = new Response(JSON.stringify(snapshot), { status: 200, headers: { Warning: '110 - "Response is stale"', "X-YHCPower-Snapshot-Refresh": "failed" } });
  const result = await getCatalogUiSnapshot("tou-plans", actor, vi.fn().mockResolvedValue(response));
  expect(result).toMatchObject({ generation: 7, stale: true, refreshFailed: true });
});

it("reads summary and candidate detail without touching consumer routes", async () => {
  const candidate = { candidateId: "c1", rawPayload: { taxIncluded: null } };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: {}, issueSeverityCounts: {}, provinceCodeCounts: { "44": 1 } }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(candidate), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const summary = await getCatalogImportSummary({ targetCatalogType: "proxy-tariffs" }, actor);
  expect(summary.candidateCount).toBe(1);
  expect(summary.provinceCodeCounts).toEqual({ "44": 1 });
  expect((await getCatalogImportCandidate("c1", actor)).rawPayload).toEqual({ taxIncluded: null });
  expect(fetchMock.mock.calls.every(([url]) => String(url).includes("/api/v1/admin/catalog-import/"))).toBe(true);
});

it("loads region cascade options and reads then saves review drafts", async () => {
  const saved = { candidateId: "c1", baseCandidateRevision: 1, draftPayload: { catalogType: "tou-plans" }, reviewNote: "已核对", revision: 2 };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ regionCode: "44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true }] }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ draft: null }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ draft: saved }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);

  expect((await listCatalogImportRegions("CN", actor))[0]?.displayName).toBe("广东省");
  expect(await getCatalogImportReviewDraft("c1", actor)).toBeNull();
  expect((await saveCatalogImportReviewDraft("c1", { baseCandidateRevision: 1, expectedDraftRevision: 1, draftPayload: { catalogType: "tou-plans" }, reviewNote: "已核对" }, actor))?.revision).toBe(2);

  const [url, init] = fetchMock.mock.calls[2]!;
  expect(String(url)).toContain("/candidates/c1/review-draft");
  expect(init).toMatchObject({ method: "PUT", headers: { "Content-Type": "application/json", "X-YHCPower-Actor-Id": actor } });
});

it("loads review-only region groups from the admin API", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [{ groupCode: "CN_RG_44_EAST_WEST", displayName: "东西两翼地区", aliases: ["广东东西两翼地区"], provinceCode: "44", provinceRegionCode: "CN_P_44", cityRegionCodes: ["CN_C_4405"], cityNames: ["汕头市"], mappingStatus: "USER_CONFIRMED_REVIEW_ASSOCIATION" }] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const groups = await listCatalogImportRegionGroups("44", actor);
  expect(groups[0]?.cityNames).toEqual(["汕头市"]);
  expect(String(fetchMock.mock.calls[0]![0])).toContain("/region-groups?provinceCode=44");
});

it("previews and publishes one exact candidate revision", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ candidateId: "c1", candidateRevision: 1, draftRevision: 2, sourceSha256: "a".repeat(64), targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "44", sourceVersion: "v1", validFrom: null, validTo: null, validationSha256: "b".repeat(64), issues: [], resolvedBlockerCodes: [], publication: { publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-23T00:00:00Z", publishedBy: actor, resolvedBlockerCodes: [] } }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ publicationId: "p1", releaseIds: ["r1"], releaseCount: 1, status: "PUBLISHED", publishedAt: "2026-09-23T00:00:00Z", publishedBy: actor, idempotent: false, resolvedBlockerCodes: [] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const preview = await getCatalogPublicationPreview("c1", actor);
  expect(preview.canPublish).toBe(true);
  expect(preview.publication?.status).toBe("PUBLISHED");
  expect((await publishCatalogImportCandidate("c1", { candidateRevision: 1, draftRevision: 2, validationSha256: preview.validationSha256 }, actor)).releaseIds).toEqual(["r1"]);
  expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: "POST", body: JSON.stringify({ candidateRevision: 1, draftRevision: 2, validationSha256: "b".repeat(64) }) });
});

it("rejects malformed paging responses instead of guessing", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  await expect(listCatalogImportCandidates({}, actor)).rejects.toThrow("读取的数据不完整");
});
