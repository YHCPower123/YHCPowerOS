import {
  CatalogContractValidationError,
  type CatalogErrorCode,
  type CatalogErrorResponse,
  type ScopeType,
} from "./catalogCore.ts";
import {
  parseLocationResolutionRequest,
  type LocationResolutionRequest,
  type LocationResolutionResult,
  type RepresentativeLocationTarget,
  type ResolvedEntityRef,
  type ResolvedResourceRef,
  type ResolutionOrigin,
  type ResolutionScope as GeoGridResolutionScope,
  type ResourceAreaTarget,
} from "./geoGrid.ts";

export type ProjectKind = "SINGLE_ENTERPRISE" | "REGIONAL";
export type ChoiceOrigin = "USER" | "SYSTEM_DEFAULT" | "SYSTEM_UNIQUE_MATCH";
export type ResolutionScope = GeoGridResolutionScope;

export type CoverageInterval = Readonly<{
  validFrom: string | null;
  validTo: string | null;
}>;

export type LocalProjectRecord = Readonly<{
  contractVersion: "1.0.0";
  projectId: string;
  projectKind: ProjectKind;
  createdAt: string;
}>;

export type ProjectVersionRecord = Readonly<{
  contractVersion: "1.0.0";
  projectVersionId: string;
  projectId: string;
  parentProjectVersionId: string | null;
  name: string;
  savedAt: string;
}>;

export type ProjectLocationSnapshot = Readonly<{
  contractVersion: "1.0.0";
  locationSnapshotId: string;
  projectVersionId: string;
  request: LocationResolutionRequest;
  result: LocationResolutionResult;
  savedAt: string;
}>;

export type ProjectDataChoice = Readonly<{
  contractVersion: "1.0.0";
  choiceId: string;
  projectVersionId: string;
  categoryCode: string;
  scope: ResolutionScope;
  objectId: string;
  releaseId: string;
  origin: ChoiceOrigin;
  coverage: CoverageInterval;
  localCopyRef: string | null;
  selectedAt: string;
}>;

export type ProjectDataSnapshotItem = Readonly<{
  snapshotItemId: string;
  choiceId: string;
  categoryCode: string;
  scope: ResolutionScope;
  objectId: string;
  releaseId: string;
  coverage: CoverageInterval;
  localCopyRef: string;
}>;

export type ProjectDataSnapshot = Readonly<{
  contractVersion: "1.0.0";
  snapshotId: string;
  projectVersionId: string;
  locationSnapshotId: string;
  assembledAt: string;
  items: readonly ProjectDataSnapshotItem[];
}>;

export type ProjectInputReference = Readonly<{
  contractVersion: "1.0.0";
  projectVersionId: string;
  locationSnapshotId: string;
  snapshotId: string;
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const RFC3339_UTC_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

const ERROR_CODES: readonly CatalogErrorCode[] = [
  "SCHEMA_INVALID",
  "SCOPE_OWNER_MISMATCH",
  "VERSION_CONFLICT",
  "ILLEGAL_STATE_TRANSITION",
  "PUBLISHED_RELEASE_IMMUTABLE",
  "SOURCE_REQUIRED",
  "NO_EFFECTIVE_RELEASE",
  "COVERAGE_INSUFFICIENT",
  "AMBIGUOUS_MATCH",
  "REGION_GRID_INCOMPATIBLE",
  "CONTRACT_VERSION_INCOMPATIBLE",
];

export class LocalProjectContractValidationError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`SCHEMA_INVALID:${field}`);
    this.name = "LocalProjectContractValidationError";
    this.field = field;
  }
}

function fail(field: string): never {
  throw new LocalProjectContractValidationError(field);
}

function requireRecord(input: unknown, field: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return fail(field);
  }
  return input as Record<string, unknown>;
}

function requireExactFields(
  value: Record<string, unknown>,
  fields: readonly string[],
  field: string,
): void {
  const allowed = new Set(fields);
  if (
    Object.keys(value).length !== fields.length
    || Object.keys(value).some((key) => !allowed.has(key))
  ) {
    fail(field);
  }
}

