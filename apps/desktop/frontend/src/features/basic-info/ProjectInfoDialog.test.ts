import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import formalFixture from "../../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import ProjectInfoDialog from "./ProjectInfoDialog.vue";
import type { VerifiedLocalCatalog } from "../../application/catalogTypes";
import type { SelectedCatalogValue } from "../../application/workingDraft";
import type { PersonalPriceCopy } from "../../application/personalPriceLibrary";

const catalog = {
  packageId: "a".repeat(64), formalRevision: 1,
  ...Object.fromEntries(Object.entries(formalFixture.catalogs).map(([catalogType, content]) =>
    [catalogType, { contractVersion: "1.0.0", formalRevision: 1, catalogType, ...content }])),
} as unknown as VerifiedLocalCatalog;

for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) for (const r of catalog[type].records)
  Object.assign(r.release, {businessMonth: type === "proxy-tariffs" ? "2026-01" : "2020-01", businessEndMonth: type === "proxy-tariffs" ? "2026-02" : null});

function selected(type: "geo-grid" | "tou-plans" | "proxy-tariffs"): SelectedCatalogValue {
  const record = catalog[type].records[0]!;
  return { source: "PLATFORM", packageId: catalog.packageId, objectId: record.release.objectId,
    releaseId: record.release.releaseId, schemaVersion: record.release.schemaVersion,
    categoryCode: record.release.categoryCode, scopeType: "GLOBAL", validFrom: record.release.validFrom,
    validTo: record.release.validTo, sourceRefs: record.release.sourceRefs, contentHash: "b".repeat(64),
    data: structuredClone(record.data) };
}

