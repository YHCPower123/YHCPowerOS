import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markRaw, nextTick } from "vue";
import formalFixture from "../../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import type { VerifiedLocalCatalog } from "../../application/catalogTypes";
import { CatalogDistributionClient } from "../../infrastructure/catalogDistributionClient";
import type { CopyPriceLibraryRequest, PersonalPriceCopy, PersonalPriceLibraryPort } from "../../application/personalPriceLibrary";
import PriceLibraryPage from "./PriceLibraryPage.vue";

const region = "00000000-0000-4000-8000-000000000004";
it('opens saved tariff dimensions and month without substituting the current preferred tuple',async()=>{
 const c=catalog();const base=c['proxy-tariffs'].records[0]!;base.data.billingMode='两部制';
 const other=structuredClone(base);other.release.releaseId='saved-single';other.release.objectId='saved-single-object';
 other.data.billingMode='单一制';other.data.agencyPurchasePriceCnyPerKwh='0.888888';other.data.rates=other.data.rates.map((r:object)=>({...r,energyPrice:'0.777777'}));c['proxy-tariffs'].records.push(other);
 const dimensions=Object.fromEntries(['userCategory','userType','billingMode','voltageLevel'].map(k=>[k,String(other.data[k])]));
 const w=mount(PriceLibraryPage,{props:{countryCode:'CN',catalog:c,catalogStatus:'READY',regionObjectId:region,initialSelection:{month:'2026-01',kind:'PROXY',dimensions}}});
 try{await flushPromises();expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.777777');expect(w.get('[aria-label="代理购电价矩阵"]').text()).not.toContain('0.030100');}finally{w.unmount();}
});
it('preserves capacity null and tax/component identity when the visible four dimensions are identical',async()=>{
 const c=catalog();const base=c['proxy-tariffs'].records[0]!,other=structuredClone(base);
 other.release.objectId='other-extra-key';other.release.releaseId='other-extra-key-release';other.data.capacityBand='大容量';other.data.taxIncluded=false;other.data.agencyPurchasePriceCnyPerKwh='9.999999';c['proxy-tariffs'].records.push(other);
 const dimensions=Object.fromEntries(['userCategory','userType','billingMode','voltageLevel','capacityBand','taxIncluded','priceComponent'].map(k=>[k,base.data[k]]));
 const w=mount(PriceLibraryPage,{props:{countryCode:'CN',catalog:c,catalogStatus:'READY',regionObjectId:region,initialSelection:{month:'2026-01',kind:'PROXY',dimensions,releaseId:base.release.releaseId}}});
 try{await flushPromises();const table=w.get('[aria-label="代理购电价矩阵"]');expect(table.text()).toContain('0.030100');expect(table.text()).not.toContain('9.999999');}finally{w.unmount();}
});
it('does not query a province when the saved city identity no longer exists',async()=>{
 const w=mount(PriceLibraryPage,{props:{countryCode:'CN',catalog:catalog(),catalogStatus:'READY',regionObjectId:region,initialSelection:{month:'2026-01',city:'旧名',cityId:'withdrawn-city',kind:'PROXY'}}});
 try{await flushPromises();expect(w.text()).not.toContain('0.030100');expect(w.text()).toContain('原查询地区');}finally{w.unmount();}
});
it('按已解析的那一版显示来源，未附原文只说明实际来源',async()=>{
 const c=catalog(),row=c['proxy-tariffs'].records[0]!;
 row.release.sourceRefs=[{sourceTypeCode:'APPROVED_V22_WORKBOOK_ROW',sourceId:'test',locator:'review.xlsx'}];
 delete row.data.sourceUrl;delete row.data.sourceName;
 const w=mount(PriceLibraryPage,{props:{countryCode:'CN',catalog:c,catalogStatus:'READY',regionObjectId:region,initialSelection:{month:'2026-01',kind:'PROXY',dimensions:{},releaseId:row.release.releaseId}}});
 try{await flushPromises(); const line=w.get('[data-source-kind="PROXY"]');
 expect(line.text()).toContain('已审核的电价工作簿');expect(line.text()).toContain('未提供原文链接');
 expect(line.text()).not.toContain('review.xlsx');expect(line.find('button').exists()).toBe(false);}finally{w.unmount();}
});

function catalog(): VerifiedLocalCatalog {
  const chunks = Object.fromEntries(Object.entries(formalFixture.catalogs).map(([catalogType, content]) =>
    [catalogType, { contractVersion: "1.0.0", formalRevision: 1, catalogType, ...content }]));
  const local = structuredClone({ packageId: "a".repeat(64), formalRevision: 1, ...chunks }) as unknown as VerifiedLocalCatalog;
  local["proxy-tariffs"].records[0]!.release.validFrom = "2025-12-31T16:00:00Z";
  for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) for (const r of local[type].records)
    Object.assign(r.release, {businessMonth: type === "proxy-tariffs" ? "2026-01" : "2020-01", businessEndMonth: type === "proxy-tariffs" ? "2026-02" : null});
  return local;
}