function requireAllowedFields(
  value: Record<string, unknown>,
  required: readonly string[],
  allowed: readonly string[],
  field: string,
): void {
  const allowedSet = new Set(allowed);
  if (
    required.some((key) => !(key in value))
    || Object.keys(value).some((key) => !allowedSet.has(key))
  ) {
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
  const result = requireString(value, field);
  return UUID_PATTERN.test(result) ? result : fail(field);
}

function requireNullableUuid(value: unknown, field: string): string | null {
  return value === null ? null : requireUuid(value, field);
}

function requireCategoryCode(value: unknown, field: string): string {
  const result = requireString(value, field);
  return CATEGORY_CODE_PATTERN.test(result) ? result : fail(field);
}

function requireUtc(value: unknown, field: string): string {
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

function requireNullableUtc(value: unknown, field: string): string | null {
  return value === null ? null : requireUtc(value, field);
}

function requirePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return fail(field);
  }
  return value;
}

function parseScope(input: unknown, field: string): ResolutionScope {
  const scope = requireRecord(input, field);
  requireExactFields(scope, ["scopeType", "ownerOemId"], field);
  if (scope.scopeType !== "GLOBAL" && scope.scopeType !== "OEM") {
    fail(`${field}.scopeType`);
  }
  const scopeType: ScopeType = scope.scopeType;
  const ownerOemId = requireNullableUuid(scope.ownerOemId, `${field}.ownerOemId`);
  if ((scopeType === "GLOBAL") !== (ownerOemId === null)) {
    fail(`${field}.ownerOemId`);
  }
  return Object.freeze({ scopeType, ownerOemId });
}

function parseCoverage(input: unknown, field: string): CoverageInterval {
  const coverage = requireRecord(input, field);
  requireExactFields(coverage, ["validFrom", "validTo"], field);
  const validFrom = requireNullableUtc(coverage.validFrom, `${field}.validFrom`);
  const validTo = requireNullableUtc(coverage.validTo, `${field}.validTo`);
  if (
    validFrom !== null
    && validTo !== null
    && Date.parse(validTo) <= Date.parse(validFrom)
  ) {
    fail(`${field}.validTo`);
  }
  return Object.freeze({ validFrom, validTo });
}

function requireContractVersion(value: unknown, field = "contractVersion"): void {
  if (value !== "1.0.0") fail(field);
}

function parseOrigin(value: unknown, field: string): ResolutionOrigin {
  if (
    value !== "USER"
    && value !== "SYSTEM_DEFAULT"
    && value !== "SYSTEM_UNIQUE_MATCH"
  ) {
    return fail(field);
  }
  return value;
}

function parseResolvedEntity(input: unknown, field: string): ResolvedEntityRef {
  const entity = requireRecord(input, field);
  requireExactFields(
    entity,
    ["objectId", "releaseId", "version", "origin", "relationReleaseId"],
    field,
  );
  return Object.freeze({
    objectId: requireUuid(entity.objectId, `${field}.objectId`),
    releaseId: requireUuid(entity.releaseId, `${field}.releaseId`),
    version: requirePositiveInteger(entity.version, `${field}.version`),
    origin: parseOrigin(entity.origin, `${field}.origin`),
    relationReleaseId: requireNullableUuid(
      entity.relationReleaseId,
      `${field}.relationReleaseId`,
    ),
  });
}

function parseNullableResolvedEntity(
  input: unknown,
  field: string,
): ResolvedEntityRef | null {
  return input === null ? null : parseResolvedEntity(input, field);
}

function parseResourceTarget(
  input: unknown,
  field: string,
): RepresentativeLocationTarget | ResourceAreaTarget {
  const target = requireRecord(input, field);
  requireExactFields(
    target,
    ["targetType", "locator", "resourceAreaObjectId", "resourceAreaReleaseId"],
    field,
  );
  if (target.targetType === "REPRESENTATIVE_LOCATION") {
    if (target.resourceAreaObjectId !== null || target.resourceAreaReleaseId !== null) {
      fail(field);
    }
    return Object.freeze({
      targetType: "REPRESENTATIVE_LOCATION",
      locator: requireString(target.locator, `${field}.locator`),
      resourceAreaObjectId: null,
      resourceAreaReleaseId: null,
    });
  }
  if (target.targetType === "RESOURCE_AREA") {
    if (target.locator !== null) fail(`${field}.locator`);
    return Object.freeze({
      targetType: "RESOURCE_AREA",
      locator: null,
      resourceAreaObjectId: requireUuid(
        target.resourceAreaObjectId,
        `${field}.resourceAreaObjectId`,
      ),
      resourceAreaReleaseId: requireUuid(
        target.resourceAreaReleaseId,
        `${field}.resourceAreaReleaseId`,
      ),
    });
  }
  return fail(`${field}.targetType`);
}

