import { describe, expect, it } from "vitest";
import fixture from "../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import { resolveGeo, resolveProxyTariff, resolveTou } from "./catalogResolver";
import type { VerifiedLocalCatalog } from "./catalogTypes";

// RED preparation only. Month fields follow approved semantics; rebase this test
// fixture onto Backend's exact envelope on handoff, without publishing a guessed DTO.
const area = "00000000-0000-4000-8000-000000000005";
const region = "00000000-0000-4000-8000-000000000004";
function local(): VerifiedLocalCatalog {
  const chunks = Object.fromEntries(Object.entries(fixture.catalogs).map(([catalogType, content]) =>
    [catalogType, { contractVersion: "1.0.0", formalRevision: 1, catalogType, ...content }]));
  const result = structuredClone({ packageId: "a".repeat(64), formalRevision: 1, ...chunks }) as unknown as VerifiedLocalCatalog;
  result["geo-grid"].absences = [];
  result["tou-plans"].absences = [];
  result["tou-plans"].monthlyStops = [];
  result["tou-plans"].sourceMappings = [];
  const tou = result["tou-plans"].records[0]!;
  Object.assign(tou.release, { businessMonth: "2026-01", businessEndMonth: null, stoppedFromMonth: null });
  tou.data.periods.push(
    { month: 6, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "FLAT", order: 2 },
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 1440, tierCode: "PEAK", order: 3 },
  );
  return result;
}
const query = { countryCode: "CN", priceAreaObjectId: area, month: "2026-01" };

describe("approved explicit business month consumer refactor - pending Backend handoff", () => {
  it("uses the explicit January business month instead of the technical release timestamp", () => {
    const catalog = local();
    catalog["tou-plans"].records[0]!.release.validFrom = "2026-09-23T19:55:34Z";
    expect(resolveTou(query, catalog).status).toBe("RESOLVED");
  });

  it("keeps June readable but does not extend an old segment into deleted July", () => {
    const catalog = local();
    Object.assign(catalog["tou-plans"].records[0]!.release, { businessEndMonth: "2026-07" });
    expect(resolveTou({ ...query, month: "2026-06" }, catalog).status).toBe("RESOLVED");
    expect(resolveTou({ ...query, month: "2026-07" }, catalog).status).toBe("MISSING");
  });

  it("returns STOPPED starting from the explicit stop month without losing June", () => {
    const catalog = local();
    Object.assign(catalog["tou-plans"].records[0]!.release, { stoppedFromMonth: "2026-07" });
    expect(resolveTou({ ...query, month: "2026-06" }, catalog).status).toBe("RESOLVED");
    expect(resolveTou({ ...query, month: "2026-07" }, catalog).status).toBe("STOPPED");
  });

  it("does not constrain TOU by enterprise classification or voltage", () => {
    const catalog = local();
    const record = catalog["tou-plans"].records[0]!;
    record.release.sourceRefs[0]!.sourceTypeCode = "PUBLISHED_RULE";
    record.data.applicableUserCategories = ["大工业用电"];
    record.data.applicableUserTypes = ["其他用户"];
    expect(resolveTou({ ...query, userCategory: "工商业用电", userType: "常规代理购电",
      billingMode: "两部制", voltageLevel: "1-10千伏" }, catalog).status).toBe("RESOLVED");
  });

  it("requires an explicit country even when the installed chunk predates country metadata", () => {
    expect(resolveGeo({ regionObjectId: region, month: "2026-01" }, local()).status).toBe("UNRESOLVED");
  });

  it("reads the exact January tariff and preserves zero without an eight-hour conversion", () => {
    const catalog = local();
    Object.assign(catalog["proxy-tariffs"].records[0]!.release,
      { businessMonth: "2026-01", businessEndMonth: "2026-02", stoppedFromMonth: null });
    const result = resolveProxyTariff({ ...query, userCategory: "工商业用电", userType: "常规代理购电",
      voltageLevel: "10千伏", billingMode: "单一制" }, catalog);
    expect(result.status).toBe("RESOLVED");
    if (result.status === "RESOLVED") expect(result.value.data.rates[0].energyPrice).toBe("0");
  });
});