function vietnamCatalog(): VerifiedLocalCatalog {
  const local = catalog();
  for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "3.0.0";
  local["geo-grid"].countryTimeZones = [{ countryCode: "CN", timeZone: "Asia/Shanghai" },
    { countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }];
  local["tou-plans"].v4Boundaries = [];
  const source = local["geo-grid"].records[0]!;
  const country = structuredClone(source);
  country.release.categoryCode = "ADMIN_REGION"; country.release.schemaVersion = "2.0.0";
  country.release.objectId = "vn-country"; country.release.releaseId = "vn-country-release";
  country.data = { regionCode: "VN", displayName: "越南", level: "COUNTRY", parentRegionReleaseId: null,
    active: true, timeZone: "Asia/Ho_Chi_Minh" };
  const province = structuredClone(country);
  province.release.objectId = "vn-region"; province.release.releaseId = "vn-region-release";
  province.data = { regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", parentRegionReleaseId: "vn-country-release", active: true };
  const binding = structuredClone(source);
  binding.release.objectId = "vn-binding"; binding.release.releaseId = "vn-binding-release";
  binding.data = { regionObjectId: "vn-region", gridAreaObjectId: null, priceAreaObjectId: "vn-area",
    coverageType: "PROVINCE_DEFAULT", isDefault: true };
  const priceArea = structuredClone(country);
    Object.assign(priceArea.release, {categoryCode:"PRICE_AREA", objectId:"vn-area", releaseId:"area-base-release"});
    priceArea.data = {priceAreaCode:"VN_TEST", active:true};
    local["geo-grid"].records.push(country, province, binding, priceArea);
  const sourceTou = local["tou-plans"].records[0]!;
  const old = structuredClone(sourceTou);
  old.release.objectId = "vn-tou-old"; old.release.releaseId = "vn-tou-old-release";
  old.release.businessMonth = "2025-07"; old.release.businessEndMonth = "2026-06";
  old.release.validFrom = "2025-06-30T17:00:00Z"; old.release.validTo = "2026-05-31T17:00:00Z";
  old.release.sourceRefs = [{ sourceId: "official-old", sourceTypeCode: "OFFICIAL_PUBLICATION", locator: "旧时段来源" }];
  old.data.priceAreaObjectId = "vn-area"; old.data.displayName = "河内旧分时";
  old.data.periods = [{ month: 7, dayTypeCode: "MON_SAT", startMinute: 570, endMinute: 690, tierCode: "PEAK", order: 1 }];
  const current = structuredClone(old);
  current.release.objectId = "vn-tou-new"; current.release.releaseId = "vn-tou-new-release";
  current.release.businessMonth = "2026-06"; current.release.businessEndMonth = null;
  current.release.validFrom = "2026-05-31T17:00:00Z"; current.release.validTo = null;
  current.release.sourceRefs = [{ sourceId: "notice", sourceTypeCode: "PUBLIC_IMPLEMENTATION_DISCREPANCY", locator: "公开实施说明" }];
  current.sourceIssues = [{ code: "EFFECTIVE_DATE_USER_CONFIRMED_PUBLIC_NOTICE_DIFF", severity: "WARNING", sourceId: "notice" }];
  current.data.displayName = "河内新分时";
  current.data.periods = [{ month: 6, dayTypeCode: "MON_SAT", startMinute: 1050, endMinute: 1350, tierCode: "PEAK", order: 1 }];
  local["tou-plans"].records.push(old, current);
  const retail = structuredClone(local["proxy-tariffs"].records[0]!);
  retail.release.categoryCode = "RETAIL_TOU_TARIFF"; retail.release.schemaVersion = "1.0.0";
  retail.release.objectId = "vn-retail"; retail.release.releaseId = "vn-retail-release";
  retail.release.businessMonth = "2025-07"; retail.release.businessEndMonth = "2025-08";
  retail.release.validFrom = "2025-06-30T17:00:00Z"; retail.release.validTo = "2025-07-31T17:00:00Z";
  retail.data = { countryCode: "VN", priceAreaObjectId: "vn-area", priceAreaReleaseId: "vn-area-release",
    billingPeriod: "2025-07", usePurpose: "PRODUCTION", voltageBand: "LT_6_KV", voltageBandLabel: "不足 6 kV",
    currency: "VND", energyUnit: "VND/kWh", taxIncluded: false,
    rates: [{ tierCode: "PEAK", energyPrice: "3640" }, { tierCode: "FLAT", energyPrice: "1987" },
      { tierCode: "VALLEY", energyPrice: "1300" }] };
  local["retail-tou-tariffs"] = { contractVersion: "3.0.0", formalRevision: 1,
    catalogType: "retail-tou-tariffs", records: [retail] };
  return local;
}

describe("formal electricity price page", () => {
  it("keeps the twelve-month hour matrix even when no TOU data is returned", () => {
    const local = catalog();
    local["tou-plans"].records = [];
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", countryCode: "CN", regionObjectId: region } });
    const matrix = wrapper.get('[aria-label="分时时段矩阵"] table');
    expect(matrix.findAll('thead th').map(cell => cell.text())).toEqual(['月份', ...Array.from({ length: 24 }, (_, hour) => String(hour))]);
    expect(matrix.findAll('tbody tr')).toHaveLength(12);
    expect(matrix.findAll('tbody tr:first-child td').map(cell => cell.text())).toEqual(Array(24).fill('—'));
    expect(matrix.findAll('.price-tier')).toHaveLength(0);
    expect(wrapper.find('[aria-label="周末节假日时段说明"]').exists()).toBe(false);
  });

  it("shows regional half-hour and holiday TOU despite the price purchase-type selection", () => {
    const local = catalog();
    const tou = local["tou-plans"].records[0]!;
    tou.release.sourceRefs = [{ sourceId: "regional-source", sourceTypeCode: "APPROVED_BASE_TABLE", locator: "test/regional" }];
    tou.data.applicableUserTypes = ["两部制"];
    tou.data.periods = [
      { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 30, tierCode: "VALLEY", order: 1 },
      { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 30, endMinute: 60, tierCode: "FLAT", order: 2 },
      { month: 1, dayTypeCode: "HOLIDAY", startMinute: 30, endMinute: 60, tierCode: "PEAK", order: 1 },
    ];
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", countryCode: "CN", regionObjectId: region } });
    const matrix = wrapper.get('[aria-label="分时时段矩阵"] table');
    expect(matrix.findAll('tbody tr')).toHaveLength(12);
    expect(matrix.findAll('thead tr:nth-child(2) th').map(cell => cell.text())).toEqual(['00', '30']);
    expect(matrix.findAll('tbody tr:first-child td').slice(0, 2).map(cell => cell.text())).toEqual(['谷', '平']);
    expect(wrapper.get('[aria-label="周末节假日时段说明"]').text()).toContain('1月 · 节假日 · 00:30–01:00 峰');
  });

  it("shows VN old/new periods, VND retail and a source-linked warning without filling missing prices", async () => {
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: vietnamCatalog(), catalogStatus: "READY",
      countryCode: "VN", regionObjectId: "vn-region", priceRegions: [{ id: "vn-region", label: "河内市" }] } });
    await wrapper.find('[data-year="2025"]').trigger("click");
    await wrapper.find('[data-month="2025-07"]').trigger("click");
    expect(wrapper.find('[aria-label="分时时段矩阵"] .price-tier').attributes('title')).toBe("09:30–10:00");
    expect(wrapper.get('[aria-label="周末节假日时段说明"]').text()).toContain("09:30–11:30");
    expect(wrapper.find('[aria-label="分时时段矩阵"] caption').text()).toContain("周一至周六");
    const retail = wrapper.get('[aria-label="零售分时电价矩阵"]');
    const tou = wrapper.get('[aria-label="分时时段矩阵"]');
    expect(Boolean(retail.element.compareDocumentPosition(tou.element) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(wrapper.find('[aria-label="零售分时电价矩阵"]').text()).toContain("3640");
    expect(wrapper.find('[aria-label="零售分时电价矩阵"]').text()).toContain("VND/kWh");
    await wrapper.find('[data-year="2026"]').trigger("click");
    await wrapper.find('[data-month="2026-06"]').trigger("click");
    expect(wrapper.find('[aria-label="分时时段矩阵"] .price-tier').attributes('title')).toBe("17:30–18:00");
    expect(wrapper.text()).toContain("生效依据存在差异");
    expect(wrapper.text()).not.toContain("公开实施说明");
    expect(wrapper.find('[aria-label="零售分时电价矩阵"]').text()).toContain("-");
    expect(wrapper.find('[aria-label="零售分时电价矩阵"]').text()).not.toContain("缺失");
    expect(wrapper.findAll('[aria-label="零售分时电价矩阵"] tbody tr:first-child td').map((cell) => cell.text())).toEqual(Array(7).fill("-"));
    expect(wrapper.find('[aria-label="零售分时电价矩阵"]').text()).not.toContain("3640");
    expect(wrapper.get('[aria-label="周末节假日时段说明"]').text()).toContain("17:30–22:30");
  });

  it("uses only the selected country's province options in the main area picker", () => {
    const local = catalog();
    const release = local["tou-plans"].records[0]!.release;
    local["geo-grid"].records.push(
      { release: { ...release, categoryCode: "ADMIN_REGION", objectId: "cn-province", releaseId: "cn-province-r" }, data: { level: "PROVINCE", active: true, displayName: "广东省" } },
      { release: { ...release, categoryCode: "ADMIN_REGION", objectId: "vn-province", releaseId: "vn-province-r" }, data: { level: "PROVINCE", active: true, displayName: "河内市" } },
    );
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: "cn-province", priceRegions: [{ id: "cn-province", label: "广东省" }] } });
    const options = wrapper.get('[aria-label="适用行政区域"]').findAll("option").map(option => option.text());
    expect(options).toContain("广东省");
    expect(options).not.toContain("河内市");
  });

  it("shows the two approved content sections without inventing platform data", () => {
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: null, catalogStatus: "OFFLINE", regionObjectId: "" } });
    expect(wrapper.find('[aria-label="电价库筛选"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="电价数据"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("暂无可查询的电价数据");
    expect(wrapper.find('[data-action="copy-personal"]').attributes("disabled")).toBeDefined();
  });

  it("shows the actual January TOU and tariff data and leaves missing months visibly missing", async () => {
    const local = catalog();
    local["proxy-tariffs"].records[0]!.data.billingMode = "两部制";
    local["proxy-tariffs"].records[0]!.data.voltageLevel = "1-10千伏";
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region } });
    await wrapper.find('[data-year="2026"]').trigger("click");
    expect(wrapper.find('[aria-label="分时时段矩阵"]').text()).toContain("1月");
    expect(wrapper.find('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
    expect(wrapper.find('[aria-label="代理购电价矩阵"]').text()).toContain("-");
    expect(wrapper.findAll('[aria-label="代理购电价矩阵"] tbody tr:first-child td').slice(6, 9).map((cell) => cell.text()))
      .toEqual(["-", "0.012300", "-"]);
    const tariff = wrapper.get('[aria-label="代理购电价矩阵"]');
    const tou = wrapper.get('[aria-label="分时时段矩阵"]');
    expect(Boolean(tariff.element.compareDocumentPosition(tou.element) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(wrapper.find('[aria-label="电价数据类型"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="实际电价区域"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="电价库筛选"]').text()).toContain("实际电价区域");
    expect(wrapper.get('[data-action="copy-personal"]').attributes("aria-label")).toBe("点击另存为我的电价库");
  });

  it("shows the purchase price of a row entered in the admin, which is kept as a component", async () => {
    const local = catalog();
    for (const { data } of local["proxy-tariffs"].records) {
      delete data.agencyPurchasePriceCnyPerKwh;
      data.components = [{ componentCode: "AGENCY_PURCHASE_PRICE", energyPrice: "0.3556" }];
    }
    const wrapper = mount(PriceLibraryPage, { props: { catalog: local, catalogStatus: "READY", countryCode: "CN", regionObjectId: region } });
    expect(wrapper.findAll('[data-price-column="agency"]').map(cell => cell.text())).toContain("0.3556");
  });

  it("starts with the requested Chinese classification and keeps alternate catalog choices available", async () => {
    const local = catalog();
    const tariff = local["proxy-tariffs"].records[0]!;
    tariff.data.billingMode = "两部制";
    tariff.data.voltageLevel = "1-10千伏";
    const alternate = structuredClone(tariff);
    alternate.release.objectId = "alternate-classification";
    alternate.release.releaseId = "alternate-classification-release";
    alternate.data.userCategory = "大工业用电";
    alternate.data.voltageLevel = "110千伏";
    alternate.data.agencyPurchasePriceCnyPerKwh = "0.999999";
    local["proxy-tariffs"].records.push(alternate);
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY",
      countryCode: "CN", regionObjectId: region } });
    const expected = [["用电分类", "工商业用电"], ["用户类型", "常规代理购电"],
      ["计价方式", "两部制"], ["电压等级", "1-10千伏"]] as const;
    for (const [groupName, selected] of expected) {
      const group = wrapper.get(`[role="group"][aria-label="${groupName}"]`);
      expect(group.findAll("button").some((button) => button.text() === "全部")).toBe(false);
      expect(group.findAll("button").find((button) => button.text() === selected)?.attributes("aria-pressed")).toBe("true");
    }
    expect(wrapper.get('[role="group"][aria-label="用电分类"]').text()).toContain("大工业用电");
    expect(wrapper.get('[role="group"][aria-label="电压等级"]').text()).toContain("110千伏");
    expect(wrapper.get('[aria-label="电价库筛选"]').text()).toContain("全年");
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
    await wrapper.get('[role="group"][aria-label="用电分类"]').findAll("button")
      .find((button) => button.text() === "大工业用电")!.trigger("click");
    await wrapper.get('[role="group"][aria-label="电压等级"]').findAll("button")
      .find((button) => button.text() === "110千伏")!.trigger("click");
    expect(wrapper.get('[aria-label="代理购电价矩阵"] tbody tr:first-child').text()).toContain("0.999999");
  });

  it("renders month plus sourced price and component columns, preserving zero and negative values", () => {
    const local = catalog();
    const tariff = local["proxy-tariffs"].records[0]!;
    tariff.data.billingMode = "两部制";
    tariff.data.voltageLevel = "1-10千伏";
    tariff.data.agencyPurchasePriceCnyPerKwh = "0";
    tariff.data.components = [
      { componentCode: "TRANSMISSION_DISTRIBUTION_FEE", energyPrice: "0" },
      { componentCode: "LINE_LOSS_FEE", energyPrice: "0.012300" },
      { componentCode: "SYSTEM_OPERATION_FEE", energyPrice: "-0.001" },
    ];
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY",
      countryCode: "CN", regionObjectId: region } });
    const table = wrapper.get('[aria-label="代理购电价矩阵"] table');
    expect(table.findAll("thead th").map((cell) => cell.text())).toEqual([
      "月份", "代理购电价", "尖", "峰", "平", "谷", "深谷", "输配电", "线损", "系统运行", "容量价", "需量价",
    ]);
    expect(table.findAll("tbody tr:first-child td").map((cell) => cell.text())).toEqual([
      "0", "-", "0.100000", "0", "-", "-", "0", "0.012300", "-0.001", "-", "-",
    ]);
    expect(table.findAll("thead th[data-tier]").map((cell) => cell.attributes("data-tier"))).toEqual([
      "SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY",
    ]);
    expect(table.findAll("tbody tr:first-child td[data-tier]")).toHaveLength(5);
    const missingMonthCells = table.findAll("tbody tr:nth-child(2) td");
    expect(missingMonthCells.map((cell) => cell.text())).toEqual(Array(11).fill("-"));
    expect(missingMonthCells.map((cell) => cell.attributes("data-tier")).filter(Boolean)).toEqual([
      "SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY",
    ]);
  });

  it("cascades province, city and county selections and queries the selected county's own catalog binding", async () => {
    const local = catalog();
    local["proxy-tariffs"].records[0]!.data.billingMode = "两部制";
    local["proxy-tariffs"].records[0]!.data.voltageLevel = "1-10千伏";
    const base = local["geo-grid"].records[0]!;
    const cityId = "00000000-0000-4000-8000-000000000104";
    const countyId = "00000000-0000-4000-8000-000000000105";
    const countyAreaId = "00000000-0000-4000-8000-000000000106";
    const makeRegion = (objectId: string, releaseId: string, level: string, label: string, parentRegionReleaseId: string | null) => ({
      release: { ...base.release, categoryCode: "ADMIN_REGION", objectId, releaseId },
      data: { regionCode: objectId, displayName: label, level, parentRegionReleaseId, active: true },
    });
    local["geo-grid"].records.push(
      makeRegion(region, "province-release", "PROVINCE", "广东省", null),
      makeRegion(cityId, "city-release", "CITY", "惠州市", "province-release"),
      makeRegion(countyId, "county-release", "DISTRICT", "惠城区", "city-release"),
      { release: { ...base.release, objectId: "county-binding", releaseId: "county-binding-release" },
        data: { regionObjectId: countyId, gridAreaObjectId: null, priceAreaObjectId: countyAreaId,
          coverageType: "PROVINCE_DEFAULT", isDefault: true } },
    );
    const countyTariff = structuredClone(local["proxy-tariffs"].records[0]!);
    countyTariff.release.objectId = "county-tariff";
    countyTariff.release.releaseId = "county-tariff-release";
    countyTariff.data.priceAreaObjectId = countyAreaId;
    countyTariff.data.city = "惠州市";
    countyTariff.data.agencyPurchasePriceCnyPerKwh = "0.777000";
    const otherCityTariff = structuredClone(countyTariff);
    otherCityTariff.release.objectId = "other-city-tariff";
    otherCityTariff.release.releaseId = "other-city-tariff-release";
    otherCityTariff.data.city = "河源市";
    otherCityTariff.data.priceAreaObjectId = "independent-other-city-area";
    otherCityTariff.data.agencyPurchasePriceCnyPerKwh = "0.888000";
    local["proxy-tariffs"].records.push(countyTariff, otherCityTariff);
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region,
      countryCode: "CN", priceRegions: [{ id: region, label: "广东省" }] } });
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
    await wrapper.get('[aria-label="选择城市"]').setValue(cityId);
    expect(wrapper.get('[aria-label="选择区县"]').findAll("option").map(option => option.text())).toContain("惠城区");
    await wrapper.get('[aria-label="选择区县"]').setValue(countyId);
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain("0.777000");
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).not.toContain("0.888000");
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).not.toContain("0.030100");
  });

  it("uses a user-facing reason when duplicate current prices prevent copying", async () => {
    const local = catalog();
    local["proxy-tariffs"].records[0]!.data.billingMode = "两部制";
    local["proxy-tariffs"].records[0]!.data.voltageLevel = "1-10千伏";
    const duplicate = structuredClone(local["proxy-tariffs"].records[0]!);
    duplicate.release.releaseId = "duplicate-current-price";
    duplicate.release.objectId = "duplicate-price-object";
    local["proxy-tariffs"].records.push(duplicate);
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region,
      personalPort: {} as PersonalPriceLibraryPort } });
    await wrapper.find('[data-year="2026"]').trigger("click");
    const copy = wrapper.get('[data-action="copy-personal"]');
    expect(copy.attributes("disabled")).toBeDefined();
    expect(copy.attributes("title")).toBe("请先缩小筛选条件");
  });

  it("keeps catalog classification choices selectable without an unrestricted option or tax scope", async () => {
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: catalog(), catalogStatus: "READY", regionObjectId: region } });
    for (const [label, value] of [["用电分类", "工商业用电"], ["用户类型", "常规代理购电"],
      ["计价方式", "单一制"], ["电压等级", "10千伏"]] as const) {
      const group = wrapper.find(`[role="group"][aria-label="${label}"]`);
      expect(group.exists()).toBe(true);
      expect(group.find("select").exists()).toBe(false);
      const choice = group.findAll("button").find((item) => item.text() === value);
      expect(choice).toBeDefined();
      expect(choice!.attributes("aria-pressed")).toBe("true");
      expect(group.text()).not.toContain("全部");
    }
    expect(wrapper.get('[role="group"][aria-label="计价方式"]').text()).not.toContain('两部制');
    expect(wrapper.get('[role="group"][aria-label="电压等级"]').text()).not.toContain('1-10千伏');
    await wrapper.findAll('[role="group"][aria-label="计价方式"] button').find((item) => item.text() === "单一制")!.trigger("click");
    await wrapper.findAll('[role="group"][aria-label="电压等级"] button').find((item) => item.text() === "10千伏")!.trigger("click");
    expect(wrapper.find('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
    expect(wrapper.find('[aria-label="电价库筛选"]').text()).not.toContain("含税口径");
  });

  it("places the personal copy action below the displayed matrices at the section right", () => {
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: catalog(), catalogStatus: "READY", regionObjectId: region } });
    const section = wrapper.find('[aria-label="电价数据"]');
    const footer = section.find("footer.price-data-footer");
    expect(footer.exists()).toBe(true);
    expect(footer.find('[data-action="copy-personal"]').exists()).toBe(true);
    expect(section.element.lastElementChild).toBe(footer.element);
    expect(section.find("header [data-action='copy-personal']").exists()).toBe(false);
  });

  it("shows tier-only half-hour cells under numeric hour and minute headings", () => {
    const local = catalog();
    local["tou-plans"].records[0]!.data.periods = [
      { month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 30, tierCode: "VALLEY", order: 1 },
      { month: 1, dayTypeCode: "ORDINARY", startMinute: 30, endMinute: 60, tierCode: "FLAT", order: 2 },
    ];
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region } });
    const matrix = wrapper.get('[aria-label="分时时段矩阵"] table');
    expect(matrix.findAll('thead tr:first-child th').slice(1).map((cell) => cell.text())).toEqual(Array.from({ length: 24 }, (_, hour) => String(hour)));
    expect(matrix.findAll('thead tr')).toHaveLength(2);
    expect(matrix.find('thead tr:first-child th:nth-child(2)').attributes('colspan')).toBe('2');
    expect(matrix.find('thead tr:first-child th:nth-child(2)').attributes('scope')).toBe('colgroup');
    expect(matrix.findAll('colgroup')).toHaveLength(25);
    expect(matrix.findAll('colgroup')[1]!.attributes('span')).toBe('2');
    expect(matrix.find('thead tr:first-child th:nth-child(3)').attributes('rowspan')).toBe('2');
    expect(matrix.findAll('thead tr:nth-child(2) th').map((cell) => cell.text())).toEqual(['00', '30']);
    expect(matrix.findAll('tbody tr')).toHaveLength(12);
    expect(matrix.findAll('tbody tr:first-child td')).toHaveLength(25);
    expect(matrix.findAll('tbody tr:first-child td').slice(0, 2).map((cell) => cell.text())).toEqual(['谷', '平']);
    expect(matrix.findAll('tbody tr:first-child td .price-tier').slice(0, 2).map((tier) => tier.attributes('title'))).toEqual(['00:00–00:30', '00:30–01:00']);
    expect(wrapper.find('[aria-label="周末节假日时段说明"]').exists()).toBe(false);
  });

  it("shows only formal weekend and holiday schedules below the matrix when present", () => {
    const local = catalog();
    local['tou-plans'].records[0]!.data.periods = [
      { month: 1, dayTypeCode: 'ALL_DAYS', startMinute: 0, endMinute: 60, tierCode: 'VALLEY', order: 1 },
      { month: 1, dayTypeCode: 'SUNDAY', startMinute: 0, endMinute: 60, tierCode: 'FLAT', order: 1 },
      { month: 1, dayTypeCode: 'HOLIDAY', startMinute: 30, endMinute: 90, tierCode: 'PEAK', order: 1 },
    ];
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: 'READY', regionObjectId: region } });
    const note = wrapper.get('[aria-label="周末节假日时段说明"]');
    expect(note.text()).toContain('1月 · 周日 · 00:00–01:00 平');
    expect(note.text()).toContain('1月 · 节假日 · 00:30–01:30 峰');
    expect(note.text()).not.toContain('每日');
    expect(wrapper.get('[aria-label="电价数据"]').element.contains(note.element)).toBe(true);
  });

  it("does not overstate a source interval when the half-hour column contains only part of it", () => {
    const local = catalog();
    local['tou-plans'].records[0]!.data.periods = [
      { month: 1, dayTypeCode: 'ALL_DAYS', startMinute: 15, endMinute: 30, tierCode: 'VALLEY', order: 1 },
      { month: 1, dayTypeCode: 'ALL_DAYS', startMinute: 30, endMinute: 60, tierCode: 'FLAT', order: 2 },
      { month: 1, dayTypeCode: 'ALL_DAYS', startMinute: 75, endMinute: 90, tierCode: 'PEAK', order: 3 },
    ];
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: 'READY', regionObjectId: region } });
    const cells = wrapper.get('[aria-label="分时时段矩阵"] table').findAll('tbody tr:first-child td');
    expect(cells.slice(0, 3).map((cell) => cell.text())).toEqual(['谷', '平', '峰']);
    expect(cells.slice(0, 3).map((cell) => cell.get('.price-tier').attributes('title'))).toEqual(['00:15–00:30', '00:30–01:00', '01:15–01:30']);
  });

  it("copies exactly the displayed single-month records into the local personal library", async () => {
    let received: CopyPriceLibraryRequest | null = null;
    const saved: PersonalPriceCopy[] = [];
    const port: PersonalPriceLibraryPort = {
      copy: async (request) => {
        received = request;
        const row: PersonalPriceCopy = { copyId: "personal-1", revision: 1, displayName: request.displayName,
          sourcePackageId: request.sourcePackageId, regionObjectId: request.regionObjectId,
          priceAreaObjectId: request.priceAreaObjectId, filter: request, records: [], createdAt: "2026-09-29T00:00:00Z", updatedAt: "2026-09-29T00:00:00Z" };
        saved.push(row); return row;
      },
      list: async () => saved,
      read: async (copyId) => saved.find((item) => item.copyId === copyId) ?? null,
      save: async () => { throw new Error("not used"); }, delete: async () => { throw new Error("not used"); },
    };
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: catalog(), catalogStatus: "READY", regionObjectId: region, personalPort: port } });
    await wrapper.find('[data-month="2026-01"]').trigger("click");
    await wrapper.findAll('[role="group"][aria-label="用电分类"] button').find((item) => item.text() === "工商业用电")!.trigger("click");
    await wrapper.findAll('[role="group"][aria-label="用户类型"] button').find((item) => item.text() === "常规代理购电")!.trigger("click");
    await wrapper.findAll('[role="group"][aria-label="计价方式"] button').find((item) => item.text() === "单一制")!.trigger("click");
    await wrapper.findAll('[role="group"][aria-label="电压等级"] button').find((item) => item.text() === "10千伏")!.trigger("click");
    await wrapper.find('[data-action="copy-personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    const sent = received as CopyPriceLibraryRequest | null;
    expect(sent?.month).toBe("2026-01");
    expect(sent?.filter).toEqual({ userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "10千伏" });
    expect(sent?.selected).toEqual([
      { catalogType: "tou-plans", releaseId: "00000000-0000-4000-8000-000000000010", month: "2026-01" },
      { catalogType: "proxy-tariffs", releaseId: "00000000-0000-4000-8000-000000000018", month: "2026-01" },
    ]);
    expect(wrapper.text()).toContain("2026年1月个人电价");
    expect(wrapper.find(".personal-price-editor").exists()).toBe(true);
  });

  it("keeps half-hour columns and special-day details in a reopened personal copy", async () => {
    const local = catalog();
    const source = structuredClone(local['tou-plans'].records[0]!);
    source.data.applicableUserTypes = ['两部制'];
    source.data.periods = [
      { month: 1, dayTypeCode: 'SUNDAY', startMinute: 15, endMinute: 30, tierCode: 'VALLEY', order: 1 },
      { month: 1, dayTypeCode: 'SUNDAY', startMinute: 30, endMinute: 90, tierCode: 'PEAK', order: 2 },
    ];
    const copy: PersonalPriceCopy = { copyId: 'personal-half-hour', revision: 1, displayName: '我的周日时段', sourcePackageId: local.packageId,
      regionObjectId: region, priceAreaObjectId: '00000000-0000-4000-8000-000000000005', filter: {} as CopyPriceLibraryRequest,
      records: [{ catalogType: 'tou-plans', month: '2026-01', sourceRelease: source.release, data: source.data },
        { catalogType: 'proxy-tariffs', month: '2026-01', sourceRelease: local['proxy-tariffs'].records[0]!.release,
          data: local['proxy-tariffs'].records[0]!.data }],
      createdAt: '2026-09-29T00:00:00Z', updatedAt: '2026-09-29T00:00:00Z' };
    const port: PersonalPriceLibraryPort = { copy: async () => copy, list: async () => [copy], read: async () => copy,
      save: async () => copy, delete: async () => undefined };
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: 'READY', regionObjectId: region, personalPort: port } });
    await wrapper.get('[data-library-tab="personal"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-copy-id="personal-half-hour"]').trigger('click');
    await flushPromises();
    const matrix = wrapper.get('[aria-label="我的分时时段矩阵"] table');
    const personalTariff = wrapper.get('[aria-label="我的代理购电价矩阵"]');
    expect(Boolean(personalTariff.element.compareDocumentPosition(matrix.element) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(wrapper.get('[aria-label="我的电价库筛选"]').text()).not.toContain('实际电价区域');
    expect(personalTariff.find('tbody tr:first-child td').text()).toBe('0.030100');
    expect(matrix.findAll('thead tr:first-child th').slice(1).map((cell) => cell.text())).toEqual(Array.from({ length: 24 }, (_, hour) => String(hour)));
    expect(matrix.findAll('thead tr')).toHaveLength(2);
    expect(matrix.findAll('colgroup')[1]!.attributes('span')).toBe('2');
    expect(matrix.findAll('thead tr:nth-child(2) th').map((cell) => cell.text())).toEqual(['00', '30', '00', '30']);
    expect(matrix.findAll('tbody tr:first-child td')).toHaveLength(26);
    expect(matrix.findAll('tbody tr:first-child td')[0]!.text()).toBe('谷');
    expect(matrix.find('tbody tr:first-child td .price-tier').attributes('title')).toBe('00:15–00:30');
    expect(wrapper.get('[aria-label="周末节假日时段说明"]').text()).toContain('1月 · 周日 · 00:30–01:30 峰');
  });

  it("keeps unsaved price edits visible after a revision conflict and requires exact delete confirmation", async () => {
    const local = catalog();
    const copy: PersonalPriceCopy = { copyId: "personal-2", revision: 3, displayName: "惠州个人电价", sourcePackageId: local.packageId,
      regionObjectId: region, priceAreaObjectId: "00000000-0000-4000-8000-000000000005", filter: {} as CopyPriceLibraryRequest,
      records: [{ catalogType: "proxy-tariffs", month: "2026-01", sourceRelease: structuredClone(local["proxy-tariffs"].records[0]!.release),
        data: structuredClone(local["proxy-tariffs"].records[0]!.data) }], createdAt: "2026-09-29T00:00:00Z", updatedAt: "2026-09-29T00:00:00Z" };
    let deleted = false;
    const port: PersonalPriceLibraryPort = {
      copy: async () => { throw new Error("not used"); }, list: async () => [copy], read: async () => copy,
      save: async () => { throw new Error("PRICE_LIBRARY_REVISION_CONFLICT"); },
      delete: async (copyId, revision) => { expect(copyId).toBe(copy.copyId); expect(revision).toBe(3); deleted = true; },
    };
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region, personalPort: port } });
    await wrapper.find('[data-library-tab="personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    await wrapper.find('[data-copy-id="personal-2"]').trigger("click");
    expect(wrapper.find('[aria-label="我的分时时段矩阵"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="我的代理购电价矩阵"]').text()).toContain("0.030100");
    expect(wrapper.find('[aria-label="我的代理购电价矩阵"] thead').text()).not.toContain("用电分类／用户类型／电压／计价");
    expect(wrapper.find('[aria-label="我的代理购电价矩阵"]').text()).toContain("-");
    expect(wrapper.find('.personal-price-editor').text()).toContain("原资料未提供");
    expect(wrapper.find('.personal-price-editor').text()).not.toContain("原值 null");
    await wrapper.find('[data-edit-price="agencyPurchasePriceCnyPerKwh"]').setValue("0.234500");
    expect(wrapper.find('[aria-label="我的代理购电价矩阵"]').text()).toContain("0.234500");
    await wrapper.find('[data-action="save-personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    expect((wrapper.find('[data-edit-price="agencyPurchasePriceCnyPerKwh"]').element as HTMLInputElement).value).toBe("0.234500");
    expect(wrapper.text()).toContain("已在其他窗口更新");
    await wrapper.find('[data-action="delete-personal"]').trigger("click");
    expect(wrapper.text()).toContain("惠州个人电价");
    expect(deleted).toBe(false);
    await wrapper.find('[data-action="confirm-delete-personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    expect(deleted).toBe(true);
  });

  it("shows one classified tariff at a time in a mixed personal copy", async () => {
    const local = catalog();
    const base = structuredClone(local["proxy-tariffs"].records[0]!);
    const alternate = structuredClone(base);
    alternate.release.releaseId = "alternate-personal-tariff";
    alternate.data.voltageLevel = "35千伏";
    alternate.data.agencyPurchasePriceCnyPerKwh = "0.999999";
    const copy: PersonalPriceCopy = { copyId: "mixed-tariff", revision: 1, displayName: "混合分类电价", sourcePackageId: local.packageId,
      regionObjectId: region, priceAreaObjectId: "area", filter: {} as CopyPriceLibraryRequest,
      records: [base, alternate].map((item) => ({ catalogType: "proxy-tariffs" as const, month: "2026-01",
        sourceRelease: item.release, data: item.data })), createdAt: "2026-09-29", updatedAt: "2026-09-29" };
    const port: PersonalPriceLibraryPort = { copy: async () => copy, list: async () => [copy], read: async () => copy,
      save: async () => copy, delete: async () => undefined };
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region, personalPort: port } });
    await wrapper.get('[data-library-tab="personal"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-copy-id="mixed-tariff"]').trigger("click");
    await flushPromises();
    const firstMonth = () => wrapper.findAll('[aria-label="我的代理购电价矩阵"] tbody tr')[0]!;
    expect(firstMonth().findAll("td")).toHaveLength(11);
    expect(firstMonth().text()).not.toContain("0.999999");
    expect(wrapper.get('[aria-label="个人电压等级"]').findAll("option").map((item) => item.text())).not.toContain("全部");
    await wrapper.get('[aria-label="个人电压等级"]').setValue("35千伏");
    expect(firstMonth().findAll("td")).toHaveLength(11);
    expect(firstMonth().text()).toContain("0.999999");
  });

  it("can remove one copied month, save locally, and reopen only the remaining month", async () => {
    const local = catalog();
    const january = local["proxy-tariffs"].records[0]!;
    const february = structuredClone(january);
    february.release.releaseId = "february-release";
    february.data.billingPeriod = "2026-02";
    let copy: PersonalPriceCopy = { copyId: "personal-3", revision: 1, displayName: "两个月的副本", sourcePackageId: local.packageId,
      regionObjectId: region, priceAreaObjectId: "00000000-0000-4000-8000-000000000005", filter: {} as CopyPriceLibraryRequest,
      records: [{ catalogType: "proxy-tariffs", month: "2026-01", sourceRelease: january.release, data: january.data },
        { catalogType: "proxy-tariffs", month: "2026-02", sourceRelease: february.release, data: february.data }],
      createdAt: "2026-09-29T00:00:00Z", updatedAt: "2026-09-29T00:00:00Z" };
    const port: PersonalPriceLibraryPort = { copy: async () => { throw new Error("not used"); }, list: async () => [copy], read: async () => copy,
      save: async (_id, revision, displayName, records) => { copy = { ...copy, revision: revision + 1, displayName, records }; return copy; },
      delete: async () => { throw new Error("not used"); } };
    const props = { catalog: local, catalogStatus: "READY", regionObjectId: region, personalPort: port };
    const wrapper = mount(PriceLibraryPage, { props });
    await wrapper.find('[data-library-tab="personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    await wrapper.find('[data-copy-id="personal-3"]').trigger("click");
    await wrapper.find('[data-remove-record="2026-01"]').trigger("click");
    await wrapper.find('[data-action="save-personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    expect(copy.records.map((row) => row.month)).toEqual(["2026-02"]);
    wrapper.unmount();
    const reopened = mount(PriceLibraryPage, { props });
    await reopened.find('[data-library-tab="personal"]').trigger("click");
    await Promise.resolve(); await reopened.vm.$nextTick();
    await reopened.find('[data-copy-id="personal-3"]').trigger("click");
    expect(reopened.findAll(".personal-price-record")).toHaveLength(1);
    expect(reopened.find(".personal-price-record").text()).toContain("2026-02");
  });

  it("keeps the latest opened personal copy and refuses to discard unsaved edits", async () => {
    const local = catalog();
    const record = { catalogType: "proxy-tariffs" as const, month: "2026-01",
      sourceRelease: structuredClone(local["proxy-tariffs"].records[0]!.release),
      data: structuredClone(local["proxy-tariffs"].records[0]!.data) };
    const first: PersonalPriceCopy = { copyId: "first", revision: 1, displayName: "副本一", sourcePackageId: local.packageId,
      regionObjectId: region, priceAreaObjectId: "area", filter: {} as CopyPriceLibraryRequest,
      records: [record], createdAt: "2026-09-29", updatedAt: "2026-09-29" };
    const second: PersonalPriceCopy = { ...first, copyId: "second", displayName: "副本二" };
    let finishFirst!: (value: PersonalPriceCopy) => void;
    const port: PersonalPriceLibraryPort = { copy: async () => { throw new Error("unused"); }, list: async () => [first, second],
      read: async (id) => id === "first" ? new Promise((resolve) => { finishFirst = resolve; }) : second,
      save: async () => { throw new Error("unused"); }, delete: async () => { throw new Error("unused"); } };
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region, personalPort: port } });
    await wrapper.find('[data-library-tab="personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    await wrapper.find('[data-copy-id="first"]').trigger("click");
    await wrapper.find('[data-copy-id="second"]').trigger("click");
    finishFirst(first);
    await flushPromises();
    expect(wrapper.find('.personal-price-editor h2').text()).toContain("编辑");
    expect((wrapper.find('input[aria-label="电价名称"]').element as HTMLInputElement).value).toBe("副本二");
    await wrapper.find('[data-edit-price="agencyPurchasePriceCnyPerKwh"]').setValue("0.777");
    await wrapper.find('[data-copy-id="first"]').trigger("click");
    expect((wrapper.find('[data-edit-price="agencyPurchasePriceCnyPerKwh"]').element as HTMLInputElement).value).toBe("0.777");
    expect(wrapper.text()).toContain("未保存");
    await wrapper.find('[data-library-tab="platform"]').trigger("click");
    expect(wrapper.find('.personal-price-editor').exists()).toBe(true);
    expect((wrapper.vm as unknown as { canLeave: () => boolean }).canLeave()).toBe(false);
  });

  it("keeps saved personal TOU schedules visible when a price classification changes", async () => {
    const local = catalog();
    const source = local["tou-plans"].records[0]!;
    const makeTou = (category: string, tier: string) => ({ catalogType: "tou-plans" as const, month: "2026-01",
      sourceRelease: { ...structuredClone(source.release), releaseId: `tou-${category}` },
      data: { ...structuredClone(source.data), applicableUserCategories: [category],
        periods: [{ month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 60, tierCode: tier, order: 1 }] } });
    const copy: PersonalPriceCopy = { copyId: "multi-tou", revision: 1, displayName: "双分类分时", sourcePackageId: local.packageId,
      regionObjectId: region, priceAreaObjectId: "area", filter: {} as CopyPriceLibraryRequest,
      records: [makeTou("INDUSTRIAL", "VALLEY"), makeTou("COMMERCIAL", "PEAK")], createdAt: "2026-09-29", updatedAt: "2026-09-29" };
    const port: PersonalPriceLibraryPort = { copy: async () => { throw new Error("unused"); }, list: async () => [copy], read: async () => copy,
      save: async () => { throw new Error("unused"); }, delete: async () => { throw new Error("unused"); } };
    const wrapper = mount(PriceLibraryPage, { props: { ...{countryCode: "CN"}, catalog: local, catalogStatus: "READY", regionObjectId: region, personalPort: port } });
    await wrapper.find('[data-library-tab="personal"]').trigger("click");
    await Promise.resolve(); await wrapper.vm.$nextTick();
    await wrapper.find('[data-copy-id="multi-tou"]').trigger("click");
    expect(wrapper.findAll('[aria-label="我的分时时段矩阵"] table')).toHaveLength(2);
    await wrapper.find('[aria-label="个人用电分类"]').setValue("INDUSTRIAL");
    const tables = wrapper.findAll('[aria-label="我的分时时段矩阵"] table');
    expect(tables).toHaveLength(2);
    expect(tables[0]!.find('tbody tr:first-child td').text()).toBe('谷');
    expect(tables[1]!.find('tbody tr:first-child td').text()).toBe('峰');
  });
});

