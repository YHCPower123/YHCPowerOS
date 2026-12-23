export type ScopeType = "GLOBAL" | "OEM";
export type ReleaseStatus = "DRAFT" | "PUBLISHED" | "INACTIVE";

export type SourceRef = Readonly<{
  sourceId: string;
  sourceTypeCode: string;
  locator: string;
  version?: string;
  sha256?: string;
}>;

export type CatalogReleaseEnvelope = Readonly<{
  contractVersion: "1.0.0";
  categoryCode: string;
  objectId: string;
  releaseId: string;
  version: number;
  scopeType: ScopeType;
  ownerOemId: string | null;
  status: ReleaseStatus;
  validFrom: string;
  validTo: string | null;
  sourceRefs: readonly SourceRef[];
  createdAt: string;
  createdBy: string;
  publishedAt: string | null;
  publishedBy: string | null;
  schemaVersion: "1.0.0" | "2.0.0";
}>;

export type CatalogErrorCode =
  | "SCHEMA_INVALID"
  | "SCOPE_OWNER_MISMATCH"
  | "VERSION_CONFLICT"
  | "ILLEGAL_STATE_TRANSITION"
  | "PUBLISHED_RELEASE_IMMUTABLE"
  | "SOURCE_REQUIRED"
  | "NO_EFFECTIVE_RELEASE"
  | "COVERAGE_INSUFFICIENT"
  | "AMBIGUOUS_MATCH"
  | "REGION_GRID_INCOMPATIBLE"
  | "CONTRACT_VERSION_INCOMPATIBLE";

export type CatalogErrorDetail = Readonly<{
  code: string;
  message: string;
  fieldPath?: string;
}>;

export type CatalogScopeContext = Readonly<{
  scopeType: ScopeType;
  ownerOemId: string | null;
}>;

export type CatalogCoverageContext = Readonly<{
  requestedFrom: string | null;
  requestedTo: string | null;
  availableFrom: string | null;
  availableTo: string | null;
}>;

export type CatalogErrorResponse = Readonly<{
  contractVersion: "1.0.0";
  code: CatalogErrorCode;
  message: string;
  categoryCode?: string;
  fieldPath?: string;
  scope?: CatalogScopeContext;
  coverage?: CatalogCoverageContext;
  details: readonly CatalogErrorDetail[];
  traceId?: string;
}>;

const RELEASE_FIELDS = [
  "contractVersion",
  "categoryCode",
  "objectId",
  "releaseId",
  "version",
  "scopeType",
  "ownerOemId",
  "status",
  "validFrom",
  "validTo",
  "sourceRefs",
  "createdAt",
  "createdBy",
  "publishedAt",
  "publishedBy",
  "schemaVersion",
] as const;

const SOURCE_REQUIRED_FIELDS = ["sourceId", "sourceTypeCode", "locator"] as const;
const SOURCE_ALLOWED_FIELDS = [
  ...SOURCE_REQUIRED_FIELDS,
  "version",
  "sha256",
] as const;

const CATEGORY_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOWER_HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const RFC3339_UTC_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

const ALLOWED_TRANSITIONS: Readonly<Record<ReleaseStatus, readonly ReleaseStatus[]>> = {
  DRAFT: ["DRAFT", "PUBLISHED"],
  PUBLISHED: ["PUBLISHED", "INACTIVE"],
  INACTIVE: ["INACTIVE"],
};

export class CatalogContractValidationError extends Error {
  readonly field: string;

  constructor(field: string, code = "SCHEMA_INVALID") {
    super(`${code}:${field}`);
    this.name = "CatalogContractValidationError";
    this.field = field;
  }
}

function fail(field: string): never {
  throw new CatalogContractValidationError(field);
}

function requireRecord(input: unknown, field: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return fail(field);
  }
  return input as Record<string, unknown>;
}

function requireExactFields(
  record: Record<string, unknown>,
  fields: readonly string[],
  field: string,
): void {
  const expected = new Set(fields);
  const actual = Object.keys(record);
  if (actual.length !== fields.length || actual.some((key) => !expected.has(key))) {
    fail(field);
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return fail(field);
  }
  return value;
}

function requireUuid(value: unknown, field: string): string {
  const uuid = requireString(value, field);
  if (!UUID_PATTERN.test(uuid)) {
    return fail(field);
  }
  return uuid;
}

function requireUtcTimestamp(value: unknown, field: string): string {
  const timestamp = requireString(value, field);
  const parts = RFC3339_UTC_PATTERN.exec(timestamp);
  const parsed = new Date(timestamp);
  if (
    parts === null
    || Number.isNaN(parsed.getTime())
    || parsed.getUTCFullYear() !== Number(parts[1])
    || parsed.getUTCMonth() + 1 !== Number(parts[2])
    || parsed.getUTCDate() !== Number(parts[3])
    || parsed.getUTCHours() !== Number(parts[4])
    || parsed.getUTCMinutes() !== Number(parts[5])
    || parsed.getUTCSeconds() !== Number(parts[6])
  ) {
    return fail(field);
  }
  return timestamp;
}

function requireNullableUtcTimestamp(value: unknown, field: string): string | null {
  return value === null ? null : requireUtcTimestamp(value, field);
}

function requirePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return fail(field);
  }
  return value;
}

function parseSourceRef(value: unknown, index: number): SourceRef {
  const field = `sourceRefs[${index}]`;
  const record = requireRecord(value, field);
  const actualFields = Object.keys(record);
  if (
    SOURCE_REQUIRED_FIELDS.some((required) => !(required in record))
    || actualFields.some((key) => !SOURCE_ALLOWED_FIELDS.includes(key as never))
  ) {
    return fail(field);
  }

  const sourceId = requireUuid(record.sourceId, `${field}.sourceId`);
  const sourceTypeCode = requireString(record.sourceTypeCode, `${field}.sourceTypeCode`);
  if (!CATEGORY_CODE_PATTERN.test(sourceTypeCode)) {
    return fail(`${field}.sourceTypeCode`);
  }
  const locator = requireString(record.locator, `${field}.locator`);
  const version =
    "version" in record ? requireString(record.version, `${field}.version`) : undefined;
  const sha256 =
    "sha256" in record ? requireString(record.sha256, `${field}.sha256`) : undefined;
  if (sha256 !== undefined && !LOWER_HEX_64_PATTERN.test(sha256)) {
    return fail(`${field}.sha256`);
  }

  return Object.freeze({
    sourceId,
    sourceTypeCode,
    locator,
    ...(version === undefined ? {} : { version }),
    ...(sha256 === undefined ? {} : { sha256 }),
  });
}

export function parseCatalogReleaseEnvelope(input: unknown): CatalogReleaseEnvelope {
  const record = requireRecord(input, "root");
  requireExactFields(record, RELEASE_FIELDS, "root");

  if (record.contractVersion !== "1.0.0") {
    fail("contractVersion");
  }
  const categoryCode = requireString(record.categoryCode, "categoryCode");
  if (!CATEGORY_CODE_PATTERN.test(categoryCode)) {
    fail("categoryCode");
  }
  const objectId = requireUuid(record.objectId, "objectId");
  const releaseId = requireUuid(record.releaseId, "releaseId");
  const version = requirePositiveInteger(record.version, "version");

  const scopeType = record.scopeType;
  if (scopeType !== "GLOBAL" && scopeType !== "OEM") {
    fail("scopeType");
  }
  const ownerOemId = record.ownerOemId === null
    ? null
    : requireUuid(record.ownerOemId, "ownerOemId");
  if (
    (scopeType === "GLOBAL" && ownerOemId !== null)
    || (scopeType === "OEM" && ownerOemId === null)
  ) {
    fail("ownerOemId");
  }

  const status = record.status;
  if (status !== "DRAFT" && status !== "PUBLISHED" && status !== "INACTIVE") {
    fail("status");
  }
  const validFrom = requireUtcTimestamp(record.validFrom, "validFrom");
  const validTo = requireNullableUtcTimestamp(record.validTo, "validTo");
  if (validTo !== null && Date.parse(validTo) <= Date.parse(validFrom)) {
    fail("validTo");
  }

  if (!Array.isArray(record.sourceRefs) || record.sourceRefs.length === 0) {
    fail("sourceRefs");
  }
  const sourceRefs = record.sourceRefs.map(parseSourceRef);
  const sourceKeys = sourceRefs.map((source) =>
    JSON.stringify([
      source.sourceId,
      source.sourceTypeCode,
      source.locator,
      source.version ?? null,
      source.sha256 ?? null,
    ]),
  );
  if (new Set(sourceKeys).size !== sourceRefs.length) {
    fail("sourceRefs");
  }

  const createdAt = requireUtcTimestamp(record.createdAt, "createdAt");
  const createdBy = requireUuid(record.createdBy, "createdBy");
  const publishedAt = requireNullableUtcTimestamp(record.publishedAt, "publishedAt");
  const publishedBy = record.publishedBy === null
    ? null
    : requireUuid(record.publishedBy, "publishedBy");
  if (status === "DRAFT") {
    if (publishedAt !== null) {
      fail("publishedAt");
    }
    if (publishedBy !== null) {
      fail("publishedBy");
    }
  } else {
    if (publishedAt === null) {
      fail("publishedAt");
    }
    if (publishedBy === null) {
      fail("publishedBy");
    }
  }
  if (record.schemaVersion !== "1.0.0" && record.schemaVersion !== "2.0.0") {
    fail("schemaVersion");
  }
  const schemaVersion = record.schemaVersion;

  return Object.freeze({
    contractVersion: "1.0.0",
    categoryCode,
    objectId,
    releaseId,
    version,
    scopeType,
    ownerOemId,
    status,
    validFrom,
    validTo,
    sourceRefs: Object.freeze(sourceRefs),
    createdAt,
    createdBy,
    publishedAt,
    publishedBy,
    schemaVersion,
  });
}

export function assertCatalogReleaseTransition(
  previous: ReleaseStatus,
  next: ReleaseStatus,
): void {
  if (!ALLOWED_TRANSITIONS[previous].includes(next)) {
    throw new CatalogContractValidationError("status", "ILLEGAL_STATE_TRANSITION");
  }
}
