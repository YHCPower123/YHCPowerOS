import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CatalogContractValidationError,
  assertCatalogReleaseTransition,
  parseCatalogReleaseEnvelope,
  type ReleaseStatus,
} from "./catalogCore.ts";

const draftUrl = new URL(
  "../../../contracts/catalog/release/v1/example.draft.json",
  import.meta.url,
);
const publishedUrl = new URL(
  "../../../contracts/catalog/release/v1/example.published.json",
  import.meta.url,
);

function readExample(url: URL): Record<string, unknown> {
  return JSON.parse(readFileSync(url, "utf8"));
}

function assertInvalid(candidate: unknown, field: string): void {
  assert.throws(
    () => parseCatalogReleaseEnvelope(candidate),
    (error: unknown) =>
      error instanceof CatalogContractValidationError && error.field === field,
  );
}

test("parses both approved catalog release examples", () => {
  for (const example of [readExample(draftUrl), readExample(publishedUrl)]) {
    const parsed = parseCatalogReleaseEnvelope(example);
    assert.deepEqual(parsed, example);
    assert.equal(Object.isFrozen(parsed), true);
    assert.equal(Object.isFrozen(parsed.sourceRefs), true);
  }
});

test("rejects GLOBAL and OEM owner mismatches", () => {
  const draft = readExample(draftUrl);
  const published = readExample(publishedUrl);
  assertInvalid({ ...draft, ownerOemId: published.ownerOemId }, "ownerOemId");
  assertInvalid({ ...published, ownerOemId: null }, "ownerOemId");
});

test("rejects invalid UTC intervals and invalid calendar dates", () => {
  const draft = readExample(draftUrl);
  assertInvalid(
    { ...draft, validTo: draft.validFrom },
    "validTo",
  );
  assertInvalid(
    { ...draft, validTo: "2026-09-20T23:59:59Z" },
    "validTo",
  );
  assertInvalid(
    { ...draft, validFrom: "2026-09-21T08:00:00+08:00" },
    "validFrom",
  );
  assertInvalid(
    { ...draft, validFrom: "2026-02-30T00:00:00Z" },
    "validFrom",
  );
});

test("rejects missing sources, extra fields and fake zero versions", () => {
  const draft = readExample(draftUrl);
  assertInvalid({ ...draft, sourceRefs: [] }, "sourceRefs");
  assertInvalid({ ...draft, payload: {} }, "root");
  assertInvalid({ ...draft, version: 0 }, "version");

  const source = (draft.sourceRefs as Array<Record<string, unknown>>)[0]!;
  const sameSourceWithDifferentKeyOrder = {
    sha256: source.sha256,
    version: source.version,
    locator: source.locator,
    sourceTypeCode: source.sourceTypeCode,
    sourceId: source.sourceId,
  };
  assertInvalid(
    { ...draft, sourceRefs: [source, sameSourceWithDifferentKeyOrder] },
    "sourceRefs",
  );
});

test("reports the first invalid publication audit field", () => {
  const draft = readExample(draftUrl);
  const published = readExample(publishedUrl);
  assertInvalid({ ...published, publishedBy: null }, "publishedBy");
  assertInvalid(
    { ...draft, publishedBy: published.publishedBy },
    "publishedBy",
  );
});

test("allows only DRAFT to PUBLISHED to INACTIVE transitions", () => {
  const allowed: ReadonlyArray<readonly [ReleaseStatus, ReleaseStatus]> = [
    ["DRAFT", "DRAFT"],
    ["DRAFT", "PUBLISHED"],
    ["PUBLISHED", "PUBLISHED"],
    ["PUBLISHED", "INACTIVE"],
    ["INACTIVE", "INACTIVE"],
  ];
  const rejected: ReadonlyArray<readonly [ReleaseStatus, ReleaseStatus]> = [
    ["DRAFT", "INACTIVE"],
    ["PUBLISHED", "DRAFT"],
    ["INACTIVE", "DRAFT"],
    ["INACTIVE", "PUBLISHED"],
  ];

  for (const [previous, next] of allowed) {
    assert.doesNotThrow(() => assertCatalogReleaseTransition(previous, next));
  }
  for (const [previous, next] of rejected) {
    assert.throws(
      () => assertCatalogReleaseTransition(previous, next),
      (error: unknown) =>
        error instanceof CatalogContractValidationError && error.field === "status",
    );
  }
});
