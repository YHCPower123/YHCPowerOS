import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const schemaUrl = new URL("../../contracts/common/version/v1/schema.json", import.meta.url);
const exampleUrl = new URL("../../contracts/common/version/v1/example.json", import.meta.url);

test("version v1 schema accepts only the complete public build identity", async () => {
  assert.ok(
    existsSync(schemaUrl),
    `missing version contract schema: ${fileURLToPath(schemaUrl)}`,
  );
  assert.ok(
    existsSync(exampleUrl),
    `missing version contract example: ${fileURLToPath(exampleUrl)}`,
  );

  const [{ default: Ajv2020 }, { default: addFormats }] = await Promise.all([
    import("ajv/dist/2020.js"),
    import("ajv-formats"),
  ]);
  const schema = JSON.parse(readFileSync(schemaUrl, "utf8"));
  const example = JSON.parse(readFileSync(exampleUrl, "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);

  assert.equal(validate(example), true, JSON.stringify(validate.errors));

  const invalidCases = [
    ["extra fields", { ...example, debug: true }],
    ["missing digest", { ...example, artifactSha256: undefined }],
    ["wrong digest", { ...example, artifactSha256: "abc" }],
    ["invalid semantic version", { ...example, applicationVersion: "0.1.0-01" }],
    ["invalid environment", { ...example, environment: "test" }],
    ["non-UTC timestamp", { ...example, builtAt: "2026-09-21T12:00:00+08:00" }],
    ["secret field", { ...example, databaseUrl: "postgresql://user:secret@db/app" }],
  ];

  for (const [name, candidate] of invalidCases) {
    const normalized = JSON.parse(JSON.stringify(candidate));
    assert.equal(validate(normalized), false, `${name} must be rejected`);
  }

  const publicFields = Object.keys(schema.properties).sort();
  assert.deepEqual(publicFields, [
    "applicationVersion",
    "artifactSha256",
    "buildId",
    "builtAt",
    "contractVersion",
    "environment",
    "gitCommit",
    "schemaVersion",
  ]);
});
