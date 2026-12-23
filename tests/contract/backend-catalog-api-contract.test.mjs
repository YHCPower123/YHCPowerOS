import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const url = new URL("../../contracts/openapi/backend-catalog-api.v1.json", import.meta.url);

test("current selectors declare explicit country and business month without audit time", () => {
  const current=JSON.parse(readFileSync(new URL('../../contracts/openapi/backend-catalog-api.v2.json',import.meta.url),'utf8'));
  const geo=JSON.parse(readFileSync(new URL('../../contracts/geo-grid/v2/schema.json',import.meta.url),'utf8'));
  assert.deepEqual(geo.$defs.ActualPriceAreaResolutionRequest.oneOf, [
    {required:['businessMonth'],properties:{businessMonth:{}}},
    {required:['businessMonths'],properties:{businessMonths:{}}},
  ]);
  assert.ok(!geo.$defs.ActualPriceAreaResolutionRequest.required.includes('effectiveAt'));
  assert.ok(current.paths['/api/v2/catalog/proxy-tariffs/effective'].get.parameters.some(p=>p.$ref==='#/components/parameters/CountryCode'));
  const options=current.paths['/api/v2/catalog/geo-grid/options'].get.parameters;
  assert.ok(options.some(p=>p.$ref==='#/components/parameters/CountryCode'));
  assert.ok(options.some(p=>p.name==='businessMonth'&&p.required===false));
});

test('GEO v2 validates exclusive single or batch months and exact monthly results', async () => {
  const [{default: Ajv}, {default: addFormats}] = await Promise.all([import('ajv/dist/2020.js'), import('ajv-formats')]);
  const ajv = new Ajv({strict:true}); addFormats(ajv);
  for (const file of ['common/primitives/v1', 'catalog/release/v1', 'geo-grid/v2'])
    ajv.addSchema(JSON.parse(readFileSync(new URL(`../../contracts/${file}/schema.json`, import.meta.url),'utf8')));
  const base = 'https://contracts.yhcpower.local/geo-grid/v2/schema.json#/$defs/';
  const request = ajv.compile({$ref:base+'ActualPriceAreaResolutionRequest'});
  const id = '00000000-0000-4000-8000-000000000001';
  const body = {contractVersion:'2.0.0', countryCode:'CN', scope:{scopeType:'GLOBAL',ownerOemId:null},
    provinceObjectId:id,cityObjectId:null,countyObjectId:null,priceAreaObjectId:null};
  assert.equal(request({...body,businessMonth:'2026-07'}),true);
  assert.equal(request({...body,businessMonths:['2026-07','2026-08']}),true);
  for (const invalid of [{}, {businessMonth:null}, {businessMonths:[]}, {businessMonths:['2026-07','2026-07']},
    {businessMonths:['0000-01']}, {businessMonth:'2026-13'}, {businessMonth:null,businessMonths:['2026-07']},
    {businessMonth:'2026-07',businessMonths:['2026-07']}]) assert.equal(request({...body,...invalid}),false);
  const result = ajv.compile({$ref:base+'ActualPriceAreaMonthsResolutionResult'});
  const month = {businessMonth:'2026-07',status:'RESOLVED',provinceReleaseId:id,cityReleaseId:null,
    countyReleaseId:null,priceAreaObjectId:id,priceAreaReleaseId:id,bindingReleaseId:id,origin:'COMBINATION'};
  assert.equal(result({contractVersion:'2.0.0',countryCode:'CN',months:[month]}),true);
  assert.equal(result({contractVersion:'2.0.0',countryCode:'CN',months:[{...month,status:'UNKNOWN'}]}),false);
});

