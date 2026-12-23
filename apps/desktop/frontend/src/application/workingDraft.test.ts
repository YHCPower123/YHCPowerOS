import { describe, expect, it } from "vitest";
import { decodeDraftContentV1, decodeDraftContent, emptyDraftContentV1, asDraftContentV2, asDraftContentV3, asDraftContentV4 } from "./workingDraft";

describe("projectless draft content", () => {
  it("starts with only the two approved editable fields", () => {
    expect(emptyDraftContentV1()).toEqual({ schemaVersion: 1, objectiveText: "", projectName: "" });
  });

  it("round-trips Chinese text and distinguishes blank fields", () => {
    expect(decodeDraftContentV1({ schemaVersion: 1, objectiveText: "惠州园区\n储能", projectName: "" }))
      .toEqual({ schemaVersion: 1, objectiveText: "惠州园区\n储能", projectName: "" });
    expect(() => decodeDraftContentV1({ schemaVersion: 1, objectiveText: null, projectName: "" })).toThrow();
    expect(() => decodeDraftContentV1({ schemaVersion: 1, objectiveText: "", projectName: "", fakeResult: 123 })).toThrow();
  });
});

describe("versioned working draft choices", () => {
  const selection = {
    source: "PLATFORM", packageId: "a".repeat(64), objectId: "o", releaseId: "r",
    schemaVersion: "3.0.0", categoryCode: "PROXY_TARIFF", scopeType: "GLOBAL",
    validFrom: "2025-12-31T16:00:00Z", validTo: null,
    sourceRefs: [{ locator: "source!A2" }], contentHash: "b".repeat(64),
    data: { rates: [{ tierCode: "FLAT", energyPrice: "0" }, { tierCode: "PEAK", energyPrice: "0.100000" }],
      capacityPriceCnyPerKvaMonth: null, pendingAgencyPriceText: "" },
  } as const;

  it("reopens a VN V4 choice with independent retail identity and rejects country/area mismatches", () => {
    const geo = { ...selection, categoryCode: "REGION_PRICE_AREA_BINDING", data: { priceAreaObjectId: "vn-area" } };
    const retail = { ...selection, categoryCode: "RETAIL_TOU_TARIFF", data: { countryCode: "VN",
      priceAreaObjectId: "vn-area", billingPeriod: "2025-07", currency: "VND", energyUnit: "VND/kWh",
      rates: [{ tierCode: "PEAK", energyPrice: "3640" }] } };
    const content = { schemaVersion: 4, countryCode: "VN", objectiveText: "", projectName: "河内项目",
      geoSelection: geo, touSelection: null, tariffSelection: null, retailSelection: retail };
    const decoded = decodeDraftContent(content);
    expect(decoded).toEqual(content);
    expect(asDraftContentV4(decoded)).toEqual(content);
    expect(() => decodeDraftContent({ ...content, countryCode: "CN" })).toThrow("DRAFT_CONTENT_INVALID");
    expect(() => decodeDraftContent({ ...content, retailSelection: { ...retail, data: { ...retail.data, priceAreaObjectId: "other" } } }))
      .toThrow("DRAFT_CONTENT_INVALID");
    expect(() => decodeDraftContent({ ...content, tariffSelection: selection })).toThrow("DRAFT_CONTENT_INVALID");
    expect(asDraftContentV4(decodeDraftContent({ schemaVersion: 3, objectiveText: "旧", projectName: "",
      geoSelection: null, touSelection: null, tariffSelection: null })).countryCode).toBe("CN");
  });

  it("reopens V1 without invented selections or zero defaults", () => {
    const old = decodeDraftContent({ schemaVersion: 1, objectiveText: "原草稿", projectName: "" });
    expect(old.schemaVersion).toBe(1);
    expect(asDraftContentV2(old)).toEqual({ schemaVersion: 2, objectiveText: "原草稿", projectName: "",
      geoSelection: null, touSelection: null, tariffSelection: null });
  });

  it("keeps GEO, TOU and tariff choices independent and preserves null/empty/string-zero", () => {
    const draft = decodeDraftContent({ schemaVersion: 2, objectiveText: "", projectName: "惠州园区",
      geoSelection: null, touSelection: null, tariffSelection: selection });
    expect(draft.schemaVersion).toBe(2);
    if (draft.schemaVersion === 2) {
      expect(draft.geoSelection).toBeNull();
      expect(draft.touSelection).toBeNull();
      expect(draft.tariffSelection?.data).toEqual(selection.data);
      expect(draft.tariffSelection?.contentHash).toBe("b".repeat(64));
    }
    expect(() => decodeDraftContent({ ...draft, fakeVersion: 1 })).toThrow("DRAFT_CONTENT_INVALID");
    expect(() => decodeDraftContent({ ...draft, tariffSelection: { ...selection, contentHash: "bad" } })).toThrow("DRAFT_CONTENT_INVALID");
  });

  it("decodes a personal V3 snapshot while V1 and V2 remain readable", () => {
    const personal = { source: "PERSONAL", copyId: "copy-1", copyRevision: 2, priceAreaObjectId: "area-1",
      packageId: "a".repeat(64), objectId: "tariff-object", releaseId: "tariff-r1", schemaVersion: "3.0.0",
      categoryCode: "PROXY_TARIFF", scopeType: "GLOBAL", validFrom: "2025-12-31T16:00:00Z", validTo: null,
      sourceRefs: [{ locator: "source!A2" }], month: "2026-01",
      sourceRelease: { releaseId: "tariff-r1", categoryCode: "PROXY_TARIFF", sourceRefs: [{ locator: "source!A2" }] },
      contentHash: "b".repeat(64), data: { agencyPurchasePriceCnyPerKwh: "0", capacityPriceCnyPerKvaMonth: null, pendingAgencyPriceText: "" } } as const;
    const decoded = decodeDraftContent({ schemaVersion: 3, objectiveText: "", projectName: "惠州园区",
      geoSelection: null, touSelection: null, tariffSelection: personal });
    expect(decoded.schemaVersion).toBe(3);
    if (decoded.schemaVersion === 3) {
      expect(decoded.tariffSelection).toEqual(personal);
      expect(decoded.touSelection).toBeNull();
    }
    const legacy = { ...personal } as Record<string, unknown>;
    delete legacy.priceAreaObjectId;
    const legacyDraft = decodeDraftContent({ schemaVersion: 3, objectiveText: "旧个人草稿", projectName: "",
      geoSelection: null, touSelection: null, tariffSelection: legacy });
    expect(legacyDraft.schemaVersion === 3 && legacyDraft.tariffSelection?.source === "PERSONAL"
      && legacyDraft.tariffSelection.priceAreaObjectId).toBe("");
    expect(asDraftContentV3(decodeDraftContent({ schemaVersion: 2, objectiveText: "旧", projectName: "",
      geoSelection: null, touSelection: null, tariffSelection: selection })).tariffSelection?.source).toBe("PLATFORM");
    expect(() => decodeDraftContent({ schemaVersion: 3, objectiveText: "", projectName: "",
      geoSelection: null, touSelection: null, tariffSelection: { ...personal, copyRevision: 0 } })).toThrow("DRAFT_CONTENT_INVALID");
  });
});

