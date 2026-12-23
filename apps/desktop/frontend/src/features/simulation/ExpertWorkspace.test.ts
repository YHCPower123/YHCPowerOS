import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import formalFixture from "../../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import App from "../../App.vue";
import businessSchema from "../../../../../../contracts/catalog/data-distribution/business-1/schema.json";
import { editionCatalogScope } from "../../application/catalogAccess";
const contentScope = editionCatalogScope("CN");
// Test adapter emits the new server shape; production never strips an installed legacy package.
function businessChunk(type:string, catalog:any){
 const chunk=structuredClone(catalog);chunk.projection='business-1';
 if(type==='geo-grid')chunk.selectionExclusions=[];
 for(const r of chunk.records){
  r.projection='business-1';for(const key of ['createdAt','createdBy','publishedAt','publishedBy'])delete r.release[key];
  r.release.sourceRefs=r.release.sourceRefs.map(({sourceId,sourceTypeCode}:any)=>({sourceId,sourceTypeCode}));
  if(r.release.categoryCode==='PROXY_TARIFF'){
   const defs:any=businessSchema.$defs;const allowed=new Set([...Object.keys(defs.tariffCommonV2V3.properties),...Object.keys(defs[r.release.schemaVersion==='3.0.0'?'tariffV3':'tariffV2'].properties)]);
   for(const key of Object.keys(r.data))if(!allowed.has(key))delete r.data[key];
  }
  if(r.release.categoryCode==='ADMIN_REGION')r.release.schemaVersion='1.0.0';
  if(r.release.categoryCode==='PRICE_AREA') {r.release.schemaVersion='1.0.0';r.release.releaseId='00000000-0000-4000-8000-000000000035';}
 }
 return chunk;
}

function monthlyCatalogs(): Record<string, any> {
  const catalogs = structuredClone(formalFixture.catalogs) as Record<string, any>;
  for (const [type, chunk] of Object.entries(catalogs)) for (const record of chunk.records) {
    Object.assign(record.release, {businessMonth: "2026-01",
      businessEndMonth: type === "proxy-tariffs" ? "2026-02" : null, stoppedFromMonth: null});
  }
  catalogs["tou-plans"].v4Boundaries = [];
  catalogs["retail-tou-tariffs"] = {records: []};
  return catalogs;
}

const native = vi.hoisted(() => ({
  enabled: false,
  availableScopes: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
  list: vi.fn(),
  projectOpen: vi.fn(),
  projectSave: vi.fn(),
  catalogIdentity: vi.fn(),
  catalogSync: vi.fn(),
  catalogRead: vi.fn(),
  personalList: vi.fn(),
  personalRead: vi.fn(),
}));
vi.mock("../../infrastructure/desktopBridge", async (original) => ({
  ...await original<typeof import("../../infrastructure/desktopBridge")>(),
  isNativeDesktop: () => native.enabled,
  availableCatalogScopes: () => native.availableScopes(),
  createUnassignedDraftPort: () => ({ openActive: native.open, save: native.save }),
  createProjectDraftPort: () => ({ open: native.projectOpen, save: native.projectSave }),
  createCatalogDistributionPort: () => ({ activeIdentity: native.catalogIdentity,
    syncGlobal: native.catalogSync, readActive: native.catalogRead }),
  createPersonalPriceLibraryPort: () => ({ copy: vi.fn(), list: native.personalList,
    read: native.personalRead, save: vi.fn(), delete: vi.fn() }),
  listLocalProjects: () => native.list(),
  createLocalProject: vi.fn(),
  attachUnassignedDraft: vi.fn(),
}));

