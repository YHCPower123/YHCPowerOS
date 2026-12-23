import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import TariffTrendChart from "./TariffTrendChart.vue";

it("plots numeric zero but does not turn a missing price into a zero point", () => {
  const wrapper = mount(TariffTrendChart, { props: { tier: "flat", rows: [
    { billingPeriod: "2026-01", pricesCnyPerKwh: { flat: null } },
    { billingPeriod: "2026-02", pricesCnyPerKwh: { flat: 0 } },
  ] } });
  expect(wrapper.findAll("circle")).toHaveLength(1);
  expect(wrapper.text()).toContain("2026-02");
  expect(wrapper.text()).not.toContain("2026-01");
});
