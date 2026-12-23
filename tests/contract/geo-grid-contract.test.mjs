import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL(
    "../../contracts/common/primitives/v1/schema.json",
    import.meta.url,
  ),
  release: new URL(
    "../../contracts/catalog/release/v1/schema.json",
    import.meta.url,
  ),
  error: new URL("../../contracts/common/error/v1/schema.json", import.meta.url),
  schema: new URL("../../contracts/geo-grid/v1/schema.json", import.meta.url),
  adminExample: new URL(
    "../../contracts/geo-grid/v1/example.admin-region.json",
    import.meta.url,
  ),
  resolutionExample: new URL(
    "../../contracts/geo-grid/v1/example.resolution.json",
    import.meta.url,
  ),
  openapi: new URL("../../contracts/openapi/geo-grid.v1.json", import.meta.url),
};

function readJson(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function createValidators() {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  ajv.addSchema(readJson(urls.primitives));
  ajv.addSchema(readJson(urls.release));
  ajv.addSchema(readJson(urls.error));
  ajv.addSchema(readJson(urls.schema));
  return {
    release: ajv.compile({
      $ref: "https://contracts.yhcpower.local/geo-grid/v1/schema.json#/$defs/GeoGridReleaseRecord",
    }),
    request: ajv.compile({
      $ref: "https://contracts.yhcpower.local/geo-grid/v1/schema.json#/$defs/LocationResolutionRequest",
    }),
    result: ajv.compile({
      $ref: "https://contracts.yhcpower.local/geo-grid/v1/schema.json#/$defs/LocationResolutionResult",
    }),
  };
}

function validRequest() {
  return {
    contractVersion: "1.0.0",
    effectiveAt: "2026-09-22T00:00:00Z",
    scope: { scopeType: "GLOBAL", ownerOemId: null },
    provinceObjectId: "11111111-1111-4111-8111-111111111111",
    cityObjectId: null,
    countyObjectId: null,
    gridAreaObjectId: null,
    priceAreaObjectId: null,
    resourceSelections: {
      WEATHER_RESOURCE: null,
    },
  };
}

test("geo-grid schemas and examples are present", () => {
  for (const url of [urls.schema, urls.adminExample, urls.resolutionExample, urls.openapi]) {
    assert.ok(existsSync(url), `missing GEO_GRID contract: ${fileURLToPath(url)}`);
    assert.doesNotThrow(() => readJson(url));
  }
});

test("admin-region and resolution examples validate", async () => {
  const validators = await createValidators();
  assert.equal(
    validators.release(readJson(urls.adminExample)),
    true,
    JSON.stringify(validators.release.errors),
  );
  assert.equal(
    validators.result(readJson(urls.resolutionExample)),
    true,
    JSON.stringify(validators.result.errors),
  );
});

test("only administrative-region display names may be explicitly empty", async () => {
  const { release } = await createValidators();
  const administrativeRegion = clone(readJson(urls.adminExample));
  administrativeRegion.data.displayName = "";
  assert.equal(release(administrativeRegion), true, JSON.stringify(release.errors));

  const gridArea = clone(readJson(urls.adminExample));
  gridArea.release.categoryCode = "GRID_AREA";
  gridArea.data = { gridAreaCode: "GRID_EMPTY_NAME", displayName: "" };
  assert.equal(release(gridArea), false, "grid-area names retain their non-empty contract");
});

test("geo-grid v1 rejects a v2 release envelope", async () => {
  const { release } = await createValidators();
  const candidate = clone(readJson(urls.adminExample));
  candidate.release.schemaVersion = "2.0.0";
  assert.equal(release(candidate), false);
});

test("release category must match typed data", async () => {
  const { release } = await createValidators();
  const candidate = clone(readJson(urls.adminExample));
  candidate.data = {
    gridAreaCode: "GRID_SYNTHETIC",
    displayName: "Synthetic grid area",
  };
  assert.equal(release(candidate), false);
});

test("unknown fields and mixed resource targets are rejected", async () => {
  const { release } = await createValidators();
  const unknownField = clone(readJson(urls.adminExample));
  unknownField.data.unapproved = true;
  assert.equal(release(unknownField), false, "unknown data fields must be rejected");

  const mixedTarget = clone(readJson(urls.adminExample));
  mixedTarget.release.categoryCode = "REGION_RESOURCE_BINDING";
  mixedTarget.data = {
    regionReleaseId: "22222222-2222-4222-8222-222222222222",
    resourceTypeCode: "WEATHER_RESOURCE",
    target: {
      targetType: "REPRESENTATIVE_LOCATION",
      locator: "synthetic-locator",
      resourceAreaObjectId: "33333333-3333-4333-8333-333333333333",
      resourceAreaReleaseId: "44444444-4444-4444-8444-444444444444",
    },
    isDefault: false,
  };
  assert.equal(release(mixedTarget), false, "mixed resource targets must be rejected");
});

test("resolution request enforces scope uuid utc and resource selection keys", async () => {
  const { request } = await createValidators();
  assert.equal(request(validRequest()), true, JSON.stringify(request.errors));
  const invalidCases = [
    { ...validRequest(), scope: { scopeType: "OEM", ownerOemId: null } },
    { ...validRequest(), provinceObjectId: "not-a-uuid" },
    { ...validRequest(), effectiveAt: "2026-09-22T08:00:00+08:00" },
    { ...validRequest(), resourceSelections: { "weather-resource": null } },
  ];
  for (const candidate of invalidCases) {
    assert.equal(request(candidate), false);
  }
});

test("openapi components resolve only to authoritative geo-grid schemas", () => {
  const document = readJson(urls.openapi);
  assert.equal(document.openapi, "3.1.0");
  assert.deepEqual(document.paths, {});
  assert.deepEqual(document.components.schemas, {
    GeoGridReleaseRecord: {
      $ref: "../geo-grid/v1/schema.json#/$defs/GeoGridReleaseRecord",
    },
    LocationResolutionRequest: {
      $ref: "../geo-grid/v1/schema.json#/$defs/LocationResolutionRequest",
    },
    LocationResolutionResult: {
      $ref: "../geo-grid/v1/schema.json#/$defs/LocationResolutionResult",
    },
  });
  for (const schema of Object.values(document.components.schemas)) {
    const [targetPath] = schema.$ref.split("#");
    assert.ok(
      existsSync(new URL(targetPath, urls.openapi)),
      `missing OpenAPI target: ${schema.$ref}`,
    );
  }
});
