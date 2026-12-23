import assert from "node:assert/strict";
import { test } from "node:test";

import {
  parseGeoGridRelease,
  parseLocationResolutionRequest,
  resolveGeoGridLocation,
  type AdminRegionData,
  type GeoGridPublishedView,
  type GeoGridReleaseRecord,
  type LocationResolutionRequest,
} from "./geoGrid.ts";

const id = (value: number): string =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;

function rawRelease(
  categoryCode: string,
  objectNumber: number,
  releaseNumber: number,
  data: Record<string, unknown>,
  options: {
    version?: number;
    scopeType?: "GLOBAL" | "OEM";
    ownerOemId?: string | null;
  } = {},
): Record<string, unknown> {
  const scopeType = options.scopeType ?? "GLOBAL";
  return {
    release: {
      contractVersion: "1.0.0",
      categoryCode,
      objectId: id(objectNumber),
      releaseId: id(releaseNumber),
      version: options.version ?? 1,
      scopeType,
      ownerOemId:
        options.ownerOemId === undefined
          ? scopeType === "GLOBAL"
            ? null
            : id(999)
          : options.ownerOemId,
      status: "PUBLISHED",
      validFrom: "2026-01-01T00:00:00Z",
      validTo: null,
      sourceRefs: [
        {
          sourceId: id(releaseNumber + 5000),
          sourceTypeCode: "SYNTHETIC_SOURCE",
          locator: `synthetic://${releaseNumber}`,
        },
      ],
      createdAt: "2026-01-01T00:00:00Z",
      createdBy: id(9001),
      publishedAt: "2026-01-02T00:00:00Z",
      publishedBy: id(9002),
      schemaVersion: "1.0.0",
    },
    data,
  };
}

function record(
  categoryCode: string,
  objectNumber: number,
  releaseNumber: number,
  data: Record<string, unknown>,
  options: Parameters<typeof rawRelease>[4] = {},
): GeoGridReleaseRecord {
  return parseGeoGridRelease(
    rawRelease(categoryCode, objectNumber, releaseNumber, data, options),
  );
}

test("geo-grid v1 parser rejects a v2 release envelope", () => {
  const candidate = rawRelease("ADMIN_REGION", 1, 2, { regionCode: "CN", displayName: "中国", level: "COUNTRY", parentRegionReleaseId: null, active: true });
  (candidate.release as Record<string, unknown>).schemaVersion = "2.0.0";
  assert.throws(() => parseGeoGridRelease(candidate));
});

function admin(
  objectNumber: number,
  releaseNumber: number,
  level: "COUNTRY" | "PROVINCE" | "CITY" | "COUNTY",
  parentRegionReleaseId: string | null,
  options: Parameters<typeof rawRelease>[4] = {},
): GeoGridReleaseRecord {
  return record(
    "ADMIN_REGION",
    objectNumber,
    releaseNumber,
    {
      regionCode: `REGION_${objectNumber}`,
      displayName: `Synthetic region ${objectNumber}`,
      level,
      parentRegionReleaseId,
      active: true,
    },
    options,
  );
}

function emptyView(
  overrides: Partial<GeoGridPublishedView> = {},
): GeoGridPublishedView {
  return {
    adminRegions: [],
    defaultPaths: [],
    gridAreas: [],
    regionGridBindings: [],
    priceAreas: [],
    regionPriceAreaBindings: [],
    regionResourceBindings: [],
    ...overrides,
  };
}

function request(
  overrides: Partial<LocationResolutionRequest> = {},
): LocationResolutionRequest {
  return parseLocationResolutionRequest({
    contractVersion: "1.0.0",
    effectiveAt: "2026-09-22T00:00:00Z",
    scope: { scopeType: "GLOBAL", ownerOemId: null },
    provinceObjectId: id(10),
    cityObjectId: null,
    countyObjectId: null,
    gridAreaObjectId: null,
    priceAreaObjectId: null,
    resourceSelections: {},
    ...overrides,
  });
}

function findIssue(
  result: ReturnType<typeof resolveGeoGridLocation>,
  detailCode: string,
) {
  return result.issues.find((issue) =>
    issue.details.some((detail) => detail.code === detailCode),
  );
}

