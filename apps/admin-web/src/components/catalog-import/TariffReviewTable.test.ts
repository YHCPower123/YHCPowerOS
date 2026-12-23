import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import TariffReviewTable from "./TariffReviewTable.vue";

const row = { rowKey: "partial", __draftIndex: 0, billingPeriod: null, city: null, gridZone: null, userCategory: null, userType: null, voltageLevel: null, billingMode: null, capacityBand: null, pricesCnyPerKwh: { sharp: null, peak: null, flat: "0.6", valley: null, deepValley: null }, capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null, componentsCnyPerKwh: {}, taxIncluded: true, sourceName: null };

it("renders every editable tariff dimension and keeps blank values explicit", async () => {
  const wrapper = mount(TariffReviewTable, { props: { rows: [row], editable: true } });
  for (const label of ["账期", "城市", "电网区域", "用电分类", "用户类型", "电压等级", "计价方式", "容量档位", "容量价", "需量价", "价格组成", "电价组成说明", "数据状态", "来源级别", "来源名称", "来源链接", "发布日期", "采集日期"]) expect(wrapper.get(`[aria-label="${label}"]`)).toBeTruthy();
  expect(wrapper.get<HTMLSelectElement>('[aria-label="含税状态"]').element.value).toBe("true");
  await wrapper.get<HTMLInputElement>('[aria-label="城市"]').setValue("广州市");
  expect(wrapper.emitted("change")?.at(-1)?.[0]).toEqual([expect.objectContaining({ city: "广州市", __draftIndex: 0 })]);
  await wrapper.get<HTMLInputElement>('[aria-label="城市"]').setValue("");
  expect(wrapper.emitted("change")?.at(-1)?.[0]).toEqual([expect.objectContaining({ city: null, __draftIndex: 0 })]);
});

it("blocks malformed price components instead of silently discarding them", async () => {
  const wrapper = mount(TariffReviewTable, { props: { rows: [row], editable: true } });
  const input = wrapper.get<HTMLTextAreaElement>('[aria-label="价格组成"]');

  await input.setValue("缺少等号");
  expect(wrapper.emitted("validity-change")?.at(-1)?.[0]).toBe(false);
  expect(wrapper.emitted("change")).toBeUndefined();
  expect(input.attributes("aria-invalid")).toBe("true");
  expect(wrapper.text()).toContain("项目=电价");

  await input.setValue("代理购电=0.42\n系统运行=-0.01");
  expect(wrapper.emitted("validity-change")?.at(-1)?.[0]).toBe(true);
  expect(wrapper.emitted("change")?.at(-1)?.[0]).toEqual([
    expect.objectContaining({ componentsCnyPerKwh: { "代理购电": "0.42", "系统运行": "-0.01" } }),
  ]);
});
