export type VersionEnvironment = "dev" | "staging" | "production";

export type VersionInfo = Readonly<{
  contractVersion: "1.0.0";
  applicationVersion: string;
  environment: VersionEnvironment;
  gitCommit: string;
  buildId: string;
  artifactSha256: string;
  builtAt: string;
  schemaVersion: "0001";
}>;

const VERSION_FIELDS = [
  "contractVersion",
  "applicationVersion",
  "environment",
  "gitCommit",
  "buildId",
  "artifactSha256",
  "builtAt",
  "schemaVersion",
] as const;

const VERSION_FIELD_SET = new Set<string>(VERSION_FIELDS);
const SEMVER_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const LOWER_HEX_40_PATTERN = /^[0-9a-f]{40}$/;
const LOWER_HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const RFC3339_UTC_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

export class VersionValidationError extends Error {
  constructor(field: string) {
    super(`Invalid version response: ${field}`);
    this.name = "VersionValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw new VersionValidationError(field);
  }
  return value;
}

export function parseVersionInfo(input: unknown): VersionInfo {
  if (!isRecord(input)) {
    throw new VersionValidationError("root");
  }

  const keys = Object.keys(input);
  if (keys.length !== VERSION_FIELDS.length || keys.some((key) => !VERSION_FIELD_SET.has(key))) {
    throw new VersionValidationError("fields");
  }

  const contractVersion = requireString(input, "contractVersion");
  const applicationVersion = requireString(input, "applicationVersion");
  const environment = requireString(input, "environment");
  const gitCommit = requireString(input, "gitCommit");
  const buildId = requireString(input, "buildId");
  const artifactSha256 = requireString(input, "artifactSha256");
  const builtAt = requireString(input, "builtAt");
  const schemaVersion = requireString(input, "schemaVersion");

  if (contractVersion !== "1.0.0") {
    throw new VersionValidationError("contractVersion");
  }
  if (!SEMVER_PATTERN.test(applicationVersion)) {
    throw new VersionValidationError("applicationVersion");
  }
  if (environment !== "dev" && environment !== "staging" && environment !== "production") {
    throw new VersionValidationError("environment");
  }
  if (!LOWER_HEX_40_PATTERN.test(gitCommit)) {
    throw new VersionValidationError("gitCommit");
  }
  if (buildId.trim().length === 0) {
    throw new VersionValidationError("buildId");
  }
  if (!LOWER_HEX_64_PATTERN.test(artifactSha256)) {
    throw new VersionValidationError("artifactSha256");
  }
  const timestampParts = RFC3339_UTC_PATTERN.exec(builtAt);
  const parsedTimestamp = new Date(builtAt);
  if (
    timestampParts === null
    || Number.isNaN(parsedTimestamp.getTime())
    || parsedTimestamp.getUTCFullYear() !== Number(timestampParts[1])
    || parsedTimestamp.getUTCMonth() + 1 !== Number(timestampParts[2])
    || parsedTimestamp.getUTCDate() !== Number(timestampParts[3])
    || parsedTimestamp.getUTCHours() !== Number(timestampParts[4])
    || parsedTimestamp.getUTCMinutes() !== Number(timestampParts[5])
    || parsedTimestamp.getUTCSeconds() !== Number(timestampParts[6])
  ) {
    throw new VersionValidationError("builtAt");
  }
  if (schemaVersion !== "0001") {
    throw new VersionValidationError("schemaVersion");
  }

  return Object.freeze({
    contractVersion,
    applicationVersion,
    environment,
    gitCommit,
    buildId,
    artifactSha256,
    builtAt,
    schemaVersion,
  });
}

/** How people see the version: 0.2.2 is shown as 0.2.02. The programs themselves need plain numbers. */
export function shownVersion(version: string | null | undefined): string {
  return (version ?? "").replace(/^(\d+\.\d+\.)(\d)$/, "$10$2");
}
