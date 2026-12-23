import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

function fail(reason) {
  console.error(`verify-manifest failed: ${reason}`);
  process.exit(1);
}

function manifestPathFrom(argv) {
  if (argv.length === 0) {
    return resolve(
      repositoryRoot,
      process.env.YHCPOWER_MANIFEST_PATH ??
        "artifacts/release/build-manifest.json",
    );
  }
  if (argv.length !== 2 || argv[0] !== "--manifest" || argv[1].startsWith("--")) {
    fail("arguments do not match the release contract");
  }
  return resolve(repositoryRoot, argv[1]);
}

const semverPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const utcPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;

function isUtcTimestamp(value) {
  const match = typeof value === "string" ? utcPattern.exec(value) : null;
  if (!match || Number.isNaN(Date.parse(value))) return false;
  const parsed = new Date(value);
  return (
    parsed.getUTCFullYear() === Number(match[1]) &&
    parsed.getUTCMonth() + 1 === Number(match[2]) &&
    parsed.getUTCDate() === Number(match[3]) &&
    parsed.getUTCHours() === Number(match[4]) &&
    parsed.getUTCMinutes() === Number(match[5]) &&
    parsed.getUTCSeconds() === Number(match[6])
  );
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPathFrom(process.argv.slice(2)), "utf8"));
} catch {
  fail("manifest is unavailable or is not valid JSON");
}

const expectedFields = [
  "applicationVersion",
  "artifactSha256",
  "buildId",
  "builtAt",
  "contractVersion",
  "gitCommit",
  "schemaVersion",
];
if (
  manifest === null ||
  typeof manifest !== "object" ||
  Array.isArray(manifest) ||
  JSON.stringify(Object.keys(manifest).sort()) !== JSON.stringify(expectedFields)
) {
  fail("manifest fields do not match the BuildManifest contract");
}
if (manifest.contractVersion !== "1.0.0") fail("contract version is invalid");
if (!semverPattern.test(manifest.applicationVersion)) fail("application version is invalid");
if (!/^[0-9a-f]{40}$/.test(manifest.gitCommit)) fail("Git commit is invalid");
if (typeof manifest.buildId !== "string" || !/\S/.test(manifest.buildId)) {
  fail("build identity is invalid");
}
if (!/^[0-9a-f]{64}$/.test(manifest.artifactSha256)) fail("artifact hash is invalid");
if (!isUtcTimestamp(manifest.builtAt)) fail("build time is invalid");
if (manifest.schemaVersion !== "0001") fail("schema version is invalid");

console.log("Build manifest verified.");