describe("approved project information dialog", () => {
  it("offers separate exact-month personal TOU and tariff choices without a project or online catalog", async () => {
    const copy: PersonalPriceCopy = {
      copyId: "copy-1", revision: 2, displayName: "我的吉林电价", sourcePackageId: "a".repeat(64),
      regionObjectId: "region-1", priceAreaObjectId: "area-1", filter: {} as PersonalPriceCopy["filter"],
      createdAt: "2026-09-29", updatedAt: "2026-09-29",
      records: [
        { catalogType: "tou-plans", month: "2026-01", sourceRelease: { releaseId: "tou-1" }, data: { periods: [] } },
        { catalogType: "proxy-tariffs", month: "2026-01", sourceRelease: { releaseId: "tariff-1" }, data: { billingPeriod: "2026-01", voltageLevel: "10kV" } },
        { catalogType: "proxy-tariffs", month: "2026-02", sourceRelease: { releaseId: "tariff-2" }, data: { billingPeriod: "2026-02" } },
      ],
    };
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog: null, catalogStatus: "OFFLINE", draftBusy: false,
      draftMessage: "", selections: { geoSelection: null, touSelection: null, tariffSelection: null }, personalCopies: [copy],
    } });
    await wrapper.find('input[type="month"]').setValue("2026-01");
    expect(wrapper.findAll('[data-personal-tou] option')).toHaveLength(2);
    expect(wrapper.findAll('[data-personal-tariff] option')).toHaveLength(2);
    expect(wrapper.find('[data-personal-tariff] option[value="copy-1:1"]').text()).toContain("名称待读取");
    expect(wrapper.find('[data-personal-tariff] option[value="copy-1:1"]').text()).not.toContain("area-1");
    await wrapper.find('[data-personal-tou]').setValue("copy-1:0");
    await wrapper.find('[data-action="select-personal-tou"]').trigger("click");
    await wrapper.find('[data-personal-tariff]').setValue("copy-1:1");
    await wrapper.find('[data-action="select-personal-tariff"]').trigger("click");
    expect(wrapper.emitted("select-personal")).toEqual([
      [{ kind: "tou", copyId: "copy-1", releaseId: "tou-1", month: "2026-01" }],
      [{ kind: "tariff", copyId: "copy-1", releaseId: "tariff-1", month: "2026-01" }],
    ]);
    await wrapper.find('input[type="month"]').setValue("2026-02");
    expect(wrapper.findAll('[data-personal-tou] option')).toHaveLength(1);
    expect(wrapper.findAll('[data-personal-tariff] option')).toHaveLength(2);
  });

  it("does not offer another price area's personal record for an already selected GEO", async () => {
    const geo = selected("geo-grid");
    const area = String(geo.data.priceAreaObjectId);
    const copy: PersonalPriceCopy = { copyId: "copy-wrong", revision: 1, displayName: "外区个人价",
      sourcePackageId: "a".repeat(64), regionObjectId: "other-region", priceAreaObjectId: "other-area",
      filter: {} as PersonalPriceCopy["filter"], createdAt: "2026-09-29", updatedAt: "2026-09-29",
      records: [{ catalogType: "proxy-tariffs", month: "2026-01", sourceRelease: { releaseId: "other" }, data: {} }] };
    const wrapper = mount(ProjectInfoDialog, { props: { open: true, projectName: "", catalog, catalogStatus: "OFFLINE",
      draftBusy: false, draftMessage: "", selections: { geoSelection: geo, touSelection: null, tariffSelection: null },
      personalCopies: [copy] } });
    await wrapper.find('input[type="month"]').setValue("2026-01");
    expect(wrapper.findAll('[data-personal-tariff] option')).toHaveLength(1);
    await wrapper.setProps({ personalCopies: [{ ...copy, priceAreaObjectId: area }] });
    expect(wrapper.findAll('[data-personal-tariff] option')).toHaveLength(2);
  });
  it("keeps the accepted title, region and tariff field order, and combined button without a project", async () => {
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog, catalogStatus: "READY", draftBusy: false,
      draftMessage: "未放入项目的草稿", selections: { geoSelection: null, touSelection: null, tariffSelection: null },
    } });
    expect(wrapper.find('[role="dialog"]').attributes("aria-label")).toBe("修改/编辑信息");
    expect(wrapper.findAll("label").map((label) => label.text().split("请选择")[0]!.split("暂不选择")[0]).slice(0, 4))
      .toEqual(["项目名称", "国家/地区中国", "省", "市（可选）"]);
    expect(wrapper.find('[data-action="save-project-info"]').text()).toBe("保存资料");
    expect(wrapper.text()).toContain("全年模拟暂不可用");
    expect(wrapper.find('[data-action="save-project-info"]').attributes("disabled")).toBeUndefined();
    await wrapper.find('input[aria-label="项目名称"]').setValue("惠州园区");
    await wrapper.find("form").trigger("submit");
    expect(wrapper.emitted("save")).toHaveLength(1);
    expect(wrapper.emitted("update:projectName")?.[0]).toEqual(["惠州园区"]);
  });

  it("shows a field-near unresolved status rather than choosing a fake region or tariff", async () => {
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: null, touSelection: null, tariffSelection: null },
    } });
    await wrapper.find('[data-action="confirm-geo"]').trigger("click");
    expect(wrapper.find('#geo-selection-error').text()).toContain("请选择省");
    expect(wrapper.emitted("select-geo")).toBeUndefined();
    expect(wrapper.find('[data-action="save-project-info"]').attributes("disabled")).toBeUndefined();
  });

  it("closes on Escape and does not call a simulation endpoint", async () => {
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog: null, catalogStatus: "OFFLINE", draftBusy: false,
      draftMessage: "离线仍可保存", selections: { geoSelection: null, touSelection: null, tariffSelection: null },
    } });
    await wrapper.find('[role="dialog"]').trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toHaveLength(1);
    expect(wrapper.find('[data-action="confirm-geo"]').attributes("disabled")).toBeDefined();
    expect(wrapper.find('[data-action="save-project-info"]').attributes("disabled")).toBeUndefined();
  });

  it("does not reuse the previous price area after the region changes or before GEO selection is accepted", async () => {
    const local = structuredClone(catalog);
    const binding = local["geo-grid"].records[0]!;
    local["geo-grid"].records.push({ release: { ...binding.release, categoryCode: "ADMIN_REGION",
      objectId: binding.data.regionObjectId, releaseId: "00000000-0000-4000-8000-000000000034" },
    data: { displayName: "测试省", level: "PROVINCE", active: true, parentRegionReleaseId: null } });
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog: local, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: selected("geo-grid"), touSelection: selected("tou-plans"), tariffSelection: null },
    } });
    expect(wrapper.find('[data-action="select-tou"]').attributes("disabled")).toBeUndefined();
    await wrapper.find('select[data-admin-province]').setValue("");
    expect(wrapper.find('[data-action="select-tou"]').attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain("请确认当前地区");
    await wrapper.find('select[data-admin-province]').setValue(binding.data.regionObjectId);
    await wrapper.find('input[type="month"]').setValue("2026-01");
    await wrapper.find('[data-action="confirm-geo"]').trigger("click");
    expect(wrapper.emitted("select-geo")).toHaveLength(1);
    expect(wrapper.find('[data-action="select-tou"]').attributes("disabled")).toBeDefined();
    await wrapper.setProps({ selections: { geoSelection: selected("geo-grid"), touSelection: selected("tou-plans"), tariffSelection: null } });
    expect(wrapper.find('[data-action="select-tou"]').attributes("disabled")).toBeUndefined();
  });

  it("marks old-month choices as requiring reconfirmation and shows exact tariff values without raw source locators", async () => {
    const tariff = selected("proxy-tariffs");
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: selected("geo-grid"), touSelection: selected("tou-plans"), tariffSelection: tariff },
    } });
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain("0.100000");
    expect(wrapper.text()).toContain("0.030100");
    expect(wrapper.text()).toContain("未提供");
    expect(wrapper.text()).toContain("原资料留空");
    expect(wrapper.text()).not.toContain("test/tariff-v22");
    await wrapper.find('input[type="month"]').setValue("2026-02");
    expect(wrapper.text()).toContain("2026-01");
    expect(wrapper.text()).toContain("重新确认");
    expect(wrapper.find('.tou-schedule-panel .tou-period-table').exists()).toBe(false);
    expect(wrapper.find('[data-action="select-tou"]').attributes("disabled")).toBeDefined();
  });

  it("does not infer the TOU confirmation month from a different tariff billing month on reopen", async () => {
    const tariff = selected("proxy-tariffs");
    tariff.data.billingPeriod = "2026-02";
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: selected("geo-grid"), touSelection: selected("tou-plans"), tariffSelection: tariff },
    } });
    await wrapper.vm.$nextTick();
    expect((wrapper.find('input[type="month"]').element as HTMLInputElement).value).toBe("2026-02");
    expect(wrapper.find('.tou-schedule-panel .tou-period-table').exists()).toBe(false);
    expect(wrapper.find('.tou-schedule-panel').text()).toContain("请重新确认分时时段");
  });

  it("keeps saved TOU snapshot times visible after reopen without claiming current-month confirmation", async () => {
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: selected("geo-grid"), touSelection: selected("tou-plans"), tariffSelection: selected("proxy-tariffs") },
    } });
    await wrapper.vm.$nextTick();
    expect(wrapper.find('input[type="month"]').element).toBeTruthy();
    expect(wrapper.find('.tou-schedule-panel .tou-period-table').exists()).toBe(true);
    expect(wrapper.find('.tou-schedule-panel').text()).toContain("00:00");
    expect(wrapper.find('.tou-schedule-panel').text()).toContain("此前保存的时段");
    expect(wrapper.find('.tou-schedule-panel').text()).toContain("请重新确认分时时段");
  });

  it("selects city TOU after tariff dimensions are filled without confusing tariff and TOU user types", async () => {
    const local = structuredClone(catalog);
    const binding = local["geo-grid"].records[0]!;
    const provinceId = "00000000-0000-4000-8000-000000000041";
    const provinceReleaseId = "00000000-0000-4000-8000-000000000042";
    local["geo-grid"].records.push({ release: { ...binding.release, categoryCode: "ADMIN_REGION",
      objectId: provinceId, releaseId: provinceReleaseId },
    data: { displayName: "广东省", level: "PROVINCE", active: true, parentRegionReleaseId: null } });
    local["geo-grid"].records.push({ release: { ...binding.release, categoryCode: "ADMIN_REGION",
      objectId: binding.data.regionObjectId, releaseId: "00000000-0000-4000-8000-000000000043" },
    data: { displayName: "惠州市", level: "CITY", active: true, parentRegionReleaseId: provinceReleaseId } });
    const tou = local["tou-plans"].records[0]!;
    tou.release.sourceRefs = [{ sourceTypeCode: "PUBLISHED_RULE", locator: "test/tou-rule" }];
    tou.data.applicableCities = ["ALL"];
    tou.data.applicableUserTypes = ["单一制", "两部制"];
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog: local, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: selected("geo-grid"), touSelection: null, tariffSelection: selected("proxy-tariffs") },
    } });
    await wrapper.vm.$nextTick();
    await wrapper.find('select[data-tariff-user-type]').setValue("常规代理购电");
    await wrapper.find('[data-action="select-tou"]').trigger("click");
    expect(wrapper.emitted("select-tou")?.[0]?.[0]).toMatchObject({ status: "RESOLVED" });
  });

  it("keeps overlapping V3/V4 monthly TOU ambiguous regardless of enterprise dimensions", async () => {
    const local = structuredClone(catalog);
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "2.0.0";
    local["tou-plans"].v4Boundaries = [];
    const binding = local["geo-grid"].records[0]!;
    local["geo-grid"].records.push({ release: { ...binding.release, categoryCode: "ADMIN_REGION",
      objectId: binding.data.regionObjectId, releaseId: "00000000-0000-4000-8000-000000000043" },
    data: { displayName: "测试省", level: "PROVINCE", active: true, parentRegionReleaseId: null } });
    const defaultTou = local["tou-plans"].records[0]!;
    const exactReleaseId = "00000000-0000-4000-8000-000000000049";
    local["tou-plans"].records.push({ release: { ...defaultTou.release, schemaVersion: "4.0.0",
      objectId: "00000000-0000-4000-8000-000000000048", releaseId: exactReleaseId, touPublishOrder: 8 },
    data: { ...defaultTou.data, userCategory: "工商业用电", userType: "常规代理购电",
      billingMode: "单一制", voltageLevel: "10千伏" } });
    const wrapper = mount(ProjectInfoDialog, { props: {
      open: true, projectName: "", catalog: local, catalogStatus: "READY", draftBusy: false,
      draftMessage: "", selections: { geoSelection: selected("geo-grid"), touSelection: null,
        tariffSelection: selected("proxy-tariffs") },
    } });
    await wrapper.vm.$nextTick();
    await wrapper.find('[data-action="select-tou"]').trigger("click");
    expect(wrapper.emitted("select-tou")).toBeUndefined();
    expect(wrapper.text()).toContain("多条");
    await wrapper.find('select[data-tariff-billing-mode]').setValue("");
    await wrapper.find('[data-action="select-tou"]').trigger("click");
    expect(wrapper.emitted("select-tou")).toBeUndefined();

  });

  it("selects sole monthly V4 TOU without enterprise dimensions or proxy tariff", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T00:00:00Z"));
    try {
      const local = structuredClone(catalog);
      for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "2.0.0";
      local["tou-plans"].v4Boundaries = [];
      local["proxy-tariffs"].records = [];
      const binding = local["geo-grid"].records[0]!;
      local["geo-grid"].records.push({ release: { ...binding.release, categoryCode: "ADMIN_REGION",
        objectId: String(binding.data.regionObjectId), releaseId: "00000000-0000-4000-8000-000000000053" },
      data: { displayName: "测试省", level: "PROVINCE", active: true, parentRegionReleaseId: null } });
      const base = local["tou-plans"].records[0]!;
      const exactReleaseId = "00000000-0000-4000-8000-000000000052";
      local["tou-plans"].records.push({ release: { ...base.release, objectId: "00000000-0000-4000-8000-000000000051",
        releaseId: exactReleaseId, schemaVersion: "4.0.0", validFrom: "2025-12-31T16:00:00Z", touPublishOrder: 8 },
      data: { priceAreaObjectId: String(selected("geo-grid").data.priceAreaObjectId),
        userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "10千伏",
        periods: [{ month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 1440, tierCode: "PEAK", order: 1 }] } });
      local["tou-plans"].records = local["tou-plans"].records.filter(r => r.release.releaseId === exactReleaseId);
      const wrapper = mount(ProjectInfoDialog, { props: { open: true, projectName: "", catalog: local,
        catalogStatus: "READY", draftBusy: false, draftMessage: "",
        selections: { geoSelection: selected("geo-grid"), touSelection: null, tariffSelection: null } } });
      await wrapper.vm.$nextTick();
      expect(wrapper.find('select[data-tariff-voltage]').text()).not.toContain("10千伏");
      await wrapper.find('[data-action="select-tou"]').trigger("click");
      expect(wrapper.emitted("select-tou")?.[0]?.[0]).toMatchObject({ status: "RESOLVED", value: { releaseId: exactReleaseId } });
      wrapper.unmount();
    } finally { vi.useRealTimers(); }
  });

  it("clears tariff dimensions when a different project opens without a tariff selection", async () => {
    const local = structuredClone(catalog);
    const binding = local["geo-grid"].records[0]!;
    local["geo-grid"].records.push({ release: { ...binding.release, categoryCode: "ADMIN_REGION",
      objectId: String(binding.data.regionObjectId), releaseId: "00000000-0000-4000-8000-000000000053" },
    data: { displayName: "测试省", level: "PROVINCE", active: true, parentRegionReleaseId: null } });
    const wrapper = mount(ProjectInfoDialog, { props: { open: true, projectName: "A", catalog: local,
      catalogStatus: "READY", draftBusy: false, draftMessage: "",
      selections: { geoSelection: selected("geo-grid"), touSelection: null, tariffSelection: selected("proxy-tariffs") } } });
    await wrapper.vm.$nextTick();
    await wrapper.find('select[data-tariff-voltage]').setValue("10千伏");
    expect((wrapper.find('select[data-tariff-voltage]').element as HTMLSelectElement).value).toBe("10千伏");
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true, projectName: "B",
      selections: { geoSelection: selected("geo-grid"), touSelection: null, tariffSelection: null } });
    expect((wrapper.find('select[data-tariff-voltage]').element as HTMLSelectElement).value).toBe("");
    expect((wrapper.find('select[data-tariff-user-category]').element as HTMLSelectElement).value).toBe("");
    expect((wrapper.find('select[data-tariff-user-type]').element as HTMLSelectElement).value).toBe("");
    expect((wrapper.find('select[data-tariff-billing-mode]').element as HTMLSelectElement).value).toBe("");
    wrapper.unmount();
  });
});