it('derives defaults from exact current candidates and displays later months after an area change',async()=>{
 const {annualAreaChangeCatalog}=await import('../../application/priceLibraryProjectionFixtures');
 const c=annualAreaChangeCatalog();const p=c['geo-grid'].records.find(r=>r.data.level==='PROVINCE')!;
 const wrapper=mount(PriceLibraryPage,{props:{countryCode:'CN',catalog:c,catalogStatus:'READY',regionObjectId:p.release.objectId,priceRegions:[{id:p.release.objectId,label:'测试省'}],personalPort:{} as PersonalPriceLibraryPort}});
 await wrapper.get('[aria-label="选择城市"]').setValue('city');await wrapper.get('[aria-label="选择区县"]').setValue('county');
 await wrapper.get('[data-year="2026"]').trigger('click');
 const voltages=wrapper.get('[role="group"][aria-label="电压等级"]');
 expect(voltages.text()).toContain('1-10(20)千伏');expect(voltages.text()).not.toContain('1-10千伏');
 const table=wrapper.get('[aria-label="代理购电价矩阵"]');
 expect(table.text()).toContain('0.700000');expect(table.text()).toContain('0.800000');expect(table.text()).toContain('0.900000');
 expect(wrapper.text()).not.toContain('找到多条相同条件');
 expect(wrapper.get('[data-action="copy-personal"]').attributes('disabled')).toBeDefined();
 await wrapper.get('[data-month="2026-08"]').trigger('click');
 expect(wrapper.get('[data-action="copy-personal"]').attributes('disabled')).toBeUndefined();
 await wrapper.get('[data-month="2026-10"]').trigger('click');
 expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).not.toContain('0.900000');
 expect(wrapper.get('[role="group"][aria-label="电压等级"]').findAll('button')).toHaveLength(0);
});
it('does not combine individually real default dimensions into a nonexistent tariff tuple',async()=>{
 const c=catalog();const base=c['proxy-tariffs'].records[0]!;const alternative=structuredClone(base);
 alternative.release.objectId='other-default';alternative.release.releaseId='other-default-release';alternative.data.userCategory='大工业用电';alternative.data.billingMode='两部制';alternative.data.voltageLevel='1-10千伏';alternative.data.agencyPurchasePriceCnyPerKwh='0.999999';c['proxy-tariffs'].records.push(alternative);
 const wrapper=mount(PriceLibraryPage,{props:{countryCode:'CN',catalog:c,catalogStatus:'READY',regionObjectId:region}});
 expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.030100');
 expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).not.toContain('0.999999');
});