function parseResolvedResource(input: unknown, field: string): ResolvedResourceRef {
  const resource = requireRecord(input, field);
  requireExactFields(
    resource,
    [
      "bindingObjectId",
      "bindingReleaseId",
      "bindingVersion",
      "resourceTypeCode",
      "origin",
      "target",
    ],
    field,
  );
  return Object.freeze({
    bindingObjectId: requireUuid(resource.bindingObjectId, `${field}.bindingObjectId`),
    bindingReleaseId: requireUuid(resource.bindingReleaseId, `${field}.bindingReleaseId`),
    bindingVersion: requirePositiveInteger(resource.bindingVersion, `${field}.bindingVersion`),
    resourceTypeCode: requireCategoryCode(
      resource.resourceTypeCode,
      `${field}.resourceTypeCode`,
    ),
    origin: parseOrigin(resource.origin, `${field}.origin`),
    target: parseResourceTarget(resource.target, `${field}.target`),
  });
}

function parseErrorDetail(input: unknown, field: string) {
  const detail = requireRecord(input, field);
  requireAllowedFields(
    detail,
    ["code", "message"],
    ["code", "message", "fieldPath"],
    field,
  );
  const fieldPath = "fieldPath" in detail
    ? requireString(detail.fieldPath, `${field}.fieldPath`)
    : undefined;
  if (fieldPath !== undefined && !fieldPath.startsWith("/")) {
    fail(`${field}.fieldPath`);
  }
  return Object.freeze({
    code: requireString(detail.code, `${field}.code`),
    message: requireString(detail.message, `${field}.message`),
    ...(fieldPath === undefined ? {} : { fieldPath }),
  });
}

function parseErrorCoverage(input: unknown, field: string) {
  const coverage = requireRecord(input, field);
  requireExactFields(
    coverage,
    ["requestedFrom", "requestedTo", "availableFrom", "availableTo"],
    field,
  );
  return Object.freeze({
    requestedFrom: requireNullableUtc(coverage.requestedFrom, `${field}.requestedFrom`),
    requestedTo: requireNullableUtc(coverage.requestedTo, `${field}.requestedTo`),
    availableFrom: requireNullableUtc(coverage.availableFrom, `${field}.availableFrom`),
    availableTo: requireNullableUtc(coverage.availableTo, `${field}.availableTo`),
  });
}

function parseCatalogError(input: unknown, field: string): CatalogErrorResponse {
  const error = requireRecord(input, field);
  requireAllowedFields(
    error,
    ["contractVersion", "code", "message", "details"],
    [
      "contractVersion",
      "code",
      "message",
      "categoryCode",
      "fieldPath",
      "scope",
      "coverage",
      "details",
      "traceId",
    ],
    field,
  );
  requireContractVersion(error.contractVersion, `${field}.contractVersion`);
  if (!ERROR_CODES.includes(error.code as CatalogErrorCode)) {
    fail(`${field}.code`);
  }
  const code = error.code as CatalogErrorCode;
  const categoryCode = "categoryCode" in error
    ? requireCategoryCode(error.categoryCode, `${field}.categoryCode`)
    : undefined;
  const fieldPath = "fieldPath" in error
    ? requireString(error.fieldPath, `${field}.fieldPath`)
    : undefined;
  if (fieldPath !== undefined && !fieldPath.startsWith("/")) {
    fail(`${field}.fieldPath`);
  }
  const scope = "scope" in error ? parseScope(error.scope, `${field}.scope`) : undefined;
  const coverage = "coverage" in error
    ? parseErrorCoverage(error.coverage, `${field}.coverage`)
    : undefined;
  if (!Array.isArray(error.details)) fail(`${field}.details`);
  const details = Object.freeze(
    error.details.map((detail, index) =>
      parseErrorDetail(detail, `${field}.details[${index}]`),
    ),
  );
  const traceId = "traceId" in error
    ? requireUuid(error.traceId, `${field}.traceId`)
    : undefined;
  return Object.freeze({
    contractVersion: "1.0.0",
    code,
    message: requireString(error.message, `${field}.message`),
    ...(categoryCode === undefined ? {} : { categoryCode }),
    ...(fieldPath === undefined ? {} : { fieldPath }),
    ...(scope === undefined ? {} : { scope }),
    ...(coverage === undefined ? {} : { coverage }),
    details,
    ...(traceId === undefined ? {} : { traceId }),
  });
}

