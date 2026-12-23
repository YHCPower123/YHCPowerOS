import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import formalFixture from "../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import { resolveGeo, resolveTou, resolveProxyTariff, resolveRetailTouTariff, chinaMonthWindow, countryMonthWindow } from "./catalogResolver";
import type { VerifiedLocalCatalog } from "./catalogTypes";

const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;
function catalog(): VerifiedLocalCatalog {
  const chunks = Object.fromEntries(Object.entries(formalFixture.catalogs).map(([catalogType, content]) =>
    [catalogType, { contractVersion: "1.0.0", formalRevision: 1, catalogType, ...content }]));
  const local = structuredClone({ packageId: "a".repeat(64), formalRevision: 1, ...chunks }) as unknown as VerifiedLocalCatalog;
  for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) for (const r of local[type].records)
    Object.assign(r.release, {businessMonth: type === "proxy-tariffs" ? "2026-01" : "2020-01", businessEndMonth: type === "proxy-tariffs" ? "2026-02" : null});
  return local;
}

function v2Catalog(): VerifiedLocalCatalog {
  const local = catalog();
  for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "2.0.0";
  const base = local["tou-plans"].records[0]!;
  base.data.periods.push({ month: 2, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 1440, tierCode: "FLAT", order: 2 });
  local["tou-plans"].sourceMappings!.push({ targetPriceAreaObjectId: id("41"), sourcePriceAreaObjectId: id("05") });
  const exact = structuredClone(base);
  exact.release.objectId = id("42");
  exact.release.releaseId = id("43");
  exact.release.schemaVersion = "4.0.0";
  exact.release.validFrom = "2025-12-31T16:00:00Z";
  exact.release.touPublishOrder = 8;
  exact.data = { priceAreaObjectId: id("13"), priceAreaReleaseId: id("44"), displayName: "目标区域精确时段",
    userCategory: "工商业用电", userType: "常规代理购电", billingMode: "单一制", voltageLevel: "10千伏",
    periods: [{ month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 1440, tierCode: "PEAK", order: 1 }] };
  local["tou-plans"].records.push(exact);
  Object.assign(local["tou-plans"], { v4Boundaries: [] });
  return local;
}

const exactQuery = { countryCode: "CN", priceAreaObjectId: id("13"), month: "2026-01", userCategory: "工商业用电",
  userType: "常规代理购电", billingMode: "单一制", voltageLevel: "10千伏" };

