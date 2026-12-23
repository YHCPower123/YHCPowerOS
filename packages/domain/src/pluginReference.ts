export type ModelPluginReleaseReference = Readonly<{
  contractVersion: "1.0.0";
  pluginId: string;
  pluginReleaseId: string;
  pluginCode: string;
  version: number;
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const FIELDS = [
  "contractVersion",
  "pluginId",
  "pluginReleaseId",
  "pluginCode",
  "version",
] as const;

export class PluginReferenceValidationError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`SCHEMA_INVALID:${field}`);
    this.name = "PluginReferenceValidationError";
    this.field = field;
  }
}

function fail(field: string): never {
  throw new PluginReferenceValidationError(field);
}

export function parseModelPluginReleaseReference(
  input: unknown,
): ModelPluginReleaseReference {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return fail("root");
  }
  const value = input as Record<string, unknown>;
  for (const field of FIELDS) {
    if (!(field in value)) {
      return fail(field);
    }
  }
  const allowedFields = new Set<string>(FIELDS);
  if (
    Object.keys(value).length !== FIELDS.length
    || Object.keys(value).some((field) => !allowedFields.has(field))
  ) {
    return fail("root");
  }
  if (value.contractVersion !== "1.0.0") {
    return fail("contractVersion");
  }
  if (typeof value.pluginId !== "string" || !UUID_PATTERN.test(value.pluginId)) {
    return fail("pluginId");
  }
  if (
    typeof value.pluginReleaseId !== "string"
    || !UUID_PATTERN.test(value.pluginReleaseId)
  ) {
    return fail("pluginReleaseId");
  }
  if (
    typeof value.pluginCode !== "string"
    || !CATEGORY_CODE_PATTERN.test(value.pluginCode)
  ) {
    return fail("pluginCode");
  }
  if (
    typeof value.version !== "number"
    || !Number.isInteger(value.version)
    || value.version < 1
  ) {
    return fail("version");
  }
  return Object.freeze({
    contractVersion: "1.0.0",
    pluginId: value.pluginId,
    pluginReleaseId: value.pluginReleaseId,
    pluginCode: value.pluginCode,
    version: value.version,
  });
}
