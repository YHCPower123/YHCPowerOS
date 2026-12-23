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
  geoGrid: new URL("../../contracts/geo-grid/v1/schema.json", import.meta.url),
  schema: new URL("../../contracts/project/v1/schema.json", import.meta.url),
  projectExample: new URL(
    "../../contracts/project/v1/example.local-project.json",
    import.meta.url,
  ),
  snapshotExample: new URL(
    "../../contracts/project/v1/example.data-snapshot.json",
    import.meta.url,
  ),
  openapi: new URL("../../contracts/openapi/local-project.v1.json", import.meta.url),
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
  ajv.addSchema(readJson(urls.geoGrid));
  ajv.addSchema(readJson(urls.schema));
  const compile = (definition) => ajv.compile({
    $ref: `https://contracts.yhcpower.local/project/v1/schema.json#/$defs/${definition}`,
  });
  return {
    project: compile("LocalProjectRecord"),
    version: compile("ProjectVersionRecord"),
    location: compile("ProjectLocationSnapshot"),
    choice: compile("ProjectDataChoice"),
    snapshot: compile("ProjectDataSnapshot"),
    input: compile("ProjectInputReference"),
  };
}

test("local-project schemas and examples are present", () => {
  for (const url of [urls.schema, urls.projectExample, urls.snapshotExample, urls.openapi]) {
    assert.ok(existsSync(url), `missing LOCAL_PROJECT contract: ${fileURLToPath(url)}`);
    assert.doesNotThrow(() => readJson(url));
  }
});

test("local-project and data-snapshot examples validate", async () => {
  const validators = await createValidators();
  const projectExample = readJson(urls.projectExample);
  const snapshotExample = readJson(urls.snapshotExample);
  const cases = [
    [validators.project, projectExample.project],
    [validators.version, projectExample.projectVersion],
    [validators.location, projectExample.locationSnapshot],
    [validators.choice, snapshotExample.choice],
    [validators.snapshot, snapshotExample.snapshot],
    [validators.input, snapshotExample.projectInputReference],
  ];
  for (const [validate, value] of cases) {
    assert.equal(validate(value), true, JSON.stringify(validate.errors));
  }
});

test("all local-project contract objects reject unknown fields", async () => {
  const validators = await createValidators();
  const projectExample = readJson(urls.projectExample);
  const snapshotExample = readJson(urls.snapshotExample);
  const cases = [
    [validators.project, projectExample.project],
    [validators.version, projectExample.projectVersion],
    [validators.location, projectExample.locationSnapshot],
    [validators.choice, snapshotExample.choice],
    [validators.snapshot, snapshotExample.snapshot],
    [validators.input, snapshotExample.projectInputReference],
  ];
  for (const [validate, value] of cases) {
    const candidate = clone(value);
    candidate.unapproved = true;
    assert.equal(validate(candidate), false);
  }
});

test("uuid utc scope and coverage primitives are strict", async () => {
  const validators = await createValidators();
  const projectExample = readJson(urls.projectExample);
  const snapshotExample = readJson(urls.snapshotExample);

  const invalidUuid = clone(projectExample.project);
  invalidUuid.projectId = "not-a-uuid";
  assert.equal(validators.project(invalidUuid), false);

  const invalidUtc = clone(projectExample.projectVersion);
  invalidUtc.savedAt = "2026-09-22T08:00:00+08:00";
  assert.equal(validators.version(invalidUtc), false);

  const globalWithOwner = clone(snapshotExample.choice);
  globalWithOwner.scope.ownerOemId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  assert.equal(validators.choice(globalWithOwner), false);

  const oemWithoutOwner = clone(snapshotExample.choice);
  oemWithoutOwner.scope = { scopeType: "OEM", ownerOemId: null };
  assert.equal(validators.choice(oemWithoutOwner), false);

  const reversedCoverage = clone(snapshotExample.choice);
  reversedCoverage.coverage = {
    validFrom: "2026-10-01T00:00:00Z",
    validTo: "2026-09-01T00:00:00Z",
  };
  assert.equal(validators.choice(reversedCoverage), true);
});

test("location snapshot embeds authoritative GEO_GRID request and result", async () => {
  const { location } = await createValidators();
  const candidate = clone(readJson(urls.projectExample).locationSnapshot);
  assert.equal(location(candidate), true, JSON.stringify(location.errors));

  candidate.request.resourceSelections["weather-resource"] = null;
  assert.equal(location(candidate), false, "GEO_GRID resource keys remain strict");
});

test("data snapshot requires non-empty local copies and typed items", async () => {
  const { choice, snapshot } = await createValidators();
  const example = readJson(urls.snapshotExample);

  const nullableChoiceCopy = clone(example.choice);
  nullableChoiceCopy.localCopyRef = null;
  assert.equal(choice(nullableChoiceCopy), true, JSON.stringify(choice.errors));

  const emptyItemCopy = clone(example.snapshot);
  emptyItemCopy.items[0].localCopyRef = "";
  assert.equal(snapshot(emptyItemCopy), false);

  const unknownItemField = clone(example.snapshot);
  unknownItemField.items[0].currentRelease = true;
  assert.equal(snapshot(unknownItemField), false);
});

test("openapi components resolve only to authoritative local-project schemas", () => {
  const document = readJson(urls.openapi);
  assert.equal(document.openapi, "3.1.0");
  assert.deepEqual(document.paths, {});
  assert.deepEqual(document.components.schemas, {
    LocalProjectRecord: {
      $ref: "../project/v1/schema.json#/$defs/LocalProjectRecord",
    },
    ProjectVersionRecord: {
      $ref: "../project/v1/schema.json#/$defs/ProjectVersionRecord",
    },
    ProjectLocationSnapshot: {
      $ref: "../project/v1/schema.json#/$defs/ProjectLocationSnapshot",
    },
    ProjectDataChoice: {
      $ref: "../project/v1/schema.json#/$defs/ProjectDataChoice",
    },
    ProjectDataSnapshot: {
      $ref: "../project/v1/schema.json#/$defs/ProjectDataSnapshot",
    },
    ProjectInputReference: {
      $ref: "../project/v1/schema.json#/$defs/ProjectInputReference",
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