describe("formal local catalog resolvers", () => {
  it("projects explicit calendar month independently of optional country timezone metadata", () => {
    const local = v2Catalog();
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "3.0.0";
    local["geo-grid"].countryTimeZones = [{ countryCode: "CN", timeZone: "Asia/Shanghai" },
      { countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }];
    expect(countryMonthWindow("2025-07", "VN", local)).toEqual({
      start: "2025-07-01T00:00:00.000Z", end: "2025-08-01T00:00:00.000Z",
    });
    expect(countryMonthWindow("2025-07", "CN", local)).toEqual(chinaMonthWindow("2025-07"));
    expect(countryMonthWindow("2025-07", "ZZ", local)).toEqual(chinaMonthWindow("2025-07"));
  });

  it("resolves independent VN retail price only for its exact published month and voltage band", () => {
    const local = v2Catalog();
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "3.0.0";
    local["geo-grid"].countryTimeZones = [{ countryCode: "CN", timeZone: "Asia/Shanghai" },
      { countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }];
    const record = structuredClone(local["proxy-tariffs"].records[0]!);
    record.release.categoryCode = "RETAIL_TOU_TARIFF";
    record.release.schemaVersion = "1.0.0";
    record.release.businessMonth = "2025-07"; record.release.businessEndMonth = "2025-08";
    record.release.validFrom = "2025-06-30T17:00:00Z";
    record.release.validTo = "2025-07-31T17:00:00Z";
    record.data = { countryCode: "VN", priceAreaObjectId: id("72"), priceAreaReleaseId: id("73"),
      billingPeriod: "2025-07", usePurpose: "PRODUCTION", voltageBand: "LT_6_KV",
      voltageBandLabel: "不足 6 kV", currency: "VND", energyUnit: "VND/kWh", taxIncluded: false,
      rates: [{ tierCode: "PEAK", energyPrice: "3640" }, { tierCode: "FLAT", energyPrice: "1987" },
        { tierCode: "VALLEY", energyPrice: "1300" }] };
    local["retail-tou-tariffs"] = { contractVersion: "3.0.0", formalRevision: local.formalRevision,
      catalogType: "retail-tou-tariffs", records: [record] };
    const query = { countryCode: "VN", priceAreaObjectId: id("72"), month: "2025-07", usePurpose: "PRODUCTION" as const, voltageBand: "LT_6_KV" };
    const found = resolveRetailTouTariff(query, local);
    expect(found.status).toBe("RESOLVED");
    if (found.status === "RESOLVED") expect(found.value.data.rates[0].energyPrice).toBe("3640");
    expect(resolveRetailTouTariff({ ...query, month: "2026-06" }, local).status).toBe("MISSING");
    expect(resolveRetailTouTariff({ ...query, countryCode: "CN" }, local).status).toBe("MISSING");
    expect(resolveRetailTouTariff({ ...query, voltageBand: "GT_35_KV" }, local).status).toBe("MISSING");
  });

  it("does not borrow the CN clock or a different country's region for a V3 query", () => {
    const local = v2Catalog();
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "3.0.0";
    local["geo-grid"].countryTimeZones = [{ countryCode: "CN", timeZone: "Asia/Shanghai" },
      { countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }];
    const country = structuredClone(local["geo-grid"].records[0]!);
    country.release.objectId = id("80"); country.release.releaseId = id("81");
    country.release.categoryCode = "ADMIN_REGION"; country.release.schemaVersion = "2.0.0";
    country.release.validFrom = "2024-01-01T00:00:00Z"; country.release.validTo = null;
    country.data = { regionCode: "VN", displayName: "越南", level: "COUNTRY", parentRegionReleaseId: null, active: true, timeZone: "Asia/Ho_Chi_Minh" };
    const province = structuredClone(country);
    province.release.objectId = id("82"); province.release.releaseId = id("83");
    province.data = { regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", parentRegionReleaseId: id("81"), active: true };
    local["geo-grid"].records.push(country, province);
    expect(resolveGeo({ regionObjectId: id("82"), month: "2025-07", countryCode: "CN" }, local)).toEqual({
      status: "MISSING", reason: "CATALOG_COUNTRY_REGION_MISMATCH",
    });
    expect(resolveGeo({ regionObjectId: id("82"), month: "2025-07", countryCode: "VN" }, local).status).not.toBe("UNRESOLVED");
    expect(resolveGeo({ regionObjectId: id("82"), month: "2025-07" }, local)).toEqual({
      status: "UNRESOLVED", reason: "CATALOG_COUNTRY_REQUIRED",
    });
  });

  it("uses current formal region identity before its technical publication date while preserving binding validity", () => {
    const local = v2Catalog();
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) local[type].contractVersion = "3.0.0";
    local["geo-grid"].countryTimeZones = [{ countryCode: "CN", timeZone: "Asia/Shanghai" },
      { countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }];
    const source = local["geo-grid"].records[0]!;
    const country = structuredClone(source);
    country.release.categoryCode = "ADMIN_REGION";
    country.release.schemaVersion = "2.0.0";
    country.release.objectId = id("80");
    country.release.releaseId = id("81");
    country.release.validFrom = "2026-09-23T19:55:34Z";
    country.data = { regionCode: "CN", displayName: "中国", level: "COUNTRY", parentRegionReleaseId: null, active: true };
    const province = structuredClone(country);
    province.release.objectId = id("04");
    province.release.releaseId = id("82");
    province.data = { regionCode: "CN_P_34", displayName: "安徽省", level: "PROVINCE", parentRegionReleaseId: id("81"), active: true };
    const vnCountry = structuredClone(country);
    vnCountry.release.objectId = id("83");
    vnCountry.release.releaseId = id("84");
    vnCountry.data = { regionCode: "VN", displayName: "越南", level: "COUNTRY", parentRegionReleaseId: null, active: true };
    const vnProvince = structuredClone(vnCountry);
    vnProvince.release.objectId = id("72");
    vnProvince.release.releaseId = id("85");
    vnProvince.data = { regionCode: "VN_HN", displayName: "河内市", level: "PROVINCE", parentRegionReleaseId: id("84"), active: true };
    const vnBinding = structuredClone(source);
    vnBinding.release.objectId = id("86");
    vnBinding.release.releaseId = id("87");
    vnBinding.data = { regionObjectId: id("72"), gridAreaObjectId: null, priceAreaObjectId: id("73"),
      coverageType: "PROVINCE_DEFAULT", isDefault: true };
    local["geo-grid"].records.push(country, province, vnCountry, vnProvince, vnBinding);
    for (const areaId of [id("05"), id("73")]) {
      const base = structuredClone(country);
      Object.assign(base.release, {categoryCode:"PRICE_AREA", objectId:areaId, releaseId:`base-${areaId}`});
      base.data = {priceAreaCode:areaId, active:true};
      local["geo-grid"].records.push(base);
    }

    // This test isolates technical identity dates, with actual test-only prices in each business month.
    for (const month of ["2026-09", "2026-10"]) {
      const price=structuredClone(local['proxy-tariffs'].records[0]!);
      price.release.objectId+=month;price.release.releaseId+=month;
      price.release.businessMonth=month;price.release.businessEndMonth=null;price.data.billingPeriod=month;
      local['proxy-tariffs'].records.push(price);
    }
    for (const month of ["2026-01", "2026-09", "2026-10"])
      expect(resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month }, local).status).toBe("RESOLVED");
    expect(resolveGeo({ countryCode: "VN", regionObjectId: id("72"), month: "2026-01" }, local).status).toBe("RESOLVED");
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("72"), month: "2026-01" }, local).status).toBe("MISSING");
    source.release.businessMonth = "2026-10";
    source.release.validFrom = "2026-09-30T16:00:00Z";
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month: "2026-09" }, local).status).toBe("MISSING");
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month: "2026-10" }, local).status).toBe("RESOLVED");
  });

  // Approved explicit-month contract replaces: selects a target V4 exception without leaking it to a neighboring target or partial dimensions.
  it("follows the formal shared source for full and partial enterprise dimensions", () => {
    const local = v2Catalog();
    for (const query of [exactQuery, {...exactQuery,userCategory:"different"}, {...exactQuery,priceAreaObjectId:id("41")}]) {
      const selected=resolveTou(query,local);
      expect(selected.status).toBe("RESOLVED");
      if(selected.status==="RESOLVED") expect(selected.value.releaseId).toBe(id("10"));
    }
    expect(resolveTou({...exactQuery,priceAreaObjectId:id("99")},local).status).toBe("MISSING");
  });

  // Approved explicit-month contract replaces: does not select or fall back from a V4 record with no positive publish order.
  it("does not use technical publication order as a business-month condition", () => {
    for (const order of [null,0,-1,undefined]) {
      const local=v2Catalog();
      local["tou-plans"].sourceMappings=[];
      const r=local["tou-plans"].records.find(r=>r.release.schemaVersion==="4.0.0")!;
      if(order===undefined) delete r.release.touPublishOrder; else r.release.touPublishOrder=order;
      expect(resolveTou(exactQuery,local).status).toBe("RESOLVED");
    }
  });

  // Approved explicit-month contract replaces: stops an exact V4 combination without default fallback, then deletes to the V3 default.
  it("keeps shared-source stop explicit and deletion missing without reviving target-local data", () => {
    const local=v2Catalog();
    local["tou-plans"].records[0]!.release.stoppedFromMonth="2026-01";
    expect(resolveTou(exactQuery,local).status).toBe("STOPPED");
    local["tou-plans"].records=local["tou-plans"].records.filter(r=>r.release.releaseId!==id("10"));
    expect(resolveTou(exactQuery,local).status).toBe("MISSING");
  });

  // Approved explicit-month contract replaces: reports a missing V4 month instead of borrowing V3, and lets a later V4 publication resume.
  it("reports absent V4 month periods and resumes only at an explicit later segment", () => {
    const local=v2Catalog(); local["tou-plans"].sourceMappings=[];
    const old=local["tou-plans"].records.find(r=>r.release.schemaVersion==="4.0.0")!;
    expect(resolveTou({...exactQuery,month:"2026-02"},local).status).toBe("MISSING");
    old.release.businessEndMonth="2026-02";
    const next=structuredClone(old); next.release.releaseId=id("47"); next.release.businessMonth="2026-02"; next.release.businessEndMonth=null;
    next.data.periods=[{month:2,dayTypeCode:"ALL_DAYS",startMinute:0,endMinute:1440,tierCode:"VALLEY",order:1}];
    local["tou-plans"].records.push(next);
    const selected=resolveTou({...exactQuery,month:"2026-02"},local);
    expect(selected.status).toBe("RESOLVED");
    if(selected.status==="RESOLVED") expect(selected.value.releaseId).toBe(id("47"));
  });

  // Approved explicit-month contract replaces: selects the newest effective V4 layer when an older exact object remains open.
  it("rejects overlapping V4 monthly ranges rather than selecting a newer technical layer", () => {
    const local=v2Catalog(); local["tou-plans"].sourceMappings=[];
    const old=local["tou-plans"].records.find(r=>r.release.schemaVersion==="4.0.0")!;
    const next=structuredClone(old);next.release.releaseId=id("47");next.release.version=99;
    next.release.validFrom="2099-10-01T00:00:00Z";
    local["tou-plans"].records.push(next);
    expect(resolveTou(exactQuery,local).status).toBe("AMBIGUOUS");
  });
  it("uses explicit calendar month boundaries without timezone offsets", () => {
    expect(chinaMonthWindow("2026-03")).toEqual({ start: "2026-03-01T00:00:00.000Z", end: "2026-04-01T00:00:00.000Z" });
  });

  it("resolves GEO v2 actual price area by object identity and honors physical deletion", () => {
    const local = catalog();
    const found = resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month: "2026-01" }, local);
    expect(found.status).toBe("RESOLVED");
    if (found.status === "RESOLVED") {
      expect(found.value.data.priceAreaObjectId).toBe(id("05"));
      expect(found.value.releaseId).toBe(id("02"));
      expect(found.value.packageId).toBe(local.packageId);
    }
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("07"), month: "2026-01" }, local).status).toBe("MISSING");
  });

  it("resolves legacy GEO v1 release references without misusing grid as a price area", () => {
    const local = catalog();
    const old = structuredClone(local["geo-grid"].records[0]!);
    old.release.schemaVersion = "1.0.0";
    old.data = { regionReleaseId: id("21"), gridAreaReleaseId: null, priceAreaReleaseId: id("12"), isDefault: true };
    local["geo-grid"].records = [old];
    const found = resolveGeo({ countryCode: "CN", regionObjectId: id("04"), regionReleaseId: id("21"), month: "2026-01" }, local);
    expect(found.status).toBe("RESOLVED");
    if (found.status === "RESOLVED") expect(found.value.data.priceAreaReleaseId).toBe(id("12"));
  });

  it("follows shared TOU source and prevents stopped/old TOU from reviving", () => {
    const local = catalog();
    const january = resolveTou({ countryCode: "CN", priceAreaObjectId: id("13"), month: "2026-01" }, local);
    expect(january.status).toBe("RESOLVED");
    if (january.status === "RESOLVED") expect(january.value.data.displayName).toBe("测试分时");
    local["tou-plans"].records[0]!.release.stoppedFromMonth = "2026-03";
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-03" }, local).status).toBe("STOPPED");
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("22"), month: "2026-02" }, local).status).toBe("MISSING");
    const newer = structuredClone(local["tou-plans"].records[0]!);
    newer.release.objectId = id("30");
    newer.release.releaseId = id("31");
    local["tou-plans"].records[0]!.release.businessEndMonth = "2026-03";
    newer.release.businessMonth = "2026-03"; newer.release.stoppedFromMonth = null;
    newer.release.validFrom = "2026-02-28T16:00:00Z";
    newer.release.touPublishOrder = 8;
    newer.data.periods = [{ month: 3, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 1440, tierCode: "FLAT", order: 1 }];
    local["tou-plans"].records.push(newer);
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-03" }, local).status).toBe("RESOLVED");
  });

  // Approved explicit-month contract replaces: stops the whole V3 source without reviving an older rule and restores on a later ordered release.
  it("preserves history before a stop and resumes only on a nonoverlapping explicit segment", () => {
    const local=catalog();const old=local["tou-plans"].records[0]!;
    old.release.stoppedFromMonth="2026-07";old.release.businessEndMonth="2026-09";
    old.data.periods=[1,6,7,9].map(month=>({month,dayTypeCode:"ALL_DAYS",startMinute:0,endMinute:1440,tierCode:"FLAT",order:month}));
    const query={countryCode:"CN",priceAreaObjectId:id("05"),month:"2026-06"};
    expect(resolveTou(query,local).status).toBe("RESOLVED");
    expect(resolveTou({...query,month:"2026-07"},local).status).toBe("STOPPED");
    const next=structuredClone(old);next.release.releaseId=id("47");next.release.businessMonth="2026-09";
    next.release.businessEndMonth=null;next.release.stoppedFromMonth=null;
    local["tou-plans"].records.push(next);
    expect(resolveTou({...query,month:"2026-09"},local).status).toBe("RESOLVED");
  });

  // Approved explicit-month contract replaces: does not backdate a higher-order V3 release across an active source stop boundary.
  it("technical order and publication timestamps cannot remove an explicit stop", () => {
    const local=catalog();const record=local["tou-plans"].records[0]!;
    record.release.stoppedFromMonth="2026-01";record.release.touPublishOrder=999;
    record.release.validFrom="2099-01-01T00:00:00Z";
    expect(resolveTou({countryCode:"CN",priceAreaObjectId:id("05"),month:"2026-01"},local).status).toBe("STOPPED");
  });

  // Approved explicit-month contract replaces: selects an older effective base that survives a stop over a later base with lower publish order.
  it("does not resolve overlapping live and stopped source segments by publication order", () => {
    const local=catalog();const stopped=structuredClone(local["tou-plans"].records[0]!);
    stopped.release.releaseId=id("47");stopped.release.stoppedFromMonth="2026-01";stopped.release.touPublishOrder=1;
    local["tou-plans"].records.push(stopped);
    expect(resolveTou({countryCode:"CN",priceAreaObjectId:id("05"),month:"2026-01"},local).status).toBe("AMBIGUOUS");
  });

  it("reports a missing default TOU month without borrowing periods from another month", () => {
    const local = catalog();
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("13"), month: "2026-02" }, local).status).toBe("MISSING");
  });

  it("does not select V1 or V2 historical TOU records as the current area default", () => {
    for (const schemaVersion of ["1.0.0", "2.0.0"]) {
      const local = catalog();
      const historical = structuredClone(local["tou-plans"].records[0]!);
      historical.release.schemaVersion = schemaVersion;
      historical.data = { regionReleaseId: id("21"), gridAreaReleaseId: null,
        ...(schemaVersion === "1.0.0"
          ? { userCategoryCode: "INDUSTRIAL", voltageLevelCode: "10KV" }
          : { applicableCities: ["ALL"], applicableUserCategories: [], applicableUserTypes: [] }),
        periods: [{ month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 1440, tierCode: "FLAT", order: 1 }] };
      local["tou-plans"].records = [historical];
      expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), regionReleaseId: id("21"), month: "2026-01" }, local).status).toBe("MISSING");
    }
  });

  it("keeps a current V3 default unambiguous when historical V1/V2 releases share its package", () => {
    const local = catalog();
    for (const [index, schemaVersion] of ["1.0.0", "2.0.0"].entries()) {
      const historical = structuredClone(local["tou-plans"].records[0]!);
      historical.release.objectId = id(index === 0 ? "48" : "49");
      historical.release.releaseId = id(index === 0 ? "50" : "51");
      historical.release.schemaVersion = schemaVersion;
      historical.data = { regionReleaseId: id("21"), gridAreaReleaseId: null,
        ...(schemaVersion === "1.0.0"
          ? { userCategoryCode: "INDUSTRIAL", voltageLevelCode: "10KV" }
          : { applicableCities: ["ALL"], applicableUserCategories: [], applicableUserTypes: [] }),
        periods: [{ month: 1, dayTypeCode: "ORDINARY", startMinute: 0, endMinute: 1440, tierCode: "FLAT", order: 1 }] };
      local["tou-plans"].records.push(historical);
    }
    const january = resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), regionReleaseId: id("21"), month: "2026-01" }, local);
    expect(january.status).toBe("RESOLVED");
    if (january.status === "RESOLVED") expect(january.value.releaseId).toBe(id("10"));
  });

  // Approved explicit-month contract replaces: does not revive an older open V3 base after its newer published successor expires.
  it("preserves the gap after an explicit successor expires without extending its predecessor", () => {
    const local=catalog();const old=local["tou-plans"].records[0]!;
    old.release.businessEndMonth="2025-06";
    const next=structuredClone(old);next.release.releaseId=id("47");next.release.businessMonth="2025-06";next.release.businessEndMonth="2026-01";
    local["tou-plans"].records.push(next);
    expect(resolveTou({countryCode:"CN",priceAreaObjectId:id("05"),month:"2025-01"},local).status).toBe("RESOLVED");
    expect(resolveTou({countryCode:"CN",priceAreaObjectId:id("05"),month:"2026-01"},local).status).toBe("MISSING");
  });

  // Approved explicit-month contract replaces: lets a newer V3 published rule take over only from its effective month.
  it("switches source records at their explicit month boundary regardless of technical timestamps", () => {
    const local=catalog();const old=local["tou-plans"].records[0]!;old.release.businessEndMonth="2026-02";
    const next=structuredClone(old);next.release.releaseId=id("47");next.release.businessMonth="2026-02";next.release.businessEndMonth=null;
    next.release.validFrom="2020-01-01T00:00:00Z";next.data.periods=[{month:2,dayTypeCode:"ALL_DAYS",startMinute:0,endMinute:1440,tierCode:"VALLEY",order:1}];
    local["tou-plans"].records.push(next);
    const query={countryCode:"CN",priceAreaObjectId:id("05"),month:"2026-01"};
    const january=resolveTou(query,local);const february=resolveTou({...query,month:"2026-02"},local);
    expect(january.status).toBe("RESOLVED");expect(february.status).toBe("RESOLVED");
    if(january.status==="RESOLVED" && february.status==="RESOLVED") expect([january.value.releaseId,february.value.releaseId]).toEqual([id("10"),id("47")]);
  });

  it("keeps distinct V3 applicability scopes ambiguous before selecting a newer layer", () => {
    const local = catalog();
    const old = local["tou-plans"].records[0]!;
    old.release.sourceRefs = [{ sourceTypeCode: "PUBLISHED_RULE", locator: "test/industrial" }];
    old.data.applicableCities = ["ALL"];
    old.data.applicableUserCategories = ["工商业用电"];
    old.data.applicableUserTypes = [];
    const newer = structuredClone(old);
    newer.release.objectId = id("58");
    newer.release.releaseId = id("59");
    newer.release.validFrom = "2025-12-31T16:00:00Z";
    newer.data.applicableUserCategories = ["居民用电"];
    local["tou-plans"].records.push(newer);
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01" }, local).status).toBe("AMBIGUOUS");
  });

  it("does not use source enterprise categories to restrict monthly TOU", () => {
    const local = catalog();
    const rule = local["tou-plans"].records[0]!;
    rule.release.sourceRefs = [{ sourceTypeCode: "PUBLISHED_RULE", locator: "test/unscoped-rule" }];
    rule.data.applicableCities = ["ALL"];
    rule.data.applicableUserCategories = [];
    rule.data.applicableUserTypes = ["单一制"];
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01",
      userCategory: "工商业用电", userType: "单一制" }, local).status).toBe("RESOLVED");
  });

  it("does not restrict monthly TOU by source city or user type", () => {
    const local = catalog();
    const row = local["tou-plans"].records[0]!;
    row.release.sourceRefs = [{ sourceTypeCode: "PUBLISHED_RULE", locator: "test/tou-rule" }];
    row.data.applicableCities = ["ALL"];
    row.data.applicableUserTypes = ["单一制", "两部制"];
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01", city: "惠州市", userType: "单一制" }, local).status).toBe("RESOLVED");
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01", city: "惠州市", userType: "常规代理购电" }, local).status).toBe("RESOLVED");
  });

  it("keeps tariff V3 exact text, null and zero and excludes inactive history/null month", () => {
    const local = catalog();
    const query = { countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01", userCategory: "工商业用电", userType: "常规代理购电", voltageLevel: "10千伏", billingMode: "单一制", taxIncluded: true };
    expect(resolveProxyTariff(query, local).status).toBe("RESOLVED"); // explicit January overrides technical timestamp
    local["proxy-tariffs"].records[0]!.release.validFrom = "2025-12-31T16:00:00Z";
    const found = resolveProxyTariff(query, local);
    expect(found.status).toBe("RESOLVED");
    if (found.status === "RESOLVED") {
      expect(found.value.data.rates).toEqual([{ tierCode: "FLAT", energyPrice: "0" }, { tierCode: "PEAK", energyPrice: "0.100000" }]);
      expect(found.value.data.capacityPriceCnyPerKvaMonth).toBeNull();
      expect(found.value.data.pendingAgencyPriceText).toBe("");
      expect(found.value.data.agencyPurchasePriceCnyPerKwh).toBe("0.030100");
    }
    expect(resolveProxyTariff({ ...query, month: "2026-02" }, local).status).toBe("MISSING");
    const duplicate = structuredClone(local["proxy-tariffs"].records[0]!);
    duplicate.release.objectId = id("32");
    duplicate.release.releaseId = id("33");
    local["proxy-tariffs"].records.push(duplicate);
    expect(resolveProxyTariff(query, local).status).toBe("AMBIGUOUS");
  });

  it("rejects unknown category/schema versions instead of guessing a fallback", () => {
    const local = catalog();
    local["tou-plans"].records[0]!.release.schemaVersion = "99.0.0";
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01" }, local).status).toBe("UNRESOLVED");
  });

  it("does not revive an older published GEO, TOU or tariff when the latest effective revision is inactive", () => {
    const local = catalog();
    local["proxy-tariffs"].records[0]!.release.validFrom = "2025-12-31T16:00:00Z";
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) {
      const old = local[type].records[0]!;
      const inactive = structuredClone(old);
      inactive.release.releaseId = id(type === "geo-grid" ? "35" : type === "tou-plans" ? "36" : "37");
      inactive.release.version = old.release.version + 1;
      inactive.release.status = "INACTIVE";
      local[type].records.push(inactive);
    }
    const tariffQuery = { countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01", userCategory: "工商业用电",
      userType: "常规代理购电", voltageLevel: "10千伏", billingMode: "单一制", taxIncluded: true };
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month: "2026-01" }, local).status).not.toBe("RESOLVED");
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01" }, local).status).not.toBe("RESOLVED");
    expect(resolveProxyTariff(tariffQuery, local).status).not.toBe("RESOLVED");
  });

  it("keeps an older release valid in its historical month but not after a later inactive window", () => {
    const local = catalog();
    local["proxy-tariffs"].records[0]!.release.validFrom = "2025-12-31T16:00:00Z";
    for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) {
      const old = local[type].records[0]!;
      old.release.businessEndMonth = "2026-02";
      old.release.validTo = "2026-01-31T16:00:00Z";
      const inactive = structuredClone(old);
      inactive.release.releaseId = id(type === "geo-grid" ? "38" : type === "tou-plans" ? "39" : "40");
      inactive.release.version = old.release.version + 1;
      inactive.release.businessMonth = "2026-02"; inactive.release.businessEndMonth = null;
      inactive.release.validFrom = "2026-01-31T16:00:00Z";
      inactive.release.validTo = null;
      inactive.release.status = "INACTIVE";
      if (type === "proxy-tariffs") inactive.data.billingPeriod = "2026-02";
      local[type].records.push(inactive);
    }
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month: "2026-01" }, local).status).toBe("RESOLVED");
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01" }, local).status).toBe("RESOLVED");
    expect(resolveProxyTariff({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-01", userCategory: "工商业用电",
      userType: "常规代理购电", voltageLevel: "10千伏", billingMode: "单一制", taxIncluded: true }, local).status).toBe("RESOLVED");
    expect(resolveGeo({ countryCode: "CN", regionObjectId: id("04"), month: "2026-02" }, local).status).not.toBe("RESOLVED");
    expect(resolveTou({ countryCode: "CN", priceAreaObjectId: id("05"), month: "2026-02" }, local).status).not.toBe("RESOLVED");
  });

  it.skipIf(process.env.YHC_TEST_REAL_CATALOG !== "1")("resolves a real formal tariff from the exact bundled SQLite source bytes", () => {
    const root = resolvePath(process.cwd(), "../src-tauri/resources/catalog/global");
    const read = (name: string) => JSON.parse(readFileSync(resolvePath(root, `${name}.json`), "utf8"));
    const local = {
      packageId: "e9a54635c7b97ed500eeefc689f894db583d46f18784e541ddda1750319592dd",
      formalRevision: 1,
      "geo-grid": read("geo-grid"),
      "tou-plans": read("tou-plans"),
      "proxy-tariffs": read("proxy-tariffs"),
    } as VerifiedLocalCatalog;
    const combination = local["geo-grid"].records.find((item) => item.release.categoryCode === "REGION_PRICE_AREA_BINDING"
      && item.data.coverageType === "COMBINATION" && item.release.status === "PUBLISHED")!;
    const area = resolveGeo({ countryCode: "CN", regionObjectId: combination.data.regionObjectId as string, month: "2026-09" }, local);
    expect(area.status).toBe("RESOLVED");
    if (area.status === "RESOLVED") expect(area.value.data.priceAreaObjectId).toBe(combination.data.priceAreaObjectId);
    const record = local["proxy-tariffs"].records.find((item) => item.release.status === "PUBLISHED"
      && item.data.billingPeriod && item.data.userCategory && item.data.userType
      && item.data.voltageLevel && item.data.billingMode)!;
    const query = {
      priceAreaObjectId: record.data.priceAreaObjectId as string,
      month: record.data.billingPeriod as string,
      userCategory: record.data.userCategory as string,
      userType: record.data.userType as string,
      voltageLevel: record.data.voltageLevel as string,
      billingMode: record.data.billingMode as string,
      taxIncluded: record.data.taxIncluded as boolean,
    };
    const found = resolveProxyTariff(query, local);
    expect(found.status).toBe("RESOLVED");
    if (found.status === "RESOLVED") expect(found.value.releaseId).toBe(record.release.releaseId);
  });

  it.skipIf(process.env.YHC_TEST_REAL_CATALOG !== "1")("resolves actual Huizhou 2026-09 GEO, base TOU and tariff dimensions from one formal package", () => {
    const root = resolvePath(process.cwd(), "../src-tauri/resources/catalog/global");
    const read = (name: string) => JSON.parse(readFileSync(resolvePath(root, `${name}.json`), "utf8"));
    const local = {
      packageId: "e9a54635c7b97ed500eeefc689f894db583d46f18784e541ddda1750319592dd",
      formalRevision: 1,
      "geo-grid": read("geo-grid"),
      "tou-plans": read("tou-plans"),
      "proxy-tariffs": read("proxy-tariffs"),
    } as VerifiedLocalCatalog;
    const huizhou = local["geo-grid"].records.find((item) => item.release.categoryCode === "ADMIN_REGION"
      && item.data.displayName === "惠州市")!;
    const geo = resolveGeo({ countryCode: "CN", regionObjectId: huizhou.release.objectId, month: "2026-09" }, local);
    expect(geo.status).toBe("RESOLVED");
    if (geo.status !== "RESOLVED") return;
    expect(geo.value.data.priceAreaObjectId).toBe("6fd337ef-fcc1-5fe9-8c35-65b89020aece");
    const tou = resolveTou({ countryCode: "CN", priceAreaObjectId: geo.value.data.priceAreaObjectId as string,
      month: "2026-09", city: "惠州市", userCategory: "工商业用电", userType: "常规代理购电" }, local);
    expect(tou.status).toBe("RESOLVED");
    if (tou.status === "RESOLVED") expect(tou.value.sourceRefs.some((source) => source.sourceTypeCode === "APPROVED_BASE_TABLE")).toBe(true);
    const tariff = resolveProxyTariff({ countryCode: "CN", priceAreaObjectId: geo.value.data.priceAreaObjectId as string,
      month: "2026-09", userCategory: "工商业用电", userType: "常规代理购电",
      voltageLevel: "1-10(20)千伏", billingMode: "单一制", taxIncluded: true }, local);
    expect(tariff.status).toBe("RESOLVED");
    if (tariff.status === "RESOLVED") expect(tariff.value.releaseId).toBe("f10753c7-58da-5741-b4ac-e5f0a09135b3");
  });
});

