import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  SyncDifferenceValidationError,
  parseProjectSyncDifferenceSet,
  parseProjectSyncResolutionSet,
  type ProjectSyncDifferenceSet,
} from "./syncDifference.ts";

const exampleUrl = new URL(
  "../../../contracts/sync/v1/example.project-sync-difference.json",
  import.meta.url,
);

function readExample(): {
  differenceSet: Record<string, unknown>;
  resolutionSet: Record<string, unknown>;
} {
  return JSON.parse(readFileSync(exampleUrl, "utf8")) as {
    differenceSet: Record<string, unknown>;
    resolutionSet: Record<string, unknown>;
  };
}

function expectFieldError(action: () => unknown, field: string): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof SyncDifferenceValidationError);
    assert.equal(error.field, field);
    return true;
  });
}

function assertDeepFrozen(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  assert.equal(Object.isFrozen(value), true);
  for (const nested of Object.values(value)) {
    assertDeepFrozen(nested);
  }
}

function differenceSetWith(
  differences: readonly Record<string, unknown>[],
  conflictState: "CLEAN" | "CONFLICTS_PENDING",
): Record<string, unknown> {
  const { differenceSet } = readExample();
  const link = differenceSet.link as Record<string, unknown>;
  return {
    ...differenceSet,
    link: { ...link, conflictState },
    differences,
  };
}

const missing = { presence: "MISSING" };
const present = (value: unknown) => ({ presence: "PRESENT", value });

test("approved difference and resolution sets round-trip as detached deeply frozen values", () => {
  const input = readExample();
  const differenceSet = parseProjectSyncDifferenceSet(input.differenceSet);
  const resolutionSet = parseProjectSyncResolutionSet(input.resolutionSet, differenceSet);
  assert.deepEqual(differenceSet, input.differenceSet);
  assert.deepEqual(resolutionSet, input.resolutionSet);
  assert.notEqual(differenceSet, input.differenceSet);
  assert.notEqual(resolutionSet, input.resolutionSet);
  assertDeepFrozen(differenceSet);
  assertDeepFrozen(resolutionSet);
  const mutableDifferences = input.differenceSet.differences as Record<string, unknown>[];
  mutableDifferences[0] = { fieldPath: "/changed" };
  const mutableResolutions = input.resolutionSet.resolutions as Record<string, unknown>[];
  mutableResolutions[0] = { fieldPath: "/changed" };
  assert.equal(differenceSet.differences[0]?.fieldPath, "/name");
  assert.equal(resolutionSet.resolutions[0]?.fieldPath, "/name");
});

test("direction fixes source and target endpoint-specific version references", () => {
  const approved = readExample().differenceSet;
  const sourceVersion = approved.sourceVersion as Record<string, unknown>;
  const targetVersion = approved.targetVersion as Record<string, unknown>;
  expectFieldError(
    () => parseProjectSyncDifferenceSet({
      ...approved,
      sourceVersion: {
        contractVersion: "1.0.0",
        endpoint: "LOCAL",
        localProjectVersionId: targetVersion.localProjectVersionId,
      },
    }),
    "sourceVersion.endpoint",
  );
  expectFieldError(
    () => parseProjectSyncDifferenceSet({
      ...approved,
      targetVersion: {
        contractVersion: "1.0.0",
        endpoint: "CLOUD",
        cloudProjectVersionId: sourceVersion.cloudProjectVersionId,
      },
    }),
    "targetVersion.endpoint",
  );
  const push = {
    ...approved,
    direction: "PUSH_LOCAL_TO_CLOUD",
    sourceVersion: targetVersion,
    targetVersion: sourceVersion,
  };
  assert.equal(parseProjectSyncDifferenceSet(push).direction, "PUSH_LOCAL_TO_CLOUD");
});

test("link identities, common baseline, UTC time, and exact fields are strict", () => {
  const approved = readExample().differenceSet;
  const link = approved.link as Record<string, unknown>;
  for (const field of [
    "localProjectId",
    "cloudProjectId",
    "baseLocalProjectVersionId",
    "baseCloudProjectVersionId",
  ]) {
    expectFieldError(
      () => parseProjectSyncDifferenceSet({
        ...approved,
        link: { ...link, [field]: "not-a-uuid" },
      }),
      `link.${field}`,
    );
  }
  expectFieldError(
    () => parseProjectSyncDifferenceSet({
      ...approved,
      link: { ...link, lastSynchronizedAt: "2026-09-22T09:30:00+08:00" },
    }),
    "link.lastSynchronizedAt",
  );
  expectFieldError(
    () => parseProjectSyncDifferenceSet({
      ...approved,
      link: { ...link, lastSynchronizedAt: "2026-02-31T09:30:00Z" },
    }),
    "link.lastSynchronizedAt",
  );
  const { baseLocalProjectVersionId: _removed, ...withoutBase } = link;
  expectFieldError(
    () => parseProjectSyncDifferenceSet({ ...approved, link: withoutBase }),
    "link.baseLocalProjectVersionId",
  );
  expectFieldError(
    () => parseProjectSyncDifferenceSet({ ...approved, currentVersion: "latest" }),
    "root",
  );
});

