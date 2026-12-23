import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL("../../contracts/common/primitives/v1/schema.json", import.meta.url),
  release: new URL("../../contracts/catalog/release/v1/schema.json", import.meta.url),
  schema: new URL("../../contracts/proxy-tariff/v1/schema.json", import.meta.url),
  example: new URL("../../contracts/proxy-tariff/v1/example.published.json", import.meta.url),
  schemaV2: new URL("../../contracts/proxy-tariff/v2/schema.json", import.meta.url),
  exampleV2: new URL("../../contracts/proxy-tariff/v2/example.published.json", import.meta.url),
};
const readJson = (url) => JSON.parse(readFileSync(url, "utf8"));
const addUniqueBy = (ajv) => ajv.addKeyword({
  keyword: "x-yhcpower-uniqueBy", schemaType: "string", type: "array",
  validate: (field, rows) => new Set(rows.map((row) => row?.[field])).size === rows.length,
});

async function validator() {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  addUniqueBy(ajv);
  ajv.addSchema(readJson(urls.primitives));
  ajv.addSchema(readJson(urls.release));
  ajv.addSchema(readJson(urls.schema));
  return ajv.compile({ $ref: "https://contracts.yhcpower.local/proxy-tariff/v1/schema.json#/$defs/ProxyTariffReleaseRecord" });
}

test("proxy-tariff schema and synthetic published example are present and valid", async () => {
  for (const url of [urls.schema, urls.example]) {
    assert.ok(existsSync(url), `missing tariff contract: ${fileURLToPath(url)}`);
  }
  const validate = await validator();
  assert.equal(validate(readJson(urls.example)), true, JSON.stringify(validate.errors));
});

test("proxy tariff v2 preserves every approved review dimension and price family", async () => {
  for (const url of [urls.schemaV2, urls.exampleV2]) assert.ok(existsSync(url), `missing tariff v2 contract: ${fileURLToPath(url)}`);
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([import("ajv/dist/2020.js"), import("ajv-formats")]);
  const ajv = new Ajv2020({ allErrors: true, strict: true }); addFormats(ajv); addUniqueBy(ajv);
  ajv.addSchema(readJson(urls.primitives)); ajv.addSchema(readJson(urls.release)); ajv.addSchema(readJson(urls.schemaV2));
  const validate = ajv.compile({ $ref: "https://contracts.yhcpower.local/proxy-tariff/v2/schema.json#/$defs/ProxyTariffReleaseRecord" });
  const example = readJson(urls.exampleV2);
  assert.equal(validate(example), true, JSON.stringify(validate.errors));
  for (const field of ["rates", "components"]) {
    const duplicate = structuredClone(example);
    duplicate.data[field].push({ ...duplicate.data[field][0], energyPrice: duplicate.data[field][0].energyPrice + 1 });
    assert.equal(validate(duplicate), false, `${field} must be unique by business key`);
  }
  for (const field of ["city", "gridZone", "userCategory", "userType", "voltageLevel", "billingMode", "capacityBand", "capacityPriceCnyPerKvaMonth", "demandPriceCnyPerKwMonth", "components"]) assert.ok(field in example.data, field);
});

test("proxy tariff v2 accepts an audited partial row with explicit nulls and default tax", async () => {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([import("ajv/dist/2020.js"), import("ajv-formats")]);
  const ajv = new Ajv2020({ allErrors: true, strict: true }); addFormats(ajv); addUniqueBy(ajv);
  ajv.addSchema(readJson(urls.primitives)); ajv.addSchema(readJson(urls.release)); ajv.addSchema(readJson(urls.schemaV2));
  const validate = ajv.compile({ $ref: "https://contracts.yhcpower.local/proxy-tariff/v2/schema.json#/$defs/ProxyTariffReleaseRecord" });
  const candidate = structuredClone(readJson(urls.exampleV2));
  Object.assign(candidate.data, { city: null, gridZone: null, userCategory: null, userType: null, voltageLevel: null, billingMode: null, capacityBand: null, billingPeriod: null, touPlanReleaseId: null, taxIncluded: true, rates: [] });
  assert.equal(validate(candidate), true, JSON.stringify(validate.errors));
});

test("proxy tariff pins one TOU release, billing month, currency, unit and unique tiers", async () => {
  const validate = await validator();
  const source = readJson(urls.example);
  for (const mutate of [
    (v) => { v.data.billingPeriod = "2026-13"; },
    (v) => { v.data.currency = "USD"; },
    (v) => { v.data.energyUnit = "USD/kWh"; },
    (v) => { v.data.touPlanReleaseId = "latest"; },
    (v) => { v.data.rates.push({ ...structuredClone(v.data.rates[0]), energyPrice: 9.9 }); },
  ]) {
    const candidate = structuredClone(source);
    mutate(candidate);
    assert.equal(validate(candidate), false);
  }
});

test("proxy tariff v1 rejects a v2 release envelope", async () => {
  const validate = await validator();
  const candidate = structuredClone(readJson(urls.example));
  candidate.release.schemaVersion = "2.0.0";
  assert.equal(validate(candidate), false);
});
