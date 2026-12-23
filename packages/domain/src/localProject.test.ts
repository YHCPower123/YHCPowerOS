import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  LocalProjectContractValidationError,
  assertProjectDataSnapshotConsistency,
  assertProjectLocationSnapshotConsistency,
  assertProjectVersionLineage,
  parseLocalProjectRecord,
  parseProjectDataChoice,
  parseProjectDataSnapshot,
  parseProjectInputReference,
  parseProjectLocationSnapshot,
  parseProjectVersionRecord,
  type ProjectDataChoice,
  type ProjectVersionRecord,
} from "./localProject.ts";

const projectExampleUrl = new URL(
  "../../../contracts/project/v1/example.local-project.json",
  import.meta.url,
);
const snapshotExampleUrl = new URL(
  "../../../contracts/project/v1/example.data-snapshot.json",
  import.meta.url,
);

function readExample(url: URL): Record<string, unknown> {
  return JSON.parse(readFileSync(url, "utf8"));
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function assertInvalid(run: () => unknown, field: string): void {
  assert.throws(
    run,
    (error: unknown) =>
      error instanceof LocalProjectContractValidationError && error.field === field,
  );
}

test("parses all six LOCAL_PROJECT contract records as detached readonly values", () => {
  const projectExample = readExample(projectExampleUrl);
  const snapshotExample = readExample(snapshotExampleUrl);
  const location = parseProjectLocationSnapshot(projectExample.locationSnapshot);
  const snapshot = parseProjectDataSnapshot(snapshotExample.snapshot);
  const parsed = [
    parseLocalProjectRecord(projectExample.project),
    parseProjectVersionRecord(projectExample.projectVersion),
    location,
    parseProjectDataChoice(snapshotExample.choice),
    snapshot,
    parseProjectInputReference(snapshotExample.projectInputReference),
  ];

  for (const value of parsed) {
    assert.equal(Object.isFrozen(value), true);
  }
  assert.equal(Object.isFrozen(location.request), true);
  assert.equal(Object.isFrozen(location.result.issues), true);
  assert.equal(Object.isFrozen(snapshot.items), true);
});

test("rejects unknown fields invalid identifiers timestamps scopes and coverage", () => {
  const projectExample = readExample(projectExampleUrl);
  const snapshotExample = readExample(snapshotExampleUrl);

  assertInvalid(
    () => parseLocalProjectRecord({
      ...(projectExample.project as Record<string, unknown>),
      payload: {},
    }),
    "root",
  );
  assertInvalid(
    () => parseLocalProjectRecord({
      ...(projectExample.project as Record<string, unknown>),
      projectId: "not-a-uuid",
    }),
    "projectId",
  );
  assertInvalid(
    () => parseProjectVersionRecord({
      ...(projectExample.projectVersion as Record<string, unknown>),
      savedAt: "2026-09-22T08:00:00+08:00",
    }),
    "savedAt",
  );

  const invalidScope = clone(snapshotExample.choice) as Record<string, unknown>;
  invalidScope.scope = {
    scopeType: "OEM",
    ownerOemId: null,
  };
  assertInvalid(() => parseProjectDataChoice(invalidScope), "scope.ownerOemId");

  const invalidCategory = clone(snapshotExample.choice) as Record<string, unknown>;
  invalidCategory.categoryCode = "tou-period";
  assertInvalid(() => parseProjectDataChoice(invalidCategory), "categoryCode");

  const reversedCoverage = clone(snapshotExample.choice) as Record<string, unknown>;
  reversedCoverage.coverage = {
    validFrom: "2026-10-01T00:00:00Z",
    validTo: "2026-09-01T00:00:00Z",
  };
  assertInvalid(() => parseProjectDataChoice(reversedCoverage), "coverage.validTo");

  const emptyCoverage = clone(snapshotExample.choice) as Record<string, unknown>;
  emptyCoverage.coverage = {
    validFrom: "2026-09-01T00:00:00Z",
    validTo: "2026-09-01T00:00:00Z",
  };
  assertInvalid(() => parseProjectDataChoice(emptyCoverage), "coverage.validTo");
});

test("validates one root branching same-project parents and rejects lineage crossing", () => {
  const root = parseProjectVersionRecord(readExample(projectExampleUrl).projectVersion);
  assert.doesNotThrow(() => assertProjectVersionLineage(root, null));

  const child = parseProjectVersionRecord({
    ...root,
    projectVersionId: "31111111-1111-4111-8111-111111111131",
    parentProjectVersionId: root.projectVersionId,
    name: "Synthetic branch A",
    savedAt: "2026-09-22T00:02:00Z",
  });
  const sibling = parseProjectVersionRecord({
    ...child,
    projectVersionId: "31111111-1111-4111-8111-111111111132",
    name: "Synthetic branch B",
  });
  assert.doesNotThrow(() => assertProjectVersionLineage(child, root));
  assert.doesNotThrow(() => assertProjectVersionLineage(sibling, root));

  const otherProjectParent = {
    ...root,
    projectId: "31111111-1111-4111-8111-111111111199",
  } satisfies ProjectVersionRecord;
  assertInvalid(
    () => assertProjectVersionLineage(child, otherProjectParent),
    "parentProjectVersionId",
  );

  const selfParent = {
    ...child,
    parentProjectVersionId: child.projectVersionId,
  } satisfies ProjectVersionRecord;
  assertInvalid(
    () => assertProjectVersionLineage(selfParent, selfParent),
    "parentProjectVersionId",
  );
  assertInvalid(
    () => assertProjectVersionLineage(child, null),
    "parentProjectVersionId",
  );
  assertInvalid(
    () => assertProjectVersionLineage(root, child),
    "parentProjectVersionId",
  );
});

test("rejects inconsistent location effective scope and USER selections", () => {
  const raw = readExample(projectExampleUrl).locationSnapshot;
  const valid = parseProjectLocationSnapshot(raw);
  assert.doesNotThrow(() => assertProjectLocationSnapshotConsistency(valid));

  const effectiveMismatch = clone(raw) as Record<string, any>;
  effectiveMismatch.result.effectiveAt = "2026-09-23T00:00:00Z";
  assertInvalid(
    () => assertProjectLocationSnapshotConsistency(
      parseProjectLocationSnapshot(effectiveMismatch),
    ),
    "result.effectiveAt",
  );

  const scopeMismatch = clone(raw) as Record<string, any>;
  scopeMismatch.result.scope = {
    scopeType: "OEM",
    ownerOemId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  };
  assertInvalid(
    () => assertProjectLocationSnapshotConsistency(parseProjectLocationSnapshot(scopeMismatch)),
    "result.scope",
  );

  const provinceMismatch = clone(raw) as Record<string, any>;
  provinceMismatch.result.administrativePath.province.objectId =
    "21111111-1111-4111-8111-111111111199";
  assertInvalid(
    () => assertProjectLocationSnapshotConsistency(
      parseProjectLocationSnapshot(provinceMismatch),
    ),
    "result.administrativePath.province.objectId",
  );

  const fakeUserCity = clone(raw) as Record<string, any>;
  fakeUserCity.result.administrativePath.city.origin = "USER";
  assertInvalid(
    () => assertProjectLocationSnapshotConsistency(parseProjectLocationSnapshot(fakeUserCity)),
    "result.administrativePath.city.objectId",
  );
});

test("rejects missing duplicate cross-version or substituted snapshot choices", () => {
  const projectExample = readExample(projectExampleUrl);
  const snapshotExample = readExample(snapshotExampleUrl);
  const location = parseProjectLocationSnapshot(projectExample.locationSnapshot);
  const choice = parseProjectDataChoice(snapshotExample.choice);
  const snapshot = parseProjectDataSnapshot(snapshotExample.snapshot);
  assert.doesNotThrow(() =>
    assertProjectDataSnapshotConsistency(snapshot, location, [choice]),
  );

  assertInvalid(
    () => assertProjectDataSnapshotConsistency(snapshot, location, []),
    "items[0].choiceId",
  );
  assertInvalid(
    () => assertProjectDataSnapshotConsistency(snapshot, location, [choice, choice]),
    "choices[1].choiceId",
  );

  const crossVersionChoice = {
    ...choice,
    projectVersionId: "31111111-1111-4111-8111-111111111199",
  } satisfies ProjectDataChoice;
  assertInvalid(
    () => assertProjectDataSnapshotConsistency(snapshot, location, [crossVersionChoice]),
    "choices[0].projectVersionId",
  );

  const substitutedRelease = clone(snapshotExample.snapshot) as Record<string, any>;
  substitutedRelease.items[0].releaseId = "31111111-1111-4111-8111-111111111199";
  assertInvalid(
    () => assertProjectDataSnapshotConsistency(
      parseProjectDataSnapshot(substitutedRelease),
      location,
      [choice],
    ),
    "items[0].releaseId",
  );

  const emptyCopy = clone(snapshotExample.snapshot) as Record<string, any>;
  emptyCopy.items[0].localCopyRef = " ";
  assertInvalid(() => parseProjectDataSnapshot(emptyCopy), "items[0].localCopyRef");

  const locationMismatch = {
    ...location,
    projectVersionId: "31111111-1111-4111-8111-111111111199",
  };
  assertInvalid(
    () => assertProjectDataSnapshotConsistency(snapshot, locationMismatch, [choice]),
    "location.projectVersionId",
  );
});

test("later caller mutation cannot change parsed nested records", () => {
  const rawLocation = clone(readExample(projectExampleUrl).locationSnapshot) as Record<string, any>;
  const parsedLocation = parseProjectLocationSnapshot(rawLocation);
  rawLocation.request.scope.scopeType = "OEM";
  rawLocation.result.issues[0].details[0].message = "mutated";
  assert.equal(parsedLocation.request.scope.scopeType, "GLOBAL");
  assert.equal(parsedLocation.result.issues[0]?.details[0]?.message, "Selection was left unresolved.");

  const rawSnapshot = clone(readExample(snapshotExampleUrl).snapshot) as Record<string, any>;
  const parsedSnapshot = parseProjectDataSnapshot(rawSnapshot);
  rawSnapshot.items[0].releaseId = "31111111-1111-4111-8111-111111111199";
  assert.equal(
    parsedSnapshot.items[0]?.releaseId,
    "31111111-1111-4111-8111-111111111123",
  );
});
