import { mount, flushPromises } from "@vue/test-utils";
import { expect, it, vi } from "vitest";

import * as api from "../../api/catalogImport";
import RegionCascadeFilter from "./RegionCascadeFilter.vue";

function deferred<T>() { let resolve!: (value:T)=>void; const promise=new Promise<T>(done=>{resolve=done}); return {promise,resolve}; }

it("reloads provinces for the selected country and clears the prior cascade", async () => {
  const read = vi.spyOn(api, "listCatalogImportRegions").mockImplementation(async (parent: string) => parent === "CN"
    ? [{ regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true }]
    : [{ regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", parentRegionCode: "VN", provinceCode: null, hasChildren: true }]);
  const wrapper = mount(RegionCascadeFilter, { props: { actorId: "actor", countryCode: "CN" } });
  await flushPromises();
  await wrapper.findAll("select")[0]!.setValue("CN_P_44");
  await wrapper.setProps({ countryCode: "VN" });
  await flushPromises();
  expect(read).toHaveBeenCalledWith("VN", "actor");
  expect(wrapper.findAll<HTMLSelectElement>("select")[0]!.element.value).toBe("");
  expect(wrapper.findAll("option").some(option => option.text() === "河内市")).toBe(true);
  expect(wrapper.findAll("option").some(option => option.text() === "广东省")).toBe(false);
});

it("keeps the province cascade compact when a multi-city business region is selected", async () => {
  vi.spyOn(api, "listCatalogImportRegions").mockImplementation(async (parent: string) => parent === "CN" ? [{ regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true }] : parent === "CN_P_44" ? [
    { regionCode: "CN_C_4405", displayName: "汕头市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true },
    { regionCode: "CN_C_4451", displayName: "潮州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true },
  ] : []);
  const wrapper = mount(RegionCascadeFilter, { props: { actorId: "actor", externalSelection: { requestId: 1, provinceCode: "CN_P_44", cityNames: ["汕头市", "潮州市"] } } });
  await flushPromises();
  expect(wrapper.findAll<HTMLSelectElement>("select")[0]!.element.value).toBe("CN_P_44");
  expect(wrapper.findAll<HTMLSelectElement>("select")[1]!.element.value).toBe("");
  expect(wrapper.find("[data-linked-city-scope]").exists()).toBe(false);
  expect(wrapper.findAll("option").some(option => option.text() === "待选择（关联城市 2）")).toBe(true);
  expect(wrapper.findAll<HTMLSelectElement>("select")[2]!.element.selectedOptions[0]?.text).toBe("待选择");
});

it("ignores a stale city response after a newer province selection", async () => {
  const hebei = deferred<api.CatalogRegion[]>();
  vi.spyOn(api, "listCatalogImportRegions").mockImplementation(async (parent: string) => parent === "CN" ? [
    { regionCode: "CN_P_13", displayName: "河北省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "13", hasChildren: true },
    { regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true },
  ] : parent === "CN_P_13" ? hebei.promise : [{ regionCode: "CN_C_4401", displayName: "广州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true }]);
  const wrapper = mount(RegionCascadeFilter, { props: { actorId: "actor" } });
  await flushPromises();
  await wrapper.setProps({ externalSelection: { requestId: 1, provinceCode: "CN_P_13" } });
  await wrapper.setProps({ externalSelection: { requestId: 2, provinceCode: "CN_P_44" } });
  await flushPromises();
  hebei.resolve([{ regionCode: "CN_C_1301", displayName: "石家庄市", level: "CITY", parentRegionCode: "CN_P_13", provinceCode: "13", hasChildren: true }]);
  await flushPromises();
  expect(wrapper.findAll<HTMLSelectElement>("select")[0]!.element.value).toBe("CN_P_44");
  expect(wrapper.findAll("option").some(option => option.text() === "广州市")).toBe(true);
  expect(wrapper.findAll("option").some(option => option.text() === "石家庄市")).toBe(false);
});

it("emits formal object identities for a selected city and county", async () => {
  vi.spyOn(api, "listCatalogImportRegions").mockImplementation(async (parent: string) => parent === "CN" ? [
    { regionCode: "CN_P_44", objectId: "province-44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true },
  ] : parent === "CN_P_44" ? [
    { regionCode: "CN_C_4401", objectId: "city-4401", parentObjectId: "province-44", displayName: "广州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true },
  ] : parent === "CN_C_4401" ? [
    { regionCode: "CN_D_440103", objectId: "county-440103", parentObjectId: "city-4401", displayName: "荔湾区", level: "COUNTY", parentRegionCode: "CN_C_4401", provinceCode: "44", hasChildren: false },
  ] : []);
  const wrapper = mount(RegionCascadeFilter, { props: { actorId: "actor" } });
  await flushPromises();
  await wrapper.findAll("select")[0]!.setValue("CN_P_44");
  await flushPromises();
  await wrapper.findAll("select")[1]!.setValue("CN_C_4401");
  await flushPromises();
  expect(wrapper.emitted("change")?.at(-1)?.[2]).toEqual({ provinceObjectId: "province-44", cityObjectId: "city-4401", countyObjectId: null, cityName: "广州市" });
  await wrapper.findAll("select")[2]!.setValue("CN_D_440103");
  expect(wrapper.emitted("change")?.at(-1)?.[2]).toEqual({ provinceObjectId: "province-44", cityObjectId: "city-4401", countyObjectId: "county-440103", cityName: "广州市" });
});

const provinceRow: api.CatalogRegion = { regionCode: "CN_P_44", displayName: "广东省", level: "PROVINCE", parentRegionCode: "CN", provinceCode: "44", hasChildren: true };
const cityRow: api.CatalogRegion = { regionCode: "CN_C_4401", displayName: "广州市", level: "CITY", parentRegionCode: "CN_P_44", provinceCode: "44", hasChildren: true };

it("reads a province's cities only when that province is opened", async () => {
  const cities = deferred<api.CatalogRegion[]>();
  const loadRegions = vi.fn(() => cities.promise);
  const wrapper = mount(RegionCascadeFilter, { props: { actorId: "actor", provinces: [provinceRow], formalRegions: [provinceRow], loadRegions } });
  await flushPromises();
  expect(loadRegions).not.toHaveBeenCalled();
  await wrapper.findAll("select")[0]!.setValue("CN_P_44");
  expect(loadRegions).toHaveBeenCalledExactlyOnceWith("CN_P_44", "CN_P_44");
  expect(wrapper.findAll("select")[1]!.text()).toContain("正在加载…");
  cities.resolve([cityRow]);
  await flushPromises();
  expect(wrapper.findAll("select")[1]!.text()).toContain("广州市");
  expect(wrapper.findAll("select")[1]!.text()).not.toContain("正在加载…");
});

it("shows why the cities are missing when their read fails", async () => {
  const wrapper = mount(RegionCascadeFilter, { props: { actorId: "actor", provinces: [provinceRow], formalRegions: [provinceRow], loadRegions: () => Promise.reject(new Error("网络连接失败")) } });
  await flushPromises();
  await wrapper.findAll("select")[0]!.setValue("CN_P_44");
  await flushPromises();
  expect(wrapper.text()).toContain("网络连接失败");
});