it("loads prices from the installed package as soon as the first sync provides business years", async () => {
  const local = catalog();
  local["proxy-tariffs"].records[0]!.data.billingMode = "两部制";
  local["proxy-tariffs"].records[0]!.data.voltageLevel = "1-10千伏";
  const generation = { packageId: local.packageId, formalRevision: local.formalRevision, queryYears: [2026, 2025] };
  const client = new CatalogDistributionClient({
    syncGlobal: async () => generation,
    activeIdentity: async () => null,
    readActive: async () => null,
    readSelection: async (type, _scope, selection) => ({
      kind: "INSTALLED_SELECTION", packageId: local.packageId, formalRevision: local.formalRevision,
      selection, content: local[type],
    }),
  });
  const state = await client.syncGlobalPackage("http://localhost:18302");
  if (state.status !== "READY" || !state.queryYears) throw Error("Package years not available");
  const wrapper = mount(PriceLibraryPage, { props: {
    catalog: null, installedClient: client, geoCatalog: local, queryYears: state.queryYears,
    countryCode: "CN", catalogStatus: "READY", regionObjectId: region,
  } });
  try {
    await flushPromises();
    expect(wrapper.get('[data-year="2026"]').text()).toContain("2026");
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
  } finally {
    wrapper.unmount();
  }
});

