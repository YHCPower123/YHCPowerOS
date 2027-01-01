import { expect, it, vi } from "vitest";
import { fetchOverview } from "../api/adminStaff";
import { catalogYears, currentCatalogYear, openingPriceYear } from "./catalogYears";

vi.mock("../api/adminStaff", () => ({ fetchOverview: vi.fn() }));
it("offers next year before it starts and keeps following the calendar", () => {
  expect(catalogYears(new Date(2026, 11, 22)).at(-1)).toBe("2027");
  expect(catalogYears(new Date(2028, 0, 1))).toEqual(["2023", "2024", "2025", "2026", "2027", "2028", "2029"]);
  expect(currentCatalogYear(new Date(2027, 0, 1))).toBe("2027");
});
it("opens the price pages on the latest year with prices, never on a year to come", async () => {
  const now = new Date(2027, 0, 1), latest = (month: string | null) => vi.mocked(fetchOverview).mockResolvedValueOnce({
    drafts: [], recent: [], latestMonths: [{ page: "proxy-tariffs", month }, { page: "spot", month: "2025-03" }] });
  latest("2026-12"); expect(await openingPriceYear("proxy-tariffs", now)).toBe("2026");
  latest("2027-01"); expect(await openingPriceYear("proxy-tariffs", now)).toBe("2027");
  latest("2028-01"); expect(await openingPriceYear("proxy-tariffs", now)).toBe("2027");
  latest(null); expect(await openingPriceYear("proxy-tariffs", now)).toBe("2027");
  latest("2026-12"); expect(await openingPriceYear("spot", now)).toBe("2025");
  vi.mocked(fetchOverview).mockRejectedValueOnce(new Error("offline"));
  expect(await openingPriceYear("proxy-tariffs", now)).toBe("2027");
});
