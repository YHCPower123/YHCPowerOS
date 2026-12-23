import {
  IdentityReferenceValidationError,
  parseUserReference,
  type UserReference,
} from "./identityReference.ts";

export type SyncDirection = "PUSH_LOCAL_TO_CLOUD" | "PULL_CLOUD_TO_LOCAL";
export type SyncConflictState = "CLEAN" | "CONFLICTS_PENDING";
export type SyncDifferenceKind = "SOURCE_ONLY" | "TARGET_ONLY" | "CONFLICT";
export type SyncResolutionChoice = "USE_SOURCE" | "USE_TARGET";
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export type SyncFieldValue =
  | Readonly<{ presence: "MISSING" }>
  | Readonly<{ presence: "PRESENT"; value: JsonValue }>;

export type LocalProjectVersionReference = Readonly<{
  contractVersion: "1.0.0";
  endpoint: "LOCAL";
  localProjectVersionId: string;
}>;

export type CloudProjectVersionReference = Readonly<{
  contractVersion: "1.0.0";
  endpoint: "CLOUD";
  cloudProjectVersionId: string;
}>;

export type SyncProjectVersionReference =
  | LocalProjectVersionReference
  | CloudProjectVersionReference;

export type ProjectSyncLinkState = Readonly<{
  contractVersion: "1.0.0";
  localProjectId: string;
  cloudProjectId: string;
  baseLocalProjectVersionId: string;
  baseCloudProjectVersionId: string;
  lastSynchronizedAt: string;
  conflictState: SyncConflictState;
}>;

export type ProjectSyncFieldDifference = Readonly<{
  fieldPath: string;
  kind: SyncDifferenceKind;
  baseValue: SyncFieldValue;
  sourceValue: SyncFieldValue;
  targetValue: SyncFieldValue;
}>;

export type ProjectSyncDifferenceSet = Readonly<{
  contractVersion: "1.0.0";
  differenceSetId: string;
  direction: SyncDirection;
  link: ProjectSyncLinkState;
  sourceVersion: SyncProjectVersionReference;
  targetVersion: SyncProjectVersionReference;
  differences: readonly ProjectSyncFieldDifference[];
}>;

export type ProjectSyncConflictResolution = Readonly<{
  fieldPath: string;
  choice: SyncResolutionChoice;
  resolvedBy: UserReference;
  resolvedAt: string;
}>;

export type ProjectSyncResolutionSet = Readonly<{
  contractVersion: "1.0.0";
  differenceSetId: string;
  resolutions: readonly ProjectSyncConflictResolution[];
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTC_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;
const JSON_POINTER_PATTERN = /^(?:\/(?:[^~/]|~0|~1)*)+$/;

const LINK_FIELDS = [
  "contractVersion",
  "localProjectId",
  "cloudProjectId",
  "baseLocalProjectVersionId",
  "baseCloudProjectVersionId",
  "lastSynchronizedAt",
  "conflictState",
] as const;
const DIFFERENCE_FIELDS = [
  "fieldPath",
  "kind",
  "baseValue",
  "sourceValue",
  "targetValue",
] as const;
const DIFFERENCE_SET_FIELDS = [
  "contractVersion",
  "differenceSetId",
  "direction",
  "link",
  "sourceVersion",
  "targetVersion",
  "differences",
] as const;
const RESOLUTION_FIELDS = [
  "fieldPath",
  "choice",
  "resolvedBy",
  "resolvedAt",
] as const;
const RESOLUTION_SET_FIELDS = [
  "contractVersion",
  "differenceSetId",
  "resolutions",
] as const;

export class SyncDifferenceValidationError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`SCHEMA_INVALID:${field}`);
    this.name = "SyncDifferenceValidationError";
    this.field = field;
  }
}

function fail(field: string): never {
  throw new SyncDifferenceValidationError(field);
}

function isPlainObject(input: unknown): input is Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(input);
  return prototype === Object.prototype || prototype === null;
}

