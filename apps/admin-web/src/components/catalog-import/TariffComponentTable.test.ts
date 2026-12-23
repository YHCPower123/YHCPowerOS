import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import TariffComponentTable from "./TariffComponentTable.vue";

it("shows transmission, capacity, demand and every supplied component without turning blank into zero", () => {
  const wrapper = mount(TariffComponentTable, { props: { year: "2026", rows: [{ billingPeriod: "2026-01", capacityPriceCnyPerKvaMonth: 0, demandPriceCnyPerKwMonth: null, componentsCnyPerKwh: { AGENCY_PURCHASE_PRICE: 0.3, TRANSMISSION_DISTRIBUTION_PRICE: 0.2, LINE_LOSS_FEE: 0 } }] } });
  const january = wrapper.findAll("tbody tr")[0]!;
  expect(january.text()).toContain("0.2");
  expect(january.text()).toContain("0");
  expect(january.text()).toContain("—");
  expect(january.text()).toContain("线损费：0");
  expect(wrapper.findAll("tbody tr")).toHaveLength(12);
});
