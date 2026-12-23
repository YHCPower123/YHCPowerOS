import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const devCompose = resolve(repositoryRoot, "deploy/compose/dev/compose.yml");
const stagingCompose = resolve(repositoryRoot, "deploy/compose/staging/compose.yml");
const buildManifestScript = resolve(
  repositoryRoot,
  "scripts/release/build-manifest.mjs",
);
const verifyManifestScript = resolve(
  repositoryRoot,
  "scripts/release/verify-manifest.mjs",
);
const verifySeparationScript = resolve(
  repositoryRoot,
  "scripts/release/verify-environment-separation.mjs",
);

const scratchRoot = resolve(repositoryRoot, "artifacts/test-temp");
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, "environment-separation-"));
const devSecret = join(scratch, "dev-postgres-password.txt");
const stagingSecret = join(scratch, "staging-postgres-password.txt");
const devRuntimeSecret = join(scratch, "dev-postgres-runtime-password.txt");
const stagingRuntimeSecret = join(
  scratch,
  "staging-postgres-runtime-password.txt",
);
const mountedManifest = join(scratch, "mounted-build-manifest.json");

writeFileSync(devSecret, "dev-test-only\n", { encoding: "utf8", mode: 0o600 });
writeFileSync(stagingSecret, "staging-test-only\n", {
  encoding: "utf8",
  mode: 0o600,
});
writeFileSync(devRuntimeSecret, "dev-runtime-test-only\n", {
  encoding: "utf8",
  mode: 0o600,
});
writeFileSync(stagingRuntimeSecret, "staging-runtime-test-only\n", {
  encoding: "utf8",
  mode: 0o600,
});
writeFileSync(mountedManifest, "{}\n", "utf8");

after(() => rmSync(scratch, { force: true, recursive: true }));

const composeEnvironment = {
  YHCPOWER_API_IMAGE: "yhcpower/platform-api:st005-test-candidate",
  YHCPOWER_ADMIN_IMAGE: "yhcpower/admin-web:st005-test-candidate",
  YHCPOWER_MANIFEST_PATH: mountedManifest,
  DEV_POSTGRES_PASSWORD_FILE: devSecret,
  DEV_POSTGRES_RUNTIME_PASSWORD_FILE: devRuntimeSecret,
  STAGING_POSTGRES_PASSWORD_FILE: stagingSecret,
  STAGING_POSTGRES_RUNTIME_PASSWORD_FILE: stagingRuntimeSecret,
};

function run(command, args, environment = {}) {
  return spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: { ...process.env, ...environment },
    shell: false,
  });
}

function diagnostic(result) {
  return [result.stdout, result.stderr].filter(Boolean).join("\n");
}

function loadCompose(path) {
  assert.ok(existsSync(path), `missing Compose definition: ${path}`);
  const result = run(
    "docker",
    ["compose", "-f", path, "config", "--format", "json"],
    composeEnvironment,
  );
  assert.equal(result.status, 0, diagnostic(result));
  return JSON.parse(result.stdout);
}

function serviceEnvironment(service) {
  if (!Array.isArray(service.environment)) {
    return service.environment ?? {};
  }
  return Object.fromEntries(
    service.environment.map((entry) => {
      const separator = entry.indexOf("=");
      return [entry.slice(0, separator), entry.slice(separator + 1)];
    }),
  );
}

function publishedPort(service, target) {
  const match = (service.ports ?? []).find(
    (port) => Number(port.target) === Number(target),
  );
  assert.ok(match, `missing published port for container port ${target}`);
  return Number(match.published);
}

function manifestMount(service) {
  return (service.volumes ?? []).find(
    (volume) => volume.target === "/run/yhcpower/version-manifest.json",
  );
}

