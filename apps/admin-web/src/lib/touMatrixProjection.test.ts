import { expect, it } from "vitest";

import { projectTouMatrix, serializeTouMatrix, splitTouHour } from "./touMatrixProjection";

const twelveMonths = () => Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => "FLAT" as const));

it("expands a chosen hour without changing the tier of any month", () => {
  const before = projectTouMatrix({ months: twelveMonths() });
  const expanded = splitTouHour(before, 10);

  expect(expanded.expandedHours[10]).toBe(true);
  expect(expanded.slots[0]?.[20]).toBe("FLAT");
  expect(expanded.slots[0]?.[21]).toBe("FLAT");
  expect(expanded.slots[11]?.[20]).toBe("FLAT");
  expect(expanded.slots[11]?.[21]).toBe("FLAT");
  expect(expanded.expandedHours[9]).toBe(false);
  expect(before.expandedHours[10]).toBe(false);

  const periods = serializeTouMatrix(expanded);
  expect(periods.filter((period) => period.month === 1 && period.startMinute >= 600 && period.endMinute <= 660)).toEqual([
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 600, endMinute: 630, tierCode: "FLAT", order: 11 },
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 630, endMinute: 660, tierCode: "FLAT", order: 12 },
  ]);
  expect(periods).toHaveLength(300);
});

it("projects a published half-hour pair into the same nationwide matrix", () => {
  const projection = projectTouMatrix({ periods: [
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 600, endMinute: 630, tierCode: "PEAK", order: 1 },
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 630, endMinute: 660, tierCode: "FLAT", order: 2 },
  ] });

  expect(projection.issue).toBeNull();
  expect(projection.expandedHours[10]).toBe(true);
  expect(projection.slots[6]?.[20]).toBe("PEAK");
  expect(projection.slots[6]?.[21]).toBe("FLAT");
  expect(projection.slots[5]?.[20]).toBeNull();
  expect(serializeTouMatrix(projection)).toEqual([
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 600, endMinute: 630, tierCode: "PEAK", order: 1 },
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 630, endMinute: 660, tierCode: "FLAT", order: 2 },
  ]);
});

it("does not invent periods for empty matrix cells", () => {
  const empty = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => null));
  const projection = projectTouMatrix({ months: empty });
  expect(projection.slots[0]?.[0]).toBeNull();
  expect(serializeTouMatrix(projection)).toEqual([]);
});

it("refuses to round an unsupported 15-minute source into the half-hour matrix", () => {
  const projection = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 600, endMinute: 615, tierCode: "PEAK", order: 1 },
  ] });
  expect(projection.issue).toMatch(/整点或半点/);
});

it("refuses to silently flatten non-ALL_DAYS or overlapping source intervals", () => {
  const dayType = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "WORKDAY", startMinute: 600, endMinute: 660, tierCode: "PEAK", order: 1 },
  ] });
  const overlap = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 600, endMinute: 660, tierCode: "PEAK", order: 1 },
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 630, endMinute: 690, tierCode: "FLAT", order: 2 },
  ] });
  expect(dayType.issue).toMatch(/特殊日期/);
  expect(overlap.issue).toMatch(/重叠/);
});

it("refuses malformed or additional source fields instead of silently dropping them", () => {
  const nullBoundary = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: null, endMinute: 60, tierCode: "FLAT", order: 1 },
  ] });
  const additionalField = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 60, tierCode: "FLAT", order: 1, condition: "HOLIDAY" },
  ] });
  expect(nullBoundary.issue).toMatch(/不正确的月份或时间/);
  expect(additionalField.issue).toMatch(/显示不了/);
});

it("accepts the API's explicit null condition after saving a minute-interval draft", () => {
  const projection = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 60, tierCode: "FLAT", order: 1, condition: null },
  ] });
  expect(projection.issue).toBeNull();
  expect(projection.slots[0]?.[0]).toBe("FLAT");
});

it("does not silently repair duplicate source ordering", () => {
  const projection = projectTouMatrix({ periods: [
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 60, tierCode: "FLAT", order: 1 },
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 60, endMinute: 120, tierCode: "PEAK", order: 1 },
  ] });
  expect(projection.issue).toMatch(/顺序/);
});