function parseLocationResult(input: unknown, field: string): LocationResolutionResult {
  const result = requireRecord(input, field);
  requireExactFields(
    result,
    [
      "contractVersion",
      "effectiveAt",
      "scope",
      "administrativePath",
      "gridArea",
      "priceArea",
      "resources",
      "issues",
    ],
    field,
  );
  requireContractVersion(result.contractVersion, `${field}.contractVersion`);
  const path = requireRecord(result.administrativePath, `${field}.administrativePath`);
  requireExactFields(path, ["province", "city", "county"], `${field}.administrativePath`);
  if (!Array.isArray(result.resources)) fail(`${field}.resources`);
  if (!Array.isArray(result.issues)) fail(`${field}.issues`);
  return Object.freeze({
    contractVersion: "1.0.0",
    effectiveAt: requireUtc(result.effectiveAt, `${field}.effectiveAt`),
    scope: parseScope(result.scope, `${field}.scope`),
    administrativePath: Object.freeze({
      province: parseNullableResolvedEntity(
        path.province,
        `${field}.administrativePath.province`,
      ),
      city: parseNullableResolvedEntity(path.city, `${field}.administrativePath.city`),
      county: parseNullableResolvedEntity(path.county, `${field}.administrativePath.county`),
    }),
    gridArea: parseNullableResolvedEntity(result.gridArea, `${field}.gridArea`),
    priceArea: parseNullableResolvedEntity(result.priceArea, `${field}.priceArea`),
    resources: Object.freeze(
      result.resources.map((resource, index) =>
        parseResolvedResource(resource, `${field}.resources[${index}]`),
      ),
    ),
    issues: Object.freeze(
      result.issues.map((error, index) =>
        parseCatalogError(error, `${field}.issues[${index}]`),
      ),
    ),
  });
}

export function parseLocalProjectRecord(input: unknown): LocalProjectRecord {
  const record = requireRecord(input, "root");
  requireExactFields(record, ["contractVersion", "projectId", "projectKind", "createdAt"], "root");
  requireContractVersion(record.contractVersion);
  if (record.projectKind !== "SINGLE_ENTERPRISE" && record.projectKind !== "REGIONAL") {
    fail("projectKind");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    projectId: requireUuid(record.projectId, "projectId"),
    projectKind: record.projectKind,
    createdAt: requireUtc(record.createdAt, "createdAt"),
  });
}

export function parseProjectVersionRecord(input: unknown): ProjectVersionRecord {
  const record = requireRecord(input, "root");
  requireExactFields(
    record,
    ["contractVersion", "projectVersionId", "projectId", "parentProjectVersionId", "name", "savedAt"],
    "root",
  );
  requireContractVersion(record.contractVersion);
  return Object.freeze({
    contractVersion: "1.0.0",
    projectVersionId: requireUuid(record.projectVersionId, "projectVersionId"),
    projectId: requireUuid(record.projectId, "projectId"),
    parentProjectVersionId: requireNullableUuid(
      record.parentProjectVersionId,
      "parentProjectVersionId",
    ),
    name: requireString(record.name, "name"),
    savedAt: requireUtc(record.savedAt, "savedAt"),
  });
}

export function parseProjectLocationSnapshot(input: unknown): ProjectLocationSnapshot {
  const record = requireRecord(input, "root");
  requireExactFields(
    record,
    ["contractVersion", "locationSnapshotId", "projectVersionId", "request", "result", "savedAt"],
    "root",
  );
  requireContractVersion(record.contractVersion);
  let request: LocationResolutionRequest;
  try {
    request = parseLocationResolutionRequest(record.request);
  } catch (error) {
    if (error instanceof CatalogContractValidationError) {
      return fail(`request.${error.field}`);
    }
    throw error;
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    locationSnapshotId: requireUuid(record.locationSnapshotId, "locationSnapshotId"),
    projectVersionId: requireUuid(record.projectVersionId, "projectVersionId"),
    request,
    result: parseLocationResult(record.result, "result"),
    savedAt: requireUtc(record.savedAt, "savedAt"),
  });
}