import {residentialCatalog,residentialRecord} from '../../application/residentialTestFixtures';
it('requires explicit residential scheme and voltage and resets a pending scheme on a month switch',async()=>{
 const c=residentialCatalog(),r=residentialRecord();
 c['geo-grid'].contractVersion='1.0.0';
 c['geo-grid'].records=[{release:{...r.release,categoryCode:'ADMIN_REGION',objectId:'province'},data:{level:'PROVINCE',displayName:'测试省',active:true}},{release:{...r.release,categoryCode:'PRICE_AREA',objectId:r.data.priceAreaObjectId},data:{displayName:'真实价区测试'}}];
 const geo={...selected('geo-grid'),categoryCode:'REGION_PRICE_AREA_BINDING',data:{regionObjectId:'province',priceAreaObjectId:r.data.priceAreaObjectId}};
 const w=mount(ProjectInfoDialog,{props:{open:true,projectName:'',catalog:c,catalogStatus:'READY',draftBusy:false,draftMessage:'',selections:{countryCode:'CN',geoSelection:geo,touSelection:null,tariffSelection:null,retailSelection:null}}});
 await w.vm.$nextTick();
 await w.get('[data-tariff-user-category]').setValue('居民生活用电');
 expect((w.get('[data-residential-scheme]').element as HTMLSelectElement).value).toBe('');
 await w.get('[data-residential-scheme]').setValue(r.data.schemeCode);await w.get('[data-residential-voltage]').setValue('1');await w.get('[data-action="select-residential"]').trigger('click');expect(w.emitted('select-retail')).toBeUndefined();expect(w.text()).toContain('0 ≤ 电压 < 1');
 await w.get('[data-residential-voltage]').setValue('0.220');await w.get('[data-action="select-residential"]').trigger('click');expect(w.emitted('select-retail')).toHaveLength(1);
 await w.get('input[type="month"]').setValue('2025-05');expect((w.get('[data-residential-scheme]').element as HTMLSelectElement).value).toBe('');expect(w.get('[data-action="select-residential"]').attributes('disabled')).toBeDefined();
});

