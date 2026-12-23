import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import RegionGroupManager from "./RegionGroupManager.vue";

const region = (releaseId: string, regionCode: string, displayName: string, level: string) => ({
  release: { releaseId, categoryCode: "ADMIN_REGION", status: "PUBLISHED", version: 1 },
  data: { regionCode, displayName, level },
});

it("edits a province business-region combination and emits its exact city release associations", async () => {
  const groups = [{
    groupCode: "CN_RG_13_SOUTH", displayName: "河北南部", aliases: [], provinceCode: "13", provinceRegionCode: "CN_P_13",
    cityRegionCodes: ["CN_C_1301", "CN_C_1304"], cityNames: ["石家庄市", "邯郸市"], mappingStatus: "USER_CONFIRMED_REVIEW_ASSOCIATION" as const,
  }];
  const records = [
    region("province-13", "CN_P_13", "河北省", "PROVINCE"),
    region("city-1301", "CN_C_1301", "石家庄市", "CITY"),
    region("city-1304", "CN_C_1304", "邯郸市", "CITY"),
    region("city-1306", "CN_C_1306", "保定市", "CITY"),
  ];
  const wrapper = mount(RegionGroupManager, { props: { groups, records, disabled: false } });

  expect(wrapper.text()).toContain("区域组合与关联城市");
  expect(wrapper.get<HTMLInputElement>('[data-region-group-code]').element.value).toBe("CN_RG_13_SOUTH");
  expect(wrapper.findAll('[data-city-option]').map(option => option.text())).toEqual(["石家庄市", "邯郸市", "保定市"]);
  expect(wrapper.findAll<HTMLInputElement>('[data-city-option] input').filter(input => input.element.checked)).toHaveLength(2);

  await wrapper.get('[data-region-group-name]').setValue("河北南部地区");
  await wrapper.findAll<HTMLInputElement>('[data-city-option] input')[1]!.setValue(false);
  await wrapper.findAll<HTMLInputElement>('[data-city-option] input')[2]!.setValue(true);
  await wrapper.get("form").trigger("submit");

  expect(wrapper.emitted("save")?.[0]?.[0]).toEqual({
    groupCode: "CN_RG_13_SOUTH", displayName: "河北南部地区", provinceCode: "13", cityReleaseIds: ["city-1301", "city-1306"],
  });
});

it("supports starting a new region combination without changing the administrative hierarchy", async () => {
  const wrapper = mount(RegionGroupManager, { props: { groups: [], records: [region("province-13", "CN_P_13", "河北省", "PROVINCE"), region("province-44", "CN_P_44", "广东省", "PROVINCE"), region("city-1301", "CN_C_1301", "石家庄市", "CITY"), region("city-4401", "CN_C_4401", "广州市", "CITY")], disabled: false } });
  await wrapper.get('[data-new-region-group]').trigger("click");
  expect(wrapper.text()).toContain("附加区域组合，不改变省—市—区县行政层级");
  const province = wrapper.get<HTMLSelectElement>('[data-region-group-province]');
  await province.setValue("13");
  await wrapper.find<HTMLInputElement>('[data-city-option] input').setValue(true);
  await province.setValue("44");
  expect(wrapper.findAll<HTMLInputElement>('[data-city-option] input').every(input => !input.element.checked)).toBe(true);
});
