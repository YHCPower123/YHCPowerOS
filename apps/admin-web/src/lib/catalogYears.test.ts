import { expect, it } from "vitest";
import { catalogYears, currentCatalogYear } from "./catalogYears";

it("offers next year before it starts and keeps following the calendar", () => {
  expect(catalogYears(new Date(2026, 11, 22)).at(-1)).toBe("2027");
  expect(catalogYears(new Date(2028, 0, 1))).toEqual(["2023", "2024", "2025", "2026", "2027", "2028", "2029"]);
  expect(currentCatalogYear(new Date(2027, 0, 1))).toBe("2027");
});