test("backend catalog OpenAPI exposes exact admin lifecycle and consumer routes", () => {
  assert.ok(existsSync(url), `missing backend catalog API: ${fileURLToPath(url)}`);
  const document = JSON.parse(readFileSync(url, "utf8"));
  assert.equal(document.openapi, "3.1.0");
  const expected = [
    "/api/v1/admin/catalog/{catalogType}",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/copy",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/publish",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/inactivate",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/validation",
    "/api/v1/catalog/geo-grid/resolve",
    "/api/v1/catalog/tou-plans",
    "/api/v1/catalog/tou-plans/effective",
    "/api/v1/catalog/tou-plans/{releaseId}",
    "/api/v1/catalog/proxy-tariffs",
    "/api/v1/catalog/proxy-tariffs/{releaseId}",
  ];
  assert.deepEqual(Object.keys(document.paths).sort(), expected.sort());
  assert.deepEqual(document.components.parameters.ActorId, {
    name: "X-YHCPower-Actor-Id",
    in: "header",
    required: true,
    description: "M2.5 local audit reference only; this header is not authentication.",
    schema: { type: "string", format: "uuid" },
  });
  assert.equal(document.components.schemas.CatalogError.$ref, "../common/error/v1/schema.json");
  assert.equal(document.components.schemas.CatalogValidation.properties.issues.items.$ref, "#/components/schemas/CatalogIssue");
  assert.equal(document.paths["/api/v1/admin/catalog/{catalogType}"].post.requestBody.content["application/json"].schema.$ref, "#/components/schemas/CatalogDraftRequest");
  assert.deepEqual(document.components.schemas.CatalogRecord.oneOf.map((item) => item.$ref), [
    "../geo-grid/v1/schema.json#/$defs/GeoGridReleaseRecord",
    "../geo-grid/v2/schema.json#/$defs/CountryAdminRegionReleaseRecord",
    "../geo-grid/v2/schema.json#/$defs/RegionPriceAreaBindingReleaseRecord",
    "../tou-period/v1/schema.json#/$defs/TouPlanReleaseRecord",
    "../tou-period/v2/schema.json#/$defs/TouPlanReleaseRecord",
    "../tou-period/v3/schema.json#/$defs/TouPlanReleaseRecord",
    "../tou-period/v4/schema.json#/$defs/TouPlanReleaseRecord",
    "../proxy-tariff/v1/schema.json#/$defs/ProxyTariffReleaseRecord",
    "../proxy-tariff/v2/schema.json#/$defs/ProxyTariffReleaseRecord",
    "../proxy-tariff/v3/schema.json#/$defs/ProxyTariffReleaseRecord",
    "../retail-tou-tariff/v1/schema.json#/$defs/RetailTouTariffReleaseRecord",
  ]);
  assert.deepEqual(document.paths["/api/v1/catalog/proxy-tariffs"].get.parameters.map((item) => item.$ref), [
    "#/components/parameters/RegionReleaseId", "#/components/parameters/GridAreaReleaseId", "#/components/parameters/BillingPeriod", "#/components/parameters/UserCategoryCode", "#/components/parameters/VoltageLevelCode", "#/components/parameters/UserCategory", "#/components/parameters/VoltageLevel",
  ]);
  assert.deepEqual(document.paths["/api/v1/catalog/tou-plans/effective"].get.parameters.map((item) => item.$ref), [
    "#/components/parameters/RequiredRegionReleaseId", "#/components/parameters/GridAreaReleaseId", "#/components/parameters/SimulationMonth",
  ]);
  for (const path of [
    "/api/v1/catalog/geo-grid/resolve",
    "/api/v1/catalog/tou-plans",
    "/api/v1/catalog/tou-plans/effective",
    "/api/v1/catalog/proxy-tariffs",
  ]) {
    const responses = (document.paths[path].get ?? document.paths[path].post).responses;
    assert.deepEqual(responses, {
      "410": { $ref: "#/components/responses/CatalogError" },
      "422": { $ref: "#/components/responses/CatalogError" },
    });
    assert.equal(responses["200"], undefined);
  }
  for (const path of [
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/copy",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/publish",
    "/api/v1/admin/catalog/{catalogType}/{releaseId}/inactivate",
    "/api/v1/catalog/tou-plans/{releaseId}",
    "/api/v1/catalog/proxy-tariffs/{releaseId}",
  ]) {
    const operation = document.paths[path].get ?? document.paths[path].post;
    assert.ok(operation.responses["200"]?.$ref ?? operation.responses["201"]?.$ref);
  }
});

test("current GEO contract exposes one month-aware stop workflow and STOPPED readback", () => {
  const v2 = JSON.parse(readFileSync(new URL("../../contracts/openapi/backend-catalog-api.v2.json", import.meta.url), "utf8"));
  const preview = v2.paths["/api/v2/admin/catalog/geo-grid/{releaseId}/monthly-stop/preview"]?.get;
  const execute = v2.paths["/api/v2/admin/catalog/geo-grid/{releaseId}/monthly-stop"]?.post;
  assert.equal(preview?.operationId, "previewGeoMonthlyStop");
  assert.equal(execute?.operationId, "stopGeoMonthly");
  assert.ok(preview.parameters.some((item) => item.name === "effectiveMonth"));
  assert.ok(execute.requestBody.content["application/json"].schema.required.includes("effectiveMonth"));
  const geo = JSON.parse(readFileSync(new URL("../../contracts/geo-grid/v2/schema.json", import.meta.url), "utf8"));
  assert.ok(geo.$defs.ActualPriceAreaResolutionResult.properties.status.enum.includes("STOPPED"));
});

test("country time zone is optional display metadata on existing v2 responses", () => {
  const v2 = JSON.parse(readFileSync(new URL("../../contracts/openapi/backend-catalog-api.v2.json", import.meta.url), "utf8"));
  for (const path of ["/api/v2/catalog/tou-plans/effective", "/api/v2/catalog/tou-plans/effective-year"]) {
    const schema = v2.paths[path].get.responses["200"].content["application/json"].schema;
    const response = schema.oneOf?.[0] ?? schema;
    assert.equal(schema.oneOf[1].$ref, "../catalog/data-distribution/business-1/schema.json#/$defs/" + (path.endsWith("effective-year") ? "touYear" : "touSelection"));
    assert.ok(response.required.includes("countryCode"));
    assert.ok(!response.required.includes("timeZone"));
    assert.equal(response.properties.timeZone.type, "string");
  }
  const geo = JSON.parse(readFileSync(new URL("../../contracts/geo-grid/v2/schema.json", import.meta.url), "utf8"));
  const country = geo.$defs.CountryAdminRegionData;
  assert.ok(country.required.includes("regionCode"));
  assert.ok(!country.required.includes("timeZone"));
  assert.equal(country.properties.timeZone.type, "string");
});
