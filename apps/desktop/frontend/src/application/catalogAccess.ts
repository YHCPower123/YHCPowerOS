import cn from "../../../editions/cn.json";
import vn from "../../../editions/vn.json";
import type {CatalogContentScope} from "./catalogTypes";

export interface CatalogAccessRequest {
  featureCode: string; operation: string; countryCode: string;
  scope: {scopeType: string; ownerOemId: string | null};
}
export interface CatalogDecision { contractVersion: string; kind: string; allowed: boolean; reason: string }
export type CatalogAccessProvider = (request: CatalogAccessRequest) => Promise<{
  request: CatalogAccessRequest; decision: CatalogDecision;
}>;

// This consumes an injected trusted adapter result; it never evaluates membership or points.
export async function requireCatalogDecision(request: CatalogAccessRequest, provider?: CatalogAccessProvider): Promise<CatalogDecision> {
  if (!provider) throw new Error("CATALOG_AUTH_NOT_CONFIGURED");
  const result = await provider(request);
  const actual = result.request;
  if (actual.countryCode !== request.countryCode || actual.featureCode !== request.featureCode
    || actual.operation !== request.operation || actual.scope.scopeType !== request.scope.scopeType
    || actual.scope.ownerOemId !== request.scope.ownerOemId) throw new Error("CATALOG_AUTH_REQUEST_MISMATCH");
  if (result.decision.contractVersion !== "1.0.0" || result.decision.kind !== "DECISION"
    || result.decision.allowed !== true || !["ALLOWED_EDITION", "ALLOWED_GRANT"].includes(result.decision.reason))
    throw new Error(result.decision.reason || "CATALOG_AUTH_INVALID");
  return result.decision;
}
export function sameContentScope(a: CatalogContentScope | undefined, b: CatalogContentScope | undefined): boolean {
  return !!a && !!b && a.countryCode === b.countryCode && a.scopeType === b.scopeType
    && a.ownerOemId === b.ownerOemId && [...a.featureCodes].sort().join("|") === [...b.featureCodes].sort().join("|");
}
export function editionConfiguration(id: string) {
  if(id !== "cn" && id !== "vn") throw new Error("CATALOG_EDITION_INVALID");
  return structuredClone(id === "cn" ? cn : vn);
}
export function editionCatalogScope(countryCode: string): CatalogContentScope {
  return {countryCode,scopeType:"GLOBAL",ownerOemId:null,
    featureCodes:["GEO_GRID","PROXY_TARIFF","RETAIL_TOU_TARIFF","TOU_PERIOD"]};
}

// TEST startup only: wait for the Native adapter; never synthesize authority in UI.
export async function readAcceptanceCatalogScope(country: string, read: () => Promise<CatalogContentScope[]>): Promise<{scopes:CatalogContentScope[];scope:CatalogContentScope}> {
  const scopes=await read();
  const matches=scopes.filter(s=>s.countryCode===country&&s.scopeType==="GLOBAL"&&s.ownerOemId===null
    && [...s.featureCodes].sort().join("|")==="GEO_GRID|RETAIL_TOU_TARIFF");
  if(matches.length!==1)throw new Error("ACCEPTANCE_SCOPE_UNAVAILABLE");
  return {scopes,scope:matches[0]!};
}
