import { expect, it } from "vitest";
import { projectLibraryCoverage, type ProjectLibrarySources } from "./projectLibrary";
import type { ScheduleStatistics } from "./loadConfigurations";

function sources(userMonths: number, generated: boolean): ProjectLibrarySources {
  const months = Array.from({ length: 12 }, (_, index) => `2025-${String(index + 1).padStart(2, "0")}`);
  return {
    common: { countryCode: "CN", businessMonth: "2026-01" },
    bill: { months: months.map((month, index) => ({
      month, totalKwh: "100", bandKwh: [null, "100", null, null, null], bandPrices: [],
      origins: { totalKwh: index < userMonths ? "USER" : "SIMULATED",
        bandKwh: [null, index < userMonths ? "USER" : "SIMULATED", null, null, null], bandPrices: [] },
    })), loadPolicy: null, ...(userMonths && !generated ? { userEnergyEntered: true as const } : {}) },
    load: { timestamps: months.map(month => month + "-01T00:00:00"), series: { load_kw: months.map(() => "0") },
      ...(generated ? { origin: "GENERATED" as const } : {}) },
  };
}

it("counts user bills independently of simulated and measured load", () => {
  expect(projectLibraryCoverage(sources(4, true))).toEqual({
    billMonths: 4, loadMonths: 12, simulatedLoad: true, review: "待校验",
  });
  expect(projectLibraryCoverage(sources(3, false))).toEqual({
    billMonths: 3, loadMonths: 12, simulatedLoad: false, review: "待校验",
  });
  expect(projectLibraryCoverage(sources(0, true)).review).toBe("模拟");
  expect(projectLibraryCoverage(sources(12, false)).billMonths).toBeNull();
});

it("counts a confirmed total-only bill when the only measured month overlaps", () => {
  const data = sources(1, false);
  data.bill.months[0]!.reportedTotalKwh = "100";
  data.load!.series.load_kw = ["90", ...Array(11).fill(null)];
  expect(projectLibraryCoverage(data)).toMatchObject({ billMonths: 1, loadMonths: 1 });
});

it("counts the same matching review statuses and excludes missing checks", () => {
  const statistics: ScheduleStatistics = {
    algorithmVersion: "5.0.0", methodVersion: "SCHEDULE_DAY_STATISTICS_V1", historyWindowStart: "2025-01-01",
    historyWindowEndExclusive: "2026-01-01", loadSha256: "x", months: [], annualEffectiveDays: null,
    billReview: [
      { month: "2025-01", matches: true, coefficient: "1" },
      { month: "2025-02", matches: false, coefficient: "0.8" },
      { month: "2025-03", matches: null, coefficient: null },
      { month: "2024-12", matches: true, coefficient: "1" },
    ],
  };
  expect(projectLibraryCoverage(sources(4, true), statistics).review).toBe("1吻合");
  expect(projectLibraryCoverage(sources(0, true), statistics).review).toBe("模拟");
  expect(projectLibraryCoverage(sources(3, false), { ...statistics, billReview: [statistics.billReview![1]!] }).review).toBe("0吻合");
});
