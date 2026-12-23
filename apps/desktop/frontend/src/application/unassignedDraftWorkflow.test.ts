import { describe, expect, it } from "vitest";
import { UnassignedDraftWorkflow, type UnassignedDraftPort } from "./unassignedDraftWorkflow";
import type { LocalUnassignedDraft } from "./workingDraft";
import type { PersonalPriceCopy, PersonalPriceRecord } from "./personalPriceLibrary";

function inMemoryPort(): UnassignedDraftPort {
  let saved: LocalUnassignedDraft | null = null;
  return {
    async openActive() { return saved; },
    async save(expectedRevision, content) {
      if (expectedRevision !== (saved?.revision ?? null)) throw new Error("DRAFT_REVISION_CONFLICT");
      saved = {
        scratchId: "11111111-1111-4111-8111-111111111111",
        revision: (saved?.revision ?? 0) + 1,
        savedAt: "2026-09-29T05:00:00.000Z",
        content: { ...content },
      };
      return saved;
    },
  };
}

describe("unassigned draft workflow", () => {
  it("reopens a country-only edit in a projectless draft", async () => {
    const storage = inMemoryPort();
    const first = new UnassignedDraftWorkflow(storage);
    first.editCountry("VN");
    await first.save();
    const reopened = new UnassignedDraftWorkflow(storage);
    await reopened.load();
    expect(reopened.content).toMatchObject({ schemaVersion: 4, countryCode: "VN",
      geoSelection: null, touSelection: null, tariffSelection: null, retailSelection: null });
    reopened.editCountry("TH");
    await reopened.save();
    const another = new UnassignedDraftWorkflow(storage);
    await another.load();
    expect(another.content).toMatchObject({ schemaVersion: 4, countryCode: "TH" });
  });
  it("keeps VN country and a selected retail month in a reopenable projectless draft", async () => {
    const storage = inMemoryPort();
    const first = new UnassignedDraftWorkflow(storage, async () => "b".repeat(64));
    const value = (categoryCode: string, data: Record<string, unknown>) => ({ status: "RESOLVED" as const,
      value: { packageId: "a".repeat(64), objectId: categoryCode, releaseId: `${categoryCode}-release`,
        schemaVersion: "1.0.0", categoryCode, scopeType: "GLOBAL" as const,
        validFrom: "2025-06-30T17:00:00Z", validTo: null, sourceRefs: [], data, selectionContext: {countryCode: "VN", month: String(data.billingPeriod ?? "2025-07"),
          targetPriceAreaObjectId: String(data.priceAreaObjectId), sourcePriceAreaObjectId: String(data.priceAreaObjectId)} } });
    await first.selectGeo(value("REGION_PRICE_AREA_BINDING", { priceAreaObjectId: "vn-area" }), "VN");
    await first.selectRetail(value("RETAIL_TOU_TARIFF", { countryCode: "VN", priceAreaObjectId: "vn-area",
      billingPeriod: "2025-07", currency: "VND", energyUnit: "VND/kWh", rates: [{ tierCode: "PEAK", energyPrice: "3640" }] }));
    await first.save();
    const reopened = new UnassignedDraftWorkflow(storage);
    await reopened.load();
    expect(reopened.content.schemaVersion).toBe(4);
    if (reopened.content.schemaVersion !== 4) throw new Error("TEST_DRAFT_NOT_V4");
    expect(reopened.content.countryCode).toBe("VN");
    expect(reopened.content.retailSelection?.data.rates).toEqual([{ tierCode: "PEAK", energyPrice: "3640" }]);
  });

  it("saves both mode inputs and reopens them without a project", async () => {
    const port = inMemoryPort();
    const first = new UnassignedDraftWorkflow(port);
    first.editObjective("广东惠州园区的负荷与储能需求");
    first.editProjectName("惠州园区");
    const receipt = await first.save();
    expect(receipt.revision).toBe(1);

    const reopened = new UnassignedDraftWorkflow(port);
    await reopened.load();
    expect(reopened.content).toEqual({ schemaVersion: 1, objectiveText: "广东惠州园区的负荷与储能需求", projectName: "惠州园区" });
    expect(reopened.scratchId).toBe(receipt.scratchId);
    expect(reopened.dirty).toBe(false);
  });

  it("keeps an unsaved edit after a revision conflict", async () => {
    const port = inMemoryPort();
    const stale = new UnassignedDraftWorkflow(port);
    const current = new UnassignedDraftWorkflow(port);
    await stale.load();
    await current.load();
    current.editObjective("newer");
    await current.save();
    stale.editObjective("mine");
    await expect(stale.save()).rejects.toThrow("DRAFT_REVISION_CONFLICT");
    expect(stale.content.objectiveText).toBe("mine");
    expect(stale.dirty).toBe(true);
  });

  it("saves formal choices with exact source/value in a projectless local draft", async () => {
    const storage = inMemoryPort();
    const first = new UnassignedDraftWorkflow(storage, async () => "b".repeat(64));
    first.editProjectName("未放入项目的草稿");
    await first.selectTariff({ status: "RESOLVED", value: {
      packageId: "a".repeat(64), objectId: "tariff", releaseId: "release-1",
      schemaVersion: "3.0.0", categoryCode: "PROXY_TARIFF", scopeType: "GLOBAL",
      validFrom: "2026-01-01T00:00:00Z", validTo: null, sourceRefs: [{ locator: "official" }],
      data: { priceAreaObjectId: "area", rate: "0", capacity: null, sourceText: "", precise: "0.100000" },
      selectionContext: {countryCode:"CN", month:"2026-01",targetPriceAreaObjectId:"area",sourcePriceAreaObjectId:"area"},
    } });
    await first.save();
    const reopened = new UnassignedDraftWorkflow(storage);
    await reopened.load();
    expect(reopened.scratchId).toBe(first.scratchId);
    expect(reopened.content.schemaVersion).toBe(2);
    if (reopened.content.schemaVersion === 2) {
      expect(reopened.content.tariffSelection?.releaseId).toBe("release-1");
      expect(reopened.content.tariffSelection?.data).toEqual({ priceAreaObjectId: "area", rate: "0", capacity: null, sourceText: "", precise: "0.100000" });
      expect(reopened.content.geoSelection).toBeNull();
    }
  });

  it("reopens a personal TOU value in a projectless local draft", async () => {
    const storage = inMemoryPort();
    const record: PersonalPriceRecord = { catalogType: "tou-plans", month: "2026-01",
      sourceRelease: { releaseId: "tou-r1", objectId: "tou-object", categoryCode: "TOU_PLAN", schemaVersion: "3.0.0", scopeType: "GLOBAL",
        validFrom: "2025-12-31T16:00:00Z", validTo: null, sourceRefs: [{ locator: "source" }] },
      data: { priceAreaObjectId: "area", periods: [{ month: 1, startMinute: 0, endMinute: 30, tierCode: "VALLEY" }] } };
    const copy: PersonalPriceCopy = { copyId: "copy-2", revision: 4, displayName: "我的分时", sourcePackageId: "a".repeat(64),
      regionObjectId: "region", priceAreaObjectId: "area", filter: {} as PersonalPriceCopy["filter"], records: [record],
      createdAt: "2026-09-29T00:00:00Z", updatedAt: "2026-09-29T00:00:00Z" };
    const first = new UnassignedDraftWorkflow(storage, async () => "b".repeat(64));
    expect(await first.selectPersonalTou(copy, record)).toBe(true);
    await first.save();
    copy.records.length = 0;
    const reopened = new UnassignedDraftWorkflow(storage);
    await reopened.load();
    expect(reopened.content.schemaVersion).toBe(3);
    if (reopened.content.schemaVersion === 3) {
      expect(reopened.content.touSelection?.source).toBe("PERSONAL");
      expect(reopened.content.touSelection?.data.periods).toEqual([{ month: 1, startMinute: 0, endMinute: 30, tierCode: "VALLEY" }]);
    }
  });

  it("rejects a personal price from another selected GEO area in a projectless draft", async () => {
    const workflow = new UnassignedDraftWorkflow(inMemoryPort(), async () => "b".repeat(64));
    await workflow.selectGeo({ status: "RESOLVED", value: { packageId: "a".repeat(64), objectId: "binding",
      releaseId: "geo-1", schemaVersion: "2.0.0", categoryCode: "REGION_PRICE_AREA_BINDING", scopeType: "GLOBAL",
      validFrom: "2026-01-01", validTo: null, sourceRefs: [], data: { priceAreaObjectId: "area-current" }, selectionContext: {countryCode: "CN", month: "2026-01", targetPriceAreaObjectId: "area-current",sourcePriceAreaObjectId:"area-current"} } });
    const copy: PersonalPriceCopy = { copyId: "copy-other", revision: 1, displayName: "外区价", sourcePackageId: "a".repeat(64),
      regionObjectId: "other", priceAreaObjectId: "area-other", filter: {} as PersonalPriceCopy["filter"],
      records: [], createdAt: "2026-09-29", updatedAt: "2026-09-29" };
    const record: PersonalPriceRecord = { catalogType: "tou-plans", month: "2026-01", sourceRelease: { releaseId: "tou-other" }, data: {} };
    await expect(workflow.selectPersonalTou(copy, record)).rejects.toThrow("PERSONAL_PRICE_AREA_MISMATCH");
    expect(workflow.content.schemaVersion).toBe(2);
  });
});

it("retains a saved CN scratch draft when opened by the VN edition", async () => {
  const storage = inMemoryPort();
  const cn = new UnassignedDraftWorkflow(storage);
  cn.editProjectName("历史草稿");
  await cn.save();
  const vn = new UnassignedDraftWorkflow(storage, undefined, "VN");
  expect(vn.content).toMatchObject({countryCode: "VN"});
  await vn.load();
  expect(vn.content).toEqual(cn.content);
});
