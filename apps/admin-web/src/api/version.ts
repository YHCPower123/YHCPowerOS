import {
  parseVersionInfo,
  type VersionInfo,
} from "@yhcpower/domain/version";

export type ApiReadiness = "ready" | "not_ready";

type Fetcher = typeof fetch;

export type DesktopReleaseStatus = {
  environment: "staging" | "production";
  currentVersion: string;
  releases: { version: string; applicationSha256: string; resourceManifestSha256: string }[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function fetchDesktopReleaseStatus(fetcher: Fetcher = fetch): Promise<DesktopReleaseStatus> {
  const response = await fetcher("/desktop-release-status.json", {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Desktop release status unavailable");
  const payload: unknown = await response.json();
  if (!isRecord(payload) || (payload.environment !== "staging" && payload.environment !== "production")
    || typeof payload.currentVersion !== "string" || !Array.isArray(payload.releases)) {
    throw new Error("Desktop release status invalid");
  }
  const digest = /^[0-9a-f]{64}$/;
  const validVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  const releases = payload.releases.slice(0, 3).map((release: unknown) => {
    if (!isRecord(release) || typeof release.version !== "string" || !validVersion.test(release.version)
      || typeof release.applicationSha256 !== "string" || !digest.test(release.applicationSha256)
      || typeof release.resourceManifestSha256 !== "string" || !digest.test(release.resourceManifestSha256)) {
      throw new Error("Desktop release status invalid");
    }
    return { version: release.version, applicationSha256: release.applicationSha256,
      resourceManifestSha256: release.resourceManifestSha256 };
  });
  if (releases[0]?.version !== payload.currentVersion || new Set(releases.map(item => item.version)).size !== releases.length) {
    throw new Error("Desktop release history invalid");
  }
  return { environment: payload.environment, currentVersion: payload.currentVersion, releases };
}

export async function fetchVersionInfo(fetcher: Fetcher = fetch): Promise<VersionInfo> {
  const response = await fetcher("/version", {
    headers: { accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error("Version request failed");
  }

  return parseVersionInfo(await response.json());
}

export async function fetchApiReadiness(fetcher: Fetcher = fetch): Promise<ApiReadiness> {
  try {
    const response = await fetcher("/health/ready", {
      headers: { accept: "application/json" },
    });
    const payload: unknown = await response.json();

    if (!isRecord(payload)) {
      return "not_ready";
    }

    if (
      response.status === 200
      && payload.status === "ready"
      && payload.database === "ready"
    ) {
      return "ready";
    }

    if (
      response.status === 503
      && payload.status === "not_ready"
      && payload.database === "unavailable"
    ) {
      return "not_ready";
    }

    return "not_ready";
  } catch {
    return "not_ready";
  }
}
