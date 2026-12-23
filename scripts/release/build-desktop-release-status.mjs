import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [environment, output, ...manifestPaths] = process.argv.slice(2);
if (!["staging", "production"].includes(environment) || !output || manifestPaths.length === 0) {
  throw new Error("Usage: build-desktop-release-status.mjs <environment> <output> <active-manifest> [older-manifests, newest first]");
}

const digest = /^[0-9a-f]{64}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const uniqueVersions = new Set();
const releases = [];

for (const path of manifestPaths) {
  if (resolve(path) === resolve(output)) throw new Error("Output would overwrite an updater manifest");
  const manifest = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  const { version, resourceManifestSha256, application } = manifest;
  if (manifest.environment !== environment || typeof version !== "string" || !versionPattern.test(version)
    || typeof resourceManifestSha256 !== "string" || !digest.test(resourceManifestSha256)
    || typeof application?.sha256 !== "string" || !digest.test(application.sha256)
    || typeof application.signature !== "string" || !application.signature.trim()) {
    throw new Error(`Invalid signed ${environment} updater manifest: ${path}`);
  }
  if (uniqueVersions.has(version)) throw new Error(`Duplicate version: ${version}`);
  uniqueVersions.add(version);
  releases.push({ version, applicationSha256: application.sha256, resourceManifestSha256 });
}

const status = { environment, currentVersion: releases[0].version, releases: releases.slice(0, 3) };
const pending = `${output}.${randomUUID()}.tmp`;
try {
  writeFileSync(pending, `${JSON.stringify(status, null, 2)}\n`, { flag: "wx" });
  renameSync(pending, output);
} finally {
  rmSync(pending, { force: true });
}