function writeJson(name, value) {
  const path = join(scratch, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return path;
}

function runNode(script, args = []) {
  return run(process.execPath, [script, ...args], composeEnvironment);
}

function runSeparation(devPath = devCompose, stagingPath = stagingCompose) {
  return runNode(verifySeparationScript, [
    "--dev",
    devPath,
    "--staging",
    stagingPath,
  ]);
}

test("dev and staging resolve to the exact isolated project, ports, database, network, volume, secret, and environment", () => {
  const dev = loadCompose(devCompose);
  const staging = loadCompose(stagingCompose);

  assert.equal(dev.name, "yhcpower-rebuild-dev");
  assert.equal(staging.name, "yhcpower-rebuild-staging");
  assert.equal(publishedPort(dev.services["platform-api"], 8000), 18201);
  assert.equal(publishedPort(staging.services["platform-api"], 8000), 18301);
  assert.equal(publishedPort(dev.services["admin-web"], 8080), 18202);
  assert.equal(publishedPort(staging.services["admin-web"], 8080), 18302);
  assert.equal(
    serviceEnvironment(dev.services.postgres).POSTGRES_DB,
    "yhcpower_rebuild_dev",
  );
  assert.equal(
    serviceEnvironment(staging.services.postgres).POSTGRES_DB,
    "yhcpower_rebuild_staging",
  );
  assert.equal(dev.networks.application.name, "yhcpower-rebuild-dev-net");
  assert.equal(
    staging.networks.application.name,
    "yhcpower-rebuild-staging-net",
  );
  assert.equal(dev.volumes.postgres_data.name, "yhcpower-rebuild-dev-pg");
  assert.equal(
    staging.volumes.postgres_data.name,
    "yhcpower-rebuild-staging-pg",
  );
  assert.notEqual(
    dev.secrets.postgres_password.file,
    staging.secrets.postgres_password.file,
  );
  assert.equal(dev.secrets.postgres_runtime_password.file, devRuntimeSecret);
  assert.equal(
    staging.secrets.postgres_runtime_password.file,
    stagingRuntimeSecret,
  );
  assert.equal(
    new Set([
      dev.secrets.postgres_password.file,
      dev.secrets.postgres_runtime_password.file,
      staging.secrets.postgres_password.file,
      staging.secrets.postgres_runtime_password.file,
    ]).size,
    4,
    "owner and runtime credentials must use four distinct files",
  );
  assert.equal(
    serviceEnvironment(dev.services["platform-api"]).YHCPOWER_ENVIRONMENT,
    "dev",
  );
  assert.equal(
    serviceEnvironment(staging.services["platform-api"]).YHCPOWER_ENVIRONMENT,
    "staging",
  );
});

test("runtime role bootstrap and owner migration fail closed before the API starts", () => {
  for (const compose of [loadCompose(devCompose), loadCompose(stagingCompose)]) {
    const bootstrap = compose.services["catalog-runtime-role-bootstrap"];
    const migrate = compose.services["catalog-owner-migrate"];
    const api = compose.services["platform-api"];

    assert.ok(bootstrap);
    assert.ok(migrate);
    assert.deepEqual(
      bootstrap.secrets.map(({ source }) => source),
      ["postgres_password", "postgres_runtime_password"],
    );
    assert.deepEqual(
      migrate.secrets.map(({ source }) => source),
      ["postgres_password"],
    );
    assert.deepEqual(
      api.secrets.map(({ source }) => source),
      ["postgres_runtime_password"],
    );
    assert.equal(
      bootstrap.depends_on.postgres.condition,
      "service_healthy",
    );
    assert.equal(
      migrate.depends_on["catalog-runtime-role-bootstrap"].condition,
      "service_completed_successfully",
    );
    assert.equal(
      api.depends_on["catalog-owner-migrate"].condition,
      "service_completed_successfully",
    );
    assert.equal(api.depends_on.postgres, undefined);
    assert.match(JSON.stringify(api.command), /yhcpower_runtime/);
    assert.doesNotMatch(JSON.stringify(api.command), /yhcpower_app:/);
  }
});

test("resolved Compose output never contains database secret values", () => {
  const sentinels = [
    "dev-test-only",
    "staging-test-only",
    "dev-runtime-test-only",
    "staging-runtime-test-only",
  ];
  for (const composePath of [devCompose, stagingCompose]) {
    const result = run(
      "docker",
      ["compose", "-f", composePath, "config", "--format", "json"],
      composeEnvironment,
    );
    assert.equal(result.status, 0, diagnostic(result));
    for (const sentinel of sentinels) {
      assert.doesNotMatch(diagnostic(result), new RegExp(sentinel));
    }
  }
});

test("both environments reuse the same API image, Admin image, and read-only manifest", () => {
  const dev = loadCompose(devCompose);
  const staging = loadCompose(stagingCompose);

  assert.equal(dev.services["platform-api"].image, staging.services["platform-api"].image);
  assert.equal(dev.services["admin-web"].image, staging.services["admin-web"].image);

  const devManifest = manifestMount(dev.services["platform-api"]);
  const stagingManifest = manifestMount(staging.services["platform-api"]);
  assert.ok(devManifest, "dev API must mount the build manifest");
  assert.ok(stagingManifest, "staging API must mount the build manifest");
  assert.equal(devManifest.type, "bind");
  assert.equal(stagingManifest.type, "bind");
  assert.equal(devManifest.source, stagingManifest.source);
  assert.equal(devManifest.read_only, true);
  assert.equal(stagingManifest.read_only, true);
});

test("database URLs strip only terminal CR/LF before percent-encoding file secrets", () => {
  const passwordWithSignificantWhitespace = Buffer.from(
    " leading space\r\ninterior\ntrailing space and tab \t\r\n\n",
    "utf8",
  );
  const expectedPassword = Buffer.from(
    " leading space\r\ninterior\ntrailing space and tab \t",
    "utf8",
  );

  for (const compose of [loadCompose(devCompose), loadCompose(stagingCompose)]) {
    const commandParts = compose.services["platform-api"].command ?? [];
    const command = JSON.stringify(commandParts);
    assert.doesNotMatch(
      command,
      /postgresql:\/\/yhcpower_runtime:\${1,2}\(cat \/run\/secrets\/postgres_runtime_password\)/,
      "raw secret characters must never be concatenated into a database URI",
    );
    const script = commandParts.at(-1);
    const encoder = script?.match(
      /python -c '([^']+)' < \/run\/secrets\/postgres_runtime_password/,
    )?.[1];
    assert.ok(encoder, "password encoder must read the secret through stdin");

    const encoded = spawnSync("python", ["-c", encoder], {
      cwd: repositoryRoot,
      encoding: "utf8",
      input: passwordWithSignificantWhitespace,
      shell: false,
    });
    assert.equal(encoded.status, 0, diagnostic(encoded));
    assert.deepEqual(
      Buffer.from(decodeURIComponent(encoded.stdout.trimEnd()), "utf8"),
      expectedPassword,
      "only consecutive terminal CR/LF bytes may be removed",
    );
  }
});

