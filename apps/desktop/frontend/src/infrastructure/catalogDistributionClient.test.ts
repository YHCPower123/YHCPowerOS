import { describe, expect, it } from "vitest";
import { CatalogDistributionClient, type CatalogDistributionPort } from "./catalogDistributionClient";
import { loadInstalledLocalCatalog } from "../application/catalogTypes";

const identity = { packageId: "a".repeat(64), formalRevision: 1 };

describe("formal catalog distribution client", () => {
  it.each(["resolve", "reject"] as const)("does not overwrite a newer verified package when a stale identity read %ss", async (outcome) => {
    let completeIdentity!: (value: typeof identity) => void;
    let failIdentity!: (error: Error) => void;
    let identityStarted!: () => void;
    const started = new Promise<void>((resolve) => { identityStarted = resolve; });
    const delayedIdentity = new Promise<typeof identity>((resolve, reject) => {
      completeIdentity = resolve; failIdentity = reject;
    });
    const newer = { packageId: "b".repeat(64), formalRevision: 2 };
    let syncCount = 0;
    const client = new CatalogDistributionClient({
      activeIdentity: () => { identityStarted(); return delayedIdentity; },
      syncGlobal: async () => {
        if (++syncCount === 1) throw new Error("CATALOG_FETCH_FAILED");
        return newer;
      },
      readActive: async () => ({ packageId: newer.packageId, content: { records: [] } }),
    });
    const stale = client.syncGlobalPackage("http://127.0.0.1:18205");
    const staleResult = stale.then((value) => ({ value }), (error: Error) => ({ error: error.message }));
    await started;
    expect(await client.syncGlobalPackage("http://127.0.0.1:18205")).toEqual({ status: "READY", ...newer });
    if (outcome === "resolve") completeIdentity(identity);
    else failIdentity(new Error("LOCAL_IDENTITY_READ_FAILED"));
    expect(await staleResult).toEqual({ error: "CATALOG_STALE_SYNC_RESPONSE" });
    expect(client.state).toEqual({ status: "READY", ...newer });
    expect((await client.readActiveCatalog("geo-grid")).packageId).toBe(newer.packageId);
  });

  it("marks one verified active package ready and reads only that SQLite identity", async () => {
    const reads: string[] = [];
    const port: CatalogDistributionPort = {
      activeIdentity: async () => identity,
      syncGlobal: async () => identity,
      readActive: async (catalogType) => {
        reads.push(catalogType);
        return { packageId: identity.packageId, content: { records: [] } };
      },
    };
    const client = new CatalogDistributionClient(port);
    expect(await client.syncGlobalPackage("http://127.0.0.1:18009")).toEqual({ status: "READY", ...identity });
    expect(await client.readActiveCatalog("geo-grid")).toEqual({ packageId: identity.packageId, content: { records: [] } });
    expect(reads).toEqual(["geo-grid"]);
  });

  it("keeps an already-open local draft possible but refuses a new selection while offline", async () => {
    const port: CatalogDistributionPort = {
      activeIdentity: async () => identity,
      syncGlobal: async () => { throw new Error("CATALOG_FETCH_FAILED"); },
      readActive: async () => ({ packageId: identity.packageId, content: { records: [] } }),
    };
    const client = new CatalogDistributionClient(port);
    expect(await client.syncGlobalPackage("http://127.0.0.1:18009")).toEqual({ status: "OFFLINE", ...identity, reason: "CATALOG_FETCH_FAILED" });
    await expect(client.readActiveCatalog("tou-plans")).rejects.toThrow("CATALOG_NOT_CURRENTLY_VERIFIED");
    expect(await client.readInstalledCatalog("tou-plans")).toEqual({ packageId: identity.packageId, content: { records: [] } });
  });

  it("reports no verified package for a cold offline database", async () => {
    const port: CatalogDistributionPort = {
      activeIdentity: async () => null,
      syncGlobal: async () => { throw new Error("CATALOG_FETCH_FAILED"); },
      readActive: async () => null,
    };
    const client = new CatalogDistributionClient(port);
    expect(await client.syncGlobalPackage("http://127.0.0.1:18009")).toEqual({ status: "NO_VERIFIED_PACKAGE", reason: "CATALOG_FETCH_FAILED" });
  });

  it("refuses an active package mismatch instead of falling back to old records", async () => {
    const port: CatalogDistributionPort = {
      activeIdentity: async () => identity,
      syncGlobal: async () => identity,
      readActive: async () => ({ packageId: "b".repeat(64), content: { records: [] } }),
    };
    const client = new CatalogDistributionClient(port);
    await client.syncGlobalPackage("http://127.0.0.1:18009");
    await expect(client.readActiveCatalog("proxy-tariffs")).rejects.toThrow("CATALOG_ACTIVE_IDENTITY_CHANGED");
  });

  it("reads all three V2 chunks under one installed identity and rejects an incomplete TOU chunk", async () => {
    const contents: Record<string, Record<string, unknown>> = Object.fromEntries(
      ["geo-grid", "tou-plans", "proxy-tariffs"].map((type) => [type, {
        contractVersion: "2.0.0", formalRevision: 1, catalogType: type, records: [],
        ...(type === "geo-grid" ? { absences: [] } : {}),
        ...(type === "tou-plans" ? { sourceMappings: [], absences: [], monthlyStops: [], v4Boundaries: [] } : {}),
      }]),
    );
    const port: CatalogDistributionPort = { activeIdentity: async () => identity, syncGlobal: async () => identity,
      readActive: async (type) => ({ packageId: identity.packageId, content: contents[type] }) };
    const client = new CatalogDistributionClient(port);
    await client.syncGlobalPackage("http://127.0.0.1:18009");
    expect((await loadInstalledLocalCatalog(client))["tou-plans"].v4Boundaries).toEqual([]);
    delete contents["tou-plans"]!.v4Boundaries;
    await expect(loadInstalledLocalCatalog(client)).rejects.toThrow("CATALOG_V4_BOUNDARIES_MISSING");
    contents["tou-plans"]!.v4Boundaries = [];
    contents["proxy-tariffs"]!.contractVersion = "1.0.0";
    await expect(loadInstalledLocalCatalog(client)).rejects.toThrow("CATALOG_MIXED_CONTRACT_VERSION");
  });

  it("reads all four V3 chunks under one identity and refuses an absent retail chunk", async () => {
    const reads: string[] = [];
    const contents: Record<string, Record<string, unknown>> = Object.fromEntries(
      ["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"].map((type) => [type, {
        contractVersion: "3.0.0", formalRevision: 1, catalogType: type, records: [],
        ...(type === "geo-grid" ? { absences: [], countryTimeZones: [{ countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }] } : {}),
        ...(type === "tou-plans" ? { sourceMappings: [], absences: [], monthlyStops: [], v4Boundaries: [] } : {}),
      }]),
    );
    const port: CatalogDistributionPort = { activeIdentity: async () => identity, syncGlobal: async () => identity,
      readActive: async (type) => { reads.push(type); return contents[type] ? { packageId: identity.packageId, content: contents[type] } : null; } };
    const client = new CatalogDistributionClient(port);
    await client.syncGlobalPackage("http://127.0.0.1:18009");
    const local = await loadInstalledLocalCatalog(client);
    expect(reads).toEqual(["geo-grid", "tou-plans", "proxy-tariffs", "retail-tou-tariffs"]);
    expect(local["geo-grid"].countryTimeZones).toEqual([{ countryCode: "VN", timeZone: "Asia/Ho_Chi_Minh" }]);
    expect(local["retail-tou-tariffs"]?.records).toEqual([]);
    delete contents["retail-tou-tariffs"];
    await expect(loadInstalledLocalCatalog(client)).rejects.toThrow();
  });
});

