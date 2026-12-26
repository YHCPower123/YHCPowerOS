import assert from "node:assert/strict";
import { test } from "node:test";

import {
  VersionValidationError,
  parseVersionInfo,
  shownVersion,
  type VersionInfo,
} from "./version.ts";

const validVersion: VersionInfo = {
  contractVersion: "1.0.0",
  applicationVersion: "0.1.0",
  environment: "dev",
  gitCommit: "20c70f019601353bcf0cf7df940cfe0a5e732d02",
  buildId: "build-20260921-001",
  artifactSha256: "34f4afef47b9f5f5008936390948c36e32d79bd6fea39a80dceecf2991b594d2",
  builtAt: "2026-09-21T00:00:00Z",
  schemaVersion: "0001",
};

test("accepts the complete version v1 response", () => {
  assert.deepEqual(parseVersionInfo(validVersion), validVersion);
});

test("rejects missing or malformed artifact digests", () => {
  const { artifactSha256: _omitted, ...withoutDigest } = validVersion;
  assert.throws(() => parseVersionInfo(withoutDigest), VersionValidationError);
  assert.throws(
    () => parseVersionInfo({ ...validVersion, artifactSha256: "abc" }),
    VersionValidationError,
  );
});

test("rejects environments outside the deployment contract", () => {
  assert.throws(
    () => parseVersionInfo({ ...validVersion, environment: "test" }),
    VersionValidationError,
  );
});

test("rejects semantic versions with a leading-zero prerelease number", () => {
  assert.throws(
    () => parseVersionInfo({ ...validVersion, applicationVersion: "0.1.0-01" }),
    VersionValidationError,
  );
});

test("rejects timestamps that are not RFC3339 UTC with a Z suffix", () => {
  assert.throws(
    () => parseVersionInfo({ ...validVersion, builtAt: "2026-09-21T08:00:00+08:00" }),
    VersionValidationError,
  );
  assert.throws(
    () => parseVersionInfo({ ...validVersion, builtAt: "not-a-timestamp" }),
    VersionValidationError,
  );
  assert.throws(
    () => parseVersionInfo({ ...validVersion, builtAt: "2026-02-30T00:00:00Z" }),
    VersionValidationError,
  );
});

test("rejects extra fields including secrets", () => {
  assert.throws(
    () => parseVersionInfo({ ...validVersion, databaseUrl: "postgresql://user:secret@db/app" }),
    VersionValidationError,
  );
});

test("the last part is shown with two digits", () => {
  assert.deepEqual(["0.2.2", "0.1.99", "1.0.0", "0.2.10", null].map(shownVersion), ["0.2.02", "0.1.99", "1.0.00", "0.2.10", ""]);
});
