import { expect, it } from "vitest";
import { catalogRegionCountries } from "./catalogRegionCountries";
import type { CatalogRecord } from "./catalogTypes";

function region(objectId: string, releaseId: string, level: string, regionCode: string, displayName: string, parentRegionReleaseId: string | null = null, status: "PUBLISHED" | "INACTIVE" = "PUBLISHED", version = 1): CatalogRecord {
  return { release: { objectId, releaseId, categoryCode: "ADMIN_REGION", schemaVersion: "1.0.0", scopeType: "GLOBAL", status, validFrom: "2020-01-01T00:00:00Z", validTo: null, version, sourceRefs: [] },
    data: { level, regionCode, displayName, parentRegionReleaseId, active: true } };
}

it("shows CN first and scopes formal provinces to their country", () => {
  const result = catalogRegionCountries([
    region("cn", "cn-r", "COUNTRY", "CN", "中国"),
    region("vn", "vn-r", "COUNTRY", "VN", "越南"),
    region("gd", "gd-r", "PROVINCE", "CN_P_44", "广东省", "cn-r"),
    region("hn", "hn-r", "PROVINCE", "VN_HN", "河内市", "vn-r"),
  ], "2026-10");
  expect(result.countries).toEqual([{ code: "CN", label: "中国" }, { code: "VN", label: "越南" }]);
  expect(result.regionsByCountry.CN).toEqual([{ id: "gd", label: "广东省" }]);
  expect(result.regionsByCountry.VN).toEqual([{ id: "hn", label: "河内市" }]);
});

it("links only current published cities and districts to their formal parent region", () => {
  const result = catalogRegionCountries([
    region("province", "province-r", "PROVINCE", "CN_P_50", "重庆市"),
    region("city", "city-r", "CITY", "CN_C_5001", "市辖区", "province-r"),
    region("county", "county-r", "DISTRICT", "CN_D_500101", "万州区", "city-r"),
    region("direct", "direct-r", "COUNTY", "CN_D_5002", "直管县", "province-r"),
    region("inactive", "inactive-r1", "CITY", "CN_C_5003", "旧市", "province-r"),
    region("inactive", "inactive-r2", "CITY", "CN_C_5003", "旧市", "province-r", "INACTIVE", 2),
    region("orphan", "orphan-r", "CITY", "CN_C_9999", "归属缺失", "missing-r"),
  ], "2026-10");
  expect(result.childrenByParent.province).toEqual([
    { id: "city", label: "市辖区", level: "CITY" },
    { id: "direct", label: "直管县", level: "COUNTY" },
  ]);
  expect(result.childrenByParent.city).toEqual([{ id: "county", label: "万州区", level: "DISTRICT" }]);
  expect(result.childrenByParent.orphan).toBeUndefined();
});

it("keeps legacy unparented CN provinces but never assigns unknown-parent provinces to CN", () => {
  const result = catalogRegionCountries([
    region("gd", "gd-r", "PROVINCE", "CN_P_44", "广东省"),
    region("unknown", "unknown-r", "PROVINCE", "X_P_1", "未知省", "missing-r"),
  ], "2026-10");
  expect(result.countries).toEqual([{ code: "CN", label: "中国" }]);
  expect(result.regionsByCountry.CN).toEqual([{ id: "gd", label: "广东省" }]);
});

it("does not show a province whose current release is inactive", () => {
  const result = catalogRegionCountries([
    region("cn", "cn-r", "COUNTRY", "CN", "中国"),
    region("gd", "gd-r1", "PROVINCE", "CN_P_44", "广东省", "cn-r"),
    region("gd", "gd-r2", "PROVINCE", "CN_P_44", "广东省", "cn-r", "INACTIVE", 2),
  ], "2026-10");
  expect(result.regionsByCountry.CN).toEqual([]);
});

it("does not silently treat an unparented foreign province as Chinese once formal countries exist", () => {
  const result = catalogRegionCountries([
    region("vn", "vn-r", "COUNTRY", "VN", "越南"),
    region("orphan", "orphan-r", "PROVINCE", "VN_X", "归属缺失省"),
  ], "2026-10");
  expect(result.regionsByCountry.CN).toEqual([]);
  expect(result.regionsByCountry.VN).toEqual([]);
});

it("does not assign a non-CN unparented province to CN even without a country record", () => {
  const result = catalogRegionCountries([region("orphan", "orphan-r", "PROVINCE", "VN_X", "归属缺失省")], "2026-10");
  expect(result.regionsByCountry.CN).toEqual([]);
});

it("accepts formal country codes beyond two-letter abbreviations", () => {
  const result = catalogRegionCountries([
    region("synthetic", "synthetic-r", "COUNTRY", "REGION_SYNTHETIC", "测试国家"),
    region("p", "p-r", "PROVINCE", "P_TEST", "测试省", "synthetic-r"),
  ], "2026-10");
  expect(result.regionsByCountry.REGION_SYNTHETIC).toEqual([{ id: "p", label: "测试省" }]);
});

it("does not choose one of two equally versioned effective region releases", () => {
  const result = catalogRegionCountries([
    region("cn", "cn-r", "COUNTRY", "CN", "中国"),
    region("p", "p-r1", "PROVINCE", "CN_P_44", "广东省", "cn-r"),
    region("p", "p-r2", "PROVINCE", "CN_P_44", "冲突省", "cn-r"),
  ], "2026-10");
  expect(result.regionsByCountry.CN).toEqual([]);
});

it("uses explicit base month boundaries and ignores audit timestamps", () => {
  const p = region("p", "p-r", "PROVINCE", "CN_P_44", "广东省");
  p.release.validFrom = "2099-12-31T12:00:00Z";
  p.release.businessMonth = "2026-06";
  p.release.businessEndMonth = "2026-08";
  expect(catalogRegionCountries([p], "2026-07").regionsByCountry.CN).toHaveLength(1);
  expect(catalogRegionCountries([p], "2026-08").regionsByCountry.CN).toHaveLength(0);
});
