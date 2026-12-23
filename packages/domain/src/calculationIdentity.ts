import {
  parseModelPluginReleaseReference,
  PluginReferenceValidationError,
  type ModelPluginReleaseReference,
} from "./pluginReference.ts";

export type CalculationCoreReference = Readonly<{
  contractVersion: "1.0.0";
  calculationCoreVersion: string;
}>;

export type CalculationRunIdentity = Readonly<{
  contractVersion: "1.0.0";
  runId: string;
  projectVersionId: string;
  locationSnapshotId: string;
  snapshotId: string;
  parameterSnapshotId: string;
  calculationCore: CalculationCoreReference;
  modelPluginReleases: readonly ModelPluginReleaseReference[];
}>;

export type CalculationResultReference = Readonly<{
  contractVersion: "1.0.0";
  resultVersionId: string;
  runId: string;
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CORE_FIELDS = ["contractVersion", "calculationCoreVersion"] as const;
const RUN_FIELDS = [
  "contractVersion",
  "runId",
  "projectVersionId",
  "locationSnapshotId",
  "snapshotId",
  "parameterSnapshotId",
  "calculationCore",
  "modelPluginReleases",
] as const;
const RESULT_FIELDS = ["contractVersion", "resultVersionId", "runId"] as const;

export class CalculationIdentityValidationError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`SCHEMA_INVALID:${field}`);
    this.name = "CalculationIdentityValidationError";
    this.field = field;
  }
}

function fail(field: string): never {
  throw new CalculationIdentityValidationError(field);
}

function requireObject(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return fail("root");
  }
  return input as Record<string, unknown>;
}

function requireExactFields(
  value: Record<string, unknown>,
  fields: readonly string[],
): void {
  for (const field of fields) {
    if (!(field in value)) {
      fail(field);
    }
  }
  const allowed = new Set(fields);
  if (
    Object.keys(value).length !== fields.length
    || Object.keys(value).some((field) => !allowed.has(field))
  ) {
    fail("root");
  }
}

function requireContractVersion(value: unknown): void {
  if (value !== "1.0.0") {
    fail("contractVersion");
  }
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    return fail(field);
  }
  return value;
}

export function parseCalculationCoreReference(
  input: unknown,
): CalculationCoreReference {
  const value = requireObject(input);
  requireExactFields(value, CORE_FIELDS);
  requireContractVersion(value.contractVersion);
  if (
    typeof value.calculationCoreVersion !== "string"
    || value.calculationCoreVersion.trim().length === 0
    || value.calculationCoreVersion === "latest"
    || value.calculationCoreVersion === "current"
  ) {
    return fail("calculationCoreVersion");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    calculationCoreVersion: value.calculationCoreVersion,
  });
}

export function parseCalculationRunIdentity(
  input: unknown,
): CalculationRunIdentity {
  const value = requireObject(input);
  requireExactFields(value, RUN_FIELDS);
  requireContractVersion(value.contractVersion);
  const runId = requireUuid(value.runId, "runId");
  const projectVersionId = requireUuid(value.projectVersionId, "projectVersionId");
  const locationSnapshotId = requireUuid(
    value.locationSnapshotId,
    "locationSnapshotId",
  );
  const snapshotId = requireUuid(value.snapshotId, "snapshotId");
  const parameterSnapshotId = requireUuid(
    value.parameterSnapshotId,
    "parameterSnapshotId",
  );
  let calculationCore: CalculationCoreReference;
  try {
    calculationCore = parseCalculationCoreReference(value.calculationCore);
  } catch (error) {
    if (error instanceof CalculationIdentityValidationError) {
      return fail(`calculationCore.${error.field}`);
    }
    throw error;
  }
  if (!Array.isArray(value.modelPluginReleases) || value.modelPluginReleases.length === 0) {
    return fail("modelPluginReleases");
  }
  const modelPluginReleases = value.modelPluginReleases.map((plugin, index) => {
    try {
      return parseModelPluginReleaseReference(plugin);
    } catch (error) {
      if (error instanceof PluginReferenceValidationError) {
        return fail(`modelPluginReleases[${index}].${error.field}`);
      }
      throw error;
    }
  });
  const uniquePlugins = new Set(modelPluginReleases.map((plugin) => JSON.stringify(plugin)));
  if (uniquePlugins.size !== modelPluginReleases.length) {
    return fail("modelPluginReleases");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    runId,
    projectVersionId,
    locationSnapshotId,
    snapshotId,
    parameterSnapshotId,
    calculationCore,
    modelPluginReleases: Object.freeze(modelPluginReleases),
  });
}

export function parseCalculationResultReference(
  input: unknown,
): CalculationResultReference {
  const value = requireObject(input);
  requireExactFields(value, RESULT_FIELDS);
  requireContractVersion(value.contractVersion);
  return Object.freeze({
    contractVersion: "1.0.0",
    resultVersionId: requireUuid(value.resultVersionId, "resultVersionId"),
    runId: requireUuid(value.runId, "runId"),
  });
}