function requireObject(input: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    return fail(field);
  }
  return input;
}

function requireExactFields(
  value: Record<string, unknown>,
  fields: readonly string[],
  rootField: string,
): void {
  for (const field of fields) {
    if (!(field in value)) {
      fail(rootField === "root" ? field : `${rootField}.${field}`);
    }
  }
  const allowed = new Set(fields);
  if (
    Reflect.ownKeys(value).length !== fields.length
    || Object.keys(value).some((field) => !allowed.has(field))
  ) {
    fail(rootField);
  }
}

function requireContractVersion(value: unknown, field = "contractVersion"): void {
  if (value !== "1.0.0") {
    fail(field);
  }
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    return fail(field);
  }
  return value;
}

function requireUtcTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string") {
    return fail(field);
  }
  const parts = UTC_TIMESTAMP_PATTERN.exec(value);
  const parsed = new Date(value);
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
  return value;
}

function requireJsonPointer(value: unknown, field: string): string {
  if (typeof value !== "string" || !JSON_POINTER_PATTERN.test(value)) {
    return fail(field);
  }
  return value;
}

function cloneAndFreezeJson(
  input: unknown,
  field: string,
  ancestors = new WeakSet<object>(),
): JsonValue {
  if (input === null || typeof input === "string" || typeof input === "boolean") {
    return input;
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input)) {
      return fail(field);
    }
    return input;
  }
  if (typeof input !== "object") {
    return fail(field);
  }
  if (ancestors.has(input)) {
    return fail(field);
  }
  ancestors.add(input);
  try {
    if (Array.isArray(input)) {
      if (
        Object.keys(input).length !== input.length
        || Reflect.ownKeys(input).some((key) => {
          if (key === "length") {
            return false;
          }
          return typeof key !== "string" || !/^(?:0|[1-9]\d*)$/.test(key);
        })
      ) {
        return fail(field);
      }
      return Object.freeze(
        input.map((item, index) => cloneAndFreezeJson(item, `${field}[${index}]`, ancestors)),
      ) as unknown as JsonValue;
    }
    if (!isPlainObject(input)) {
      return fail(field);
    }
    const output: Record<string, JsonValue> = {};
    for (const key of Reflect.ownKeys(input)) {
      if (typeof key !== "string") {
        return fail(field);
      }
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (descriptor === undefined || !descriptor.enumerable || !("value" in descriptor)) {
        return fail(field);
      }
      Object.defineProperty(output, key, {
        value: cloneAndFreezeJson(descriptor.value, `${field}.${key}`, ancestors),
        enumerable: true,
        configurable: false,
        writable: false,
      });
    }
    return Object.freeze(output);
  } finally {
    ancestors.delete(input);
  }
}

function jsonEqual(left: JsonValue, right: JsonValue): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => jsonEqual(item, right[index]!));
  }
  if (
    typeof left === "object"
    && left !== null
    && typeof right === "object"
    && right !== null
  ) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return leftKeys.length === rightKeys.length
      && leftKeys.every((key, index) => (
        key === rightKeys[index]
        && jsonEqual(left[key]!, right[key]!)
      ));
  }
  return false;
}

function fieldValueEqual(left: SyncFieldValue, right: SyncFieldValue): boolean {
  if (left.presence !== right.presence) {
    return false;
  }
  if (left.presence === "MISSING") {
    return true;
  }
  return right.presence === "PRESENT" && jsonEqual(left.value, right.value);
}

function parseFieldValue(input: unknown, field: string): SyncFieldValue {
  const value = requireObject(input, field);
  if (value.presence === "MISSING") {
    requireExactFields(value, ["presence"], field);
    return Object.freeze({ presence: "MISSING" });
  }
  if (value.presence === "PRESENT") {
    requireExactFields(value, ["presence", "value"], field);
    return Object.freeze({
      presence: "PRESENT",
      value: cloneAndFreezeJson(value.value, `${field}.value`),
    });
  }
  return fail(`${field}.presence`);
}

