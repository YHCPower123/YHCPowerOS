import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import TariffMonthlyMatrix from "./TariffMonthlyMatrix.vue";

function row(overrides: Record<string, unknown> = {}) {
  return {
    __draftIndex: 7,
    billingPeriod: "2026-01",
    pricesCnyPerKwh: { sharp: "1.2", peak: "1.0", flat: "0.7", valley: "0.3", deepValley: "0.2" },
    componentsCnyPerKwh: { proxyPurchase: "0.45" },
    ...overrides,
  };
}

it("renders twelve months and edits the real proxy-purchase component", async () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [row()], year: "2026", editable: true } });
  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(12);
  expect(wrapper.text()).toContain("代理购电价");
  const input = wrapper.get<HTMLInputElement>('[aria-label="1月代理购电价"]');
  expect(input.element.value).toBe("0.45");
  await input.setValue("0.48");
  await input.trigger("change");
  expect(wrapper.emitted("change")?.at(-1)?.[0]).toEqual([expect.objectContaining({ __draftIndex: 7, componentsCnyPerKwh: { proxyPurchase: "0.48" } })]);
});

it("shows an explicit conflict instead of merging duplicate monthly rows", () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [row(), row({ __draftIndex: 8 })], year: "2026", editable: false } });
  expect(wrapper.text()).toContain("同月存在 2 条不同的价格");
  expect(wrapper.find('[aria-label="1月代理购电价"]').exists()).toBe(false);
});

it("defaults an unspecified row to tax included while still allowing an explicit choice", async () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [row({ taxIncluded: null })], year: "2026", editable: true } });
  const select = wrapper.get<HTMLSelectElement>('[aria-label="1月含税状态"]');
  expect(select.element.value).toBe("true");
  await select.setValue("false");
  expect(wrapper.emitted("change")?.at(-1)?.[0]).toEqual([expect.objectContaining({ taxIncluded: false })]);
});

it("shows only the requested month without changing the underlying row identity", () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [row(), row({ __draftIndex: 8, billingPeriod: "2026-04" })], year: "2026", month: "04", editable: false } });
  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(1);
  expect(wrapper.get("[data-tariff-month-row]").text()).toContain("4月");
});

function v22Row(overrides: Record<string, unknown> = {}) {
  return row({
    sourceWorkbookSha256: "a".repeat(64), sourceSheetRow: 42, sourceLocator: "article#42",
    agencyPurchasePriceCnyPerKwh: 0,
    componentsCnyPerKwh: { TRANSMISSION_DISTRIBUTION_FEE: 0.1, LINE_LOSS_FEE: -0.01,
      SYSTEM_OPERATION_FEE: 0.02, GOVERNMENT_FUND_SURCHARGE: 0.03 },
    capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null,
    ...overrides,
  });
}

it("shows the V22 twelve-month business columns, preserving zero and missing", async () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [v22Row()], year: "2026", editable: false } });
  expect(wrapper.findAll("[data-tariff-month-row]")).toHaveLength(12);
  for (const label of ["代理购电价", "尖", "峰", "平", "谷", "深谷", "输配电", "线损", "系统运行", "容量价", "需量价", "操作"]) {
    expect(wrapper.get("thead").text()).toContain(label);
  }
  expect(wrapper.get("[data-tariff-month-row]").text()).toContain("0");
  expect(wrapper.get("[data-tariff-month-row]").text()).toContain("-");
  expect(wrapper.text()).not.toContain("未提供");
  await wrapper.get('[data-tariff-more="2026-01"]').trigger("click");
  expect(wrapper.get('[role="dialog"]').text()).toContain("政府性基金及附加");
  expect(wrapper.get('[role="dialog"]').text()).toContain("article#42");
  expect(wrapper.get('[role="dialog"]').text()).not.toContain("未提供");
  for (const label of ["账期", "实际电价区域", "省代码", "用电分类", "代理购电类型", "计价方式", "电压等级", "代理购电价", "尖价", "峰价", "平价", "谷价", "深谷价", "输配电费", "上网环节线损费用", "系统运行费用", "政府性基金及附加", "煤电容量费用", "抽水蓄能容量费用", "可再生能源费用", "辅助服务费用", "偏差费用", "交叉补贴损益调整", "线损采购损益调整", "其他区域月度分类", "需量费用", "容量费用"]) {
    expect(wrapper.get('[role="dialog"]').text()).toContain(label);
  }
});

