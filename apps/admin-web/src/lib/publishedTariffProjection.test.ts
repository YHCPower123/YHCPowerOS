import { expect, it } from "vitest";

import { projectPublishedTariffRow } from "./publishedTariffProjection";

it("projects canonical published rates and components into the existing UI matrix without filling missing values", () => {
  const row = projectPublishedTariffRow({
    release: { releaseId: "published-1" },
    data: { billingPeriod: "2026-01", rates: [{ tierCode: "FLAT", energyPrice: 0 }, { tierCode: "PEAK", energyPrice: 0.8 }], components: [{ componentCode: "AGENCY_PURCHASE_PRICE", energyPrice: 0.3 }], taxIncluded: true },
  });
  expect(row.pricesCnyPerKwh).toEqual({ sharp: null, peak: 0.8, flat: 0, valley: null, deepValley: null });
  expect(row.componentsCnyPerKwh).toEqual({ AGENCY_PURCHASE_PRICE: 0.3, proxyPurchase: 0.3 });
  expect(row.billingPeriod).toBe("2026-01");
  expect(row.taxIncluded).toBe(true);
});

it("does not silently rename a category returned by the formal API", () => {
  const row = projectPublishedTariffRow({
    release: { releaseId: "published-legacy" },
    data: { userCategory: "一般工商业用电", sourceWorkbookSha256: "a".repeat(64), rates: [], components: [] },
  });
  expect(row.userCategory).toBe("一般工商业用电");
});