export function parseProjectDataChoice(input: unknown): ProjectDataChoice {
  const record = requireRecord(input, "root");
  requireExactFields(
    record,
    [
      "contractVersion",
      "choiceId",
      "projectVersionId",
      "categoryCode",
      "scope",
      "objectId",
      "releaseId",
      "origin",
      "coverage",
      "localCopyRef",
      "selectedAt",
    ],
    "root",
  );
  requireContractVersion(record.contractVersion);
  return Object.freeze({
    contractVersion: "1.0.0",
    choiceId: requireUuid(record.choiceId, "choiceId"),
    projectVersionId: requireUuid(record.projectVersionId, "projectVersionId"),
    categoryCode: requireCategoryCode(record.categoryCode, "categoryCode"),
    scope: parseScope(record.scope, "scope"),
    objectId: requireUuid(record.objectId, "objectId"),
    releaseId: requireUuid(record.releaseId, "releaseId"),
    origin: parseOrigin(record.origin, "origin"),
    coverage: parseCoverage(record.coverage, "coverage"),
    localCopyRef: record.localCopyRef === null
      ? null
      : requireString(record.localCopyRef, "localCopyRef"),
    selectedAt: requireUtc(record.selectedAt, "selectedAt"),
  });
}

function parseProjectDataSnapshotItem(
  input: unknown,
  field: string,
): ProjectDataSnapshotItem {
  const item = requireRecord(input, field);
  requireExactFields(
    item,
    ["snapshotItemId", "choiceId", "categoryCode", "scope", "objectId", "releaseId", "coverage", "localCopyRef"],
    field,
  );
  return Object.freeze({
    snapshotItemId: requireUuid(item.snapshotItemId, `${field}.snapshotItemId`),
    choiceId: requireUuid(item.choiceId, `${field}.choiceId`),
    categoryCode: requireCategoryCode(item.categoryCode, `${field}.categoryCode`),
    scope: parseScope(item.scope, `${field}.scope`),
    objectId: requireUuid(item.objectId, `${field}.objectId`),
    releaseId: requireUuid(item.releaseId, `${field}.releaseId`),
    coverage: parseCoverage(item.coverage, `${field}.coverage`),
    localCopyRef: requireString(item.localCopyRef, `${field}.localCopyRef`),
  });
}

export function parseProjectDataSnapshot(input: unknown): ProjectDataSnapshot {
  const record = requireRecord(input, "root");
  requireExactFields(
    record,
    ["contractVersion", "snapshotId", "projectVersionId", "locationSnapshotId", "assembledAt", "items"],
    "root",
  );
  requireContractVersion(record.contractVersion);
  if (!Array.isArray(record.items)) fail("items");
  return Object.freeze({
    contractVersion: "1.0.0",
    snapshotId: requireUuid(record.snapshotId, "snapshotId"),
    projectVersionId: requireUuid(record.projectVersionId, "projectVersionId"),
    locationSnapshotId: requireUuid(record.locationSnapshotId, "locationSnapshotId"),
    assembledAt: requireUtc(record.assembledAt, "assembledAt"),
    items: Object.freeze(
      record.items.map((item, index) =>
        parseProjectDataSnapshotItem(item, `items[${index}]`),
      ),
    ),
  });
}

export function parseProjectInputReference(input: unknown): ProjectInputReference {
  const record = requireRecord(input, "root");
  requireExactFields(
    record,
    ["contractVersion", "projectVersionId", "locationSnapshotId", "snapshotId"],
    "root",
  );
  requireContractVersion(record.contractVersion);
  return Object.freeze({
    contractVersion: "1.0.0",
    projectVersionId: requireUuid(record.projectVersionId, "projectVersionId"),
    locationSnapshotId: requireUuid(record.locationSnapshotId, "locationSnapshotId"),
    snapshotId: requireUuid(record.snapshotId, "snapshotId"),
  });
}

