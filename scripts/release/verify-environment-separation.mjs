import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

function fail(reason) {
  console.error(`verify-environment-separation failed: ${reason}`);
  process.exit(1);
}

function parseArguments(argv) {
  const paths = {
    dev: resolve(repositoryRoot, "deploy/compose/dev/compose.yml"),
    staging: resolve(repositoryRoot, "deploy/compose/staging/compose.yml"),
  };
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (
      !["--dev", "--staging"].includes(flag) ||
      value === undefined ||
      value.startsWith("--")
    ) {
      fail("arguments do not match the environment contract");
    }
    const name = flag.slice(2);
    if (paths[`${name}Provided`]) fail("environment path was provided more than once");
    paths[name] = resolve(repositoryRoot, value);
    paths[`${name}Provided`] = true;
  }
  return paths;
}

function loadCompose(path) {
  const result = spawnSync(
    "docker",
    ["compose", "-f", path, "config", "--format", "json"],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      env: process.env,
      shell: false,
    },
  );
  if (result.status !== 0) fail("Compose configuration could not be resolved");
  try {
    return JSON.parse(result.stdout);
  } catch {
    fail("Compose configuration did not produce valid JSON");
  }
}

function serviceEnvironment(service) {
  if (!Array.isArray(service.environment)) return service.environment ?? {};
  return Object.fromEntries(
    service.environment.map((entry) => {
      const separator = entry.indexOf("=");
      return [entry.slice(0, separator), entry.slice(separator + 1)];
    }),
  );
}

function normalizeSecretCredential(secret) {
  let end = secret.length;
  while (end > 0 && (secret[end - 1] === 0x0a || secret[end - 1] === 0x0d)) {
    end -= 1;
  }
  return secret.subarray(0, end);
}

function publishedPort(service, target) {
  const match = (service?.ports ?? []).find(
    (port) => Number(port.target) === Number(target),
  );
  return match ? Number(match.published) : null;
}

function manifestMount(compose) {
  return (compose.services?.["platform-api"]?.volumes ?? []).find(
    (volume) => volume.target === "/run/yhcpower/version-manifest.json",
  );
}

function requireContract(condition, reason) {
  if (!condition) fail(reason);
}

const paths = parseArguments(process.argv.slice(2));
const dev = loadCompose(paths.dev);
const staging = loadCompose(paths.staging);

requireContract(dev.name === "yhcpower-rebuild-dev", "dev project identity is invalid");
requireContract(
  staging.name === "yhcpower-rebuild-staging",
  "staging project identity is invalid",
);
requireContract(
  publishedPort(dev.services?.["platform-api"], 8000) === 18201 &&
    publishedPort(staging.services?.["platform-api"], 8000) === 18301,
  "API ports are missing or not isolated",
);
requireContract(
  publishedPort(dev.services?.["admin-web"], 8080) === 18202 &&
    publishedPort(staging.services?.["admin-web"], 8080) === 18302,
  "Admin ports are missing or not isolated",
);
requireContract(
  serviceEnvironment(dev.services?.postgres ?? {}).POSTGRES_DB ===
    "yhcpower_rebuild_dev" &&
    serviceEnvironment(staging.services?.postgres ?? {}).POSTGRES_DB ===
      "yhcpower_rebuild_staging",
  "PostgreSQL databases are missing or not isolated",
);
requireContract(
  dev.networks?.application?.name === "yhcpower-rebuild-dev-net" &&
    staging.networks?.application?.name === "yhcpower-rebuild-staging-net",
  "Docker networks are missing or not isolated",
);
requireContract(
  dev.volumes?.postgres_data?.name === "yhcpower-rebuild-dev-pg" &&
    staging.volumes?.postgres_data?.name === "yhcpower-rebuild-staging-pg",
  "PostgreSQL volumes are missing or not isolated",
);
requireContract(
  typeof dev.secrets?.postgres_password?.file === "string" &&
    typeof staging.secrets?.postgres_password?.file === "string" &&
    dev.secrets.postgres_password.file !== staging.secrets.postgres_password.file,
  "secret files are missing or not isolated",
);
let devSecret;
let stagingSecret;
try {
  devSecret = readFileSync(dev.secrets.postgres_password.file);
  stagingSecret = readFileSync(staging.secrets.postgres_password.file);
} catch {
  fail("secret files are unavailable");
}
requireContract(
  normalizeSecretCredential(devSecret).length > 0 &&
    normalizeSecretCredential(stagingSecret).length > 0 &&
    !normalizeSecretCredential(devSecret).equals(
      normalizeSecretCredential(stagingSecret),
    ),
  "secret credentials are empty or not isolated",
);
requireContract(
  serviceEnvironment(dev.services?.["platform-api"] ?? {}).YHCPOWER_ENVIRONMENT ===
    "dev" &&
    serviceEnvironment(staging.services?.["platform-api"] ?? {})
      .YHCPOWER_ENVIRONMENT === "staging",
  "deployment environments are invalid",
);
requireContract(
  dev.services?.["platform-api"]?.image &&
    dev.services["platform-api"].image === staging.services?.["platform-api"]?.image,
  "API environments do not use the same candidate image",
);
requireContract(
  dev.services?.["admin-web"]?.image &&
    dev.services["admin-web"].image === staging.services?.["admin-web"]?.image,
  "Admin environments do not use the same candidate image",
);

const devManifest = manifestMount(dev);
const stagingManifest = manifestMount(staging);
requireContract(
  devManifest?.type === "bind" &&
    stagingManifest?.type === "bind" &&
    devManifest.source === stagingManifest.source &&
    devManifest.read_only === true &&
    stagingManifest.read_only === true &&
    existsSync(devManifest.source),
  "environments do not use the same readable, read-only manifest",
);

const stagingBindMounts = Object.values(staging.services ?? {}).flatMap((service) =>
  (service.volumes ?? []).filter((volume) => volume.type === "bind"),
);
requireContract(
  stagingBindMounts.length === 1 && stagingBindMounts[0].target === devManifest.target,
  "staging contains a source bind mount",
);
requireContract(
  !/--reload|watchfiles/i.test(
    JSON.stringify(staging.services?.["platform-api"]?.command ?? []),
  ) && !("develop" in (staging.services?.["platform-api"] ?? {})),
  "staging contains hot reload configuration",
);
for (const excluded of ["redis", "worker", "queue", "object-storage", "minio"]) {
  requireContract(!(excluded in (staging.services ?? {})), "staging contains an M1-excluded service");
}

console.log("Environment separation verified.");
