import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL(
    "../../contracts/common/primitives/v1/schema.json",
    import.meta.url,
  ),
  plugins: new URL("../../contracts/plugins/v1/schema.json", import.meta.url),
  schema: new URL("../../contracts/calculation/v1/schema.json", import.meta.url),
  example: new URL(
    "../../contracts/calculation/v1/example.calculation-identities.json",
    import.meta.url,
  ),
  openapi: new URL(
    "../../contracts/openapi/calculation-identity.v1.json",
    import.meta.url,
  ),
};

function readJson(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

async function createValidators() {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  ajv.addSchema(readJson(urls.primitives));
  ajv.addSchema(readJson(urls.plugins));
  ajv.addSchema(readJson(urls.schema));
  const schemaId = "https://contracts.yhcpower.local/calculation/v1/schema.json";
  return {
    core: ajv.compile({ $ref: `${schemaId}#/$defs/CalculationCoreReference` }),
    run: ajv.compile({ $ref: `${schemaId}#/$defs/CalculationRunIdentity` }),
    result: ajv.compile({ $ref: `${schemaId}#/$defs/CalculationResultReference` }),
  };
}

test("calculation identity files exist and OpenAPI exposes only approved components", () => {
  for (const url of [urls.schema, urls.example, urls.openapi]) {
    assert.ok(existsSync(url), `missing calculation contract: ${fileURLToPath(url)}`);
    assert.doesNotThrow(() => readJson(url));
  }
  const openapi = readJson(urls.openapi);
  assert.deepEqual(openapi.paths, {});
  assert.deepEqual(openapi.components.schemas, {
    CalculationCoreReference: {
      $ref: "../calculation/v1/schema.json#/$defs/CalculationCoreReference",
    },
    CalculationRunIdentity: {
      $ref: "../calculation/v1/schema.json#/$defs/CalculationRunIdentity",
    },
    CalculationResultReference: {
      $ref: "../calculation/v1/schema.json#/$defs/CalculationResultReference",
    },
  });
});

test("approved calculation identity examples validate and preserve their relationships", async () => {
  const validators = await createValidators();
  const example = readJson(urls.example);
  assert.equal(validators.core(example.calculationCore), true);
  assert.equal(validators.run(example.runIdentity), true, JSON.stringify(validators.run.errors));
  assert.equal(validators.result(example.resultReference), true);
  assert.deepEqual(example.runIdentity.calculationCore, example.calculationCore);
  assert.equal(example.resultReference.runId, example.runIdentity.runId);
});

test("run identity requires four fixed UUID input references and rejects value substitutions", async () => {
  const { run } = await createValidators();
  const approved = readJson(urls.example).runIdentity;
  for (const field of [
    "projectVersionId",
    "locationSnapshotId",
    "snapshotId",
    "parameterSnapshotId",
  ]) {
    const missing = { ...approved };
    delete missing[field];
    assert.equal(run(missing), false, `missing ${field} must fail`);
    assert.equal(run({ ...approved, [field]: "not-a-uuid" }), false);
  }
  const withoutProjectVersion = { ...approved };
  delete withoutProjectVersion.projectVersionId;
  assert.equal(run({ ...withoutProjectVersion, projectId: approved.projectVersionId }), false);
  const withoutParameterSnapshot = { ...approved };
  delete withoutParameterSnapshot.parameterSnapshotId;
  assert.equal(run({ ...withoutParameterSnapshot, parameterSnapshot: { values: {} } }), false);
  assert.equal(run({ ...withoutParameterSnapshot, currentParameterValues: {} }), false);
});

test("calculation core reference rejects empty and dynamic version aliases", async () => {
  const { core } = await createValidators();
  const approved = readJson(urls.example).calculationCore;
  for (const calculationCoreVersion of ["", "   ", "latest", "current"]) {
    assert.equal(core({ ...approved, calculationCoreVersion }), false);
  }
  assert.equal(core({ ...approved, artifactSha256: "forbidden" }), false);
});

test("run identity requires exact non-empty plugin releases without dynamic selectors", async () => {
  const { run } = await createValidators();
  const approved = readJson(urls.example).runIdentity;
  assert.equal(run({ ...approved, modelPluginReleases: [] }), false);
  assert.equal(
    run({
      ...approved,
      modelPluginReleases: [
        approved.modelPluginReleases[0],
        approved.modelPluginReleases[0],
      ],
    }),
    false,
  );
  for (const field of ["pluginReleaseId", "pluginCode", "version"]) {
    const plugin = { ...approved.modelPluginReleases[0] };
    delete plugin[field];
    assert.equal(run({ ...approved, modelPluginReleases: [plugin] }), false);
  }
  for (const field of ["latest", "current", "versionRange"]) {
    const plugin = { ...approved.modelPluginReleases[0], [field]: "forbidden" };
    assert.equal(run({ ...approved, modelPluginReleases: [plugin] }), false);
  }
});

test("run and result identities reject substituted fields and execution or result content", async () => {
  const { run, result } = await createValidators();
  const example = readJson(urls.example);
  for (const field of [
    "executionTarget",
    "owner",
    "status",
    "createdAt",
    "inputDigest",
    "resultDigest",
    "resultContent",
    "ledger",
  ]) {
    assert.equal(run({ ...example.runIdentity, [field]: "forbidden" }), false);
  }
  const withoutRunId = { ...example.resultReference };
  delete withoutRunId.runId;
  assert.equal(result({ ...withoutRunId, referenceId: example.resultReference.runId }), false);
  const withoutResultVersion = { ...example.resultReference };
  delete withoutResultVersion.resultVersionId;
  assert.equal(result({ ...withoutResultVersion, resultId: "65555555-5555-4555-8555-555555555555" }), false);
  assert.equal(result({ ...example.resultReference, resultContent: {} }), false);
});
