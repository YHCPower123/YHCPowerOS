import {validateBusinessChunk, type BusinessSelection} from "./catalogBusiness";
import type { CatalogDistributionClient } from "../infrastructure/catalogDistributionClient";
import {sameContentScope} from './catalogAccess';
import {priceLibraryAreas,priceLibraryCandidateAreas} from './priceLibraryIndex';
import type {InstalledReadSelection} from '../infrastructure/catalogDistributionClient';

/** Task-only diagnostics, never catalog/UI data; final builds leave its flag unset. */
let u40TimingBatches=0;
export function startU40PriceTiming(operation: 'sync'|'consumer'|'installed'|'months') {
  const enabled=import.meta.env.VITE_LOOPBACK_ACCEPTANCE==='1'&&import.meta.env.VITE_U40_PRICE_TIMING==='1'&&u40TimingBatches<256;
  const id=enabled?++u40TimingBatches:0,started=enabled?performance.now():0;
  const events:Array<{stage:number;elapsedMs:number;count:number}>=[];
  const stages={'geo':1,'tou':2,'proxy':3,'retail':4,'validated':5,'month-ready':6,'assigned':7,'render':8};
  let finished=false;
  return {enabled,stage(stage:keyof typeof stages,count=0){
    if(!enabled||finished||events.length>=32||!Object.hasOwn(stages,stage))return;
    events.push({stage:stages[stage],elapsedMs:performance.now()-started,count:Number.isFinite(count)?Math.max(0,Math.min(0xffffffff,Math.floor(count))):0});
  },finish(outcome:'ok'|'error'|'stale'|'skip'){
    if(!enabled||finished)return;finished=true;
    const outcomes={ok:1,error:2,stale:3,skip:4};
    try{console.debug('U40_PRICE_READ_TIMING',JSON.stringify({id,operation:{sync:1,consumer:2,installed:3,months:4}[operation]??0,outcome:outcomes[outcome]??0,elapsedMs:performance.now()-started,events}));}catch{/* Diagnostics must never change a business result. */}
  }};
}

export interface CatalogRelease {
  contractVersion?: string; createdAt?: string; createdBy?: string; publishedBy?: string | null;
  objectId: string;
  releaseId: string;
  categoryCode: string;
  schemaVersion: string;
  scopeType: "GLOBAL" | "OEM";
  ownerOemId?: string | null;
  status: "PUBLISHED" | "INACTIVE";
  validFrom: string;
  validTo: string | null;
  businessMonth?: string | null;
  businessEndMonth?: string | null;
  stoppedFromMonth?: string | null;
  version: number;
  sourceRefs: Array<Record<string, unknown>>;
  publishedAt?: string | null;
  touPublishOrder?: number | null;
}

export interface CatalogRecord {
  projection?: "business-1";
  dataOrigin?: {kind:"SYNTHETIC"|"SOURCE_REVIEW"|"USER_FILE";readyForProductionImport?:false};
  release: CatalogRelease;
  data: Record<string, any>;
  sourceIssues?: Array<{ code: string; severity: "BLOCK" | "WARNING" | "INFO"; sourceId: string }>;
}

export interface CatalogAbsence {
  deletedReleaseId?: string;
  scopeType?: "GLOBAL" | "OEM"; ownerOemId?: string | null; reason?: "STOPPED" | "DELETED";
  categoryCode: string;
  businessKey: Record<string, unknown>;
  validFrom: string;
  validTo: string | null;
}

export interface CatalogChunk {
  projection?: "business-1";
  selectionExclusions?: Array<{releaseId:string;reason:"REPLACED_GEO_BINDING"}>;
  contractVersion: string;
  formalRevision: number;
  catalogType: "geo-grid" | "tou-plans" | "proxy-tariffs" | "retail-tou-tariffs";
  records: CatalogRecord[];
  residentialGroupBindings?: Array<{countryCode:string;objectId:string;regionObjectIds:string[];excludedRegionObjectIds:string[];qualification:string}>;
  countryTimeZones?: Array<{ countryCode: string; timeZone: string }>;
  absences?: CatalogAbsence[];
  sourceMappings?: Array<{ targetPriceAreaObjectId: string; sourcePriceAreaObjectId: string }>;
  monthlyStops?: Array<{ targetReleaseId: string; sourcePriceAreaObjectId: string; validFrom: string; stopOrder: number }>;
  v4Boundaries?: Array<{ boundaryId: string; targetReleaseId: string; targetPriceAreaObjectId: string;
    scopeType: "GLOBAL" | "OEM";
  ownerOemId?: string | null; userCategory: string; userType: string; billingMode: string;
    voltageLevel: string; validFrom: string; validTo: string | null; reason: "STOPPED" | "DELETED";
    matchType: "EXACT_COMBINATION"; stopOrder: number }>;
}