import shared from "../../../../../tests/fixtures/catalog-current-behavior.json";
import { ProjectWorkflow } from "./projectWorkflow";
import { UnassignedDraftWorkflow } from "./unassignedDraftWorkflow";
import { decodeDraftContent } from "./workingDraft";

it("consumes the stage2 exact API/chunk record without countryTimeZones", () => {
  const e = shared.stage2DeliveryEvidence;
  const catalog = local();
  catalog.packageId = e.manifest.packageId;
  catalog.formalRevision = e.manifest.formalRevision;
  catalog["proxy-tariffs"] = structuredClone(e.proxyChunk) as typeof catalog["proxy-tariffs"];
  const result = resolveProxyTariff({ countryCode: e.countryCode,
    priceAreaObjectId: e.request.query.priceAreaObjectId, month: e.month }, catalog);
  expect(result.status).toBe(e.response.status);
  if (result.status !== "RESOLVED") throw new Error("EXPECTED_RESOLVED");
  expect(result.value.data).toEqual(e.response.record.data);
  expect(result.value.selectionContext).toEqual({ countryCode: e.countryCode, month: e.month,
    targetPriceAreaObjectId: e.request.query.priceAreaObjectId, sourcePriceAreaObjectId: e.request.query.priceAreaObjectId });
});

for (const entry of ["PROJECT", "UNASSIGNED_DRAFT"]) {
  it(`${entry} clears old PLATFORM selections on same-country area change`, async () => {
    const c = shared.cases.find(c => c.caseId === "switch-area-invalid-platform")!;
    const input = c.input as { from: string; to: string };
    const workflow = entry === "PROJECT"
      ? new ProjectWorkflow({ open: async () => null, save: async () => { throw new Error("unused"); } }, async () => "b".repeat(64))
      : new UnassignedDraftWorkflow({ openActive: async () => null, save: async () => { throw new Error("unused"); } }, async () => "b".repeat(64));
    if (workflow instanceof ProjectWorkflow) await workflow.openDraft("test");
    const catalog = local();
    const record = catalog["tou-plans"].records[0]!;
    record.data.priceAreaObjectId = input.from;
    const geo = (area: string) => ({ status: "RESOLVED" as const, value: {
      packageId: catalog.packageId, ...record.release, categoryCode: "REGION_PRICE_AREA_BINDING",
      data: { priceAreaObjectId: area }, selectionContext: {countryCode: "CN", month: "2026-01",
        targetPriceAreaObjectId: area, sourcePriceAreaObjectId: area} } });
    await workflow.selectGeo(geo(input.from), "CN");
    await workflow.selectTou(resolveTou({...query, priceAreaObjectId: input.from}, catalog));
    await workflow.selectGeo(geo(input.to), "CN");
    expect(workflow.content.schemaVersion).not.toBe(1);
    expect((workflow.content as any).touSelection).toBeNull();
  });
}

it("keeps legitimate shared source proof and exact selection through draft decoding", async () => {
  const c = shared.cases.find(c => c.caseId === "legitimate-shared-source")!;
  const context = (c.input as any).selectionContext;
  const catalog = local();
  catalog["tou-plans"].sourceMappings = [{ targetPriceAreaObjectId: context.targetPriceAreaObjectId,
    sourcePriceAreaObjectId: context.sourcePriceAreaObjectId }];
  catalog["tou-plans"].records[0]!.data.priceAreaObjectId = context.sourcePriceAreaObjectId;
  const result = resolveTou({ countryCode: context.countryCode, priceAreaObjectId: context.targetPriceAreaObjectId, month: context.month }, catalog);
  expect(result.status).toBe("RESOLVED");
  if(result.status !== "RESOLVED") return;
  expect(result.value.selectionContext).toEqual((c.expected as any).savedContext);
  const {snapshot} = await import("./projectWorkflow");
  const selected = snapshot(result.value, "b".repeat(64));
  const draft = decodeDraftContent({schemaVersion: 2, objectiveText: "", projectName: "", geoSelection: null,
    touSelection: selected, tariffSelection: null});
  expect((draft as any).touSelection.selectionContext).toEqual(context);
});
