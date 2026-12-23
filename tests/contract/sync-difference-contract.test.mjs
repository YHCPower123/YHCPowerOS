import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL(
    "../../contracts/common/primitives/v1/schema.json",
    import.meta.url,
  ),
  identity: new URL("../../contracts/identity/v1/schema.json", import.meta.url),
  schema: new URL("../../contracts/sync/v1/schema.json", import.meta.url),
  example: new URL(
    "../../contracts/sync/v1/example.project-sync-difference.json",
    import.meta.url,
  ),
  openapi: new URL(
    "../../contracts/openapi/sync-difference.v1.json",
    import.meta.url,
  ),
};

const schemaId = "https://contracts.yhcpower.local/sync/v1/schema.json";

function readJson(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

function clone(value) {
  return structuredClone(value);
}

async function createValidators() {
  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  ajv.addSchema(readJson(urls.primitives));
  ajv.addSchema(readJson(urls.identity));
  ajv.addSchema(readJson(urls.schema));
  const compile = (name) => ajv.compile({ $ref: `${schemaId}#/$defs/${name}` });
  return {
    link: compile("ProjectSyncLinkState"),
    version: compile("SyncProjectVersionReference"),
    fieldValue: compile("SyncFieldValue"),
    difference: compile("ProjectSyncFieldDifference"),
    differenceSet: compile("ProjectSyncDifferenceSet"),
    resolution: compile("ProjectSyncConflictResolution"),
    resolutionSet: compile("ProjectSyncResolutionSet"),
  };
}

test("sync contract files exist and OpenAPI exposes exactly seven approved components", () => {
  for (const url of [urls.schema, urls.example, urls.openapi]) {
    assert.ok(existsSync(url), `missing sync contract: ${fileURLToPath(url)}`);
    assert.doesNotThrow(() => readJson(url));
  }
  const openapi = readJson(urls.openapi);
  assert.deepEqual(openapi.paths, {});
  assert.deepEqual(openapi.components.schemas, {
    ProjectSyncLinkState: {
      $ref: "../sync/v1/schema.json#/$defs/ProjectSyncLinkState",
    },
    SyncProjectVersionReference: {
      $ref: "../sync/v1/schema.json#/$defs/SyncProjectVersionReference",
    },
    SyncFieldValue: {
      $ref: "../sync/v1/schema.json#/$defs/SyncFieldValue",
    },
    ProjectSyncFieldDifference: {
      $ref: "../sync/v1/schema.json#/$defs/ProjectSyncFieldDifference",
    },
    ProjectSyncDifferenceSet: {
      $ref: "../sync/v1/schema.json#/$defs/ProjectSyncDifferenceSet",
    },
    ProjectSyncConflictResolution: {
      $ref: "../sync/v1/schema.json#/$defs/ProjectSyncConflictResolution",
    },
    ProjectSyncResolutionSet: {
      $ref: "../sync/v1/schema.json#/$defs/ProjectSyncResolutionSet",
    },
  });
});

test("approved difference and resolution set examples validate and cover every conflict once", async () => {
  const validators = await createValidators();
  const example = readJson(urls.example);
  assert.equal(
    validators.differenceSet(example.differenceSet),
    true,
    JSON.stringify(validators.differenceSet.errors),
  );
  assert.equal(
    validators.resolutionSet(example.resolutionSet),
    true,
    JSON.stringify(validators.resolutionSet.errors),
  );
  const conflictPaths = example.differenceSet.differences
    .filter(({ kind }) => kind === "CONFLICT")
    .map(({ fieldPath }) => fieldPath)
    .sort();
  const resolutionPaths = example.resolutionSet.resolutions
    .map(({ fieldPath }) => fieldPath)
    .sort();
  assert.equal(example.resolutionSet.differenceSetId, example.differenceSet.differenceSetId);
  assert.deepEqual(resolutionPaths, conflictPaths);
  assert.equal(new Set(resolutionPaths).size, resolutionPaths.length);
});

test("link and endpoint references require fixed versions, UTC time, and direction-specific endpoints", async () => {
  const { differenceSet } = await createValidators();
  const approved = readJson(urls.example).differenceSet;
  for (const field of [
    "localProjectId",
    "cloudProjectId",
    "baseLocalProjectVersionId",
    "baseCloudProjectVersionId",
  ]) {
    const invalid = clone(approved);
    invalid.link[field] = "not-a-uuid";
    assert.equal(differenceSet(invalid), false, `${field} must be a UUID`);
  }
  const nonUtc = clone(approved);
  nonUtc.link.lastSynchronizedAt = "2026-09-22T09:30:00+08:00";
  assert.equal(differenceSet(nonUtc), false);
  const wrongSource = clone(approved);
  wrongSource.sourceVersion = {
    contractVersion: "1.0.0",
    endpoint: "LOCAL",
    localProjectVersionId: approved.targetVersion.localProjectVersionId,
  };
  assert.equal(differenceSet(wrongSource), false);
  const wrongTarget = clone(approved);
  wrongTarget.targetVersion = {
    contractVersion: "1.0.0",
    endpoint: "CLOUD",
    cloudProjectVersionId: approved.sourceVersion.cloudProjectVersionId,
  };
  assert.equal(differenceSet(wrongTarget), false);
});

test("field values distinguish missing from present null and field paths are strict JSON Pointers", async () => {
  const { fieldValue, difference } = await createValidators();
  assert.equal(fieldValue({ presence: "MISSING" }), true);
  assert.equal(fieldValue({ presence: "PRESENT", value: null }), true);
  assert.equal(
    fieldValue({
      presence: "PRESENT",
      value: { ordered: [1, "two", false, null], nested: { valid: true } },
    }),
    true,
  );
  assert.equal(fieldValue({ presence: "PRESENT" }), false);
  assert.equal(fieldValue({ presence: "MISSING", value: null }), false);
  const approved = readJson(urls.example).differenceSet.differences[0];
  for (const fieldPath of ["", "name", "/bad~escape", "/bad~2escape"] ) {
    assert.equal(difference({ ...approved, fieldPath }), false, fieldPath);
  }
  assert.equal(difference({ ...approved, fieldPath: "/a~1b/~0name" }), true);
});

test("contract arrays reject empty and exactly duplicate items without claiming property uniqueness", async () => {
  const { differenceSet, resolutionSet } = await createValidators();
  const example = readJson(urls.example);
  assert.equal(differenceSet({ ...example.differenceSet, differences: [] }), false);
  assert.equal(
    differenceSet({
      ...example.differenceSet,
      differences: [
        example.differenceSet.differences[0],
        example.differenceSet.differences[0],
      ],
    }),
    false,
  );
  assert.equal(resolutionSet({ ...example.resolutionSet, resolutions: [] }), false);
  assert.equal(
    resolutionSet({
      ...example.resolutionSet,
      resolutions: [
        example.resolutionSet.resolutions[0],
        example.resolutionSet.resolutions[0],
      ],
    }),
    false,
  );
  const samePathDifferentChoice = clone(example.resolutionSet);
  samePathDifferentChoice.resolutions.push({
    ...samePathDifferentChoice.resolutions[0],
    choice: samePathDifferentChoice.resolutions[0].choice === "USE_SOURCE"
      ? "USE_TARGET"
      : "USE_SOURCE",
  });
  assert.equal(resolutionSet(samePathDifferentChoice), true);
});

test("resolution items require exact user references, choices, and UTC timestamps", async () => {
  const { resolution, resolutionSet } = await createValidators();
  const approvedSet = readJson(urls.example).resolutionSet;
  const approved = approvedSet.resolutions[0];
  assert.equal(resolution(approved), true);
  for (const choice of ["AUTO_MERGED", "LOCAL_WINS", "CLOUD_WINS", "CUSTOM"] ) {
    assert.equal(resolution({ ...approved, choice }), false);
  }
  assert.equal(
    resolution({ ...approved, resolvedBy: { ...approved.resolvedBy, roleId: approved.resolvedBy.userId } }),
    false,
  );
  assert.equal(resolution({ ...approved, resolvedAt: "2026-09-22T09:30:00+08:00" }), false);
  assert.equal(
    resolutionSet({ ...approvedSet, unexpectedReviewer: approved.resolvedBy }),
    false,
  );
});

test("contract objects reject silent-overwrite, payload, and execution fields", async () => {
  const { link, differenceSet, resolutionSet } = await createValidators();
  const example = readJson(urls.example);
  for (const field of [
    "lastWriteWins",
    "winnerTimestamp",
    "autoResolve",
    "preferredEndpoint",
    "mergedPayload",
    "projectPayload",
    "apply",
    "merge",
  ]) {
    assert.equal(differenceSet({ ...example.differenceSet, [field]: true }), false, field);
    assert.equal(resolutionSet({ ...example.resolutionSet, [field]: true }), false, field);
  }
  assert.equal(link({ ...example.differenceSet.link, currentLocalPayload: {} }), false);
});
