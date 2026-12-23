import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const contractUrls = {
  primitives: new URL(
    "../../contracts/common/primitives/v1/schema.json",
    import.meta.url,
  ),
  error: new URL("../../contracts/common/error/v1/schema.json", import.meta.url),
  errorExample: new URL(
    "../../contracts/common/error/v1/example.json",
    import.meta.url,
  ),
  release: new URL(
    "../../contracts/catalog/release/v1/schema.json",
    import.meta.url,
  ),
  draft: new URL(
    "../../contracts/catalog/release/v1/example.draft.json",
    import.meta.url,
  ),
  published: new URL(
    "../../contracts/catalog/release/v1/example.published.json",
    import.meta.url,
  ),
  openapi: new URL("../../contracts/openapi/catalog-core.v1.json", import.meta.url),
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
  ajv.addSchema(readJson(contractUrls.primitives));
  return {
    validateError: ajv.compile(readJson(contractUrls.error)),
    validateRelease: ajv.compile(readJson(contractUrls.release)),
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("catalog core v1 schemas accept the approved examples", async () => {
  for (const url of Object.values(contractUrls)) {
    assert.ok(existsSync(url), `missing catalog core contract: ${fileURLToPath(url)}`);
  }

  const { validateError, validateRelease } = await createValidators();
  assert.equal(
    validateRelease(readJson(contractUrls.draft)),
    true,
    JSON.stringify(validateRelease.errors),
  );
  assert.equal(
    validateRelease(readJson(contractUrls.published)),
    true,
    JSON.stringify(validateRelease.errors),
  );
  assert.equal(
    validateError(readJson(contractUrls.errorExample)),
    true,
    JSON.stringify(validateError.errors),
  );
});

test("release schema rejects scope, owner, source and publication mismatches", async () => {
  const { validateRelease } = await createValidators();
  const draft = readJson(contractUrls.draft);
  const published = readJson(contractUrls.published);
  const invalidCases = [
    ["GLOBAL with owner", { ...draft, ownerOemId: published.ownerOemId }],
    ["OEM without owner", { ...published, ownerOemId: null }],
    ["missing sources", { ...draft, sourceRefs: [] }],
    [
      "published without audit",
      { ...published, publishedAt: null, publishedBy: null },
    ],
    [
      "draft with audit",
      {
        ...draft,
        publishedAt: published.publishedAt,
        publishedBy: published.publishedBy,
      },
    ],
  ];

  for (const [name, candidate] of invalidCases) {
    assert.equal(validateRelease(candidate), false, `${name} must be rejected`);
  }
});

test("release schema rejects malformed ids, versions, timestamps and extra fields", async () => {
  const { validateRelease } = await createValidators();
  const draft = readJson(contractUrls.draft);
  const invalidCases = [
    ["zero version", { ...draft, version: 0 }],
    ["invalid UUID", { ...draft, releaseId: "not-a-uuid" }],
    ["non-Z time", { ...draft, validFrom: "2026-09-21T08:00:00+08:00" }],
    ["invalid calendar date", { ...draft, validFrom: "2026-02-30T00:00:00Z" }],
    ["payload", { ...draft, payload: {} }],
    ["database URL", { ...draft, databaseUrl: "postgresql://secret" }],
  ];

  for (const [name, candidate] of invalidCases) {
    assert.equal(validateRelease(candidate), false, `${name} must be rejected`);
  }
});

test("release schema accepts category payload schema v2 without changing the v1 envelope", async () => {
  const { validateRelease } = await createValidators();
  const published = { ...readJson(contractUrls.published), schemaVersion: "2.0.0" };
  assert.equal(validateRelease(published), true, JSON.stringify(validateRelease.errors));
});

test("error schema exposes only the approved stable error shape", async () => {
  const { validateError } = await createValidators();
  const example = readJson(contractUrls.errorExample);
  assert.equal(validateError(example), true, JSON.stringify(validateError.errors));
  assert.equal(
    validateError({ ...example, fallback: "sample" }),
    false,
    "unapproved fields must be rejected",
  );
  assert.equal(
    validateError({ ...example, code: "UNKNOWN_ERROR" }),
    false,
    "unknown error codes must be rejected",
  );
  const invalidScope = clone(example);
  invalidScope.scope = {
    scopeType: "GLOBAL",
    ownerOemId: "ca6a5fe1-88f0-4ba1-b8b7-c6dd9f19ddaf",
  };
  assert.equal(validateError(invalidScope), false, "scope-owner mismatch must be rejected");
});

test("OpenAPI 3.1 components reference the authoritative catalog core schemas", () => {
  const document = readJson(contractUrls.openapi);
  assert.equal(document.openapi, "3.1.0");
  assert.deepEqual(document.paths, {});
  assert.deepEqual(document.components.schemas, {
    CatalogReleaseEnvelope: {
      $ref: "../catalog/release/v1/schema.json",
    },
    CatalogErrorResponse: {
      $ref: "../common/error/v1/schema.json",
    },
  });

  for (const schema of Object.values(document.components.schemas)) {
    const target = new URL(schema.$ref, contractUrls.openapi);
    assert.ok(existsSync(target), `missing OpenAPI schema target: ${fileURLToPath(target)}`);
  }
});