describe("a January without prices of the new year", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2031, 0, 1, 9) }); });
  afterEach(() => { vi.useRealTimers(); });
  const empty = (wrapper: ReturnType<typeof mount>) => wrapper.find("[data-year-without-prices]");
  const pressed = (wrapper: ReturnType<typeof mount>) => wrapper.findAll("[data-year]").filter(button => button.attributes("aria-pressed") === "true").map(button => button.text());

  async function chooses(wrapper: ReturnType<typeof mount>) {
    await flushPromises(); await flushPromises();
    expect(pressed(wrapper)).toEqual(["2026"]);
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
    await wrapper.get('[data-year="2031"]').trigger("click");
    await flushPromises(); await flushPromises();
    expect(pressed(wrapper)).toEqual(["2031"]);
    expect(empty(wrapper).text()).toContain("这个地区 2031 年还没有电价。");
    expect(wrapper.find('[aria-label="代理购电价矩阵"]').exists()).toBe(false);
    expect(wrapper.find('[role="group"][aria-label="用电分类"]').exists()).toBe(false);
    expect(empty(wrapper).get("button").text()).toBe("查看 2026 年");
    await empty(wrapper).get("button").trigger("click");
    await flushPromises(); await flushPromises();
    expect(pressed(wrapper)).toEqual(["2026"]);
    expect(empty(wrapper).exists()).toBe(false);
    expect(wrapper.get('[aria-label="代理购电价矩阵"]').text()).toContain("0.030100");
  }

  it("opens the full catalogue on the latest year with prices", async () => {
    const wrapper = mount(PriceLibraryPage, { props: { catalog: catalog(), catalogStatus: "READY", countryCode: "CN", regionObjectId: region } });
    expect(pressed(wrapper)).toEqual(["2026"]);
    try { await chooses(wrapper); } finally { wrapper.unmount(); }
  });

  it.each([[[2026, 2025]], [[2031, 2026, 2025]]])("opens the installed package on it too, with the years %j", async queryYears => {
    const local = catalog();
    const client = markRaw(new CatalogDistributionClient({
      syncGlobal: async () => ({ packageId: local.packageId, formalRevision: local.formalRevision, queryYears }), activeIdentity: async () => null, readActive: async () => null,
      readSelection: async (type, _scope, selection) => ({ kind: "INSTALLED_SELECTION", packageId: local.packageId, formalRevision: local.formalRevision, selection, content: local[type] }),
    }));
    await client.syncGlobalPackage("http://localhost:18302");
    const wrapper = mount(PriceLibraryPage, { props: { catalog: null, installedClient: client, geoCatalog: markRaw(local), queryYears, countryCode: "CN", catalogStatus: "READY", regionObjectId: region } });
    try { await chooses(wrapper); } finally { wrapper.unmount(); }
  });
});