import {resolveResidentialTariff} from '../../application/residentialTariff';
function residentDialog(country='CN', saved=false) {
 const c=residentialCatalog(country),r=c['retail-tou-tariffs']!.records[0]!;
 c['geo-grid'].contractVersion='1.0.0';
 c['geo-grid'].records=[{release:{...r.release,categoryCode:'ADMIN_REGION',objectId:'province'},data:{level:'PROVINCE',displayName:'测试省',active:true}},{release:{...r.release,categoryCode:'PRICE_AREA',objectId:r.data.priceAreaObjectId},data:{displayName:'测试价区'}}];
 const resolution=resolveResidentialTariff({countryCode:country,priceAreaObjectId:r.data.priceAreaObjectId,month:r.data.effectiveFromMonth,schemeCode:r.data.schemeCode,voltageKv:'0.2200'},c);
 if(resolution.status!=='RESOLVED')throw new Error('fixture must resolve');
 const retail={...resolution.value,source:'PLATFORM' as const,contentHash:'b'.repeat(64)};
 const selections={countryCode:country,geoSelection:{...selected('geo-grid'),data:{regionObjectId:'province',priceAreaObjectId:r.data.priceAreaObjectId}},touSelection:null,tariffSelection:null,retailSelection:saved?retail:null,
 ...(saved?{residentialOverrides:{selectionReleaseId:retail.releaseId,fields:[{path:'seasons/0/tiers/0/allDayPrice',value:{status:'KNOWN' as const,value:'0.0000'},reason:'项目精确覆盖'}]}}:{})};
 const w=mount(ProjectInfoDialog,{props:{open:true,projectName:'原项目',catalog:c,catalogStatus:'READY',draftBusy:false,draftMessage:'',availableCountries:[{code:'CN',label:'中国'},{code:'VN',label:'越南'}],selections}});
 return {w,c,r,selections};
}
it.each(['CN','VN'])('offers residential through the single existing classification in %s',async(country)=>{
 const {w}=residentDialog(country);await w.vm.$nextTick();
 expect(w.find('[data-residential-scheme]').exists()).toBe(false);
 const categories=w.get('[data-tariff-user-category]');expect(categories.text()).toContain('居民');
 await categories.setValue('居民生活用电');
 expect(w.findAll('[data-tariff-user-category]')).toHaveLength(1);
 expect(w.find('[data-residential-scheme]').exists()).toBe(true);
 expect(w.find('[data-action="select-tariff"]').exists()).toBe(false);
 expect(w.find('[data-project-retail-band]').exists()).toBe(false);
 expect(w.find('[data-action="select-tou"]').exists()).toBe(false);
 expect(w.emitted('select-retail')).toBeUndefined();
});
it.each(['CN','VN'])('reopens saved %s residential classification and exact overrides without adopting new catalog values',async(country)=>{
 const {w,c,r,selections}=residentDialog(country,true);await w.vm.$nextTick();const before=JSON.stringify(selections);
 expect((w.get('[data-tariff-user-category]').element as HTMLSelectElement).value).toBe('居民生活用电');
 expect((w.get('input[type="month"]').element as HTMLInputElement).value).toBe(r.data.effectiveFromMonth);
 expect((w.get('[data-residential-scheme]').element as HTMLSelectElement).value).toBe(r.data.schemeCode);
 expect((w.get('[data-residential-voltage]').element as HTMLInputElement).value).toBe('0.2200');
 expect(w.text()).toContain('0.0000');
 await w.setProps({catalog:{...c,packageId:'c'.repeat(64),'retail-tou-tariffs':{...c['retail-tou-tariffs']!,records:[]}}});
 await w.get('input[aria-label="项目名称"]').setValue('只改名称');await w.get('form').trigger('submit');
 expect(w.text()).toContain('0.0000');expect(JSON.stringify(selections)).toBe(before);
 expect(w.emitted('select-retail')).toBeUndefined();expect(w.emitted('edit-residential-overrides')).toBeUndefined();expect(w.emitted('save')).toHaveLength(1);
 await w.setProps({open:false});await w.setProps({open:true});
 expect((w.get('[data-tariff-user-category]').element as HTMLSelectElement).value).toBe('居民生活用电');
 expect((w.get('[data-residential-voltage]').element as HTMLInputElement).value).toBe('0.2200');
});
it.each(['category','month','province','country'])('clears pending resident inputs on %s change without mutating a saved snapshot',async(change)=>{
 const {w,selections}=residentDialog('CN',true);await w.vm.$nextTick();const before=JSON.stringify(selections);
 await w.get('[data-residential-voltage]').setValue('0.230');
 if(change==='category') {await w.get('[data-tariff-user-category]').setValue('工商业用电');expect(w.find('[data-action="select-tariff"]').exists()).toBe(true);await w.get('[data-tariff-user-category]').setValue('居民生活用电');}
 if(change==='month')await w.get('input[type="month"]').setValue('2025-05');
 if(change==='province')await w.get('[data-admin-province]').setValue('');
 if(change==='country'){await w.get('[data-project-country]').setValue('VN');await w.get('[data-tariff-user-category]').setValue('居民生活用电');}
 expect((w.get('[data-residential-scheme]').element as HTMLSelectElement).value).toBe('');
 expect((w.get('[data-residential-voltage]').element as HTMLInputElement).value).toBe('');
 expect(JSON.stringify(selections)).toBe(before);expect(w.emitted('select-retail')).toBeUndefined();
});