test("field values distinguish missing and present null while JSON Pointer escaping stays strict", () => {
  const approved = readExample().differenceSet;
  const differences = approved.differences as Record<string, unknown>[];
  const valid = differenceSetWith([
    {
      fieldPath: "/a~1b/~0name",
      kind: "SOURCE_ONLY",
      baseValue: missing,
      sourceValue: present(null),
      targetValue: missing,
    },
  ], "CLEAN");
  assert.equal(parseProjectSyncDifferenceSet(valid).differences[0]?.sourceValue.presence, "PRESENT");
  for (const fieldPath of ["", "name", "/bad~escape", "/bad~2escape"]) {
    expectFieldError(
      () => parseProjectSyncDifferenceSet({
        ...approved,
        differences: [{ ...differences[0], fieldPath }],
      }),
      "differences[0].fieldPath",
    );
  }
  expectFieldError(
    () => parseProjectSyncDifferenceSet(differenceSetWith([
      {
        fieldPath: "/value",
        kind: "SOURCE_ONLY",
        baseValue: missing,
        sourceValue: { presence: "PRESENT" },
        targetValue: missing,
      },
    ], "CLEAN")),
    "differences[0].sourceValue.value",
  );
});

test("three-way difference kinds use structural JSON equality with ordered arrays", () => {
  const parsed = parseProjectSyncDifferenceSet(differenceSetWith([
    {
      fieldPath: "/source",
      kind: "SOURCE_ONLY",
      baseValue: present({ a: 1, b: 2 }),
      sourceValue: present({ a: 2, b: 2 }),
      targetValue: present({ b: 2, a: 1 }),
    },
    {
      fieldPath: "/target",
      kind: "TARGET_ONLY",
      baseValue: present([1, 2]),
      sourceValue: present([1, 2]),
      targetValue: present([2, 1]),
    },
    {
      fieldPath: "/conflict",
      kind: "CONFLICT",
      baseValue: present("base"),
      sourceValue: present("source"),
      targetValue: present("target"),
    },
    {
      fieldPath: "/negative-zero",
      kind: "SOURCE_ONLY",
      baseValue: present(-0),
      sourceValue: present(1),
      targetValue: present(0),
    },
  ], "CONFLICTS_PENDING"));
  assert.equal(parsed.differences.length, 4);
  const invalidKind = differenceSetWith([
    {
      fieldPath: "/wrong",
      kind: "TARGET_ONLY",
      baseValue: present(1),
      sourceValue: present(2),
      targetValue: present(1),
    },
  ], "CLEAN");
  expectFieldError(
    () => parseProjectSyncDifferenceSet(invalidKind),
    "differences[0].kind",
  );
});

test("converged unchanged duplicate paths and inconsistent conflict state are rejected", () => {
  for (const [difference, state] of [
    [{
      fieldPath: "/same",
      kind: "CONFLICT",
      baseValue: present(1),
      sourceValue: present(2),
      targetValue: present(2),
    }, "CONFLICTS_PENDING"],
    [{
      fieldPath: "/unchanged",
      kind: "SOURCE_ONLY",
      baseValue: present(1),
      sourceValue: present(1),
      targetValue: present(1),
    }, "CLEAN"],
  ] as const) {
    expectFieldError(
      () => parseProjectSyncDifferenceSet(differenceSetWith([difference], state)),
      "differences[0].kind",
    );
  }
  const approvedDifferences = readExample().differenceSet.differences as Record<string, unknown>[];
  expectFieldError(
    () => parseProjectSyncDifferenceSet(differenceSetWith([
      approvedDifferences[0]!,
      { ...approvedDifferences[1]!, fieldPath: approvedDifferences[0]!.fieldPath },
    ], "CONFLICTS_PENDING")),
    "differences",
  );
  expectFieldError(
    () => parseProjectSyncDifferenceSet(differenceSetWith([
      approvedDifferences[0]!,
    ], "CLEAN")),
    "link.conflictState",
  );
});

