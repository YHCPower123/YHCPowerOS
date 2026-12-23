import { describe, expect, it } from "vitest";
import formalFixture from "../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import type { VerifiedLocalCatalog } from "./catalogTypes";
import { projectPriceLibrary as uncachedProject, createPriceLibraryProjector, type PriceLibraryQuery } from "./priceLibraryProjection";

function projectPriceLibrary(catalog: VerifiedLocalCatalog, query: PriceLibraryQuery) {
  const actual = createPriceLibraryProjector(catalog)(query);
  expect(actual).toEqual(uncachedProject(catalog, query));
  return actual;
}

const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;
function catalog(): VerifiedLocalCatalog {
  const chunks = Object.fromEntries(Object.entries(formalFixture.catalogs).map(([catalogType, content]) =>
    [catalogType, { contractVersion: "1.0.0", formalRevision: 1, catalogType, ...content }]));
  const local = structuredClone({ packageId: "a".repeat(64), formalRevision: 1, ...chunks }) as unknown as VerifiedLocalCatalog;
  local["proxy-tariffs"].records[0]!.release.validFrom = "2025-12-31T16:00:00Z";
  for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) for (const r of local[type].records)
    Object.assign(r.release, {businessMonth: type === "proxy-tariffs" ? "2026-01" : "2020-01", businessEndMonth: type === "proxy-tariffs" ? "2026-02" : null});
  return local;
}

