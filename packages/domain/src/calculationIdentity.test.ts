import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CalculationIdentityValidationError,
  parseCalculationCoreReference,
  parseCalculationResultReference,
  parseCalculationRunIdentity,
} from "./calculationIdentity.ts";

const validCore = {
  contractVersion: "1.0.0",
  calculationCoreVersion: "core-1",
};

const validRun = {
  contractVersion: "1.0.0",
  runId: "61111111-1111-4111-8111-111111111111",
  projectVersionId: "62222222-2222-4222-8222-222222222222",
  locationSnapshotId: "63333333-3333-4333-8333-333333333333",
  snapshotId: "64444444-4444-4444-8444-444444444444",
  parameterSnapshotId: "66666666-6666-4666-8666-666666666666",
  calculationCore: validCore,
  modelPluginReleases: [
    {
      contractVersion: "1.0.0",
      pluginId: "51111111-1111-4111-8111-111111111111",
      pluginReleaseId: "52222222-2222-4222-8222-222222222222",
      pluginCode: "SYNTHETIC_MODEL",
      version: 1,
    },
  ],
};

const validResult = {
  contractVersion: "1.0.0",
  resultVersionId: "65555555-5555-4555-8555-555555555555",
  runId: validRun.runId,
};

function expectFieldError(action: () => unknown, field: string): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof CalculationIdentityValidationError);
    assert.equal(error.field, field);
    return true;
  });
}

test("three calculation identity objects parse and round-trip", () => {
  assert.deepEqual(parseCalculationCoreReference(validCore), validCore);
  assert.deepEqual(parseCalculationRunIdentity(validRun), validRun);
  assert.deepEqual(parseCalculationResultReference(validResult), validResult);
});

test("calculation core rejects blank and dynamic version aliases", () => {
  for (const calculationCoreVersion of ["", "   ", "latest", "current"]) {
    expectFieldError(
      () => parseCalculationCoreReference({ ...validCore, calculationCoreVersion }),
      "calculationCoreVersion",
    );
  }
});

test("run identity requires four UUID input references and rejects value substitutions", () => {
  for (const field of [
    "projectVersionId",
    "locationSnapshotId",
    "snapshotId",
    "parameterSnapshotId",
  ] as const) {
    const missing: Record<string, unknown> = { ...validRun };
    delete missing[field];
    expectFieldError(() => parseCalculationRunIdentity(missing), field);
    expectFieldError(
      () => parseCalculationRunIdentity({ ...validRun, [field]: "not-a-uuid" }),
      field,
    );
  }
  const { projectVersionId, parameterSnapshotId, ...rest } = validRun;
  expectFieldError(
    () => parseCalculationRunIdentity({ ...rest, parameterSnapshotId, projectId: projectVersionId }),
    "projectVersionId",
  );
  expectFieldError(
    () => parseCalculationRunIdentity({ ...rest, projectVersionId, parameterSnapshot: { values: {} } }),
    "parameterSnapshotId",
  );
  expectFieldError(
    () => parseCalculationRunIdentity({ ...rest, projectVersionId, currentParameterValues: {} }),
    "parameterSnapshotId",
  );
});

test("run identity rejects empty duplicate invalid and dynamic plugin references", () => {
  expectFieldError(
    () => parseCalculationRunIdentity({ ...validRun, modelPluginReleases: [] }),
    "modelPluginReleases",
  );
  expectFieldError(
    () => parseCalculationRunIdentity({
      ...validRun,
      modelPluginReleases: [validRun.modelPluginReleases[0], validRun.modelPluginReleases[0]],
    }),
    "modelPluginReleases",
  );
  const invalidPlugin = { ...validRun.modelPluginReleases[0], pluginCode: "invalid" };
  expectFieldError(
    () => parseCalculationRunIdentity({ ...validRun, modelPluginReleases: [invalidPlugin] }),
    "modelPluginReleases[0].pluginCode",
  );
  const dynamicPlugin = { ...validRun.modelPluginReleases[0], latest: true };
  expectFieldError(
    () => parseCalculationRunIdentity({ ...validRun, modelPluginReleases: [dynamicPlugin] }),
    "modelPluginReleases[0].root",
  );
});

test("run identity rejects execution envelope fields", () => {
  for (const field of ["executionTarget", "owner", "status", "createdAt", "inputDigest"]) {
    expectFieldError(
      () => parseCalculationRunIdentity({ ...validRun, [field]: "forbidden" }),
      "root",
    );
  }
});

test("result reference rejects substituted IDs and result content", () => {
  const { runId, resultVersionId, ...rest } = validResult;
  expectFieldError(
    () => parseCalculationResultReference({ ...rest, resultVersionId, referenceId: runId }),
    "runId",
  );
  expectFieldError(
    () => parseCalculationResultReference({ ...rest, runId, resultId: resultVersionId }),
    "resultVersionId",
  );
  expectFieldError(
    () => parseCalculationResultReference({ ...validResult, resultContent: {} }),
    "root",
  );
});

test("parsed calculation identities are isolated and deeply frozen", () => {
  const input = structuredClone(validRun);
  const parsed = parseCalculationRunIdentity(input);
  input.parameterSnapshotId = "67777777-7777-4777-8777-777777777777";
  input.calculationCore.calculationCoreVersion = "core-2";
  const inputPlugin = input.modelPluginReleases[0];
  assert.ok(inputPlugin);
  inputPlugin.pluginCode = "CHANGED_MODEL";
  assert.equal(parsed.parameterSnapshotId, validRun.parameterSnapshotId);
  assert.equal(parsed.calculationCore.calculationCoreVersion, "core-1");
  assert.equal(parsed.modelPluginReleases[0]?.pluginCode, "SYNTHETIC_MODEL");
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.calculationCore), true);
  assert.equal(Object.isFrozen(parsed.modelPluginReleases), true);
  assert.equal(Object.isFrozen(parsed.modelPluginReleases[0]), true);
});

test("run and result references preserve approved identity relationships", () => {
  const parsedCore = parseCalculationCoreReference(validCore);
  const parsedRun = parseCalculationRunIdentity(validRun);
  const parsedResult = parseCalculationResultReference(validResult);
  assert.deepEqual(parsedRun.calculationCore, parsedCore);
  assert.equal(parsedResult.runId, parsedRun.runId);
});
