import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import CatalogImportReviewPanel from "./CatalogImportReviewPanel.vue";

afterEach(() => vi.unstubAllGlobals());

it("shows all review states and paged candidate summaries without preloading raw details", async () => {
  const item = {
    candidateId: "00000000-0000-4000-8000-000000000002", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
    regionCode: "CN_P_44", regionDisplayName: "广东省", provinceCode: "44", gridAreaCode: "PROVINCE_44", classification: "PENDING_REVIEW",
    candidateStatus: "ACTIVE", reviewState: "DRAFT_PENDING", highestIssueSeverity: "BLOCK", sourceVersion: "2026.09", candidateRevision: 1,
    draftRevision: 2, scopeLabel: "省级维护候选", capabilities: { canEditDraft: true, canPublish: true },
  };
  const summary = { candidateCount: 1, classificationCounts: { VERIFIED_PUBLISHABLE: 0, PENDING_REVIEW: 1, MISSING: 0 }, catalogTypeCounts: { "tou-plans": 1 }, issueSeverityCounts: { BLOCK: 1, WARNING: 0, INFO: 0 } };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input).includes("summary")
    ? new Response(JSON.stringify(summary), { status: 200 })
    : new Response(JSON.stringify({ items: [item], total: 1, page: 1, pageSize: 25, selectedRegion: null, summary, listGeneration: "generation-1" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const wrapper = mount(CatalogImportReviewPanel, { props: { actorId: "00000000-0000-4000-8000-000000000009", catalogType: "tou-plans" } });
  expect(wrapper.text()).toContain("全国基础数据审查区");
  expect(wrapper.text()).toContain("VERIFIED_PUBLISHABLE");
  expect(wrapper.text()).toContain("PENDING_REVIEW");
  expect(wrapper.text()).toContain("MISSING");
  expect(wrapper.findAll("option").map(option => option.text())).toEqual(expect.arrayContaining(["BLOCK", "WARNING", "INFO"]));
  await wrapper.find("button").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("广东省");
  expect(wrapper.text()).toContain("2026.09");
  expect(wrapper.text()).toContain("BLOCK");
  await wrapper.findAll("button").find(button => button.text().includes("查看候选摘要"))!.trigger("click");
  expect(wrapper.text()).toContain("DRAFT_PENDING");
  expect(wrapper.text()).toContain("省级维护候选");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
