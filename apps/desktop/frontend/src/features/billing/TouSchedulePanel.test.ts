import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { SelectedPriceValue } from "../../application/workingDraft";
import TouSchedulePanel from "./TouSchedulePanel.vue";

describe("selected TOU day labels", () => {
  it("shows the formal Vietnam day types and preserves an unknown source code", () => {
    const selection = {
      source: "PLATFORM",
      packageId: "test-package", objectId: "test-plan", releaseId: "test-release",
      schemaVersion: "3.0.0", categoryCode: "TOU_PLAN", scopeType: "GLOBAL",
      validFrom: "2025-07-01", validTo: null, sourceRefs: [], contentHash: "test-hash",
      data: { periods: [
        { month: 7, dayTypeCode: "MON_SAT", startMinute: 0, endMinute: 60, tierCode: "FLAT", order: 1 },
        { month: 7, dayTypeCode: "SUNDAY", startMinute: 60, endMinute: 120, tierCode: "PEAK", order: 2 },
        { month: 7, dayTypeCode: "FUTURE_DAY", startMinute: 120, endMinute: 180, tierCode: "VALLEY", order: 3 },
      ] },
    } satisfies SelectedPriceValue;
    const wrapper = mount(TouSchedulePanel, { props: { selection, month: "2025-07", confirmedMonth: "2025-07" } });
    const rows = wrapper.findAll("tbody tr");
    expect(rows.map(row => row.find("td").text())).toEqual(["周一至周六", "周日", "FUTURE_DAY"]);
  });
});
