import assert from "node:assert/strict";
import { test } from "node:test";

import {
  parseModelPluginReleaseReference,
  PluginReferenceValidationError,
} from "./pluginReference.ts";

const validReference = {
  contractVersion: "1.0.0",
  pluginId: "51111111-1111-4111-8111-111111111111",
  pluginReleaseId: "52222222-2222-4222-8222-222222222222",
  pluginCode: "SYNTHETIC_MODEL",
  version: 1,
};

function expectFieldError(action: () => unknown, field: string): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof PluginReferenceValidationError);
    assert.equal(error.field, field);
    return true;
  });
}

test("model plugin release reference parses into a new frozen object", () => {
  const parsed = parseModelPluginReleaseReference(validReference);
  assert.deepEqual(parsed, validReference);
  assert.notEqual(parsed, validReference);
  assert.equal(Object.isFrozen(parsed), true);
});

test("model plugin reference rejects generic and substituted identity fields", () => {
  const { pluginId, pluginReleaseId, ...rest } = validReference;
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...rest, objectId: pluginId, pluginReleaseId }),
    "pluginId",
  );
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...rest, pluginId, releaseId: pluginReleaseId }),
    "pluginReleaseId",
  );
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...rest, referenceId: pluginId, pluginReleaseId }),
    "pluginId",
  );
});

test("model plugin reference rejects invalid UUID values", () => {
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...validReference, pluginId: "not-a-uuid" }),
    "pluginId",
  );
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...validReference, pluginReleaseId: null }),
    "pluginReleaseId",
  );
});

test("model plugin reference rejects invalid plugin codes", () => {
  for (const pluginCode of ["", "synthetic_model", "1MODEL", "MODEL-PLUGIN"]) {
    expectFieldError(
      () => parseModelPluginReleaseReference({ ...validReference, pluginCode }),
      "pluginCode",
    );
  }
});

test("model plugin reference requires a strict positive integer version", () => {
  for (const version of [0, -1, 1.5, "1", true]) {
    expectFieldError(
      () => parseModelPluginReleaseReference({ ...validReference, version }),
      "version",
    );
  }
});

test("model plugin reference rejects missing unknown-version and runtime fields", () => {
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...validReference, contractVersion: "2.0.0" }),
    "contractVersion",
  );
  const { pluginCode: _pluginCode, ...missingPluginCode } = validReference;
  expectFieldError(
    () => parseModelPluginReleaseReference(missingPluginCode),
    "pluginCode",
  );
  expectFieldError(
    () => parseModelPluginReleaseReference({ ...validReference, version: null }),
    "version",
  );
  for (const field of [
    "latest",
    "status",
    "grant",
    "artifactSha256",
    "executionTarget",
    "presetReleaseId",
    "dataRequirements",
  ]) {
    expectFieldError(
      () => parseModelPluginReleaseReference({ ...validReference, [field]: "forbidden" }),
      "root",
    );
  }
});

test("parsed model plugin reference is isolated from caller mutation", () => {
  const input: Record<string, unknown> = { ...validReference };
  const parsed = parseModelPluginReleaseReference(input);
  input.pluginCode = "CHANGED_MODEL";
  input.version = 2;
  assert.equal(parsed.pluginCode, "SYNTHETIC_MODEL");
  assert.equal(parsed.version, 1);
});
