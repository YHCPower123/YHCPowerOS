import { describe, expect, it, vi } from "vitest";

import { fetchDataCapabilities } from "./capabilities";

const valid = {
  contractVersion: "1.0.0",
  capabilities: ["GEO", "TOU", "PROXY_TARIFF"].map((capabilityId) => ({
    capabilityId, version: "1.0.0", status: "AVAILABLE", contractVersion: "1.0.0",
    name: capabilityId, inputContract: "INPUT", outputContract: "OUTPUT",
    runtimeTargets: ["PLATFORM_API"], plannedRuntimeTargets: ["DESKTOP_LOCAL", "MINI_APP_CACHE"], dataRequirement: "geo-grid",
    compatibleDataContractVersions: ["1.0.0"],
  })),
  dataContent: { formalRevision: 7, readyRevision: 6, packageId: "a".repeat(64), status: "PENDING", chunks: [], coverage: null, error: null },
};

describe("data capability response", () => {
  it("keeps capability identity separate from data package identity", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(valid), { status: 200 }));
    const response = await fetchDataCapabilities("CN", fetcher);
    expect(response.capabilities.map((item) => item.capabilityId)).toEqual(["GEO", "TOU", "PROXY_TARIFF"]);
    expect(response.capabilities[0]?.version).toBe("1.0.0");
    expect(response.dataContent.packageId).toBe("a".repeat(64));
    expect(fetcher).toHaveBeenCalledWith("/api/v1/admin/data-capabilities?countryCode=CN&scopeType=GLOBAL", expect.any(Object));
  });

  it("rejects malformed or unavailable status instead of fabricating READY", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...valid, dataContent: { status: "READY" } }), { status: 200 }));
    await expect(fetchDataCapabilities("CN", fetcher)).rejects.toThrow();
    fetcher.mockResolvedValueOnce(new Response("{}", { status: 503 }));
    await expect(fetchDataCapabilities("CN", fetcher)).rejects.toThrow();
  });
});
