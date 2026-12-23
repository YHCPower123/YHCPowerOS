import { describe, expect, it } from "vitest";
import { ProjectWorkflow, type ProjectDraftPort } from "./projectWorkflow";
import type { ProjectWorkingDraft } from "./workingDraft";
import type { CatalogResolution } from "./catalogTypes";
import type { PersonalPriceCopy, PersonalPriceRecord } from "./personalPriceLibrary";

const resolved = (categoryCode: string, data: Record<string, unknown>): CatalogResolution => ({
  status: "RESOLVED", value: {
    packageId: "a".repeat(64), objectId: categoryCode, releaseId: `${categoryCode}-release`,
    schemaVersion: "3.0.0", categoryCode, scopeType: "GLOBAL",
    validFrom: "2025-12-31T16:00:00Z", validTo: null, sourceRefs: [{ locator: "formal" }], data: {priceAreaObjectId: "area", ...data},
    selectionContext: {countryCode: String(data.priceAreaObjectId ?? "").startsWith("vn-") ? "VN" : "CN",
      month: String(data.billingPeriod ?? "2026-01"), targetPriceAreaObjectId: String(data.priceAreaObjectId ?? "area"),
      sourcePriceAreaObjectId: String(data.priceAreaObjectId ?? "area")},
  },
});

function port(): ProjectDraftPort {
  const projects = new Map<string, ProjectWorkingDraft>();
  return {
    async open(projectId) { return projects.get(projectId) ?? null; },
    async save(projectId, expectedRevision, content) {
      const prior = projects.get(projectId);
      if (expectedRevision !== (prior?.revision ?? null)) throw new Error("DRAFT_REVISION_CONFLICT");
      const saved: ProjectWorkingDraft = { projectId, revision: (prior?.revision ?? 0) + 1,
        savedAt: "2026-09-29T00:00:00Z", content: structuredClone(content) };
      projects.set(projectId, saved);
      return saved;
    },
  };
}