test("parses all seven category/data pairs and rejects mismatches", () => {
  const fixtures = [
    rawRelease("ADMIN_REGION", 1, 101, {
      regionCode: "REGION_1",
      displayName: "Synthetic country",
      level: "COUNTRY",
      parentRegionReleaseId: null,
      active: true,
    }),
    rawRelease("REGION_DEFAULT_PATH", 2, 102, {
      pathType: "PROVINCE_TO_DEFAULT_CITY",
      sourceRegionReleaseId: id(101),
      targetRegionReleaseId: id(103),
    }),
    rawRelease("GRID_AREA", 3, 103, {
      gridAreaCode: "GRID_1",
      displayName: "Synthetic grid",
    }),
    rawRelease("REGION_GRID_BINDING", 4, 104, {
      regionReleaseId: id(101),
      gridAreaReleaseId: id(103),
      isDefault: true,
    }),
    rawRelease("PRICE_AREA", 5, 105, {
      priceAreaCode: "PRICE_1",
      displayName: "Synthetic price area",
    }),
    rawRelease("REGION_PRICE_AREA_BINDING", 6, 106, {
      regionReleaseId: id(101),
      gridAreaReleaseId: null,
      priceAreaReleaseId: id(105),
      isDefault: true,
    }),
    rawRelease("REGION_RESOURCE_BINDING", 7, 107, {
      regionReleaseId: id(101),
      resourceTypeCode: "WEATHER_RESOURCE",
      target: {
        targetType: "REPRESENTATIVE_LOCATION",
        locator: "synthetic-locator",
        resourceAreaObjectId: null,
        resourceAreaReleaseId: null,
      },
      isDefault: true,
    }),
  ];

  for (const fixture of fixtures) {
    assert.doesNotThrow(() => parseGeoGridRelease(fixture));
  }
  const mismatch = structuredClone(fixtures[0]!);
  (mismatch.release as Record<string, unknown>).categoryCode = "GRID_AREA";
  assert.throws(() => parseGeoGridRelease(mismatch));
});

test("preserves an administrator-approved empty administrative-region name", () => {
  const release = rawRelease("ADMIN_REGION", 8, 108, {
    regionCode: "REGION_EMPTY_NAME",
    displayName: "",
    level: "COUNTRY",
    parentRegionReleaseId: null,
    active: true,
  });

  const parsed = parseGeoGridRelease(release);
  assert.equal(parsed.release.categoryCode, "ADMIN_REGION");
  assert.equal((parsed.data as AdminRegionData).displayName, "");
});