function parseLink(input: unknown): ProjectSyncLinkState {
  const value = requireObject(input, "link");
  requireExactFields(value, LINK_FIELDS, "link");
  requireContractVersion(value.contractVersion, "link.contractVersion");
  if (value.conflictState !== "CLEAN" && value.conflictState !== "CONFLICTS_PENDING") {
    return fail("link.conflictState");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    localProjectId: requireUuid(value.localProjectId, "link.localProjectId"),
    cloudProjectId: requireUuid(value.cloudProjectId, "link.cloudProjectId"),
    baseLocalProjectVersionId: requireUuid(
      value.baseLocalProjectVersionId,
      "link.baseLocalProjectVersionId",
    ),
    baseCloudProjectVersionId: requireUuid(
      value.baseCloudProjectVersionId,
      "link.baseCloudProjectVersionId",
    ),
    lastSynchronizedAt: requireUtcTimestamp(
      value.lastSynchronizedAt,
      "link.lastSynchronizedAt",
    ),
    conflictState: value.conflictState,
  });
}

function parseVersionReference(
  input: unknown,
  endpoint: "LOCAL" | "CLOUD",
  field: "sourceVersion" | "targetVersion",
): SyncProjectVersionReference {
  const value = requireObject(input, field);
  if (value.endpoint !== endpoint) {
    return fail(`${field}.endpoint`);
  }
  if (endpoint === "LOCAL") {
    requireExactFields(
      value,
      ["contractVersion", "endpoint", "localProjectVersionId"],
      field,
    );
    requireContractVersion(value.contractVersion, `${field}.contractVersion`);
    return Object.freeze({
      contractVersion: "1.0.0",
      endpoint: "LOCAL",
      localProjectVersionId: requireUuid(
        value.localProjectVersionId,
        `${field}.localProjectVersionId`,
      ),
    });
  }
  requireExactFields(
    value,
    ["contractVersion", "endpoint", "cloudProjectVersionId"],
    field,
  );
  requireContractVersion(value.contractVersion, `${field}.contractVersion`);
  return Object.freeze({
    contractVersion: "1.0.0",
    endpoint: "CLOUD",
    cloudProjectVersionId: requireUuid(
      value.cloudProjectVersionId,
      `${field}.cloudProjectVersionId`,
    ),
  });
}

function parseDifference(
  input: unknown,
  index: number,
): ProjectSyncFieldDifference {
  const field = `differences[${index}]`;
  const value = requireObject(input, field);
  requireExactFields(value, DIFFERENCE_FIELDS, field);
  const fieldPath = requireJsonPointer(value.fieldPath, `${field}.fieldPath`);
  if (
    value.kind !== "SOURCE_ONLY"
    && value.kind !== "TARGET_ONLY"
    && value.kind !== "CONFLICT"
  ) {
    return fail(`${field}.kind`);
  }
  const baseValue = parseFieldValue(value.baseValue, `${field}.baseValue`);
  const sourceValue = parseFieldValue(value.sourceValue, `${field}.sourceValue`);
  const targetValue = parseFieldValue(value.targetValue, `${field}.targetValue`);
  const sourceChanged = !fieldValueEqual(sourceValue, baseValue);
  const targetChanged = !fieldValueEqual(targetValue, baseValue);
  const endpointsEqual = fieldValueEqual(sourceValue, targetValue);
  const valid = (
    value.kind === "SOURCE_ONLY"
      ? sourceChanged && !targetChanged
      : value.kind === "TARGET_ONLY"
        ? !sourceChanged && targetChanged
        : sourceChanged && targetChanged && !endpointsEqual
  );
  if (!valid) {
    return fail(`${field}.kind`);
  }
  return Object.freeze({
    fieldPath,
    kind: value.kind,
    baseValue,
    sourceValue,
    targetValue,
  });
}