describe("electricity price library projection", () => {
  it("does not filter a regional TOU by proxy-price enterprise classifications", () => {
    const local = catalog();
    const tou = local["tou-plans"].records[0]!;
    tou.release.sourceRefs = [{ sourceId: "regional-source", sourceTypeCode: "APPROVED_BASE_TABLE", locator: "test/regional" }];
    tou.data.applicableUserCategories = ["旧分类标识"];
    tou.data.applicableUserTypes = ["两部制"];
    const result = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026,
      month: "2026-01", userCategory: "工商业用电", userType: "常规代理购电", billingMode: "两部制", voltageLevel: "1-10千伏" });
    expect(result.tou.map(row => row.value.releaseId)).toEqual([id("10")]);
    expect(result.tou[0]?.intervals.length).toBeGreaterThan(0);
    expect(result.tariff).toEqual([]);
  });

  it("projects country-scoped VN TOU and retail without borrowing 2025 prices for 2026", () => {
    const local = catalog();
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "3.0.0";
    local["geo-grid"].countryTimeZones = [{ countryCode: "CN", timeZone: "Asia/Shanghai" },
      { countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }];
    local["tou-plans"].v4Boundaries = [];
    const source = local["geo-grid"].records[0]!;
    const country = structuredClone(source);
    country.release.categoryCode = "ADMIN_REGION"; country.release.schemaVersion = "2.0.0";
    country.release.objectId = id("70"); country.release.releaseId = id("71");
    country.data = { regionCode: "VN", displayName: "越南", level: "COUNTRY", parentRegionReleaseId: null,
      active: true, timeZone: "Asia/Ho_Chi_Minh" };
    const province = structuredClone(country);
    province.release.objectId = id("72"); province.release.releaseId = id("73");
    province.data = { regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", parentRegionReleaseId: id("71"), active: true };
    const binding = structuredClone(source);
    binding.release.objectId = id("74"); binding.release.releaseId = id("75");
    binding.data = { regionObjectId: id("72"), gridAreaObjectId: null, priceAreaObjectId: id("76"),
      coverageType: "PROVINCE_DEFAULT", isDefault: true };
    const priceArea = structuredClone(country);
    Object.assign(priceArea.release, {categoryCode:"PRICE_AREA", objectId:id("76"), releaseId:"area-base-release"});
    priceArea.data = {priceAreaCode:"VN_TEST", active:true};
    local["geo-grid"].records.push(country, province, binding, priceArea);
    const baseTou = local["tou-plans"].records[0]!;
    const oldTou = structuredClone(baseTou);
    oldTou.release.objectId = id("77"); oldTou.release.releaseId = id("78");
    oldTou.release.businessMonth = "2025-07"; oldTou.release.businessEndMonth = "2026-06";
    oldTou.release.validFrom = "2025-06-30T17:00:00Z"; oldTou.release.validTo = "2026-05-31T17:00:00Z";
    oldTou.release.sourceRefs = [{ sourceId: id("79"), sourceTypeCode: "OFFICIAL_PUBLICATION", locator: "test/old" }];
    oldTou.data.priceAreaObjectId = id("76"); oldTou.data.periods = [{ month: 7, dayTypeCode: "WEEKDAY", startMinute: 570,
      endMinute: 690, tierCode: "PEAK", order: 1 }];
    const newTou = structuredClone(oldTou);
    newTou.release.objectId = id("84"); newTou.release.releaseId = id("85");
    newTou.release.businessMonth = "2026-06"; newTou.release.businessEndMonth = null;
    newTou.release.validFrom = "2026-05-31T17:00:00Z"; newTou.release.validTo = null;
    newTou.data.periods = [{ month: 6, dayTypeCode: "WEEKDAY", startMinute: 1050,
      endMinute: 1350, tierCode: "PEAK", order: 1 }];
    local["tou-plans"].records.push(oldTou, newTou);
    const retail = structuredClone(local["proxy-tariffs"].records[0]!);
    retail.release.categoryCode = "RETAIL_TOU_TARIFF"; retail.release.schemaVersion = "1.0.0";
    retail.release.objectId = id("86"); retail.release.releaseId = id("87");
    retail.release.businessMonth = "2025-07"; retail.release.businessEndMonth = "2025-08";
  retail.release.validFrom = "2025-06-30T17:00:00Z"; retail.release.validTo = "2025-07-31T17:00:00Z";
    retail.data = { countryCode: "VN", priceAreaObjectId: id("76"), priceAreaReleaseId: id("88"), billingPeriod: "2025-07",
      usePurpose: "PRODUCTION", voltageBand: "LT_6_KV", voltageBandLabel: "不足 6 kV", currency: "VND",
      energyUnit: "VND/kWh", taxIncluded: false, rates: [{ tierCode: "PEAK", energyPrice: "3640" }] };
    local["retail-tou-tariffs"] = { contractVersion: "3.0.0", formalRevision: local.formalRevision,
      catalogType: "retail-tou-tariffs", records: [retail] };
    expect(() => projectPriceLibrary(local, { regionObjectId: id("72"), year: 2025, month: "2025-07" }))
      .toThrow("CATALOG_COUNTRY_REQUIRED");
    const july = projectPriceLibrary(local, { countryCode: "VN", regionObjectId: id("72"), year: 2025, month: "2025-07" });
    expect(july.tou.map(row => row.value.releaseId)).toEqual([id("78")]);
    expect(july.retail.map(row => row.value.releaseId)).toEqual([id("87")]);
    const june = projectPriceLibrary(local, { countryCode: "VN", regionObjectId: id("72"), year: 2026, month: "2026-06" });
    expect(june.tou.map(row => row.value.releaseId)).toEqual([id("85")]);
    expect(june.retail).toEqual([]);
    const crossed = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("72"), year: 2025, month: "2025-07" });
    expect(crossed.tou).toEqual([]);
    expect(crossed.retail).toEqual([]);
  });

  it("copies only the selected month and retains exact price-text distinctions", () => {
    const local = catalog();
    local["tou-plans"].records[0]!.data.periods = [
      { month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 30, tierCode: "VALLEY", order: 1 },
      { month: 1, dayTypeCode: "ORDINARY", startMinute: 30, endMinute: 60, tierCode: "FLAT", order: 2 },
      { month: 2, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 60, tierCode: "PEAK", order: 3 },
    ];
    const result = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: "2026-01" });
    expect(result.priceAreaObjectId).toBe(id("05"));
    expect(result.tou.map((row) => row.month)).toEqual(["2026-01"]);
    expect(result.tou[0]?.intervals.map((part) => [part.startMinute, part.endMinute, part.tierCode])).toEqual([
      [0, 30, "VALLEY"], [30, 60, "FLAT"],
    ]);
    expect(result.tariff.map((row) => row.month)).toEqual(["2026-01"]);
    expect(result.tariff[0]?.value.data.rates).toEqual([{ tierCode: "FLAT", energyPrice: "0" }, { tierCode: "PEAK", energyPrice: "0.100000" }]);
    expect(result.tariff[0]?.value.data.capacityPriceCnyPerKvaMonth).toBeNull();
    expect(result.tariff[0]?.value.data.pendingAgencyPriceText).toBe("");
    expect(Object.hasOwn(result.tariff[0]!.value.data, "notProvided")).toBe(false);
  });

  it("all months means only months with actual records, not fabricated twelve-month coverage", () => {
    const local = catalog();
    const result = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: null });
    expect(result.tou.map((row) => row.month)).toEqual(["2026-01"]);
    expect(result.tariff.map((row) => row.month)).toEqual(["2026-01"]);
    expect(result.copyRecordIds.tou).toEqual([id("10")]);
    expect(result.copyRecordIds.tariff).toEqual([id("18")]);
  });

  it("never substitutes another region or a stopped month", () => {
    const local = catalog();
    expect(projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("07"), year: 2026, month: "2026-01" }).copyRecordIds)
      .toEqual({ tou: [], tariff: [] });
    expect(projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: "2026-03" }).tou).toEqual([]);
  });

  it("uses the formal TOU source mapping for a different actual price area", () => {
    const local = catalog();
    local["geo-grid"].records[0]!.data.priceAreaObjectId = id("13");
    const result = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: "2026-01" });
    expect(result.priceAreaObjectId).toBe(id("13"));
    expect(result.tou.map((row) => row.value.releaseId)).toEqual([id("10")]);
    expect(result.tariff).toEqual([]);
  });

  it("keeps distinct tariff classifications and flags a same-key ambiguity", () => {
    const local = catalog();
    const other = structuredClone(local["proxy-tariffs"].records[0]!);
    other.release.objectId = id("32"); other.release.releaseId = id("33");
    other.data.userCategory = "居民生活用电";
    local["proxy-tariffs"].records.push(other);
    const distinct = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: "2026-01" });
    expect(distinct.tariff.map((row) => row.value.data.userCategory).sort()).toEqual(["居民生活用电", "工商业用电"]);
    expect(distinct.ambiguous).toEqual([]);
    other.data.userCategory = "工商业用电";
    const conflict = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: "2026-01" });
    expect(conflict.ambiguous).toContain("2026-01:PROXY_TARIFF");
    expect(conflict.copyRecordIds.tariff).toEqual([]);
  });

  it("uses the explicitly chosen actual price area to disambiguate regional bindings", () => {
    const local = catalog();
    const alternative = structuredClone(local["geo-grid"].records[0]!);
    alternative.release.objectId = id("44"); alternative.release.releaseId = id("45");
    alternative.data.priceAreaObjectId = id("46");
    local["geo-grid"].records.push(alternative);
    expect(projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), year: 2026, month: "2026-01" }).tariff).toEqual([]);
    const chosen = projectPriceLibrary(local, { countryCode: "CN", regionObjectId: id("04"), priceAreaObjectId: id("05"), year: 2026, month: "2026-01" });
    expect(chosen.priceAreaObjectId).toBe(id("05"));
    expect(chosen.tariff).toHaveLength(1);
  });
});

it('uses month-specific actual areas across an annual query and does not filter nullable city text',async()=>{
 const {annualAreaChangeCatalog}=await import('./priceLibraryProjectionFixtures');
 const {createPriceLibraryProjector}=await import('./priceLibraryProjection');
 const c=annualAreaChangeCatalog();const query={countryCode:'CN',regionObjectId:'county',year:2026,month:null,city:'东莞市'};
 const result=projectPriceLibrary(c,query);
 expect(result.tariff.map(r=>r.month)).toEqual(['2026-07','2026-08','2026-09']);
 expect(result.tou.map(r=>r.month)).toContain('2026-10');
 expect(result.ambiguous).toEqual([]);
 expect(result.priceAreaObjectId).toBeNull(); // A personal-copy contract has one area, so annual mixed-area copying must not mislabel it.
 expect(result.priceAreaByMonth['2026-08']).toBe('area-next');
 expect(createPriceLibraryProjector(c)(query)).toEqual(result);
 const october=projectPriceLibrary(c,{...query,month:'2026-10'});
 expect(october.tariff).toEqual([]);expect(october.tou).toHaveLength(1);
});