import {ProjectWorkflow} from '../../application/projectWorkflow';
import {UnassignedDraftWorkflow} from '../../application/unassignedDraftWorkflow';
import {asDraftContentV4,type DraftContent} from '../../application/workingDraft';
it('does not report the retained VN residential snapshot as an adopted production tariff',async()=>{
 const {w,selections}=residentDialog('VN',true);await w.vm.$nextTick();const before=JSON.stringify(selections);
 await w.get('[data-tariff-user-category]').setValue('生产用电');
 expect(w.text()).toContain('零售分时电价：尚未选择');expect(JSON.stringify(selections)).toBe(before);
});
it.each(['project','scratch'])('reopens explicit industrial and residential adoption in %s without competing snapshots',async(kind)=>{
 const {w,c,r,selections}=residentDialog('CN',true);w.unmount();
 let saved:DraftContent={schemaVersion:4,projectName:'原项目',objectiveText:'',...structuredClone(selections)};
 const projectPort={open:async()=>({projectId:'p',revision:1,savedAt:'test',content:structuredClone(saved)}),save:async(_id:string,_rev:number|null,content:DraftContent)=>({projectId:'p',revision:2,savedAt:'test',content:saved=structuredClone(content)})};
 const scratchPort={openActive:async()=>({scratchId:'s',revision:1,savedAt:'test',content:structuredClone(saved)}),save:async(_rev:number|null,content:DraftContent)=>({scratchId:'s',revision:2,savedAt:'test',content:saved=structuredClone(content)})};
 const workflow=kind==='project'?new ProjectWorkflow(projectPort,async()=> 'b'.repeat(64)):new UnassignedDraftWorkflow(scratchPort,async()=> 'b'.repeat(64));
 if(workflow instanceof ProjectWorkflow)await workflow.openDraft('p');else await workflow.load();
 const context={countryCode:'CN',month:r.data.effectiveFromMonth,sourcePriceAreaObjectId:r.data.priceAreaObjectId,targetPriceAreaObjectId:r.data.priceAreaObjectId};
 await workflow.selectTariff({status:'RESOLVED',value:{...selected('proxy-tariffs'),data:{priceAreaObjectId:r.data.priceAreaObjectId,billingPeriod:r.data.effectiveFromMonth,userCategory:'工商业用电',agencyPurchasePriceCnyPerKwh:'0.123400'},selectionContext:context}});
 expect(asDraftContentV4(workflow.content).retailSelection).toBeNull();expect(asDraftContentV4(workflow.content).residentialOverrides).toBeUndefined();
 if(workflow instanceof ProjectWorkflow)await workflow.saveDraft();else await workflow.save();
 const reopened=mount(ProjectInfoDialog,{props:{open:true,projectName:'原项目',catalog:c,catalogStatus:'READY',draftBusy:false,draftMessage:'',selections:asDraftContentV4(saved)}});await reopened.vm.$nextTick();
 expect((reopened.get('[data-tariff-user-category]').element as HTMLSelectElement).value).toBe('工商业用电');expect(reopened.text()).toContain('0.123400');reopened.unmount();
 await workflow.selectRetail(resolveResidentialTariff({countryCode:'CN',priceAreaObjectId:r.data.priceAreaObjectId,month:r.data.effectiveFromMonth,schemeCode:r.data.schemeCode,voltageKv:'0.2200'},c));
 expect(asDraftContentV4(workflow.content).tariffSelection).toBeNull();
 if(workflow instanceof ProjectWorkflow)await workflow.saveDraft();else await workflow.save();
 const resident=mount(ProjectInfoDialog,{props:{open:true,projectName:'原项目',catalog:c,catalogStatus:'READY',draftBusy:false,draftMessage:'',selections:asDraftContentV4(saved)}});await resident.vm.$nextTick();
 expect((resident.get('[data-tariff-user-category]').element as HTMLSelectElement).value).toBe('居民生活用电');expect((resident.get('[data-residential-voltage]').element as HTMLInputElement).value).toBe('0.2200');resident.unmount();
 // Personal industrial adoption has the same explicit replacement semantics.
 const record={catalogType:'proxy-tariffs' as const,month:r.data.effectiveFromMonth,sourceRelease:{...selected('proxy-tariffs'),releaseId:'personal-industrial'},data:{userCategory:'工商业用电',agencyPurchasePriceCnyPerKwh:'0.0000'}};
 await workflow.selectPersonalTariff({copyId:'copy',revision:1,displayName:'我的工业价',sourcePackageId:c.packageId,regionObjectId:'province',priceAreaObjectId:r.data.priceAreaObjectId,filter:{sourcePackageId:c.packageId,regionObjectId:'province',priceAreaObjectId:r.data.priceAreaObjectId,year:2023,month:r.data.effectiveFromMonth,displayName:'我的工业价',filter:{},selected:[{catalogType:'proxy-tariffs',releaseId:record.sourceRelease.releaseId,month:record.month}]},createdAt:'test',updatedAt:'test',records:[record]},record);
 expect(asDraftContentV4(workflow.content).retailSelection).toBeNull();expect(asDraftContentV4(workflow.content).tariffSelection?.data.agencyPurchasePriceCnyPerKwh).toBe('0.0000');
});
it('does not borrow industrial data when the residential catalog is empty',async()=>{
 const {w,c}=residentDialog('CN');await w.vm.$nextTick();
 await w.setProps({catalog:{...c,'retail-tou-tariffs':{...c['retail-tou-tariffs']!,records:[]},'proxy-tariffs':catalog['proxy-tariffs']}});
 await w.get('[data-tariff-user-category]').setValue('居民生活用电');
 expect(w.text()).toContain('所选地区和月份暂无居民电价');
 expect(w.get('[data-action="select-residential"]').attributes('disabled')).toBeDefined();
 expect(w.find('[data-action="select-tariff"]').exists()).toBe(false);expect(w.emitted('select-tariff')).toBeUndefined();
});
it('keeps multiple residential schemes explicit and clears pending choices on a catalog refresh',async()=>{
 const {w,c,r}=residentDialog('CN',true);await w.vm.$nextTick();
 const second=structuredClone(r);second.data.schemeCode='SECOND';second.data.displayName='另一居民方案';
 await w.setProps({catalog:{...c,packageId:'c'.repeat(64),'retail-tou-tariffs':{...c['retail-tou-tariffs']!,records:[r,second]}}});
 expect(w.findAll('[data-residential-scheme] option')).toHaveLength(3);expect((w.get('[data-residential-scheme]').element as HTMLSelectElement).value).toBe('');
 expect(w.emitted('select-retail')).toBeUndefined();expect(w.text()).toContain('0.0000');
});
it('returns to VN production v1 and adopts its exact monthly rates through the original action',async()=>{
 const {w,c,r}=residentDialog('VN',true);await w.vm.$nextTick();
 const production={release:{...r.release,schemaVersion:'1.0.0',releaseId:'vn-production'},data:{countryCode:'VN',priceAreaObjectId:r.data.priceAreaObjectId,billingPeriod:r.data.effectiveFromMonth,usePurpose:'PRODUCTION',voltageBand:'BELOW_6KV',voltageBandLabel:'6kV以下',energyUnit:'VND/kWh',rates:[{tierCode:'FLAT',energyPrice:'1809.0000'}]}};
 await w.setProps({catalog:{...c,'retail-tou-tariffs':{...c['retail-tou-tariffs']!,records:[r,production]}}});
 await w.get('[data-tariff-user-category]').setValue('生产用电');await w.get('[data-project-retail-band]').setValue('BELOW_6KV');
 await w.get('[data-action="select-retail"]').trigger('click');
 expect(w.emitted('select-retail')?.[0]?.[0]).toMatchObject({status:'RESOLVED',value:{schemaVersion:'1.0.0',data:{rates:[{tierCode:'FLAT',energyPrice:'1809.0000'}]}}});
});

