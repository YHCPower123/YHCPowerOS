import assert from "node:assert/strict";
import { test } from "node:test";

import {
  IdentityReferenceValidationError,
  parseEntitlementReference,
  parseMembershipReference,
  parseOemReference,
  parseRoleReference,
  parseUserReference,
} from "./identityReference.ts";

const cases = [
  [parseUserReference, "userId", "41111111-1111-4111-8111-111111111111"],
  [parseOemReference, "oemId", "42222222-2222-4222-8222-222222222222"],
  [parseRoleReference, "roleId", "43333333-3333-4333-8333-333333333333"],
  [
    parseMembershipReference,
    "membershipId",
    "44444444-4444-4444-8444-444444444444",
  ],
  [
    parseEntitlementReference,
    "entitlementId",
    "45555555-5555-4555-8555-555555555555",
  ],
] as const;

function expectFieldError(action: () => unknown, field: string): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof IdentityReferenceValidationError);
    assert.equal(error.field, field);
    return true;
  });
}

test("five identity references parse into new frozen objects", () => {
  for (const [parse, field, id] of cases) {
    const input = { contractVersion: "1.0.0", [field]: id };
    const parsed = parse(input);
    assert.deepEqual(parsed, input);
    assert.notEqual(parsed, input);
    assert.equal(Object.isFrozen(parsed), true);
  }
});

test("identity reference parsers reject semantic ID field substitution", () => {
  for (const [parse, field, id] of cases) {
    const wrongField = field === "userId" ? "oemId" : "userId";
    expectFieldError(
      () => parse({ contractVersion: "1.0.0", [wrongField]: id }),
      field,
    );
  }
});

test("identity reference parsers reject invalid UUID values", () => {
  for (const [parse, field] of cases) {
    expectFieldError(
      () => parse({ contractVersion: "1.0.0", [field]: "not-a-uuid" }),
      field,
    );
  }
});

test("identity reference parsers reject unknown contract versions", () => {
  for (const [parse, field, id] of cases) {
    expectFieldError(
      () => parse({ contractVersion: "2.0.0", [field]: id }),
      "contractVersion",
    );
  }
});

test("identity reference parsers reject missing and null required values", () => {
  for (const [parse, field, id] of cases) {
    expectFieldError(() => parse({ contractVersion: "1.0.0" }), field);
    expectFieldError(
      () => parse({ contractVersion: "1.0.0", [field]: null }),
      field,
    );
    expectFieldError(() => parse({ [field]: id }), "contractVersion");
  }
});

test("identity reference parsers reject permission and entitlement snapshots", () => {
  const forbiddenFields = [
    "status",
    "permissions",
    "roleCode",
    "featureCode",
    "quota",
    "expiresAt",
  ];
  for (const [parse, field, id] of cases) {
    for (const forbiddenField of forbiddenFields) {
      expectFieldError(
        () => parse({
          contractVersion: "1.0.0",
          [field]: id,
          [forbiddenField]: "forbidden",
        }),
        "root",
      );
    }
  }
});

test("parsed identity references are isolated from caller mutation", () => {
  for (const [parse, field, id] of cases) {
    const input: Record<string, unknown> = {
      contractVersion: "1.0.0",
      [field]: id,
    };
    const parsed = parse(input) as Readonly<Record<string, string>>;
    input.contractVersion = "2.0.0";
    input[field] = "46666666-6666-4666-8666-666666666666";
    assert.equal(parsed.contractVersion, "1.0.0");
    assert.equal(parsed[field], id);
  }
});