export function assertProjectVersionLineage(
  candidate: ProjectVersionRecord,
  parent: ProjectVersionRecord | null,
): void {
  if (candidate.parentProjectVersionId === null) {
    if (parent !== null) fail("parentProjectVersionId");
    return;
  }
  if (
    parent === null
    || candidate.parentProjectVersionId === candidate.projectVersionId
    || parent.projectVersionId !== candidate.parentProjectVersionId
    || parent.projectId !== candidate.projectId
  ) {
    fail("parentProjectVersionId");
  }
}

function assertUserEntity(
  entity: ResolvedEntityRef | null,
  requestedObjectId: string | null,
  field: string,
): void {
  if (
    entity?.origin === "USER"
    && (requestedObjectId === null || entity.objectId !== requestedObjectId)
  ) {
    fail(`${field}.objectId`);
  }
}

export function assertProjectLocationSnapshotConsistency(
  snapshot: ProjectLocationSnapshot,
): void {
  if (snapshot.request.effectiveAt !== snapshot.result.effectiveAt) {
    fail("result.effectiveAt");
  }
  if (
    snapshot.request.scope.scopeType !== snapshot.result.scope.scopeType
    || snapshot.request.scope.ownerOemId !== snapshot.result.scope.ownerOemId
  ) {
    fail("result.scope");
  }
  assertUserEntity(
    snapshot.result.administrativePath.province,
    snapshot.request.provinceObjectId,
    "result.administrativePath.province",
  );
  assertUserEntity(
    snapshot.result.administrativePath.city,
    snapshot.request.cityObjectId,
    "result.administrativePath.city",
  );
  assertUserEntity(
    snapshot.result.administrativePath.county,
    snapshot.request.countyObjectId,
    "result.administrativePath.county",
  );
  assertUserEntity(snapshot.result.gridArea, snapshot.request.gridAreaObjectId, "result.gridArea");
  assertUserEntity(snapshot.result.priceArea, snapshot.request.priceAreaObjectId, "result.priceArea");
  snapshot.result.resources.forEach((resource, index) => {
    if (
      resource.origin === "USER"
      && snapshot.request.resourceSelections[resource.resourceTypeCode]
        !== resource.bindingObjectId
    ) {
      fail(`result.resources[${index}].bindingObjectId`);
    }
  });
}

function sameScope(left: ResolutionScope, right: ResolutionScope): boolean {
  return left.scopeType === right.scopeType && left.ownerOemId === right.ownerOemId;
}

function sameCoverage(left: CoverageInterval, right: CoverageInterval): boolean {
  return left.validFrom === right.validFrom && left.validTo === right.validTo;
}

export function assertProjectDataSnapshotConsistency(
  snapshot: ProjectDataSnapshot,
  location: ProjectLocationSnapshot,
  choices: readonly ProjectDataChoice[],
): void {
  if (location.projectVersionId !== snapshot.projectVersionId) {
    fail("location.projectVersionId");
  }
  if (location.locationSnapshotId !== snapshot.locationSnapshotId) {
    fail("location.locationSnapshotId");
  }
  const choicesById = new Map<string, ProjectDataChoice>();
  choices.forEach((choice, index) => {
    if (choicesById.has(choice.choiceId)) fail(`choices[${index}].choiceId`);
    if (choice.projectVersionId !== snapshot.projectVersionId) {
      fail(`choices[${index}].projectVersionId`);
    }
    choicesById.set(choice.choiceId, choice);
  });
  const usedChoiceIds = new Set<string>();
  snapshot.items.forEach((item, index) => {
    if (usedChoiceIds.has(item.choiceId)) fail(`items[${index}].choiceId`);
    usedChoiceIds.add(item.choiceId);
    const choice = choicesById.get(item.choiceId);
    if (choice === undefined) fail(`items[${index}].choiceId`);
    if (item.categoryCode !== choice.categoryCode) fail(`items[${index}].categoryCode`);
    if (!sameScope(item.scope, choice.scope)) fail(`items[${index}].scope`);
    if (item.objectId !== choice.objectId) fail(`items[${index}].objectId`);
    if (item.releaseId !== choice.releaseId) fail(`items[${index}].releaseId`);
    if (!sameCoverage(item.coverage, choice.coverage)) fail(`items[${index}].coverage`);
  });
}