export interface CatalogContentScope {
  countryCode: string; scopeType: "GLOBAL" | "OEM"; ownerOemId: string | null; featureCodes: string[];
}

export interface SelectionContext {
  /** Project location, separate from the exact formal binding data. */
  selectedRegionObjectId?: string;
  countryCode: string; targetPriceAreaObjectId: string; month: string; sourcePriceAreaObjectId: string;
}

export interface VerifiedLocalCatalog {
  projection?: "business-1";
  contentScope?: CatalogContentScope;
  packageId: string;
  formalRevision: number;
  "geo-grid": CatalogChunk;
  "tou-plans": CatalogChunk;
  "proxy-tariffs": CatalogChunk;
  "retail-tou-tariffs"?: CatalogChunk;
  /** Provinces and cities, each with the county its government sits in; from the region rule. */
  regionSeats?: Readonly<Record<string,string>>;
}
/** Authentic GEO-only display/selection input; no complete-catalog assertion. */
export type GeoSelectionCatalog=Pick<VerifiedLocalCatalog,'packageId'|'formalRevision'|'projection'|'contentScope'|'geo-grid'|'regionSeats'>
  & Partial<Pick<VerifiedLocalCatalog,'proxy-tariffs'>>;
/** Real installed GEO and retail only, never a full four-category catalog. */
export type RetailSelectionCatalog=Pick<VerifiedLocalCatalog,'packageId'|'formalRevision'|'projection'|'contentScope'|'geo-grid'|'retail-tou-tariffs'|'regionSeats'>;
/** Page-owned coverage, not a complete verified catalog or Project input. */
export interface InstalledPriceLibraryCatalog extends VerifiedLocalCatalog {
  kind:'INSTALLED_SELECTION';selection:InstalledReadSelection;
}

export interface ResolvedCatalogValue<T extends Record<string, any> = Record<string, any>> {
  business?: BusinessSelection;
  residential?: import("./residentialTariff").ResidentialReference;
  packageId: string;
  objectId: string;
  releaseId: string;
  schemaVersion: string;
  categoryCode: string;
  scopeType: "GLOBAL" | "OEM";
  ownerOemId?: string | null;
  validFrom: string;
  validTo: string | null;
  sourceRefs: Array<Record<string, unknown>>;
  sourceIssues?: Array<{ code: string; severity: "BLOCK" | "WARNING" | "INFO"; sourceId: string }>;
  selectionContext?: SelectionContext;
  data: T;
}

export type CatalogResolution<T extends Record<string, any> = Record<string, any>> =
  | { status: "RESOLVED"; value: ResolvedCatalogValue<T> }
  | { status: "MISSING" | "STOPPED" | "AMBIGUOUS" | "UNRESOLVED"; reason: string };

function chunk(value: unknown, type: CatalogChunk["catalogType"], revision: number): CatalogChunk {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("CATALOG_CHUNK_INVALID");
  const record = value as Partial<CatalogChunk>;
  if (record.projection !== undefined && (record.projection !== "business-1" || !validateBusinessChunk(value))) throw new Error("CATALOG_BUSINESS_CONTRACT_INVALID");
  if (!["1.0.0", "2.0.0", "3.0.0"].includes(String(record.contractVersion)) || record.catalogType !== type
      || record.formalRevision !== revision || !Array.isArray(record.records)) throw new Error("CATALOG_CHUNK_IDENTITY_MISMATCH");
  if (type === "tou-plans" && (record.contractVersion === "2.0.0" || record.contractVersion === "3.0.0") && !Array.isArray(record.v4Boundaries))
    throw new Error("CATALOG_V4_BOUNDARIES_MISSING");
  return record as CatalogChunk;
}

export async function loadVerifiedLocalCatalog(client: CatalogDistributionClient): Promise<VerifiedLocalCatalog> {
  if (client.state.status !== "READY") throw new Error("CATALOG_NOT_CURRENTLY_VERIFIED");
  return loadLocalCatalog(client, false);
}