function parseResolution(
  input: unknown,
  index: number,
): ProjectSyncConflictResolution {
  const field = `resolutions[${index}]`;
  const value = requireObject(input, field);
  requireExactFields(value, RESOLUTION_FIELDS, field);
  if (value.choice !== "USE_SOURCE" && value.choice !== "USE_TARGET") {
    return fail(`${field}.choice`);
  }
  let resolvedBy: UserReference;
  try {
    resolvedBy = parseUserReference(value.resolvedBy);
  } catch (error) {
    if (error instanceof IdentityReferenceValidationError) {
      return fail(`${field}.resolvedBy.${error.field}`);
    }
    throw error;
  }
  return Object.freeze({
    fieldPath: requireJsonPointer(value.fieldPath, `${field}.fieldPath`),
    choice: value.choice,
    resolvedBy,
    resolvedAt: requireUtcTimestamp(value.resolvedAt, `${field}.resolvedAt`),
  });
}

export function parseProjectSyncDifferenceSet(
  input: unknown,
): ProjectSyncDifferenceSet {
  const value = requireObject(input, "root");
  requireExactFields(value, DIFFERENCE_SET_FIELDS, "root");
  requireContractVersion(value.contractVersion);
  const differenceSetId = requireUuid(value.differenceSetId, "differenceSetId");
  if (
    value.direction !== "PUSH_LOCAL_TO_CLOUD"
    && value.direction !== "PULL_CLOUD_TO_LOCAL"
  ) {
    return fail("direction");
  }
  const link = parseLink(value.link);
  const sourceEndpoint = value.direction === "PUSH_LOCAL_TO_CLOUD" ? "LOCAL" : "CLOUD";
  const targetEndpoint = value.direction === "PUSH_LOCAL_TO_CLOUD" ? "CLOUD" : "LOCAL";
  const sourceVersion = parseVersionReference(value.sourceVersion, sourceEndpoint, "sourceVersion");
  const targetVersion = parseVersionReference(value.targetVersion, targetEndpoint, "targetVersion");
  if (!Array.isArray(value.differences) || value.differences.length === 0) {
    return fail("differences");
  }
  const differences = value.differences.map(parseDifference);
  const fieldPaths = new Set(differences.map(({ fieldPath }) => fieldPath));
  if (fieldPaths.size !== differences.length) {
    return fail("differences");
  }
  const hasConflict = differences.some(({ kind }) => kind === "CONFLICT");
  if (
    (hasConflict && link.conflictState !== "CONFLICTS_PENDING")
    || (!hasConflict && link.conflictState !== "CLEAN")
  ) {
    return fail("link.conflictState");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    differenceSetId,
    direction: value.direction,
    link,
    sourceVersion,
    targetVersion,
    differences: Object.freeze(differences),
  });
}

export function parseProjectSyncResolutionSet(
  input: unknown,
  differenceSet: ProjectSyncDifferenceSet,
): ProjectSyncResolutionSet {
  const value = requireObject(input, "root");
  requireExactFields(value, RESOLUTION_SET_FIELDS, "root");
  requireContractVersion(value.contractVersion);
  const differenceSetId = requireUuid(value.differenceSetId, "differenceSetId");
  if (differenceSetId !== differenceSet.differenceSetId) {
    return fail("differenceSetId");
  }
  if (!Array.isArray(value.resolutions) || value.resolutions.length === 0) {
    return fail("resolutions");
  }
  const resolutions = value.resolutions.map(parseResolution);
  const resolutionPaths = resolutions.map(({ fieldPath }) => fieldPath);
  if (new Set(resolutionPaths).size !== resolutionPaths.length) {
    return fail("resolutions");
  }
  const conflictPaths = differenceSet.differences
    .filter(({ kind }) => kind === "CONFLICT")
    .map(({ fieldPath }) => fieldPath);
  if (
    conflictPaths.length === 0
    || conflictPaths.length !== resolutionPaths.length
    || conflictPaths.some((fieldPath) => !resolutionPaths.includes(fieldPath))
  ) {
    return fail("resolutions");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    differenceSetId,
    resolutions: Object.freeze(resolutions),
  });
}
