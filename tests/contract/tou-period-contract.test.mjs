import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL("../../contracts/common/primitives/v1/schema.json", import.meta.url),
  release: new URL("../../contracts/catalog/release/v1/schema.json", import.meta.url),
  schema: new URL("../../contracts/tou-period/v1/schema.json", import.meta.url),
  example: new URL("../../contracts/tou-period/v1/example.published.json", import.meta.url),
  schemaV2: new URL("../../contracts/tou-period/v2/schema.json", import.meta.url),
  exampleV2: new URL("../../contracts/tou-period/v2/example.published.json", import.meta.url),
};
const readJson = (url) => JSON.parse(readFileSync(url, "utf8"));

async function validator() {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  ajv.addKeyword({
    keyword: "x-yhcpower-uniqueBy",
    schemaType: "string",
    type: "array",
    validate: (property, values) => new Set(values.map((value) => value?.[property])).size === values.length,
  });
  ajv.addSchema(readJson(urls.primitives));
  ajv.addSchema(readJson(urls.release));
  ajv.addSchema(readJson(urls.schema));
  return ajv.compile({ $ref: "https://contracts.yhcpower.local/tou-period/v1/schema.json#/$defs/TouPlanReleaseRecord" });
}

test("TOU schema and synthetic published example are present and valid", async () => {
  for (const url of [urls.schema, urls.example]) {
    assert.ok(existsSync(url), `missing TOU contract: ${fileURLToPath(url)}`);
  }
  const validate = await validator();
  assert.equal(validate(readJson(urls.example)), true, JSON.stringify(validate.errors));
});

test("TOU v2 preserves exact applicable cities, user categories and user types", async () => {
  for (const url of [urls.schemaV2, urls.exampleV2]) assert.ok(existsSync(url), `missing TOU v2 contract: ${fileURLToPath(url)}`);
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([import("ajv/dist/2020.js"), import("ajv-formats")]);
  const ajv = new Ajv2020({ allErrors: true, strict: true }); addFormats(ajv);
  ajv.addKeyword({ keyword: "x-yhcpower-uniqueBy", schemaType: "string", type: "array", validate: (property, values) => new Set(values.map((value) => value?.[property])).size === values.length });
  ajv.addSchema(readJson(urls.primitives)); ajv.addSchema(readJson(urls.release)); ajv.addSchema(readJson(urls.schemaV2));
  const validate = ajv.compile({ $ref: "https://contracts.yhcpower.local/tou-period/v2/schema.json#/$defs/TouPlanReleaseRecord" });
  const example = readJson(urls.exampleV2);
  assert.equal(validate(example), true, JSON.stringify(validate.errors));
  assert.deepEqual(example.data.applicableUserTypes, ["单一制", "两部制"]);
});

test("TOU v2 schema accepts an explicitly approved empty table", async () => {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([import("ajv/dist/2020.js"), import("ajv-formats")]);
  const ajv = new Ajv2020({ allErrors: true, strict: true }); addFormats(ajv);
  ajv.addKeyword({ keyword: "x-yhcpower-uniqueBy", schemaType: "string", type: "array", validate: (property, values) => new Set(values.map((value) => value?.[property])).size === values.length });
  ajv.addSchema(readJson(urls.primitives)); ajv.addSchema(readJson(urls.release)); ajv.addSchema(readJson(urls.schemaV2));
  const validate = ajv.compile({ $ref: "https://contracts.yhcpower.local/tou-period/v2/schema.json#/$defs/TouPlanReleaseRecord" });
  const candidate = structuredClone(readJson(urls.exampleV2));
  candidate.data.applicableCities = [];
  candidate.data.applicableUserCategories = [];
  candidate.data.applicableUserTypes = [];
  candidate.data.periods = [];
  assert.equal(validate(candidate), true, JSON.stringify(validate.errors));
});

test("TOU schema bounds minute fields and requires canonical tiers", async () => {
  const validate = await validator();
  const source = readJson(urls.example);
  for (const patch of [
    { startMinute: -1, endMinute: 60 },
    { startMinute: 0, endMinute: 1441 },
    { startMinute: 0, endMinute: 60, tierCode: "SUPER_PEAK" },
  ]) {
    const candidate = structuredClone(source);
    Object.assign(candidate.data.periods[0], patch);
    assert.equal(validate(candidate), false);
  }
});

test("TOU contract extension rejects duplicate period order values", async () => {
  const validate = await validator();
  const candidate = readJson(urls.example);
  candidate.data.periods.push({ ...candidate.data.periods[0], startMinute: 60, endMinute: 120 });
  assert.equal(validate(candidate), false);
  assert.ok(validate.errors?.some((error) => error.keyword === "x-yhcpower-uniqueBy"));
});

test("TOU v1 rejects a v2 release envelope", async () => {
  const validate = await validator();
  const candidate = structuredClone(readJson(urls.example));
  candidate.release.schemaVersion = "2.0.0";
  assert.equal(validate(candidate), false);
});
