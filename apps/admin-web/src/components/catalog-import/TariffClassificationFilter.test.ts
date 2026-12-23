import { mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";

import TariffClassificationFilter from "./TariffClassificationFilter.vue";

const values = { year: "2026", month: "", city: "", grid: "", userCategory: "工商业用电", userType: "两部制", billingMode: "CAPACITY_OR_DEMAND", voltage: "10千伏", capacityBand: "ALL" };

it("emits precise province and tariff-dimension selections", async () => {
  const wrapper = mount(TariffClassificationFilter, { props: {
    provinces: [{ regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "CN_P_44", hasChildren: true }],
    regionGroups: [
      { groupCode: "CN_RG_44_EAST_WEST", displayName: "东西两翼地区", aliases: ["广东东西两翼地区"], provinceCode: "44", provinceRegionCode: "CN_P_44", cityRegionCodes: ["CN_C_4405", "CN_C_4451"], cityNames: ["汕头市", "潮州市"], mappingStatus: "USER_CONFIRMED_REVIEW_ASSOCIATION" },
      { groupCode: "CN_RG_44_NORTH", displayName: "粤北地区", aliases: ["粤北山区"], provinceCode: "44", provinceRegionCode: "CN_P_44", cityRegionCodes: ["CN_C_4453"], cityNames: ["云浮市"], mappingStatus: "USER_CONFIRMED_REVIEW_ASSOCIATION" },
    ],
    selectedRegionCode: undefined,
    selectedProvinceCode: "CN_P_44",
    rows: [
      { billingPeriod: "2026-01", city: "惠州市", gridZone: "PROVINCE_44:东西两翼地区", userCategory: "工商业用电", userType: "两部制", billingMode: "CAPACITY_OR_DEMAND", voltageLevel: "10千伏", capacityBand: "ALL" },
      { billingPeriod: "2026-02", city: "东西两翼地区", gridZone: "PROVINCE_44:东西两翼地区", userCategory: "工商业用电", userType: "两部制", billingMode: "CAPACITY_OR_DEMAND", voltageLevel: "10千伏", capacityBand: "ALL" },
      { billingPeriod: "2026-03", city: "粤北山区", gridZone: "PROVINCE_44:粤北山区", userCategory: "工商业用电", userType: "两部制", billingMode: "CAPACITY_OR_DEMAND", voltageLevel: "10千伏", capacityBand: "ALL" },
    ],
    values,
  } });

  await wrapper.get('[data-region-chip="CN_P_44"]').trigger("click");
  expect(wrapper.emitted("selectRegion")?.[0]).toEqual([{ kind: "province", provinceCode: "CN_P_44", value: "广东省" }]);

  await wrapper.findAll("button").find(button => button.text() === "惠州市")!.trigger("click");
  expect(wrapper.emitted("selectRegion")?.[1]).toEqual([{ kind: "city", provinceCode: "CN_P_44", value: "惠州市" }]);

  expect(wrapper.text()).not.toContain("PROVINCE_44:");
  const provinceRow = wrapper.get("[data-province-region-row]");
  const businessRow = wrapper.get("[data-business-region-row]");
  expect(provinceRow.text()).toContain("广东省");
  expect(provinceRow.text()).not.toContain("东西两翼地区");
  expect(businessRow.text()).toContain("区域选择");
  expect(businessRow.text()).toContain("东西两翼地区");
  const specialAreaButtons = wrapper.findAll("button").filter(button => button.text() === "东西两翼地区");
  expect(specialAreaButtons).toHaveLength(1);
  await specialAreaButtons[0]!.trigger("click");
  expect(wrapper.emitted("selectRegion")?.[2]).toEqual([{ kind: "city", provinceCode: "CN_P_44", value: "东西两翼地区", cityNames: ["汕头市", "潮州市"] }]);
  expect(wrapper.findAll("button").some(button => button.text() === "粤北地区")).toBe(true);
  expect(wrapper.findAll("button").some(button => button.text() === "粤北山区")).toBe(false);

  await wrapper.setProps({ values: { ...values, city: "东西两翼地区" } });
  const linkedCities = wrapper.get("[data-linked-city-scope]");
  expect(businessRow.element.contains(linkedCities.element)).toBe(true);
  expect(linkedCities.text()).toContain("关联城市（2）");
  expect(linkedCities.text()).toContain("汕头市");
  expect(linkedCities.text()).toContain("潮州市");

  await wrapper.findAll("button").find(button => button.text() === "10千伏")!.trigger("click");
  expect(wrapper.emitted("change")?.at(-1)).toEqual(["voltage", "10千伏"]);
});

it("shows twelve month selectors and Chinese billing-mode labels while preserving raw values", async () => {
  const wrapper = mount(TariffClassificationFilter, { props: {
    provinces: [], regionGroups: [], selectedRegionCode: undefined, selectedProvinceCode: undefined,
    rows: [{ billingPeriod: "2026-01", billingMode: "CAPACITY_OR_DEMAND" }, { billingPeriod: "2026-02", billingMode: "ENERGY_ONLY" }],
    values,
  } });
  const monthRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询月份"))!;
  expect(monthRow.findAll("button").map(button => button.text())).toEqual(["全部", "1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"]);
  await monthRow.findAll("button")[4]!.trigger("click");
  expect(wrapper.emitted("change")?.at(-1)).toEqual(["month", "04"]);

  const billingRow = wrapper.findAll(".filter-row").find(row => row.text().includes("计价方式"))!;
  expect(billingRow.text()).toContain("容量/需量计价");
  expect(billingRow.text()).toContain("仅电度计价");
  await billingRow.findAll("button").find(button => button.text() === "仅电度计价")!.trigger("click");
  expect(wrapper.emitted("change")?.at(-1)).toEqual(["billingMode", "ENERGY_ONLY"]);
});

it("offers every year from 2023 to next year even when no database rows exist", async () => {
  vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
  const wrapper = mount(TariffClassificationFilter, { props: {
    provinces: [],
    regionGroups: [],
    selectedRegionCode: undefined,
    selectedProvinceCode: undefined,
    rows: [],
    values: { ...values, year: "" },
  } });

  const yearRow = wrapper.findAll(".filter-row").find(row => row.text().includes("查询年度"))!;
  expect(yearRow.findAll("button").map(button => button.text())).toEqual(["2023", "2024", "2025", "2026", "2027"]);
  await yearRow.findAll("button")[2]!.trigger("click");
  expect(wrapper.emitted("change")?.at(-1)).toEqual(["year", "2025"]);
});

it("uses the compact admin density for filter rows and chips", () => {
  const wrapper = mount(TariffClassificationFilter, { props: {
    provinces: [],
    regionGroups: [],
    selectedRegionCode: undefined,
    selectedProvinceCode: undefined,
    rows: [],
    values,
  } });
  expect(wrapper.get(".tariff-classification").attributes("data-density")).toBe("compact");
});

it("shows only the two approved V22 user categories and selects the commercial default", () => {
  const wrapper = mount(TariffClassificationFilter, { props: {
    provinces: [], regionGroups: [], selectedRegionCode: undefined, selectedProvinceCode: "CN_P_12",
    simplifiedV22: true, normalizeDimensions: true,
    rows: [{ userCategory: "一般工商业用电" }, { userCategory: "大工业用电" }, { userCategory: "工商业用电" }],
    values: { ...values, userCategory: "工商业用电" },
  } });
  const categoryRow = wrapper.findAll(".filter-row").find(row => row.text().includes("用电分类"))!;
  expect(categoryRow.findAll("button").map(button => button.text())).toEqual(["全部", "工商业用电", "大工业用电"]);
  expect(categoryRow.findAll("button").find(button => button.text() === "工商业用电")?.attributes("aria-pressed")).toBe("true");
});

it("shows every published actual price area and its linked cities without tariff rows", async () => {
  const wrapper = mount(TariffClassificationFilter, { props: {
    provinces: [], regionGroups: [], selectedRegionCode: "CN_P_13", selectedProvinceCode: "CN_P_13",
    actualPriceAreas: [{ objectId: "south", label: "河北南部（河北南网）", cityNames: [] }, { objectId: "north", label: "冀北地区（冀北电网）", cityNames: ["唐山市", "秦皇岛市"] }],
    selectedPriceAreaId: "north", rows: [], values,
  } });
  expect(wrapper.get("[data-actual-price-area-row]").text()).toContain("河北南部");
  expect(wrapper.get("[data-actual-price-area-row]").text()).toContain("冀北电网");
  expect(wrapper.get("[data-actual-price-area-cities]").text()).toContain("唐山市");
  await wrapper.get('[data-actual-price-area="south"]').trigger("click");
  expect(wrapper.emitted("selectPriceArea")?.[0]).toEqual(["south"]);
  const cityButton = wrapper.get('[data-actual-price-area-city="唐山市"]');
  expect(cityButton.attributes("type")).toBe("button");
  await cityButton.trigger("click");
  expect(wrapper.emitted("selectLinkedCity")?.[0]).toEqual(["唐山市"]);
});