test("explicit city county grid price and resource selections are never overridden", () => {
  const country = admin(1, 101, "COUNTRY", null);
  const province = admin(10, 110, "PROVINCE", country.release.releaseId);
  const city = admin(20, 120, "CITY", province.release.releaseId);
  const otherCity = admin(21, 121, "CITY", province.release.releaseId);
  const county = admin(30, 130, "COUNTY", city.release.releaseId);
  const otherCounty = admin(31, 131, "COUNTY", otherCity.release.releaseId);
  const grid = record("GRID_AREA", 40, 140, {
    gridAreaCode: "GRID_EXPLICIT",
    displayName: "Explicit grid",
  });
  const otherGrid = record("GRID_AREA", 41, 141, {
    gridAreaCode: "GRID_DEFAULT",
    displayName: "Default grid",
  });
  const gridBinding = record("REGION_GRID_BINDING", 50, 150, {
    regionReleaseId: county.release.releaseId,
    gridAreaReleaseId: grid.release.releaseId,
    isDefault: false,
  });
  const otherGridBinding = record("REGION_GRID_BINDING", 51, 151, {
    regionReleaseId: county.release.releaseId,
    gridAreaReleaseId: otherGrid.release.releaseId,
    isDefault: true,
  });
  const price = record("PRICE_AREA", 60, 160, {
    priceAreaCode: "PRICE_EXPLICIT",
    displayName: "Explicit price",
  });
  const otherPrice = record("PRICE_AREA", 61, 161, {
    priceAreaCode: "PRICE_DEFAULT",
    displayName: "Default price",
  });
  const priceBinding = record("REGION_PRICE_AREA_BINDING", 70, 170, {
    regionReleaseId: null,
    gridAreaReleaseId: grid.release.releaseId,
    priceAreaReleaseId: price.release.releaseId,
    isDefault: false,
  });
  const otherPriceBinding = record("REGION_PRICE_AREA_BINDING", 71, 171, {
    regionReleaseId: county.release.releaseId,
    gridAreaReleaseId: null,
    priceAreaReleaseId: otherPrice.release.releaseId,
    isDefault: true,
  });
  const resource = record("REGION_RESOURCE_BINDING", 80, 180, {
    regionReleaseId: county.release.releaseId,
    resourceTypeCode: "WEATHER_RESOURCE",
    target: {
      targetType: "REPRESENTATIVE_LOCATION",
      locator: "explicit-locator",
      resourceAreaObjectId: null,
      resourceAreaReleaseId: null,
    },
    isDefault: false,
  });
  const otherResource = record("REGION_RESOURCE_BINDING", 81, 181, {
    regionReleaseId: county.release.releaseId,
    resourceTypeCode: "WEATHER_RESOURCE",
    target: {
      targetType: "REPRESENTATIVE_LOCATION",
      locator: "default-locator",
      resourceAreaObjectId: null,
      resourceAreaReleaseId: null,
    },
    isDefault: true,
  });
  const defaultCity = record("REGION_DEFAULT_PATH", 90, 190, {
    pathType: "PROVINCE_TO_DEFAULT_CITY",
    sourceRegionReleaseId: province.release.releaseId,
    targetRegionReleaseId: otherCity.release.releaseId,
  });
  const defaultCounty = record("REGION_DEFAULT_PATH", 91, 191, {
    pathType: "CITY_TO_DEFAULT_COUNTY",
    sourceRegionReleaseId: otherCity.release.releaseId,
    targetRegionReleaseId: otherCounty.release.releaseId,
  });

  const result = resolveGeoGridLocation(
    request({
      cityObjectId: city.release.objectId,
      countyObjectId: county.release.objectId,
      gridAreaObjectId: grid.release.objectId,
      priceAreaObjectId: price.release.objectId,
      resourceSelections: { WEATHER_RESOURCE: resource.release.objectId },
    }),
    emptyView({
      adminRegions: [country, province, city, otherCity, county, otherCounty],
      defaultPaths: [defaultCity, defaultCounty],
      gridAreas: [grid, otherGrid],
      regionGridBindings: [gridBinding, otherGridBinding],
      priceAreas: [price, otherPrice],
      regionPriceAreaBindings: [priceBinding, otherPriceBinding],
      regionResourceBindings: [resource, otherResource],
    }),
  );

  assert.deepEqual(
    [
      result.administrativePath.city?.objectId,
      result.administrativePath.county?.objectId,
      result.gridArea?.objectId,
      result.priceArea?.objectId,
      result.resources[0]?.bindingObjectId,
    ],
    [
      city.release.objectId,
      county.release.objectId,
      grid.release.objectId,
      price.release.objectId,
      resource.release.objectId,
    ],
  );
  assert.deepEqual(
    [
      result.administrativePath.city?.origin,
      result.administrativePath.county?.origin,
      result.gridArea?.origin,
      result.priceArea?.origin,
      result.resources[0]?.origin,
    ],
    ["USER", "USER", "USER", "USER", "USER"],
  );
  assert.equal(result.gridArea?.relationReleaseId, gridBinding.release.releaseId);
  assert.equal(result.priceArea?.relationReleaseId, priceBinding.release.releaseId);
  assert.equal(result.resources[0]?.bindingReleaseId, resource.release.releaseId);
});

test("cross-province default path remains unresolved with a structured issue", () => {
  const country = admin(1, 201, "COUNTRY", null);
  const province = admin(10, 210, "PROVINCE", country.release.releaseId);
  const otherProvince = admin(11, 211, "PROVINCE", country.release.releaseId);
  const otherCity = admin(20, 220, "CITY", otherProvince.release.releaseId);
  const path = record("REGION_DEFAULT_PATH", 30, 230, {
    pathType: "PROVINCE_TO_DEFAULT_CITY",
    sourceRegionReleaseId: province.release.releaseId,
    targetRegionReleaseId: otherCity.release.releaseId,
  });
  const result = resolveGeoGridLocation(
    request(),
    emptyView({ adminRegions: [country, province, otherProvince, otherCity], defaultPaths: [path] }),
  );
  assert.equal(result.administrativePath.city, null);
  assert.equal(result.administrativePath.county, null);
  assert.equal(findIssue(result, "DEFAULT_PATH_CROSS_PROVINCE")?.code, "SCHEMA_INVALID");
});

test("multiple candidates without one default return AMBIGUOUS_MATCH", () => {
  const country = admin(1, 301, "COUNTRY", null);
  const province = admin(10, 310, "PROVINCE", country.release.releaseId);
  const gridA = record("GRID_AREA", 40, 340, { gridAreaCode: "GRID_A", displayName: "Grid A" });
  const gridB = record("GRID_AREA", 41, 341, { gridAreaCode: "GRID_B", displayName: "Grid B" });
  const bindings = [
    record("REGION_GRID_BINDING", 50, 350, { regionReleaseId: province.release.releaseId, gridAreaReleaseId: gridA.release.releaseId, isDefault: false }),
    record("REGION_GRID_BINDING", 51, 351, { regionReleaseId: province.release.releaseId, gridAreaReleaseId: gridB.release.releaseId, isDefault: false }),
  ];
  const result = resolveGeoGridLocation(
    request(),
    emptyView({ adminRegions: [country, province], gridAreas: [gridB, gridA], regionGridBindings: bindings }),
  );
  assert.equal(result.gridArea, null);
  assert.equal(findIssue(result, "MULTIPLE_MATCHES_NO_DEFAULT")?.code, "AMBIGUOUS_MATCH");
});

