import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const urls = {
  primitives: new URL(
    "../../contracts/common/primitives/v1/schema.json",
    import.meta.url,
  ),
  schema: new URL("../../contracts/identity/v1/schema.json", import.meta.url),
  openapi: new URL(
    "../../contracts/openapi/identity-reference.v1.json",
    import.meta.url,
  ),
  examples: {
    UserReference: new URL(
      "../../contracts/identity/v1/example.user-reference.json",
      import.meta.url,
    ),
    OemReference: new URL(
      "../../contracts/identity/v1/example.oem-reference.json",
      import.meta.url,
    ),
    RoleReference: new URL(
      "../../contracts/identity/v1/example.role-reference.json",
      import.meta.url,
    ),
    MembershipReference: new URL(
      "../../contracts/identity/v1/example.membership-reference.json",
      import.meta.url,
    ),
    EntitlementReference: new URL(
      "../../contracts/identity/v1/example.entitlement-reference.json",
      import.meta.url,
    ),
  },
};

const idFields = {
  UserReference: "userId",
  OemReference: "oemId",
  RoleReference: "roleId",
  MembershipReference: "membershipId",
  EntitlementReference: "entitlementId",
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
  ajv.addSchema(readJson(urls.schema));
  return Object.fromEntries(
    Object.keys(idFields).map((definition) => [
      definition,
      ajv.compile({
        $ref: `https://contracts.yhcpower.local/identity/v1/schema.json#/$defs/${definition}`,
      }),
    ]),
  );
}

test("identity-reference files exist and five approved examples validate", async () => {
  for (const url of [urls.schema, urls.openapi, ...Object.values(urls.examples)]) {
    assert.ok(existsSync(url), `missing identity contract: ${fileURLToPath(url)}`);
    assert.doesNotThrow(() => readJson(url));
  }
  const validators = await createValidators();
  for (const [definition, url] of Object.entries(urls.examples)) {
    const validate = validators[definition];
    assert.equal(validate(readJson(url)), true, JSON.stringify(validate.errors));
  }
});

test("identity-reference definitions reject semantic ID field substitution", async () => {
  const validators = await createValidators();
  for (const [definition, url] of Object.entries(urls.examples)) {
    const example = readJson(url);
    const expectedField = idFields[definition];
    const wrongField = expectedField === "userId" ? "oemId" : "userId";
    const candidate = {
      contractVersion: example.contractVersion,
      [wrongField]: example[expectedField],
    };
    assert.equal(validators[definition](candidate), false);
  }
});

test("identity-reference definitions reject invalid UUID version and missing fields", async () => {
  const validators = await createValidators();
  for (const [definition, url] of Object.entries(urls.examples)) {
    const example = readJson(url);
    const field = idFields[definition];
    const invalidCandidates = [
      { ...example, [field]: "not-a-uuid" },
      { ...example, contractVersion: "2.0.0" },
      { contractVersion: "1.0.0" },
      { ...example, [field]: null },
      { ...example, [field]: "" },
    ];
    for (const candidate of invalidCandidates) {
      assert.equal(validators[definition](candidate), false);
    }
  }
});

test("identity-reference definitions reject identity business fields", async () => {
  const validators = await createValidators();
  const forbiddenFields = [
    "status",
    "permissions",
    "roleCode",
    "featureCode",
    "quota",
    "expiresAt",
  ];
  for (const [definition, url] of Object.entries(urls.examples)) {
    const example = readJson(url);
    for (const field of forbiddenFields) {
      assert.equal(validators[definition]({ ...example, [field]: "forbidden" }), false);
    }
  }
});

test("identity-reference OpenAPI exposes only the five exact schema references", () => {
  const openapi = readJson(urls.openapi);
  assert.deepEqual(openapi.paths, {});
  assert.deepEqual(openapi.components.schemas, {
    UserReference: { $ref: "../identity/v1/schema.json#/$defs/UserReference" },
    OemReference: { $ref: "../identity/v1/schema.json#/$defs/OemReference" },
    RoleReference: { $ref: "../identity/v1/schema.json#/$defs/RoleReference" },
    MembershipReference: {
      $ref: "../identity/v1/schema.json#/$defs/MembershipReference",
    },
    EntitlementReference: {
      $ref: "../identity/v1/schema.json#/$defs/EntitlementReference",
    },
  });
});