it("rejects forged cross-area new selections but permits unchanged legacy name-only save", async () => {
  const { validateDraftTransition } = await import("./workingDraft");
  const value = {source: "PLATFORM", packageId: "a".repeat(64), objectId: "obj", releaseId: "rel",
    schemaVersion: "3.0.0", categoryCode: "TOU_PLAN", scopeType: "GLOBAL", validFrom: "2026-01-01T00:00:00Z",
    validTo: null, sourceRefs: [], contentHash: "b".repeat(64), data: {priceAreaObjectId: "A"}};
  const old: any = {schemaVersion: 2, objectiveText: "", projectName: "old", geoSelection: {...value,
    categoryCode: "REGION_PRICE_AREA_BINDING"}, touSelection: value, tariffSelection: null};
  expect(() => validateDraftTransition({...old, projectName: "new"}, old)).not.toThrow();
  expect(() => validateDraftTransition({...old, geoSelection: {...old.geoSelection, data: {priceAreaObjectId: "B"}}}, old)).toThrow();
  expect(() => validateDraftTransition(old, null)).toThrow();
  const context = {countryCode: "CN", month: "2026-01", targetPriceAreaObjectId: "A", sourcePriceAreaObjectId: "A"};
  const fresh = {...old, geoSelection: {...old.geoSelection, selectionContext: context}, touSelection: {...value, selectionContext: context}};
  expect(() => validateDraftTransition(fresh, null)).not.toThrow();
  fresh.touSelection.selectionContext.sourcePriceAreaObjectId = "forged";
  expect(() => validateDraftTransition(fresh, null)).toThrow();
});