test("explicit incompatible grid returns REGION_GRID_INCOMPATIBLE without fallback", () => {
  const country = admin(1, 401, "COUNTRY", null);
  const province = admin(10, 410, "PROVINCE", country.release.releaseId);
  const compatibleGrid = record("GRID_AREA", 40, 440, { gridAreaCode: "GRID_OK", displayName: "Compatible" });
  const incompatibleGrid = record("GRID_AREA", 41, 441, { gridAreaCode: "GRID_BAD", displayName: "Incompatible" });
  const binding = record("REGION_GRID_BINDING", 50, 450, {
    regionReleaseId: province.release.releaseId,
    gridAreaReleaseId: compatibleGrid.release.releaseId,
    isDefault: true,
  });
  const result = resolveGeoGridLocation(
    request({ gridAreaObjectId: incompatibleGrid.release.objectId }),
    emptyView({
      adminRegions: [country, province],
      gridAreas: [compatibleGrid, incompatibleGrid],
      regionGridBindings: [binding],
    }),
  );
  assert.equal(result.gridArea, null);
  assert.equal(findIssue(result, "EXPLICIT_GRID_INCOMPATIBLE")?.code, "REGION_GRID_INCOMPATIBLE");
});

test("missing mappings remain null and return NO_EFFECTIVE_RELEASE", () => {
  const country = admin(1, 501, "COUNTRY", null);
  const province = admin(10, 510, "PROVINCE", country.release.releaseId);
  const result = resolveGeoGridLocation(
    request(),
    emptyView({ adminRegions: [country, province] }),
  );
  assert.equal(result.administrativePath.city, null);
  assert.equal(result.administrativePath.county, null);
  assert.equal(findIssue(result, "DEFAULT_PATH_MISSING")?.code, "NO_EFFECTIVE_RELEASE");
});

test("multiple effective releases do not fall back to highest version", () => {
  const country = admin(1, 601, "COUNTRY", null);
  const provinceV1 = admin(10, 610, "PROVINCE", country.release.releaseId);
  const provinceV2 = admin(10, 611, "PROVINCE", country.release.releaseId, { version: 2 });
  const result = resolveGeoGridLocation(
    request(),
    emptyView({ adminRegions: [country, provinceV1, provinceV2] }),
  );
  assert.equal(result.administrativePath.province, null);
  assert.equal(result.issues[0]?.code, "AMBIGUOUS_MATCH");
});

test("GLOBAL and OEM records never fall back across scope", () => {
  const country = admin(1, 701, "COUNTRY", null, { scopeType: "OEM" });
  const province = admin(10, 710, "PROVINCE", country.release.releaseId, { scopeType: "OEM" });
  const result = resolveGeoGridLocation(
    request(),
    emptyView({ adminRegions: [country, province] }),
  );
  assert.equal(result.administrativePath.province, null);
  assert.equal(result.issues[0]?.code, "NO_EFFECTIVE_RELEASE");
});

test("explicit selections are still validated when the province is unresolved", () => {
  const result = resolveGeoGridLocation(
    request({
      cityObjectId: id(20),
      countyObjectId: id(30),
      gridAreaObjectId: id(40),
      priceAreaObjectId: id(50),
      resourceSelections: { WEATHER_RESOURCE: id(60) },
    }),
    emptyView(),
  );
  assert.equal(result.administrativePath.province, null);
  assert.equal(result.administrativePath.city, null);
  assert.equal(result.administrativePath.county, null);
  assert.equal(result.gridArea, null);
  assert.equal(result.priceArea, null);
  assert.deepEqual(result.resources, []);
  const paths = new Set(result.issues.map((item) => item.fieldPath));
  assert.deepEqual(
    paths,
    new Set([
      "/administrativePath/province",
      "/administrativePath/city",
      "/administrativePath/county",
      "/gridArea",
      "/priceArea",
      "/resources/WEATHER_RESOURCE",
    ]),
  );
  assert.equal(findIssue(result, "EXPLICIT_GRID_INCOMPATIBLE")?.code, "REGION_GRID_INCOMPATIBLE");
  assert.equal(findIssue(result, "EXPLICIT_PRICE_AREA_INCOMPATIBLE")?.code, "SCHEMA_INVALID");
  assert.equal(findIssue(result, "EXPLICIT_RESOURCE_BINDING_INCOMPATIBLE")?.code, "SCHEMA_INVALID");
});