test("resolution set covers every conflict once with per-item user and time", () => {
  const input = readExample();
  const differenceSet = parseProjectSyncDifferenceSet(input.differenceSet);
  const resolutionSet = parseProjectSyncResolutionSet(input.resolutionSet, differenceSet);
  assert.equal(resolutionSet.resolutions.length, 2);
  assert.notEqual(
    resolutionSet.resolutions[0]?.resolvedBy.userId,
    resolutionSet.resolutions[1]?.resolvedBy.userId,
  );
  assert.notEqual(
    resolutionSet.resolutions[0]?.resolvedAt,
    resolutionSet.resolutions[1]?.resolvedAt,
  );
});

test("resolution set rejects mismatches duplicates omissions extras non-conflicts and conflict-free input", () => {
  const input = readExample();
  const differenceSet = parseProjectSyncDifferenceSet(input.differenceSet);
  const resolutionSet = input.resolutionSet;
  const resolutions = resolutionSet.resolutions as Record<string, unknown>[];
  expectFieldError(
    () => parseProjectSyncResolutionSet({ ...resolutionSet, differenceSetId: "29999999-9999-4999-8999-999999999999" }, differenceSet),
    "differenceSetId",
  );
  expectFieldError(
    () => parseProjectSyncResolutionSet({
      ...resolutionSet,
      resolutions: [
        { ...resolutions[0], resolvedAt: "2026-02-31T09:30:00Z" },
        resolutions[1],
      ],
    }, differenceSet),
    "resolutions[0].resolvedAt",
  );
  expectFieldError(
    () => parseProjectSyncResolutionSet({ ...resolutionSet, resolutions: [resolutions[0]] }, differenceSet),
    "resolutions",
  );
  expectFieldError(
    () => parseProjectSyncResolutionSet({ ...resolutionSet, resolutions: [resolutions[0], resolutions[0]] }, differenceSet),
    "resolutions",
  );
  expectFieldError(
    () => parseProjectSyncResolutionSet({
      ...resolutionSet,
      resolutions: [...resolutions, { ...resolutions[0], fieldPath: "/description" }],
    }, differenceSet),
    "resolutions",
  );
  const sourceOnly = {
    fieldPath: "/only-source",
    kind: "SOURCE_ONLY",
    baseValue: missing,
    sourceValue: present("new"),
    targetValue: missing,
  };
  const cleanSet = parseProjectSyncDifferenceSet(differenceSetWith([sourceOnly], "CLEAN"));
  expectFieldError(
    () => parseProjectSyncResolutionSet({
      contractVersion: "1.0.0",
      differenceSetId: cleanSet.differenceSetId,
      resolutions: [{ ...resolutions[0], fieldPath: "/only-source" }],
    }, cleanSet),
    "resolutions",
  );
});

test("standard acyclic JSON is frozen while non-JSON values and forbidden fields are rejected", () => {
  const protoKey = JSON.parse('{"__proto__":{"safe":true}}') as Record<string, unknown>;
  const nested = {
    object: { b: 2, a: 1 },
    array: [1, { ok: true }],
    protoKey,
  };
  const valid = differenceSetWith([{
    fieldPath: "/json",
    kind: "SOURCE_ONLY",
    baseValue: missing,
    sourceValue: present(nested),
    targetValue: missing,
  }], "CLEAN");
  const parsed = parseProjectSyncDifferenceSet(valid);
  assertDeepFrozen((parsed.differences[0]?.sourceValue as { value: unknown }).value);
  nested.object.a = 9;
  assert.deepEqual(
    (parsed.differences[0]?.sourceValue as { value: unknown }).value,
    {
      object: { b: 2, a: 1 },
      array: [1, { ok: true }],
      protoKey: JSON.parse('{"__proto__":{"safe":true}}'),
    },
  );
  const rejectedValues: unknown[] = [
    undefined,
    () => "function",
    Symbol("symbol"),
    1n,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    new Date("2026-09-22T00:00:00Z"),
    new Map([["key", "value"]]),
    new Set([1]),
    new (class NonPlain { value = 1; })(),
  ];
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  rejectedValues.push(cyclic);
  for (const value of rejectedValues) {
    expectFieldError(
      () => parseProjectSyncDifferenceSet(differenceSetWith([{
        fieldPath: "/invalid",
        kind: "SOURCE_ONLY",
        baseValue: missing,
        sourceValue: present(value),
        targetValue: missing,
      }], "CLEAN")),
      value === cyclic
        ? "differences[0].sourceValue.value.self"
        : "differences[0].sourceValue.value",
    );
  }
  const approved = readExample().differenceSet;
  for (const field of ["lastWriteWins", "mergedPayload", "projectPayload", "apply", "merge"]) {
    expectFieldError(() => parseProjectSyncDifferenceSet({ ...approved, [field]: true }), "root");
  }
});