it("resolves unbounded GEO bases but rejects an area stopped at the requested month", () => {
  const local = catalog();
  const base = structuredClone(local["geo-grid"].records[0]!);
  Object.assign(base.release, {categoryCode: "PRICE_AREA", objectId: id("05"), releaseId: id("99")});
  base.data = {priceAreaCode: "CN_TEST", active: true};
  local["geo-grid"].records.push(base);
  delete base.release.businessMonth;
  base.release.validFrom = "2099-12-31T12:00:00Z";
  const q = {countryCode: "CN", regionObjectId: id("04"), month: "2026-07"};
  expect(resolveGeo(q, local).status).toBe("RESOLVED");
  base.release.stoppedFromMonth = "2026-07";
  expect(resolveGeo(q, local).status).toBe("STOPPED");
});

it("does not let a previous GEO base segment hide its current successor", () => {
  const local = catalog();
  const prior = structuredClone(local["geo-grid"].records[0]!);
  Object.assign(prior.release, {categoryCode:"PRICE_AREA", objectId:id("05"), releaseId:id("98"), businessEndMonth:"2026-07"});
  prior.data = {priceAreaCode:"CN_TEST", active:true};
  const current = structuredClone(prior);
  Object.assign(current.release, {releaseId:id("99"),businessMonth:"2026-07", businessEndMonth:null});
  local["geo-grid"].records.push(prior,current);
  expect(resolveGeo({countryCode:"CN",regionObjectId:id("04"),month:"2026-07"},local).status).toBe("RESOLVED");
});