it("collapses identical V22 source rows but exposes distinct values", async () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [
    v22Row(), v22Row({ sourceSheetRow: 43, sourceLocator: "article#43" }),
    v22Row({ sourceSheetRow: 44, sourceLocator: "article#44", agencyPurchasePriceCnyPerKwh: 0.4 }),
  ], year: "2026", editable: false } });
  expect(wrapper.get('[data-tariff-month-row]').text()).toContain("2 组不同价格");
  await wrapper.get('[data-tariff-more="2026-01"]').trigger("click");
  expect(wrapper.get('[role="dialog"]').text()).toContain("2 条相同来源");
  expect(wrapper.get('[role="dialog"]').text()).toContain("article#44");
});

it("does not collapse V22 rows that differ only in an editable A–AA identity field", async () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [
    v22Row({ sourcePriceAreaName: "珠三角5市" }),
    v22Row({ sourceSheetRow: 43, sourcePriceAreaName: "珠三角6市" }),
  ], year: "2026", editable: false } });
  expect(wrapper.get('[data-tariff-month-row]').text()).toContain("2 组不同价格");
});

const actorId = "33333333-3333-4333-8333-333333333333", areaId = "22222222-2222-4222-8222-222222222222";
it("offers view, edit and stop for one formal row and create only for an empty month", async () => {
  const createTargetFor = (billingPeriod: string) => billingPeriod === "2026-02"
    ? { month: billingPeriod, areas: [{ objectId: areaId, releaseId: areaId, label: "河北南网" }] } : null;
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [v22Row({ userCategory: "工商业用电" })], year: "2026", editable: false, actorId, countryCode: "CN", createTargetFor } });
  const months = wrapper.findAll("[data-tariff-month-row]");
  expect(months[0]!.findAll("button").map(button => button.text())).toEqual(["查看", "修改", "停用"]);
  expect(months[1]!.findAll("button").map(button => button.text())).toEqual(["新增"]);
  expect(months[2]!.findAll("button")).toHaveLength(0);
  await wrapper.get('[data-tariff-edit="2026-01"]').trigger("click");
  expect(wrapper.get("[role=dialog] h3").text()).toBe("修改电价");
  expect(wrapper.get<HTMLInputElement>('[data-edit-field="SHARP"] input').element.value).toBe("");
});

it("keeps conflicting rows view-only and shows no write action without an administrator", () => {
  const conflict = mount(TariffMonthlyMatrix, { props: { rows: [v22Row(), v22Row({ agencyPurchasePriceCnyPerKwh: 0.4 })], year: "2026", editable: false, actorId, countryCode: "CN" } });
  expect(conflict.findAll("button").map(button => button.text())).toEqual(["查看"]);
  const readOnly = mount(TariffMonthlyMatrix, { props: { rows: [v22Row()], year: "2026", editable: false } });
  expect(readOnly.findAll("button").map(button => button.text())).toEqual(["查看"]);
});

it("shows the agency price of a row that an administrator created", () => {
  const wrapper = mount(TariffMonthlyMatrix, { props: { rows: [row({ priceComponent: "TOTAL_RETAIL_TOU", componentsCnyPerKwh: { AGENCY_PURCHASE_PRICE: "0.41", proxyPurchase: "0.41" } })],
    year: "2026", editable: false, actorId, countryCode: "CN" } });
  expect(wrapper.get("[data-tariff-month-row]").findAll("td")[0]!.text()).toBe("0.41");
});
