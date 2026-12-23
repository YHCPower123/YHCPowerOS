export type UserReference = Readonly<{
  contractVersion: "1.0.0";
  userId: string;
}>;

export type OemReference = Readonly<{
  contractVersion: "1.0.0";
  oemId: string;
}>;

export type RoleReference = Readonly<{
  contractVersion: "1.0.0";
  roleId: string;
}>;

export type MembershipReference = Readonly<{
  contractVersion: "1.0.0";
  membershipId: string;
}>;

export type EntitlementReference = Readonly<{
  contractVersion: "1.0.0";
  entitlementId: string;
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReferenceIdField =
  | "userId"
  | "oemId"
  | "roleId"
  | "membershipId"
  | "entitlementId";

export class IdentityReferenceValidationError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`SCHEMA_INVALID:${field}`);
    this.name = "IdentityReferenceValidationError";
    this.field = field;
  }
}

function fail(field: string): never {
  throw new IdentityReferenceValidationError(field);
}

function parseReference<Field extends ReferenceIdField>(
  input: unknown,
  idField: Field,
): Readonly<{ contractVersion: "1.0.0" } & Record<Field, string>> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return fail("root");
  }
  const value = input as Record<string, unknown>;
  if (!("contractVersion" in value)) {
    return fail("contractVersion");
  }
  if (!(idField in value)) {
    return fail(idField);
  }
  const keys = Object.keys(value);
  if (
    keys.length !== 2
    || keys.some((key) => key !== "contractVersion" && key !== idField)
  ) {
    return fail("root");
  }
  if (value.contractVersion !== "1.0.0") {
    return fail("contractVersion");
  }
  const id = value[idField];
  if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
    return fail(idField);
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    [idField]: id,
  }) as Readonly<{ contractVersion: "1.0.0" } & Record<Field, string>>;
}

export function parseUserReference(input: unknown): UserReference {
  return parseReference(input, "userId");
}

export function parseOemReference(input: unknown): OemReference {
  return parseReference(input, "oemId");
}

export function parseRoleReference(input: unknown): RoleReference {
  return parseReference(input, "roleId");
}

export function parseMembershipReference(input: unknown): MembershipReference {
  return parseReference(input, "membershipId");
}

export function parseEntitlementReference(input: unknown): EntitlementReference {
  return parseReference(input, "entitlementId");
}