test("staging uses immutable images without source mounts, reload, or M1-excluded services", () => {
  const staging = loadCompose(stagingCompose);
  const api = staging.services["platform-api"];
  const allowedManifest = manifestMount(api);
  const bindMounts = Object.values(staging.services).flatMap((service) =>
    (service.volumes ?? []).filter((volume) => volume.type === "bind"),
  );

  assert.deepEqual(bindMounts, [allowedManifest]);
  assert.doesNotMatch(JSON.stringify(api.command ?? []), /--reload|watchfiles/i);
  assert.equal("develop" in api, false);
  for (const forbidden of ["redis", "worker", "queue", "object-storage", "minio"]) {
    assert.equal(forbidden in staging.services, false);
  }
});

test("build-manifest hashes one candidate descriptor and emits the environment-free BuildManifest contract", () => {
  assert.ok(existsSync(buildManifestScript), `missing script: ${buildManifestScript}`);
  const descriptor = writeJson("candidate-artifacts.json", {
    images: [
      { image: "yhcpower/platform-api:candidate", id: "sha256:api" },
      { image: "yhcpower/admin-web:candidate", id: "sha256:admin" },
    ],
  });
  const output = join(scratch, "build-manifest.json");
  const result = runNode(buildManifestScript, [
    "--artifact",
    descriptor,
    "--output",
    output,
    "--application-version",
    "0.1.0",
    "--git-commit",
    "021076733d6dbe724311951f4a98c5b6a55a5717",
    "--build-id",
    "st005-test-candidate",
    "--built-at",
    "2026-09-21T11:20:04Z",
  ]);

  assert.equal(result.status, 0, diagnostic(result));
  const manifest = JSON.parse(readFileSync(output, "utf8"));
  assert.deepEqual(manifest, {
    contractVersion: "1.0.0",
    applicationVersion: "0.1.0",
    gitCommit: "021076733d6dbe724311951f4a98c5b6a55a5717",
    buildId: "st005-test-candidate",
    artifactSha256: createHash("sha256")
      .update(readFileSync(descriptor))
      .digest("hex"),
    builtAt: "2026-09-21T11:20:04Z",
    schemaVersion: "0001",
  });
  assert.equal("environment" in manifest, false);
});