it('county selection unlocks authoritative tariff dimensions and restores the county after reopening',async()=>{
 const {hierarchyCatalog}=await import('../../application/priceLibraryProjectionFixtures');
 const {snapshot,sha256Data}=await import('../../application/projectWorkflow');
 const c=hierarchyCatalog();const province=c['geo-grid'].records.find(r=>r.data.level==='PROVINCE')!;
 const tariff=c['proxy-tariffs'].records[0]!;
 const alternate=structuredClone(tariff);alternate.release.objectId='alternate';alternate.release.releaseId='alternate-release';
 alternate.data.userCategory='other-category';alternate.data.voltageLevel='other-voltage';c['proxy-tariffs'].records.push(alternate);
 const wrapper=mount(ProjectInfoDialog,{props:{open:true,projectName:'county',catalog:c,catalogStatus:'READY',draftBusy:false,draftMessage:'',selections:{geoSelection:null,touSelection:null,tariffSelection:null}}});
 await wrapper.find('input[type="month"]').setValue('2026-01');
 await wrapper.find('[data-admin-province]').setValue(province.release.objectId);
 await wrapper.find('[data-admin-city]').setValue('city');await wrapper.find('[data-admin-district]').setValue('county');
 expect(wrapper.find('[data-tariff-voltage]').attributes('disabled')).toBeDefined();
 await wrapper.find('[data-action="confirm-geo"]').trigger('click');
 const resolved:any=wrapper.emitted('select-geo')?.[0]?.[0];expect(resolved?.status).toBe('RESOLVED');
 const geo=snapshot(resolved.value,await sha256Data(resolved.value.data));
 await wrapper.setProps({selections:{geoSelection:geo,touSelection:null,tariffSelection:null}});
 expect(wrapper.find('[data-tariff-voltage]').attributes('disabled')).toBeUndefined();
 await wrapper.find('[data-tariff-user-category]').setValue(tariff.data.userCategory);
 expect(wrapper.findAll('[data-tariff-voltage] option').map(o=>o.attributes('value'))).toContain(tariff.data.voltageLevel);
 expect(wrapper.findAll('[data-tariff-voltage] option').map(o=>o.attributes('value'))).not.toContain('other-voltage');
 await wrapper.find('[data-tariff-voltage]').setValue(tariff.data.voltageLevel);
 await wrapper.find('[data-tariff-user-category]').setValue('other-category');
 expect((wrapper.find('[data-tariff-voltage]').element as HTMLSelectElement).value).toBe('');
 await wrapper.setProps({open:false});await wrapper.setProps({open:true});
 expect((wrapper.find('[data-admin-district]').element as HTMLSelectElement).value).toBe('county');
 expect((wrapper.find('input[type="month"]').element as HTMLInputElement).value).toBe('2026-01');
});