describe("projectless technical expert workspace", () => {
  beforeEach(() => {
    native.enabled = false;
    native.availableScopes.mockReset().mockResolvedValue([contentScope]);
    native.open.mockReset().mockResolvedValue(null);
    native.save.mockReset();
    native.list.mockReset().mockResolvedValue([]);
    native.projectOpen.mockReset().mockResolvedValue(null);
    native.projectSave.mockReset();
    native.catalogIdentity.mockReset().mockResolvedValue(null);
    native.catalogSync.mockReset().mockRejectedValue(new Error("CATALOG_FETCH_FAILED"));
    native.catalogRead.mockReset().mockResolvedValue(null);
    native.personalList.mockReset().mockResolvedValue([]);
    native.personalRead.mockReset().mockResolvedValue(null);
  });

  it("keeps the accepted expert page order without inventing selected modules", async () => {
    const wrapper = mount(App);
    wrapper.findComponent({ name: "AppShell" }).vm.$emit("navigate", "basic-info");
    await flushPromises();

    const expertNav = wrapper.find('nav[aria-label="专家功能分类"]');
    expect(expertNav.findAll("button").map((button) => button.text())).toEqual([
      "基础信息", "模拟假设", "负荷分析", "方案输出配置", "方案/数据导出",
    ]);
    expect(wrapper.find(".basic-info-page").exists()).toBe(true);
    expect(wrapper.find(".approved-crumb").text()).toContain("未进入项目");
    expect(wrapper.find(".basic-info-page").text()).toContain("账单资料待录入");
    expect(wrapper.find(".basic-info-page").text()).toContain("当前可保存资料；全年模拟暂不可用");
    expect(wrapper.find(".basic-info-page").text()).not.toContain("已保存的项目账单草稿");
    await wrapper.find('input[aria-label="项目名称"]').setValue("待归属的惠州园区");
    expect(wrapper.find(".basic-info-page .primary-action").attributes("disabled")).toBeDefined();

    await expertNav.findAll("button")[1]!.trigger("click");
    expect(wrapper.get(".coupling-workspace").text()).toContain("只用于试算，不会保存成项目");
    expect(expertNav.findAll("button")[1]!.attributes("aria-current")).toBe("page");
    await expertNav.findAll("button")[0]!.trigger("click");
    expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value)
      .toBe("待归属的惠州园区");

    await expertNav.findAll("button")[2]!.trigger("click");
    expect(wrapper.find(".expert-aux-page").text()).toContain("负荷分析");
    await expertNav.findAll("button")[3]!.trigger("click");
    expect(wrapper.find(".expert-aux-page").text()).toContain("方案输出配置");
    await expertNav.findAll("button")[4]!.trigger("click");
    expect(wrapper.find(".expert-aux-page").text()).toContain("方案/数据导出");
    expect(wrapper.text()).not.toContain("模拟已完成");
  });

  it("retains unsaved AI input across mode switches without claiming persistence", async () => {
    const wrapper = mount(App);
    const input = wrapper.find('textarea[aria-label="项目目标"]');
    await input.setValue("广东项目的初步需求");

    await wrapper.find('button[data-mode="expert"]').trigger("click");
    await wrapper.find('button[data-mode="ai"]').trigger("click");
    expect((wrapper.find('textarea[aria-label="项目目标"]').element as HTMLTextAreaElement).value)
      .toBe("广东项目的初步需求");
    expect(native.save).not.toHaveBeenCalled();
  });

  it("returns to the AI workbench when the viewport becomes narrow", async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    const wrapper = mount(App);
    await wrapper.find('button[data-mode="expert"]').trigger("click");
    expect(wrapper.find(".approved-project-library").exists()).toBe(true);

    Object.defineProperty(window, "innerWidth", { configurable: true, value: 760 });
    window.dispatchEvent(new Event("resize"));
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".approved-start").exists()).toBe(true);
    expect(wrapper.find('button[data-mode="ai"]').attributes("aria-pressed")).toBe("true");
    wrapper.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
  });

  it("reopens a native projectless draft in both modes and saves without simulating", async () => {
    native.enabled = true;
    native.open.mockResolvedValue({
      scratchId: "scratch-1", revision: 3, savedAt: "2026-09-29T06:00:00.000Z",
      content: { schemaVersion: 1, objectiveText: "旧目标", projectName: "旧项目名" },
    });
    native.save.mockResolvedValue({
      scratchId: "scratch-1", revision: 4, savedAt: "2026-09-29T06:01:00.000Z",
      content: { schemaVersion: 1, objectiveText: "新目标", projectName: "新项目名" },
    });
    const wrapper = mount(App);
    await vi.waitFor(() => expect((wrapper.find('textarea[aria-label="项目目标"]').element as HTMLTextAreaElement).value).toBe("旧目标"));
    expect(wrapper.text()).not.toContain("本机草稿已重开");
    wrapper.findComponent({ name: "AppShell" }).vm.$emit("navigate", "basic-info");
    await flushPromises();
    expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("旧项目名");
    await wrapper.find('input[aria-label="项目名称"]').setValue("新项目名");
    await wrapper.find(".basic-info-page .primary-action").trigger("click");
    await vi.waitFor(() => expect(native.save).toHaveBeenCalledWith(3, {
      schemaVersion: 1, objectiveText: "旧目标", projectName: "新项目名",
    }));
    expect(wrapper.text()).toContain("资料已保存，尚未生成全年模拟");
    expect(wrapper.text()).not.toContain("模拟已完成");
    wrapper.unmount();
  });

  it("does not offer browser preview persistence", async () => {
    const wrapper = mount(App);
    await wrapper.find('textarea[aria-label="项目目标"]').setValue("仅当前页面");
    expect(wrapper.get('.send-action').attributes("disabled")).toBeDefined();
    expect(wrapper.find('button[aria-label="保存本机草稿"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("does not show an incomplete local V3 catalog as normal data while offline", async () => {
    native.enabled = true;
    native.catalogIdentity.mockResolvedValue({ packageId: "v3-installed", formalRevision: 11, contentScope, projection:"business-1" });
    native.catalogSync.mockRejectedValue(new Error("CATALOG_FETCH_FAILED"));
    native.catalogRead.mockRejectedValue(new Error("CATALOG_SOURCE_ISSUES_REPAIR_REQUIRED"));
    const wrapper = mount(App);
    await vi.waitFor(() => expect(native.catalogRead).toHaveBeenCalled());
    await wrapper.find('button[data-screen="price-library"]').trigger("click");
    expect(wrapper.get("[data-page-status] [role=status]").text()).toContain("需要联网更新后才能查看");
    expect(wrapper.find('button[data-action="copy-personal"]').attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("keeps the latest project open and returns to its unsaved edits from the library", async () => {
    native.enabled = true;
    const projects = ["project-a", "project-b"].map((projectId) => ({ projectId, projectKind: "SINGLE_ENTERPRISE", createdAt: "2026-09-29T00:00:00Z" }));
    native.list.mockResolvedValue(projects);
    const wrapper = mount(App);
    await wrapper.find('button[data-screen="library"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.findAll('.project-library-table tbody button')).toHaveLength(2));
    const pending = new Map<string, (value: any) => void>();
    native.projectOpen.mockImplementation((projectId: string) => new Promise((resolve) => { pending.set(projectId, resolve); }));
    await wrapper.findAll('.project-library-table tbody button')[0]!.trigger("click");
    await wrapper.findAll('.project-library-table tbody button')[1]!.trigger("click");
    pending.get("project-b")!({ projectId: "project-b", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "B", projectName: "项目 B" } });
    await vi.waitFor(() => expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("项目 B"));
    await wrapper.find('input[aria-label="项目名称"]').setValue("项目 B 未保存");
    pending.get("project-a")!({ projectId: "project-a", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "A", projectName: "项目 A" } });
    await wrapper.vm.$nextTick();
    await wrapper.find('button[data-screen="library"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.findAll('.project-library-table tbody button')).toHaveLength(2));
    await wrapper.findAll('.project-library-table tbody button')[0]!.trigger("click");
    expect(wrapper.text()).toContain("当前项目有未保存修改，请先保存后切换");
    await wrapper.find('button[data-mode="expert"]').trigger("click");
    expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("项目 B 未保存");
    wrapper.unmount();
  });

  it("shows an unnamed project without exposing its internal id in the header", async () => {
    native.enabled = true;
    native.list.mockResolvedValue([{ projectId: "internal-project-12345678", projectKind: "SINGLE_ENTERPRISE", createdAt: "2026-09-29T00:00:00Z" }]);
    native.projectOpen.mockResolvedValue({ projectId: "internal-project-12345678", revision: 1,
      savedAt: "2026-09-29T00:00:00Z", content: { schemaVersion: 1, objectiveText: "", projectName: "" } });
    const wrapper = mount(App);
    await wrapper.find('button[data-screen="library"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.findAll('.project-library-table tbody button')).toHaveLength(1));
    await wrapper.find('.project-library-table tbody button').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('.approved-crumb em').text()).toBe("未命名项目"));
    expect(wrapper.find('.approved-crumb em').text()).not.toContain("internal-");
    wrapper.unmount();
  });

  it("does not apply a late scratch load over an already opened project", async () => {
    native.enabled = true;
    let finishScratch!: (value: any) => void;
    native.open.mockImplementation(() => new Promise((resolve) => { finishScratch = resolve; }));
    native.list.mockResolvedValue([{ projectId: "project-b", projectKind: "SINGLE_ENTERPRISE", createdAt: "2026-09-29T00:00:00Z" }]);
    native.projectOpen.mockResolvedValue({ projectId: "project-b", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "B", projectName: "项目 B" } });
    const wrapper = mount(App);
    await wrapper.find('button[data-screen="library"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.findAll('.project-library-table tbody button')).toHaveLength(1));
    await wrapper.find('.project-library-table tbody button').trigger("click");
    await vi.waitFor(() => expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("项目 B"));
    finishScratch({ scratchId: "scratch-a", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "A", projectName: "未归属 A" } });
    await vi.waitFor(() => expect(wrapper.find('[data-action="open-project-info"]').attributes("disabled")).toBeUndefined());
    expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("项目 B");
    expect(wrapper.text()).not.toContain("已打开草稿，还没有放入项目");
    wrapper.unmount();
  });

  it("blocks switching projects while a catalog selection is being confirmed or is unsaved", async () => {
    native.enabled = true;
    const packageId = "a".repeat(64);
    const catalogs = monthlyCatalogs();
    const binding = catalogs["geo-grid"].records[0];
    const regionId = binding.data.regionObjectId;
    catalogs["geo-grid"].records.push({ release: { ...binding.release, objectId: regionId,
      releaseId: "00000000-0000-4000-8000-000000000034", categoryCode: "ADMIN_REGION" },
    data: { regionCode: "CN_TEST", displayName: "测试省", level: "PROVINCE", parentRegionReleaseId: null, active: true } });
    catalogs["geo-grid"].records.push({release: {...binding.release,
      objectId: binding.data.priceAreaObjectId, releaseId: "test-area-release", categoryCode: "PRICE_AREA"},
      data: {priceAreaCode: "CN_TEST", displayName: "测试电价区域"}});
    native.catalogSync.mockResolvedValue({ packageId, formalRevision: 1, contentScope, projection:"business-1" });
    native.catalogRead.mockImplementation(async (type: string) => ({ packageId, content: {
      contractVersion: "3.0.0", formalRevision: 1, catalogType: type, ...businessChunk(type,catalogs[type]),
    } }));
    native.list.mockResolvedValue(["project-a", "project-b"].map(projectId => ({
      projectId, projectKind: "SINGLE_ENTERPRISE", createdAt: "2026-09-29T00:00:00Z",
    })));
    native.projectOpen.mockResolvedValue({ projectId: "project-a", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "A", projectName: "项目 A" } });
    let finishHash!: (value: ArrayBuffer) => void;
    const digest = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { finishHash = resolve; }));
    const wrapper = mount(App);
    try {
      await wrapper.find('button[data-screen="library"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.findAll('.project-library-table tbody button')).toHaveLength(2));
      await wrapper.findAll('.project-library-table tbody button')[0]!.trigger("click");
      await vi.waitFor(() => expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("项目 A"));
      await wrapper.find('[data-action="open-project-info"]').trigger("click");
      await vi.waitFor(() => expect(wrapper.find('select[data-admin-province]').attributes('disabled')).toBeUndefined());
      await wrapper.find('select[data-admin-province]').setValue(regionId);
      await wrapper.find('input[type="month"]').setValue("2026-01");
      await wrapper.find('[data-action="confirm-geo"]').trigger("click");
      await vi.waitFor(() => expect(digest).toHaveBeenCalled());
      await wrapper.find('[aria-label="关闭修改/编辑信息"]').trigger("click");
      await wrapper.find('button[data-screen="library"]').trigger("click");
      await wrapper.findAll('.project-library-table tbody button')[1]!.trigger("click");
      expect(wrapper.text()).toContain("正在确认电价选值，请稍后再切换项目");
      finishHash(new Uint8Array(32).buffer);
      await flushPromises();
      await wrapper.findAll('.project-library-table tbody button')[1]!.trigger("click");
      expect(wrapper.text()).toContain("当前项目有未保存修改");
      await wrapper.find('button[data-mode="expert"]').trigger("click");
      expect((wrapper.find('input[aria-label="项目名称"]').element as HTMLInputElement).value).toBe("项目 A");
    } finally {
      wrapper.unmount();
      digest.mockRestore();
    }
  });

  it("selects three formal values in expert mode, saves a projectless draft and reopens exact identities", async () => {
    native.enabled = true;
    const packageId = "a".repeat(64);
    const catalogs = monthlyCatalogs();
    const binding = catalogs["geo-grid"].records[0];
    const regionId = binding.data.regionObjectId;
    const areaId = binding.data.priceAreaObjectId;
    catalogs["geo-grid"].records.push({ release: { ...binding.release, objectId: regionId,
      releaseId: "00000000-0000-4000-8000-000000000034", categoryCode: "ADMIN_REGION" },
    data: { regionCode: "CN_TEST", displayName: "测试省", level: "PROVINCE", parentRegionReleaseId: null, active: true } });
    catalogs["geo-grid"].records.push({ release: { ...binding.release, objectId: areaId,
      releaseId: "00000000-0000-4000-8000-000000000012", categoryCode: "PRICE_AREA" },
    data: { priceAreaCode: "TEST_PRICE", displayName: "测试电价区域" } });
    catalogs["proxy-tariffs"].records[0].release.validFrom = "2025-12-31T16:00:00Z";
    native.catalogSync.mockResolvedValue({ packageId, formalRevision: 1, contentScope, projection:"business-1" });
    native.catalogRead.mockImplementation(async (type: string) => ({ packageId, content: {
      contractVersion: "3.0.0", formalRevision: 1, catalogType: type, ...businessChunk(type,catalogs[type]),
    } }));
    native.open.mockResolvedValue(null);
    let saved: any = null;
    native.save.mockImplementation(async (revision: number | null, content: any) => {
      saved = { scratchId: "scratch-1", revision: (revision ?? 0) + 1,
        savedAt: "2026-09-29T08:00:00Z", content: structuredClone(content) };
      return saved;
    });
    const wrapper = mount(App);
    wrapper.findComponent({ name: "AppShell" }).vm.$emit("navigate", "basic-info");
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.find('[data-action="open-project-info"]').attributes("disabled")).toBeUndefined());
    await wrapper.find('[data-action="open-project-info"]').trigger("click");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    await vi.waitFor(() => expect(wrapper.find('select[data-admin-province]').attributes('disabled')).toBeUndefined());
    await wrapper.find('select[data-admin-province]').setValue(regionId);
    await wrapper.find('input[type="month"]').setValue("2026-01");
    await wrapper.find('[data-action="confirm-geo"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("已选用平台数据"));
    expect(wrapper.text()).toContain("测试电价区域");
    await wrapper.find('[data-action="select-tou"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("测试分时"));
    await vi.waitFor(() => expect(wrapper.text()).toContain("已选用平台数据"));
    await wrapper.find('select[data-tariff-voltage]').setValue("10千伏");
    await wrapper.find('select[data-tariff-user-category]').setValue("工商业用电");
    await wrapper.find('select[data-tariff-user-type]').setValue("常规代理购电");
    await wrapper.find('select[data-tariff-billing-mode]').setValue("单一制");
    await wrapper.find('select[data-tariff-tax]').setValue("true");
    await wrapper.find('[data-action="select-tariff"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("代理购电价：已选择"));
    await wrapper.find('form.project-info-form').trigger("submit");
    await vi.waitFor(() => expect(native.save).toHaveBeenCalled());
    expect(saved.content.schemaVersion).toBe(2);
    expect(saved.content.geoSelection?.packageId).toBe(packageId);
    expect(saved.content.touSelection?.releaseId).toBe(formalFixture.catalogs["tou-plans"].records[0]!.release.releaseId);
    expect(saved.content.tariffSelection?.data.rates[0].energyPrice).toBe("0");
    expect(saved.content.tariffSelection?.selectionContext).toEqual({countryCode:"CN", month:"2026-01",
      targetPriceAreaObjectId:areaId, sourcePriceAreaObjectId:areaId});
    expect(native.catalogSync).toHaveBeenCalledWith(expect.any(String), contentScope);
    expect(native.catalogRead).toHaveBeenCalledWith("proxy-tariffs", contentScope);
    expect(wrapper.find('.basic-info-page').text()).toContain("0.030100");
    wrapper.unmount();
    native.open.mockResolvedValue(saved);
    const reopened = mount(App);
    await flushPromises();
    reopened.findComponent({ name: "AppShell" }).vm.$emit("navigate", "basic-info");
    await flushPromises();
    await reopened.find('[data-action="open-project-info"]').trigger("click");
    await vi.waitFor(() => expect(reopened.text()).toContain("代理购电价：已选择"));
    expect(reopened.text()).toContain("代理购电价：已选择");
    expect(reopened.text()).not.toContain(saved.content.tariffSelection.releaseId);
    expect(reopened.find('.basic-info-page').text()).toContain("0.030100");
    reopened.unmount();
  });

  it("chooses a local personal tariff offline in a projectless expert draft and reopens its saved snapshot after source deletion", async () => {
    native.enabled = true;
    native.open.mockResolvedValue(null);
    const release = structuredClone(formalFixture.catalogs["proxy-tariffs"].records[0]!.release);
    const data = structuredClone(formalFixture.catalogs["proxy-tariffs"].records[0]!.data);
    const copy = { copyId: "copy-personal-1", revision: 2, displayName: "我的电价", sourcePackageId: "a".repeat(64),
      regionObjectId: "region", priceAreaObjectId: "area", filter: {}, createdAt: "2026-09-29", updatedAt: "2026-09-29",
      records: [{ catalogType: "proxy-tariffs", month: "2026-01", sourceRelease: release, data }] };
    native.personalList.mockResolvedValue([copy]);
    native.personalRead.mockResolvedValue(copy);
    let saved: any = null;
    native.save.mockImplementation(async (revision: number | null, content: any) => {
      saved = { scratchId: "scratch-personal", revision: (revision ?? 0) + 1,
        savedAt: "2026-09-29T08:00:00Z", content: structuredClone(content) };
      return saved;
    });
    const wrapper = mount(App);
    wrapper.findComponent({ name: "AppShell" }).vm.$emit("navigate", "basic-info");
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.find('[data-action="open-project-info"]').attributes("disabled")).toBeUndefined());
    await wrapper.find('[data-action="open-project-info"]').trigger("click");
    await wrapper.find('input[type="month"]').setValue("2026-01");
    await vi.waitFor(() => expect(wrapper.findAll('[data-personal-tariff] option')).toHaveLength(2));
    await wrapper.find('[data-personal-tariff]').setValue("copy-personal-1:0");
    await wrapper.find('[data-action="select-personal-tariff"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("已选用我的电价"));
    await wrapper.find('form.project-info-form').trigger("submit");
    await vi.waitFor(() => expect(saved?.content.schemaVersion).toBe(3));
    expect(saved.content.tariffSelection).toMatchObject({ source: "PERSONAL", copyId: "copy-personal-1",
      copyRevision: 2, data: { agencyPurchasePriceCnyPerKwh: data.agencyPurchasePriceCnyPerKwh } });
    wrapper.unmount();
    native.personalList.mockResolvedValue([]);
    native.personalRead.mockResolvedValue(null);
    native.open.mockResolvedValue(saved);
    const reopened = mount(App);
    await flushPromises();
    reopened.findComponent({ name: "AppShell" }).vm.$emit("navigate", "basic-info");
    await flushPromises();
    await reopened.find('[data-action="open-project-info"]').trigger("click");
    expect(reopened.text()).toContain("代理购电价：已选择");
    expect(reopened.text()).not.toContain("copy-personal-1");
    expect(reopened.find('.basic-info-page').text()).toContain(String(data.agencyPurchasePriceCnyPerKwh));
    reopened.unmount();
  });
});
