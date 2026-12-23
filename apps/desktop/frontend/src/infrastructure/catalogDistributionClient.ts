import type {CatalogContentScope} from "../application/catalogTypes";
import {sameContentScope} from "../application/catalogAccess";
export type CatalogType = "geo-grid" | "tou-plans" | "proxy-tariffs" | "retail-tou-tariffs";

export interface PackageIdentity {
  /** Local navigation metadata, not package proof or coverage. */
  queryYears?: number[];
  projection?: "business-1";
  contentScope?: CatalogContentScope;
  packageId: string;
  formalRevision: number;
}

export interface ActiveCatalog {
  packageId: string;
  content: unknown;
}

/** Internal local read coverage, not a distribution chunk or checksum proof. */
export interface InstalledReadSelection {
  packageId:string;formalRevision:number;priceAreaObjectIds:string[];months:string[];
}
export interface SelectedCatalog extends ActiveCatalog {
  kind:'INSTALLED_SELECTION';formalRevision:number;projection?:'business-1';contentScope?:CatalogContentScope;
  selection:InstalledReadSelection;
}

export type PackageSyncState =
  | { status: "PENDING" }
  | ({ status: "READY" } & PackageIdentity)
  | ({ status: "OFFLINE"; reason: string } & PackageIdentity)
  | { status: "NO_VERIFIED_PACKAGE"; reason: string }
  | { status: "FAILED"; reason: string };

export interface CatalogDistributionPort {
  activeIdentity(scope?: CatalogContentScope): Promise<PackageIdentity | null>;
  syncGlobal(apiOrigin: string, scope?: CatalogContentScope): Promise<PackageIdentity>;
  readActive(catalogType: CatalogType, scope?: CatalogContentScope): Promise<ActiveCatalog | null>;
  readSelection?(catalogType: CatalogType, scope:CatalogContentScope|undefined,selection:InstalledReadSelection):Promise<SelectedCatalog|null>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class CatalogDistributionClient {
  state: PackageSyncState = { status: "PENDING" };
  private requestKey = 0;
  private scope: CatalogContentScope | undefined;

  constructor(private readonly port: CatalogDistributionPort, private readonly projection?: "business-1") {}

  get supportsSelectionReads(){return typeof this.port.readSelection==='function';}
  async readInstalledSelection(catalogType:CatalogType,selection:InstalledReadSelection):Promise<SelectedCatalog>{
    if(this.state.status!=='READY'&&this.state.status!=='OFFLINE')throw Error('CATALOG_NO_INSTALLED_PACKAGE');
    const generation=this.state,key=this.requestKey,scope=this.scope;
    if(selection.packageId!==generation.packageId||selection.formalRevision!==generation.formalRevision)throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
    if(!this.port.readSelection)throw Error('CATALOG_SELECTION_READ_UNAVAILABLE');
    const result=await this.port.readSelection(catalogType,scope,selection);
    if(key!==this.requestKey||(this.state.status!=='READY'&&this.state.status!=='OFFLINE')
      ||this.state.packageId!==generation.packageId||this.state.formalRevision!==generation.formalRevision
      ||this.state.projection!==generation.projection||!(this.state.contentScope===undefined&&generation.contentScope===undefined||sameContentScope(this.state.contentScope,generation.contentScope)))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
    if(!result||result.packageId!==generation.packageId||result.formalRevision!==generation.formalRevision
      ||result.projection!==generation.projection||!(result.contentScope===undefined&&generation.contentScope===undefined||sameContentScope(result.contentScope,generation.contentScope)))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
    if(result.kind!=='INSTALLED_SELECTION'||JSON.stringify(result.selection)!==JSON.stringify(selection))throw Error('CATALOG_SELECTION_MISMATCH');
    return result;
  }

  invalidate(): void { this.requestKey++; this.scope = undefined; this.state = {status:"PENDING"}; }

  /** Local access remains authorized by Native; this never checks or fetches cloud content. */
  async openInstalledPackage(scope?: CatalogContentScope): Promise<PackageSyncState> {
    const key=++this.requestKey;
    this.scope=scope?structuredClone(scope):undefined;
    this.state={status:'PENDING'};
    try {
      const identity=await this.port.activeIdentity(scope);
      if(key!==this.requestKey)throw new Error('CATALOG_STALE_SYNC_RESPONSE');
      if(!identity){this.state={status:'NO_VERIFIED_PACKAGE',reason:'CATALOG_NO_INSTALLED_PACKAGE'};return this.state;}
      if(identity.projection!==this.projection)throw new Error('CATALOG_PROJECTION_MISMATCH');
      if(scope&&!sameContentScope(scope,identity.contentScope))throw new Error('CATALOG_CONTENT_SCOPE_MISMATCH');
      this.state={status:'READY',...identity};
    } catch(error) {
      if(key!==this.requestKey)throw new Error('CATALOG_STALE_SYNC_RESPONSE');
      this.state={status:'FAILED',reason:message(error)};
    }
    return this.state;
  }

  async syncGlobalPackage(apiOrigin: string, scope?: CatalogContentScope): Promise<PackageSyncState> {
    const key = ++this.requestKey;
    this.scope = scope ? structuredClone(scope) : undefined;
    this.state = { status: "PENDING" };
    try {
      const identity = await this.port.syncGlobal(apiOrigin, scope);
      if (key !== this.requestKey) throw new Error("CATALOG_STALE_SYNC_RESPONSE");
      if (identity.projection !== this.projection) throw new Error("CATALOG_PROJECTION_MISMATCH");
      if (scope && !sameContentScope(scope, identity.contentScope)) throw new Error("CATALOG_CONTENT_SCOPE_MISMATCH");
      this.state = { status: "READY", ...identity };
    } catch (error) {
      if (key !== this.requestKey) throw new Error("CATALOG_STALE_SYNC_RESPONSE");
      const reason = message(error);
      let active: PackageIdentity | null;
      try { active = await this.port.activeIdentity(scope); }
      catch {
        if (key !== this.requestKey) throw new Error("CATALOG_STALE_SYNC_RESPONSE");
        this.state = { status: "FAILED", reason }; return this.state;
      }
      if (key !== this.requestKey) throw new Error("CATALOG_STALE_SYNC_RESPONSE");
      if (active?.projection !== this.projection) active = null;
      if (active && scope && !sameContentScope(scope, active.contentScope)) active = null;
      if (reason.startsWith("CATALOG_FETCH_") || reason.startsWith("CATALOG_RESPONSE_BODY_FAILED")) {
        this.state = active ? { status: "OFFLINE", ...active, reason } : { status: "NO_VERIFIED_PACKAGE", reason };
      } else {
        this.state = { status: "FAILED", reason };
      }
    }
    return this.state;
  }

  async readActiveCatalog(catalogType: CatalogType): Promise<ActiveCatalog> {
    if (this.state.status !== "READY") throw new Error("CATALOG_NOT_CURRENTLY_VERIFIED");
    return this.readInstalledCatalog(catalogType);
  }

  async readInstalledCatalog(catalogType: CatalogType): Promise<ActiveCatalog> {
    if (this.state.status !== "READY" && this.state.status !== "OFFLINE") throw new Error("CATALOG_NO_INSTALLED_PACKAGE");
    const catalog = await this.port.readActive(catalogType, this.scope);
    if (!catalog || catalog.packageId !== this.state.packageId) throw new Error("CATALOG_ACTIVE_IDENTITY_CHANGED");
    return catalog;
  }
}