describe("installed prices of a whole year", () => {
  async function installed(fail = () => false) {
    const local = catalog();
    local["proxy-tariffs"].records[0]!.data.billingMode = "两部制";
    local["proxy-tariffs"].records[0]!.data.voltageLevel = "1-10千伏";
    const generation = { packageId: local.packageId, formalRevision: local.formalRevision, queryYears: [2026, 2025] };
    const read = vi.fn();
    const client = markRaw(new CatalogDistributionClient({
      syncGlobal: async () => ({ ...generation }), activeIdentity: async () => null, readActive: async () => null,
      readSelection: async (type, _scope, selection) => {
        read(type);
        if (fail()) throw Error("READ_FAILED");
        return { kind: "INSTALLED_SELECTION", packageId: local.packageId, formalRevision: local.formalRevision, selection, content: local[type] };
      },
    }));
    await client.syncGlobalPackage("http://localhost:18302");
    const props = { catalog: null, installedClient: client, geoCatalog: markRaw(local), queryYears: [2026, 2025],
      countryCode: "CN", catalogStatus: "READY", regionObjectId: region };
    return { client, read, props };
  }
  const table = (wrapper: ReturnType<typeof mount>) => wrapper.find('[aria-label="代理购电价矩阵"]');
  const ahead = () => new Promise(done => setTimeout(done, 120));

  it("shows a place in the same step once the year has been read", async () => {
    const { read, props } = await installed();
    const wrapper = mount(PriceLibraryPage, { props: { ...props, regionObjectId: "" } });
    await flushPromises();
    expect(read).not.toHaveBeenCalled();
    await wrapper.setProps({ regionObjectId: region });
    await flushPromises(); await ahead();
    const asked = read.mock.calls.length;
    await wrapper.setProps({ regionObjectId: "another-place" });
    await wrapper.setProps({ regionObjectId: region });
    await nextTick();
    expect(table(wrapper).text()).toContain("0.030100");
    expect(wrapper.text()).not.toContain("正在读取电价");
    expect(read).toHaveBeenCalledTimes(asked);
    wrapper.unmount();
  });

  it("reads again after an update or a new sign-in, even when the package is the same", async () => {
    const { client, read, props } = await installed();
    const first = mount(PriceLibraryPage, { props });
    await flushPromises(); await ahead();
    first.unmount();
    const asked = read.mock.calls.length;
    await client.syncGlobalPackage("http://localhost:18302");
    const second = mount(PriceLibraryPage, { props });
    await flushPromises();
    expect(read.mock.calls.length).toBeGreaterThan(asked);
    expect(table(second).text()).toContain("0.030100");
    second.unmount();
  });

  it("keeps the prices on screen when reading ahead fails", async () => {
    let failing = false;
    const { props } = await installed(() => failing);
    const wrapper = mount(PriceLibraryPage, { props });
    await flushPromises(); failing = true; await ahead();
    expect(table(wrapper).text()).toContain("0.030100");
    expect(wrapper.text()).not.toContain("电价读取失败");
    wrapper.unmount();
  });
});