test("verify-manifest accepts exactly one complete manifest and fails closed for malformed identity", () => {
  assert.ok(existsSync(verifyManifestScript), `missing script: ${verifyManifestScript}`);
  const valid = {
    contractVersion: "1.0.0",
    applicationVersion: "0.1.0",
    gitCommit: "021076733d6dbe724311951f4a98c5b6a55a5717",
    buildId: "st005-test-candidate",
    artifactSha256:
      "34f4afef47b9f5f5008936390948c36e32d79bd6fea39a80dceecf2991b594d2",
    builtAt: "2026-09-21T11:20:04Z",
    schemaVersion: "0001",
  };
  const validPath = writeJson("valid-manifest.json", valid);
  assert.equal(
    runNode(verifyManifestScript, ["--manifest", validPath]).status,
    0,
  );
  assert.equal(
    run(process.execPath, [verifyManifestScript], {
      ...composeEnvironment,
      YHCPOWER_MANIFEST_PATH: validPath,
    }).status,
    0,
    "the no-argument verification command must honor the configured evidence manifest",
  );

  const invalidCases = [
    ["missing field", { ...valid, artifactSha256: undefined }],
    ["extra field", { ...valid, debug: true }],
    ["deployment environment", { ...valid, environment: "dev" }],
    ["invalid commit", { ...valid, gitCommit: "0210767" }],
    ["invalid hash", { ...valid, artifactSha256: "not-a-hash" }],
    ["invalid timestamp", { ...valid, builtAt: "2026-09-21T19:20:04+08:00" }],
    ["invalid build id", { ...valid, buildId: "   " }],
  ];
  for (const [name, candidate] of invalidCases) {
    const normalized = JSON.parse(JSON.stringify(candidate));
    const result = runNode(verifyManifestScript, [
      "--manifest",
      writeJson(`invalid-${name.replaceAll(" ", "-")}.json`, normalized),
    ]);
    assert.notEqual(result.status, 0, `${name} must fail closed`);
  }

  const malformed = join(scratch, "malformed.json");
  writeFileSync(malformed, "{not-json\n", "utf8");
  assert.notEqual(
    runNode(verifyManifestScript, ["--manifest", malformed]).status,
    0,
  );
  assert.notEqual(
    runNode(verifyManifestScript, [
      "--manifest",
      join(scratch, "missing.json"),
    ]).status,
    0,
  );

  const sensitive = writeJson("sensitive-invalid.json", {
    ...valid,
    databaseUrl: "postgresql://app:top-secret-sentinel@db.internal/app",
  });
  const sensitiveResult = runNode(verifyManifestScript, ["--manifest", sensitive]);
  assert.notEqual(sensitiveResult.status, 0);
  assert.doesNotMatch(diagnostic(sensitiveResult), /top-secret-sentinel|postgresql:\/\//);
});

test("environment verifier accepts the real pair and rejects port, candidate, or manifest collisions", () => {
  assert.ok(
    existsSync(verifySeparationScript),
    `missing script: ${verifySeparationScript}`,
  );
  const dev = loadCompose(devCompose);
  const staging = loadCompose(stagingCompose);
  const validResult = runSeparation();
  assert.equal(validResult.status, 0, diagnostic(validResult));

  const duplicateSecret = join(scratch, "duplicate-staging-password.txt");
  writeFileSync(duplicateSecret, readFileSync(devSecret));
  const duplicateSecretResult = run(
    process.execPath,
    [
      verifySeparationScript,
      "--dev",
      devCompose,
      "--staging",
      stagingCompose,
    ],
    {
      ...composeEnvironment,
      STAGING_POSTGRES_PASSWORD_FILE: duplicateSecret,
    },
  );
  assert.notEqual(
    duplicateSecretResult.status,
    0,
    "different secret files with identical credentials must fail closed",
  );

  const newlineEquivalentDevSecret = join(scratch, "newline-equivalent-dev.txt");
  const newlineEquivalentStagingSecret = join(
    scratch,
    "newline-equivalent-staging.txt",
  );
  writeFileSync(newlineEquivalentDevSecret, Buffer.from("shared credential \t\n"));
  writeFileSync(
    newlineEquivalentStagingSecret,
    Buffer.from("shared credential \t\r\n\r\n"),
  );
  const newlineEquivalentResult = run(
    process.execPath,
    [
      verifySeparationScript,
      "--dev",
      devCompose,
      "--staging",
      stagingCompose,
    ],
    {
      ...composeEnvironment,
      DEV_POSTGRES_PASSWORD_FILE: newlineEquivalentDevSecret,
      STAGING_POSTGRES_PASSWORD_FILE: newlineEquivalentStagingSecret,
    },
  );
  assert.notEqual(
    newlineEquivalentResult.status,
    0,
    "credentials differing only by terminal CR/LF must fail closed",
  );

  const significantWhitespaceDevSecret = join(
    scratch,
    "significant-whitespace-dev.txt",
  );
  const significantWhitespaceStagingSecret = join(
    scratch,
    "significant-whitespace-staging.txt",
  );
  writeFileSync(significantWhitespaceDevSecret, Buffer.from(" leading\r\nmiddle\t \n"));
  writeFileSync(significantWhitespaceStagingSecret, Buffer.from("leading\r\nmiddle\t \r\n"));
  const significantWhitespaceResult = run(
    process.execPath,
    [
      verifySeparationScript,
      "--dev",
      devCompose,
      "--staging",
      stagingCompose,
    ],
    {
      ...composeEnvironment,
      DEV_POSTGRES_PASSWORD_FILE: significantWhitespaceDevSecret,
      STAGING_POSTGRES_PASSWORD_FILE: significantWhitespaceStagingSecret,
    },
  );
  assert.equal(
    significantWhitespaceResult.status,
    0,
    diagnostic(significantWhitespaceResult),
  );

  const collidingPort = structuredClone(staging);
  collidingPort.services["platform-api"].ports[0].published = "18201";
  assert.notEqual(
    runSeparation(devCompose, writeJson("colliding-port.json", collidingPort)).status,
    0,
  );

  const differentCandidate = structuredClone(staging);
  differentCandidate.services["platform-api"].image = "yhcpower/platform-api:other";
  assert.notEqual(
    runSeparation(
      devCompose,
      writeJson("different-candidate.json", differentCandidate),
    ).status,
    0,
  );

  const differentManifest = structuredClone(staging);
  manifestMount(differentManifest.services["platform-api"]).source = resolve(
    scratch,
    "other-manifest.json",
  );
  assert.notEqual(
    runSeparation(
      devCompose,
      writeJson("different-manifest.json", differentManifest),
    ).status,
    0,
  );

  const leakedSecretResult = run(
    process.execPath,
    [
      verifySeparationScript,
      "--dev",
      devCompose,
      "--staging",
      writeJson("different-candidate-secret-test.json", differentCandidate),
    ],
    { ...composeEnvironment, PRIVATE_SENTINEL: "top-secret-sentinel" },
  );
  assert.doesNotMatch(
    diagnostic(leakedSecretResult),
    /top-secret-sentinel|dev-test-only|staging-test-only/,
  );
});
