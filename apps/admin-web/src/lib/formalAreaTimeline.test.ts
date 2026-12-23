import { expect, it, vi } from "vitest";
import { loadTariffYearForAdministrativeSelection, loadTouYearForAdministrativeSelection } from "./formalAreaTimeline";

const selection = { provinceObjectId: "province", cityObjectId: "city", countyObjectId: "county" };

it("reads the tariff area applicable to each month across a five-to-six-city transition", async () => {
  const resolve = vi.fn(async (_selection: unknown, month: string) => ({ status: "RESOLVED", priceAreaObjectId: month < "2026-08" ? "five" : "six" }));
  const fetchYear = vi.fn(async (area: string) => ({ priceAreaObjectId: area, year: 2026, items: [
    { release: { releaseId: area }, data: { billingPeriod: "2026-07", priceAreaObjectId: area } },
    { release: { releaseId: area }, data: { billingPeriod: "2026-08", priceAreaObjectId: area } },
  ] }));
  const result = await loadTariffYearForAdministrativeSelection(selection, 2026, null, resolve, fetchYear);
  expect(fetchYear).toHaveBeenCalledTimes(2);
  expect(result.items.map(item => [item.data.billingPeriod, item.data.priceAreaObjectId])).toEqual([["2026-07", "five"], ["2026-08", "six"]]);
  expect(result.resolvedPriceAreaByMonth?.["2026-07"]).toBe("five");
  expect(result.resolvedPriceAreaByMonth?.["2026-08"]).toBe("six");
});

it("defaults a cross-area city to its published city area for each month", async () => {
  const resolve = vi.fn(async (_selection: unknown, _month: string, requested: string | null) => requested === "city-area" ? { status: "RESOLVED", priceAreaObjectId: "city-area" } : { status: "AMBIGUOUS_MATCH", priceAreaObjectId: null });
  const fetchYear = vi.fn(async () => ({ priceAreaObjectId: "city-area", year: 2026, items: [{ release: { releaseId: "city-price" }, data: { billingPeriod: "2026-09" } }] }));
  const citySelection = { ...selection, countyObjectId: null };
  const result = await loadTariffYearForAdministrativeSelection(citySelection, 2026, null, resolve, fetchYear, ["city-area"]);
  expect(result.items).toHaveLength(1);
  expect(resolve).toHaveBeenCalledWith(citySelection, "2026-09", "city-area");
});

it("merges the exact twelve TOU months from each resolved area", async () => {
  const resolve = vi.fn(async (_selection: unknown, month: string) => ({ status: "RESOLVED", priceAreaObjectId: month < "2026-08" ? "five" : "six" }));
  const fetchYear = vi.fn(async (area: string) => ({ priceAreaObjectId: area, sourcePriceAreaObjectId: "gd-source", year: 2026, months: Array.from({ length: 12 }, (_, index) => ({ simulationMonth: `2026-${String(index + 1).padStart(2, "0")}`, status: "RESOLVED" as const, releaseId: area, sourceVersion: area, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] })) }));
  const result = await loadTouYearForAdministrativeSelection(selection, 2026, null, resolve, fetchYear);
  expect(result.months).toHaveLength(12);
  expect(result.months[6]?.releaseId).toBe("five");
  expect(result.months[7]?.releaseId).toBe("six");
  expect(result.resolvedPriceAreaByMonth?.["2026-07"]).toBe("five");
  expect(result.resolvedPriceAreaByMonth?.["2026-08"]).toBe("six");
  expect(result.sourcePriceAreaObjectId).toBe("gd-source");
});

it("keeps a month without an official area empty without hiding other months", async () => {
  const resolve = vi.fn(async (_selection: unknown, month: string) => month === "2026-06" ? { status: "NO_EFFECTIVE_RELEASE", priceAreaObjectId: null } : { status: "RESOLVED", priceAreaObjectId: "official" });
  const tariff = await loadTariffYearForAdministrativeSelection(selection, 2026, null, resolve, async () => ({ priceAreaObjectId: "official", year: 2026, items: [
    { release: { releaseId: "may" }, data: { billingPeriod: "2026-05" } },
    { release: { releaseId: "june" }, data: { billingPeriod: "2026-06" } },
  ] }));
  expect(tariff.items.map(item => item.data.billingPeriod)).toEqual(["2026-05"]);
  expect(tariff.resolvedPriceAreaByMonth?.["2026-06"]).toBeNull();
});
