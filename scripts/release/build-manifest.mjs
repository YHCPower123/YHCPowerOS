import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const defaults = {
  output: resolve(repositoryRoot, "artifacts/release/build-manifest.json"),
  applicationVersion: JSON.parse(
    readFileSync(resolve(repositoryRoot, "package.json"), "utf8"),
  ).version,
  gitCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  }).trim(),
  builtAt: new Date().toISOString().replace(".000Z", "Z"),
};

function fail(reason) {
  console.error(`build-manifest failed: ${reason}`);
  process.exit(1);
}

function parseArguments(argv) {
  const names = new Map([
    ["--artifact", "artifact"],
    ["--output", "output"],
    ["--application-version", "applicationVersion"],
    ["--git-commit", "gitCommit"],
    ["--build-id", "buildId"],
    ["--built-at", "builtAt"],
  ]);
  const parsed = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    const name = names.get(flag);
    if (!name || value === undefined || value.startsWith("--") || name in parsed) {
      fail("arguments do not match the release contract");
    }
    parsed[name] = value;
  }
  return parsed;
}

const semverPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const utcPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;

function isUtcTimestamp(value) {
  const match = utcPattern.exec(value);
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

const options = { ...defaults, ...parseArguments(process.argv.slice(2)) };
if (!options.artifact || !options.buildId) {
  fail("artifact and build identity are required");
}
if (!semverPattern.test(options.applicationVersion)) {
  fail("application version is invalid");
}
if (!/^[0-9a-f]{40}$/.test(options.gitCommit)) {
  fail("Git commit is invalid");
}
if (typeof options.buildId !== "string" || !/\S/.test(options.buildId)) {
  fail("build identity is invalid");
}
if (!isUtcTimestamp(options.builtAt)) {
  fail("build time is invalid");
}

const artifactPath = resolve(repositoryRoot, options.artifact);
const outputPath = resolve(repositoryRoot, options.output);
if (artifactPath === outputPath) {
  fail("artifact and output must be different files");
}

let artifact;
try {
  if (!statSync(artifactPath).isFile()) fail("candidate artifact is unavailable");
  artifact = readFileSync(artifactPath);
} catch {
  fail("candidate artifact is unavailable");
}

const manifest = {
  contractVersion: "1.0.0",
  applicationVersion: options.applicationVersion,
  gitCommit: options.gitCommit,
  buildId: options.buildId,
  artifactSha256: createHash("sha256").update(artifact).digest("hex"),
  builtAt: options.builtAt,
  schemaVersion: "0001",
};

try {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
} catch {
  fail("manifest could not be written");
}

console.log("Build manifest written and validated.");