type CatalogGeneration=Pick<VerifiedLocalCatalog,'packageId'|'formalRevision'|'projection'|'contentScope'>;
/** Identity only; Native continues authorizing every actual category read. */
export function sameCatalogGeneration(a:CatalogGeneration,b:CatalogGeneration):boolean {
  return a.packageId===b.packageId&&a.formalRevision===b.formalRevision&&a.projection===b.projection
    && (a.contentScope===undefined&&b.contentScope===undefined||sameContentScope(a.contentScope,b.contentScope));
}
export async function loadInstalledLocalCatalog(client: CatalogDistributionClient, geo?:GeoSelectionCatalog): Promise<VerifiedLocalCatalog> {
  if (client.state.status !== "READY" && client.state.status !== "OFFLINE") throw new Error("CATALOG_NO_INSTALLED_PACKAGE");
  return loadLocalCatalog(client, true, geo);
}

/** A GEO-only UI projection is intentionally not a complete VerifiedLocalCatalog. */
export async function loadInstalledGeoCatalog(client: CatalogDistributionClient): Promise<CatalogChunk> {
  if(client.state.status!=='READY'&&client.state.status!=='OFFLINE')throw new Error('CATALOG_NO_INSTALLED_PACKAGE');
  const generation=structuredClone(client.state),{formalRevision,packageId,projection}=generation;
  const geo=client.supportsSelectionReads
    ?await client.readInstalledSelection('geo-grid',{packageId,formalRevision,priceAreaObjectIds:[],months:[]})
    :await client.readInstalledCatalog('geo-grid');
  if(geo.packageId!==packageId)throw new Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  if((geo.content as Partial<CatalogChunk>)?.projection!==projection)throw new Error('CATALOG_PROJECTION_MISMATCH');
  if((client.state.status!=='READY'&&client.state.status!=='OFFLINE')||!sameCatalogGeneration(generation,client.state))throw new Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  return chunk(geo.content,'geo-grid',formalRevision);
}
export async function readInstalledCatalogChunk(client:CatalogDistributionClient,geo:GeoSelectionCatalog,type:CatalogChunk['catalogType'],selection:InstalledReadSelection):Promise<CatalogChunk>{
 const result=await client.readInstalledSelection(type,selection);
 const value=chunk(result.content,type,geo.formalRevision);
 if(value.projection!==geo.projection)throw Error('CATALOG_PROJECTION_MISMATCH');
 if(value.contractVersion!==geo['geo-grid'].contractVersion)throw Error('CATALOG_MIXED_CONTRACT_VERSION');
 return value;
}
/** Without a region, every price area of the package. */
export async function loadInstalledPriceLibraryCatalog(client:CatalogDistributionClient,geo:GeoSelectionCatalog,region:string|null,year:number,month:string|null):Promise<InstalledPriceLibraryCatalog>{
  if((client.state.status!=='READY'&&client.state.status!=='OFFLINE')||!sameCatalogGeneration(geo,client.state))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  // A client passed through component props can be a Vue proxy. Copy the small
  // identity explicitly; structuredClone rejects proxies before the first read.
  const generation:CatalogGeneration={packageId:client.state.packageId,formalRevision:client.state.formalRevision,
    ...(client.state.projection?{projection:client.state.projection}:{}),
    ...(client.state.contentScope?{contentScope:{...client.state.contentScope,featureCodes:[...client.state.contentScope.featureCodes]}}:{})};
  const selection:InstalledReadSelection={packageId:geo.packageId,formalRevision:geo.formalRevision,
    priceAreaObjectIds:region===null?priceLibraryAreas(geo):priceLibraryCandidateAreas(geo,region),months:month?[month]:Array.from({length:12},(_,i)=>`${year}-${String(i+1).padStart(2,'0')}`)};
  const tou=await client.readInstalledSelection('tou-plans',selection);
  const tariff=await client.readInstalledSelection('proxy-tariffs',selection);
  const retail=geo['geo-grid'].contractVersion==='3.0.0'?await client.readInstalledSelection('retail-tou-tariffs',selection):null;
  const result:InstalledPriceLibraryCatalog={kind:'INSTALLED_SELECTION',selection,packageId:geo.packageId,formalRevision:geo.formalRevision,
    ...(geo.projection?{projection:geo.projection}:{}),...(geo.contentScope?{contentScope:geo.contentScope}:{}),...(geo.regionSeats?{regionSeats:geo.regionSeats}:{}),'geo-grid':geo['geo-grid'],
    'tou-plans':chunk(tou.content,'tou-plans',geo.formalRevision),'proxy-tariffs':chunk(tariff.content,'proxy-tariffs',geo.formalRevision),
    ...(retail?{'retail-tou-tariffs':chunk(retail.content,'retail-tou-tariffs',geo.formalRevision)}:{})};
  for(const c of [result['tou-plans'],result['proxy-tariffs'],result['retail-tou-tariffs']].filter(c=>c!==undefined)){
    if(c.projection!==geo.projection)throw Error('CATALOG_PROJECTION_MISMATCH');
    if(c.contractVersion!==geo['geo-grid'].contractVersion)throw Error('CATALOG_MIXED_CONTRACT_VERSION');
  }
  if((client.state.status!=='READY'&&client.state.status!=='OFFLINE')||!sameCatalogGeneration(generation,client.state))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  return result;
}
export async function loadInstalledRetailCatalog(client:CatalogDistributionClient,geo:GeoSelectionCatalog):Promise<RetailSelectionCatalog>{
 const state=client.state;
 if(state.status!=='READY'&&state.status!=='OFFLINE')throw Error('CATALOG_NO_INSTALLED_PACKAGE');
 if(geo.packageId!==state.packageId||geo.formalRevision!==state.formalRevision||geo.projection!==state.projection
  ||JSON.stringify(geo.contentScope)!==JSON.stringify(state.contentScope))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
 const read=await client.readInstalledCatalog('retail-tou-tariffs');
 if(read.packageId!==geo.packageId)throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
 const retail=chunk(read.content,'retail-tou-tariffs',geo.formalRevision);
 if(retail.projection!==geo.projection||retail.contractVersion!==geo['geo-grid'].contractVersion)throw Error('CATALOG_PROJECTION_MISMATCH');
 return {packageId:geo.packageId,formalRevision:geo.formalRevision,...(geo.projection?{projection:geo.projection}:{}),
  ...(geo.contentScope?{contentScope:geo.contentScope}:{}),...(geo.regionSeats?{regionSeats:geo.regionSeats}:{}),'geo-grid':geo['geo-grid'],'retail-tou-tariffs':retail};
}

