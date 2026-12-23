import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import ReviewStatusSummary from "./ReviewStatusSummary.vue";

it("uses the compact admin density for review status cards", () => {
  const wrapper = mount(ReviewStatusSummary, { props: { summary: {
    candidateCount: 1,
    classificationCounts: { VERIFIED_PUBLISHABLE: 1, PENDING_REVIEW: 0, MISSING: 0 },
    catalogTypeCounts: {},
    issueSeverityCounts: { BLOCK: 0, WARNING: 0, INFO: 1 },
  } } });

  expect(wrapper.get("[data-status-summary]").attributes("data-density")).toBe("compact");
});