describe("project workflow selections", () => {
  const hash = async () => "b".repeat(64);

  it("reopens a country-only edit without requiring an area or price choice", async () => {
    const storage = port();
    const first = new ProjectWorkflow(storage, hash);
    await first.openDraft("country-only");
    first.editCountry("VN");
    await first.saveDraft();
    const reopened = new ProjectWorkflow(storage, hash);
    await reopened.openDraft("country-only");
    expect(reopened.content).toMatchObject({ schemaVersion: 4, countryCode: "VN",
      geoSelection: null, touSelection: null, tariffSelection: null, retailSelection: null });
    reopened.editCountry("TH");
    await reopened.saveDraft();
    const another = new ProjectWorkflow(storage, hash);
    await another.openDraft("country-only");
    expect(another.content).toMatchObject({ schemaVersion: 4, countryCode: "TH" });
  });

  it("persists a VN country and independent retail choice without changing the old CN project", async () => {
    const storage = port();
    const vietnam = new ProjectWorkflow(storage, hash);
    await vietnam.openDraft("vn-project");
    await vietnam.selectGeo(resolved("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "vn-area" }), "VN");
    await vietnam.selectTou(resolved("TOU_PLAN", { priceAreaObjectId: "vn-area", periods: [{ month: 7, startMinute: 570, endMinute: 690 }] }));
    await vietnam.selectRetail(resolved("RETAIL_TOU_TARIFF", { countryCode: "VN", priceAreaObjectId: "vn-area",
      billingPeriod: "2025-07", currency: "VND", energyUnit: "VND/kWh", rates: [{ tierCode: "PEAK", energyPrice: "3640" }] }));
    await vietnam.saveDraft();
    const china = new ProjectWorkflow(storage, hash);
    await china.openDraft("cn-project");
    await china.selectGeo(resolved("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "cn-area" }));
    await china.selectTariff(resolved("PROXY_TARIFF", { priceAreaObjectId: "cn-area", billingPeriod: "2025-07", currency: "CNY" }));
    await china.saveDraft();
    const reopened = new ProjectWorkflow(storage, hash);
    await reopened.openDraft("vn-project");
    expect(reopened.content.schemaVersion).toBe(4);
    if (reopened.content.schemaVersion !== 4) throw new Error("TEST_DRAFT_NOT_V4");
    expect(reopened.content.countryCode).toBe("VN");
    expect(reopened.content.retailSelection?.data.rates).toEqual([{ tierCode: "PEAK", energyPrice: "3640" }]);
    expect(reopened.content.tariffSelection).toBeNull();
    await reopened.openDraft("cn-project");
    expect(reopened.content.tariffSelection?.data.currency).toBe("CNY");
  });

  it("saves independent formal GEO/TOU/tariff snapshots and reopens exact values", async () => {
    const storage = port();
    const first = new ProjectWorkflow(storage, hash);
    await first.openDraft("real-project-id");
    await first.selectGeo(resolved("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "area" }));
    await first.selectTou(resolved("TOU_PLAN", { periods: [{ tierCode: "FLAT" }] }));
    await first.selectTariff(resolved("PROXY_TARIFF", { energyPrice: "0", nullable: null, empty: "", decimal: "0.100000" }));
    await first.saveDraft();
    const reopened = new ProjectWorkflow(storage, hash);
    await reopened.openDraft("real-project-id");
    expect(reopened.content.geoSelection?.releaseId).toBe("REGION_PRICE_AREA_BINDING-release");
    expect(reopened.content.touSelection?.releaseId).toBe("TOU_PLAN-release");
    expect(reopened.content.tariffSelection?.data).toEqual({ priceAreaObjectId: "area", energyPrice: "0", nullable: null, empty: "", decimal: "0.100000" });
    expect(reopened.content.tariffSelection?.contentHash).toBe("b".repeat(64));
  });

  it("reopens the exact V4 target-area selection after its source package changes", async () => {
    const storage = port();
    const first = new ProjectWorkflow(storage, hash);
    await first.openDraft("v4-project");
    await first.selectGeo(resolved("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "target-a" }));
    const base = resolved("TOU_PLAN", {priceAreaObjectId: "target-a"});
    if (base.status !== "RESOLVED") throw new Error("TEST_FIXTURE_UNRESOLVED");
    const v4: CatalogResolution = { status: "RESOLVED", value: {
      ...base.value,
      packageId: "2".repeat(64), releaseId: "v4-exact-release", schemaVersion: "4.0.0",
      data: { priceAreaObjectId: "target-a", userCategory: "工商业用电", userType: "常规代理购电",
        billingMode: "单一制", voltageLevel: "10千伏", periods: [{ month: 1, tierCode: "PEAK" }] },
    } };
    await first.selectTou(v4);
    await first.saveDraft();
    v4.value.data.periods = [{ month: 1, tierCode: "VALLEY" }];
    v4.value.packageId = "3".repeat(64);
    const reopened = new ProjectWorkflow(storage, hash);
    await reopened.openDraft("v4-project");
    expect(reopened.content.touSelection).toMatchObject({ source: "PLATFORM", packageId: "2".repeat(64),
      releaseId: "v4-exact-release", schemaVersion: "4.0.0", data: {
        priceAreaObjectId: "target-a", billingMode: "单一制", periods: [{ month: 1, tierCode: "PEAK" }],
      } });
  });

  it("does not change a selected value when the platform package updates or a late hash returns", async () => {
    const workflow = new ProjectWorkflow(port(), hash);
    await workflow.openDraft("real-project-id");
    await workflow.selectTariff(resolved("PROXY_TARIFF", { energyPrice: "0" }));
    const old = structuredClone(workflow.content.tariffSelection);
    expect(old?.packageId).toBe("a".repeat(64));
    let releaseHash!: (value: string) => void;
    const slow = new ProjectWorkflow(port(), () => new Promise<string>((done) => { releaseHash = done; }));
    await slow.openDraft("another-project");
    const pending = slow.selectTariff(resolved("PROXY_TARIFF", { energyPrice: "1" }));
    slow.editProjectName("用户正在编辑");
    releaseHash("b".repeat(64));
    expect(await pending).toBe(false);
    expect(slow.content.tariffSelection).toBeNull();
    expect(workflow.content.tariffSelection).toEqual(old);
  });

  it("keeps a dirty draft after a save conflict and never implicitly attaches projectless content", async () => {
    const storage = port();
    const first = new ProjectWorkflow(storage, hash);
    const stale = new ProjectWorkflow(storage, hash);
    await first.openDraft("real-project-id");
    await stale.openDraft("real-project-id");
    first.editProjectName("先保存");
    await first.saveDraft();
    stale.editProjectName("我的未保存内容");
    await expect(stale.saveDraft()).rejects.toThrow("DRAFT_REVISION_CONFLICT");
    expect(stale.content.projectName).toBe("我的未保存内容");
    expect(stale.dirty).toBe(true);
    expect(stale.content.tariffSelection).toBeNull();
  });

  it("does not let a late project open replace the latest requested project", async () => {
    const pending = new Map<string, (value: ProjectWorkingDraft | null) => void>();
    const workflow = new ProjectWorkflow({
      open: (projectId) => new Promise((resolve) => { pending.set(projectId, resolve); }),
      save: async () => { throw new Error("not used"); },
    }, hash);
    const first = workflow.openDraft("project-a");
    const second = workflow.openDraft("project-b");
    pending.get("project-b")!({ projectId: "project-b", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "B", projectName: "项目 B" } });
    await second;
    pending.get("project-a")!({ projectId: "project-a", revision: 1, savedAt: "2026-09-29T00:00:00Z",
      content: { schemaVersion: 1, objectiveText: "A", projectName: "项目 A" } });
    await first;
    expect(workflow.projectId).toBe("project-b");
    expect(workflow.content.projectName).toBe("项目 B");
    workflow.editProjectName("项目 B 的未保存输入");
    expect(workflow.content.projectName).toBe("项目 B 的未保存输入");
  });

  it("discards a delayed selection from project A after opening project B", async () => {
    let releaseHash!: (value: string) => void;
    const workflow = new ProjectWorkflow(port(), () => new Promise<string>((done) => { releaseHash = done; }));
    await workflow.openDraft("project-a");
    const pending = workflow.selectTariff(resolved("PROXY_TARIFF", { energyPrice: "1" }));
    await workflow.openDraft("project-b");
    releaseHash("b".repeat(64));
    expect(await pending).toBe(false);
    expect(workflow.projectId).toBe("project-b");
    expect(workflow.content.tariffSelection).toBeNull();
    expect(workflow.dirty).toBe(false);
  });

  it("keeps an adopted personal tariff snapshot after its local source is edited or deleted", async () => {
    const storage = port();
    const data = { priceAreaObjectId: "area", billingPeriod: "2026-01", agencyPurchasePriceCnyPerKwh: "0", capacityPriceCnyPerKvaMonth: null };
    const record: PersonalPriceRecord = { catalogType: "proxy-tariffs", month: "2026-01",
      sourceRelease: { releaseId: "tariff-r1", objectId: "tariff-object", categoryCode: "PROXY_TARIFF", schemaVersion: "3.0.0", scopeType: "GLOBAL",
        validFrom: "2025-12-31T16:00:00Z", validTo: null, sourceRefs: [{ locator: "source!A2" }] }, data };
    const copy: PersonalPriceCopy = { copyId: "copy-1", revision: 2, displayName: "我的电价", sourcePackageId: "a".repeat(64),
      regionObjectId: "region", priceAreaObjectId: "area", filter: {} as PersonalPriceCopy["filter"], records: [record],
      createdAt: "2026-09-29T00:00:00Z", updatedAt: "2026-09-29T00:00:00Z" };
    const first = new ProjectWorkflow(storage, hash);
    await first.openDraft("project-1");
    await first.selectTou(resolved("TOU_PLAN", { periods: [{ month: 1, tierCode: "FLAT" }] }));
    expect(await first.selectPersonalTariff(copy, record)).toBe(true);
    await first.saveDraft();
    data.agencyPurchasePriceCnyPerKwh = "0.999999";
    copy.records.length = 0;
    const reopened = new ProjectWorkflow(storage, hash);
    await reopened.openDraft("project-1");
    expect(reopened.content.schemaVersion).toBe(3);
    expect(reopened.content.touSelection?.source).toBe("PLATFORM");
    expect(reopened.content.tariffSelection?.source).toBe("PERSONAL");
    expect(reopened.content.tariffSelection?.data.agencyPurchasePriceCnyPerKwh).toBe("0");
    await reopened.selectGeo(resolved("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "another-area" }));
    expect(reopened.content.tariffSelection).toBeNull();
  });

  it("rejects a personal price copy from another actual price area without changing a project", async () => {
    const workflow = new ProjectWorkflow(port(), hash);
    await workflow.openDraft("project-area");
    await workflow.selectGeo(resolved("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "area-current" }));
    const copy: PersonalPriceCopy = { copyId: "copy-other", revision: 1, displayName: "外区价",
      sourcePackageId: "a".repeat(64), regionObjectId: "region-other", priceAreaObjectId: "area-other",
      filter: {} as PersonalPriceCopy["filter"], records: [], createdAt: "2026-09-29", updatedAt: "2026-09-29" };
    const record: PersonalPriceRecord = { catalogType: "proxy-tariffs", month: "2026-01",
      sourceRelease: { releaseId: "tariff-other" }, data: { agencyPurchasePriceCnyPerKwh: "0.1" } };
    await expect(workflow.selectPersonalTariff(copy, record)).rejects.toThrow("PERSONAL_PRICE_AREA_MISMATCH");
    expect(workflow.content.tariffSelection).toBeNull();
  });
});

it("uses VN edition only for new projects and preserves historical CN drafts", async () => {
  const storage = port();
  const cn = new ProjectWorkflow(storage);
  await cn.openDraft("history");
  cn.editProjectName("原项目");
  await cn.saveDraft();
  const vn = new ProjectWorkflow(storage, undefined, "VN");
  await vn.openDraft("new");
  expect(vn.content).toMatchObject({countryCode: "VN"});
  await vn.openDraft("history");
  expect(vn.content).toEqual(cn.content);
});

it("discards pending country selection when CN→VN→CN supersedes its hash", async () => {
  let done!: (hash: string) => void;
  const workflow = new ProjectWorkflow(port(), () => new Promise(resolve => {done = resolve;}));
  await workflow.openDraft("country-race");
  const pending = workflow.selectTariff(resolved("PROXY_TARIFF", {energyPrice: "0"}));
  workflow.editCountry("VN");
  workflow.editCountry("CN");
  done("b".repeat(64));
  expect(await pending).toBe(false);
  expect(workflow.content).toMatchObject({countryCode: "CN", tariffSelection: null, touSelection: null, retailSelection: null});
});
