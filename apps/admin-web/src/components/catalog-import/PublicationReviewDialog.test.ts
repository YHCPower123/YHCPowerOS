import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import type { CatalogImportCandidate, CatalogPublicationPreview } from "../../api/catalogImport";
import PublicationReviewDialog from "./PublicationReviewDialog.vue";

const candidate: CatalogImportCandidate = {
  candidateId: "tou-44", batchId: "batch", targetCatalogType: "tou-plans", targetCategoryCode: "TOU_PLAN",
  sourceAssetId: "source", sourceLocator: "source://policy", sourceVersion: "v1", sourceSha256: "a".repeat(64), sourceRecordKey: "TOU:44",
  provinceCode: "44", gridAreaCode: null, classification: "PENDING_REVIEW", candidateStatus: "ACTIVE",
  rawPayload: {}, mappedPayload: null, conflictGroup: null, blockerCodes: [], issues: [], revision: 1,
};

const preview: CatalogPublicationPreview = {
  candidateId: candidate.candidateId, candidateRevision: 1, draftRevision: 1, sourceSha256: candidate.sourceSha256,
  targetCatalogType: "tou-plans", canPublish: true, releaseCount: 1, regionLabel: "广东省", sourceVersion: "v1",
  validFrom: "2026-06-30T16:00:00Z", validTo: null, validationSha256: "b".repeat(64),
  issues: [], resolvedBlockerCodes: [], publication: null,
};

it("confirms the TOU policy effective month separately from the future review publication time", () => {
  const wrapper = mount(PublicationReviewDialog, { props: { candidate, preview, busy: false } });
  expect(wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]").element.value).toBe("2026-07");
  expect(wrapper.get("[data-tou-published-at-review]").text()).toContain("确认后记录");
  expect(wrapper.get("[data-tou-validity-note]").text()).toContain("会一直用到下一份时段生效");
});

it("lets the administrator choose the TOU effective month in the publication dialog", async () => {
  const blocked = { ...preview, validFrom: null, canPublish: false, issues: [{ severity: "BLOCK" as const, code: "EFFECTIVE_MONTH_INVALID", message: "Confirm YYYY-MM", fieldPath: "/draftPayload/effectiveFrom" }] };
  const wrapper = mount(PublicationReviewDialog, { props: { candidate, preview: blocked, busy: false } });
  const month = wrapper.get<HTMLInputElement>("[data-tou-effective-month-input]");
  expect(month.element.type).toBe("month");
  expect(month.element.value).toBe("");
  await month.setValue("2026-07");
  expect(wrapper.emitted("update:effective-month")?.[0]).toEqual(["2026-07"]);
  expect(wrapper.get("[data-confirm-publication]").attributes("disabled")).toBeDefined();
});

it("shows the raw source end and the exact right-open publication boundary", () => {
  const withEnd = { ...candidate, rawPayload: { effectiveTo: "2026-09-30" } };
  const withEndPreview = { ...preview, validTo: "2026-09-30T00:00:00Z" };
  const wrapper = mount(PublicationReviewDialog, { props: { candidate: withEnd, preview: withEndPreview, busy: false } });
  expect(wrapper.get("[data-tou-source-effective-to-review]").text()).toContain("2026-09-30");
  expect(wrapper.get("[data-tou-valid-to-review]").text()).toContain("2026-09-30T00:00:00Z");
  expect(wrapper.get("[data-tou-validity-note]").text()).toContain("从这个时间起不再生效");
});