it("does not expose another country's installed package after failed scoped sync", async () => {
  const scope = {countryCode:"VN",scopeType:"GLOBAL" as const,ownerOemId:null,featureCodes:["TOU_PERIOD"]};
  const client = new CatalogDistributionClient({
    activeIdentity: async () => ({packageId:"a".repeat(64),formalRevision:1,contentScope:{...scope,countryCode:"CN"}}),
    syncGlobal: async () => {throw new Error("CATALOG_FETCH_FAILED");}, readActive: async () => null,
  });
  const result = await client.syncGlobalPackage("http://localhost:18009",scope);
  expect(result.status).toBe("NO_VERIFIED_PACKAGE");
});

it("rejects a successful response with the wrong feature/owner scope", async () => {
  const scope = {countryCode:"CN",scopeType:"GLOBAL" as const,ownerOemId:null,featureCodes:["TOU_PERIOD"]};
  const client = new CatalogDistributionClient({activeIdentity: async () => null,
    syncGlobal: async () => ({packageId:"a".repeat(64),formalRevision:1,contentScope:{...scope,featureCodes:["PROXY_TARIFF"]}}),
    readActive: async () => null});
  expect((await client.syncGlobalPackage("http://localhost:18009",scope)).status).toBe("FAILED");
});

it('invalidates an in-flight package response without accepting it after logout',async()=>{
 let finish!:(value:any)=>void;
 const client=new CatalogDistributionClient({syncGlobal:()=>new Promise(resolve=>{finish=resolve;}),activeIdentity:async()=>null,readActive:async()=>null});
 const pending=client.syncGlobalPackage('http://127.0.0.1:18205');client.invalidate();finish({packageId:'a'.repeat(64),formalRevision:1});
 await expect(pending).rejects.toThrow('CATALOG_STALE_SYNC_RESPONSE');expect(client.state).toEqual({status:'PENDING'});
});

it('isolates explicitly requested business projection from legacy same-revision and offline identities',async()=>{
 const business={...identity,packageId:'b'.repeat(64),projection:'business-1' as const};
 const port:CatalogDistributionPort={syncGlobal:async()=>identity,activeIdentity:async()=>identity,readActive:async()=>null};
 const client=new CatalogDistributionClient(port,'business-1');
 expect((await client.syncGlobalPackage('http://127.0.0.1:18205')).status).toBe('FAILED');
 port.syncGlobal=async()=>{throw Error('CATALOG_FETCH_FAILED')};
 expect((await client.syncGlobalPackage('http://127.0.0.1:18205')).status).toBe('NO_VERIFIED_PACKAGE');
 port.syncGlobal=async()=>business;expect(await client.syncGlobalPackage('http://127.0.0.1:18205')).toEqual({status:'READY',...business});
});
