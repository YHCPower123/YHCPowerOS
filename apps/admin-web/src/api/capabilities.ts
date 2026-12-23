import { catalogFetch, acceptanceTransport } from '../lib/acceptanceSession';
export type Capability = Readonly<{
  capabilityId: "GEO" | "TOU" | "PROXY_TARIFF";
  capabilityType: string;
  name: string;
  description?: string;
  version: string;
  status: "AVAILABLE" | "UNAVAILABLE";
  provider: string;
  contractVersion: string;
  inputContract: string;
  outputContract: string;
  dataRequirement: string;
  runtimeTargets: readonly string[];
  plannedRuntimeTargets: readonly string[];
  compatibleDataContractVersions: readonly string[];
}>;

export type DataContentStatus = Readonly<{
  formalRevision: number;
  readyRevision: number | null;
  packageId: string | null;
  status: "READY" | "PENDING" | "FAILED";
  error: string | null;
  chunks: readonly Readonly<{ catalogType: string; recordCount: number; sha256: string }>[];
  coverage: Readonly<{ tariffBillingPeriodMin: string | null; tariffBillingPeriodMax: string | null }> | null;
}>;

export type CapabilitiesResponse = Readonly<{
  contractVersion: string;
  capabilities: readonly Capability[];
  dataContent: DataContentStatus;
}>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type CapabilityCountry = "CN" | "VN";

export async function fetchDataCapabilities(countryCode: CapabilityCountry, fetcher: typeof fetch = catalogFetch): Promise<CapabilitiesResponse> {
  const scope = new URLSearchParams({ countryCode, scopeType: "GLOBAL" });
  const response = await acceptanceTransport(fetcher)(`/api/v1/admin/data-capabilities?${scope}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("CAPABILITIES_UNAVAILABLE");
  const body: unknown = await response.json();
  if (!record(body) || body.contractVersion !== "1.0.0" || !Array.isArray(body.capabilities)
      || body.capabilities.length !== 3 || !record(body.dataContent)) {
    throw new Error("INVALID_CAPABILITIES_RESPONSE");
  }
  const status = body.dataContent;
  if (!Number.isSafeInteger(status.formalRevision) || (status.formalRevision as number) < 1
      || !(status.readyRevision === null || Number.isSafeInteger(status.readyRevision))
      || !(status.packageId === null || typeof status.packageId === "string")
      || !["READY", "PENDING", "FAILED"].includes(String(status.status))
      || !Array.isArray(status.chunks)
      || !(status.coverage === null || (record(status.coverage)
        && (status.coverage.tariffBillingPeriodMin === null || typeof status.coverage.tariffBillingPeriodMin === "string")
        && (status.coverage.tariffBillingPeriodMax === null || typeof status.coverage.tariffBillingPeriodMax === "string")))) {
    throw new Error("INVALID_CAPABILITIES_RESPONSE");
  }
  const ids = body.capabilities.map((item) => record(item) ? item.capabilityId : undefined);
  if (ids.join(",") !== "GEO,TOU,PROXY_TARIFF"
      || body.capabilities.some((item) => !record(item) || typeof item.name !== "string"
        || typeof item.version !== "string" || typeof item.inputContract !== "string"
        || typeof item.outputContract !== "string" || typeof item.dataRequirement !== "string"
        || !Array.isArray(item.runtimeTargets) || !Array.isArray(item.plannedRuntimeTargets))) throw new Error("INVALID_CAPABILITIES_RESPONSE");
  return body as CapabilitiesResponse;
}