async function loadLocalCatalog(client: CatalogDistributionClient, allowOffline: boolean, installedGeo?:GeoSelectionCatalog): Promise<VerifiedLocalCatalog> {
  if (client.state.status !== "READY" && client.state.status !== "OFFLINE") throw new Error("CATALOG_NO_INSTALLED_PACKAGE");
  const timing=startU40PriceTiming('installed');
  try {
  const generation=structuredClone(client.state),{ packageId, formalRevision, projection,contentScope } = generation;
  if(installedGeo&&!sameCatalogGeneration(installedGeo,generation))throw new Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  const read = allowOffline ? client.readInstalledCatalog.bind(client) : client.readActiveCatalog.bind(client);
  const geo = installedGeo?{packageId:installedGeo.packageId,content:chunk(installedGeo['geo-grid'],'geo-grid',formalRevision)}:await read("geo-grid");
  timing.stage('geo');
  const tou = await read("tou-plans");
  timing.stage('tou');
  const tariff = await read("proxy-tariffs");
  timing.stage('proxy');
  const retail = (geo.content as Partial<CatalogChunk>)?.contractVersion === "3.0.0"
    ? await read("retail-tou-tariffs") : null;
  timing.stage('retail');
  if ([geo, tou, tariff, retail].filter((item) => item !== null).some((item) => item.packageId !== packageId))
    throw new Error("CATALOG_ACTIVE_IDENTITY_CHANGED");
  const versions = [geo, tou, tariff, retail].filter((item) => item !== null)
    .map((item) => (item.content as Partial<CatalogChunk>)?.contractVersion);
  if ([geo,tou,tariff,retail].filter(item=>item!==null).some(item=>(item.content as Partial<CatalogChunk>).projection!==projection)) throw new Error("CATALOG_PROJECTION_MISMATCH");
  if (new Set(versions).size !== 1) throw new Error("CATALOG_MIXED_CONTRACT_VERSION");
  const result: VerifiedLocalCatalog = {
    packageId, formalRevision,
    ...(installedGeo?.regionSeats ? {regionSeats: installedGeo.regionSeats} : {}),
    ...(projection ? {projection} : {}),
    ...(contentScope ? {contentScope} : {}),
    "geo-grid": chunk(geo.content, "geo-grid", formalRevision),
    "tou-plans": chunk(tou.content, "tou-plans", formalRevision),
    "proxy-tariffs": chunk(tariff.content, "proxy-tariffs", formalRevision),
  };
  if (retail) result["retail-tou-tariffs"] = chunk(retail.content, "retail-tou-tariffs", formalRevision);
  if((client.state.status!=='READY'&&client.state.status!=='OFFLINE')||!sameCatalogGeneration(generation,client.state))throw new Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  timing.stage('validated',result['proxy-tariffs'].records.length);timing.finish('ok');
  return result;
  }catch(error){timing.finish('error');throw error;}
}
