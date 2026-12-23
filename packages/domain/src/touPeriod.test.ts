import assert from "node:assert/strict";
import { test } from "node:test";

import { parseTouPlanRelease, parseTouPlanReleaseV2, validateTouPlan } from "./touPeriod.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function fixture(periods: unknown[]) {
  return {
    release: {
      contractVersion: "1.0.0", categoryCode: "TOU_PLAN", objectId: id(1), releaseId: id(2),
      version: 1, scopeType: "GLOBAL", ownerOemId: null, status: "PUBLISHED",
      validFrom: "2026-01-01T00:00:00Z", validTo: null,
      sourceRefs: [{ sourceId: id(3), sourceTypeCode: "SYNTHETIC_SOURCE", locator: "synthetic://tou" }],
      createdAt: "2026-01-01T00:00:00Z", createdBy: id(4),
      publishedAt: "2026-01-02T00:00:00Z", publishedBy: id(4), schemaVersion: "1.0.0",
    },
    data: {
      regionReleaseId: id(10), gridAreaReleaseId: null, displayName: "Synthetic TOU",
      userCategoryCode: "INDUSTRIAL_GENERAL", voltageLevelCode: "VOLTAGE_SYNTHETIC", periods,
    },
  };
}

test("TOU parser rejects cross-midnight windows and category mismatches", () => {
  assert.throws(() => parseTouPlanRelease(fixture([
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 1380, endMinute: 60, tierCode: "VALLEY", order: 1 },
  ])));
  const wrong = fixture([{ month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 60, tierCode: "VALLEY", order: 1 }]);
  wrong.release.categoryCode = "PROXY_TARIFF";
  assert.throws(() => parseTouPlanRelease(wrong));
  const wrongVersion = fixture([{ month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 60, tierCode: "VALLEY", order: 1 }]);
  wrongVersion.release.schemaVersion = "2.0.0";
  assert.throws(() => parseTouPlanRelease(wrongVersion));
});
test("TOU validation blocks overlaps and warns for gaps and partial months", () => {
  const record = parseTouPlanRelease(fixture([
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 600, tierCode: "VALLEY", order: 1 },
    { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 500, endMinute: 900, tierCode: "PEAK", order: 2 },
  ]));
  const issues = validateTouPlan(record);
  assert.ok(issues.some((issue) => issue.severity === "BLOCK" && issue.code === "TOU_PERIOD_OVERLAP"));
  assert.ok(issues.some((issue) => issue.severity === "WARNING" && issue.code === "TOU_PERIOD_GAP"));
  assert.ok(issues.some((issue) => issue.severity === "WARNING" && issue.code === "TOU_MONTH_COVERAGE_PARTIAL"));
});

test("TOU v2 preserves an explicitly approved empty table as warnings", () => {
  const candidate = fixture([]) as unknown as { release: Record<string, unknown>; data: Record<string, unknown> };
  candidate.release.schemaVersion = "2.0.0";
  candidate.data = {
    regionReleaseId: id(10), gridAreaReleaseId: null, displayName: "Empty TOU",
    applicableCities: [], applicableUserCategories: [], applicableUserTypes: [], periods: [],
  };
  const record = parseTouPlanReleaseV2(candidate);
  const issues = validateTouPlan(record);
  assert.equal(issues.some((issue) => issue.severity === "BLOCK"), false);
  assert.ok(issues.some((issue) => issue.code === "TOU_PERIOD_NOT_PROVIDED"));
  assert.ok(issues.some((issue) => issue.code === "TOU_APPLICABILITY_UNSPECIFIED"));
});
