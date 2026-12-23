import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL(
    "../../contracts/common/primitives/v1/schema.json",
    import.meta.url,
  ),
  schema: new URL("../../contracts/plugins/v1/schema.json", import.meta.url),
  example: new URL(
    "../../contracts/plugins/v1/example.model-plugin-release-reference.json",
    import.meta.url,
  ),
  openapi: new URL(
    "../../contracts/openapi/plugin-reference.v1.json",
    import.meta.url,
  ),
};

function readJson(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

async function createValidator() {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  ajv.addSchema(readJson(urls.primitives));
  ajv.addSchema(readJson(urls.schema));
  return ajv.compile({
    $ref: "https://contracts.yhcpower.local/plugins/v1/schema.json#/$defs/ModelPluginReleaseReference",
  });
}

test("plugin-reference files exist and OpenAPI exposes the exact component", () => {
  for (const url of [urls.schema, urls.example, urls.openapi]) {
    assert.ok(existsSync(url), `missing plugin contract: ${fileURLToPath(url)}`);
    assert.doesNotThrow(() => readJson(url));
  }
  const openapi = readJson(urls.openapi);
  assert.deepEqual(openapi.paths, {});
  assert.deepEqual(openapi.components.schemas, {
    ModelPluginReleaseReference: {
      $ref: "../plugins/v1/schema.json#/$defs/ModelPluginReleaseReference",
    },
  });
});

test("approved model plugin release reference example validates", async () => {
  const validate = await createValidator();
  assert.equal(validate(readJson(urls.example)), true, JSON.stringify(validate.errors));
});

test("model plugin reference rejects generic and substituted identity fields", async () => {
  const validate = await createValidator();
  const example = readJson(urls.example);
  for (const candidate of [
    { ...example, pluginId: undefined, objectId: example.pluginId },
    { ...example, pluginReleaseId: undefined, releaseId: example.pluginReleaseId },
    { ...example, pluginId: undefined, referenceId: example.pluginId },
    { ...example, pluginId: undefined, userId: example.pluginId },
  ]) {
    assert.equal(validate(candidate), false);
  }
});

test("model plugin reference rejects malformed identity code and version", async () => {
  const validate = await createValidator();
  const example = readJson(urls.example);
  const invalidCandidates = [
    { ...example, contractVersion: "2.0.0" },
    { ...example, pluginId: "not-a-uuid" },
    { ...example, pluginReleaseId: null },
    { ...example, pluginCode: "synthetic_model" },
    { ...example, pluginCode: "" },
    { ...example, version: 0 },
    { ...example, version: -1 },
    { ...example, version: 1.5 },
    { ...example, version: "1" },
    {
      contractVersion: "1.0.0",
      pluginId: example.pluginId,
      pluginCode: example.pluginCode,
      version: example.version,
    },
  ];
  for (const candidate of invalidCandidates) {
    assert.equal(validate(candidate), false);
  }
});

test("model plugin reference rejects runtime authorization and latest-version fields", async () => {
  const validate = await createValidator();
  const example = readJson(urls.example);
  const forbiddenFields = [
    "latest",
    "current",
    "versionRange",
    "status",
    "ownerOemId",
    "grant",
    "artifactSha256",
    "executionTarget",
    "presetReleaseId",
    "dataRequirements",
    "inputContractVersion",
    "outputContractVersion",
  ];
  for (const field of forbiddenFields) {
    assert.equal(validate({ ...example, [field]: "forbidden" }), false);
  }
});
