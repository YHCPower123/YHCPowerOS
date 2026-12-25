import type { CatalogRecord, CatalogResolution, VerifiedLocalCatalog,RetailSelectionCatalog } from "./catalogTypes";
import type {ScopedCatalogView,GeoQueryEntry,GeoCatalogQuery} from './catalogQueryWorkflow';

export function resolveScopedGeo(entry:GeoQueryEntry,query:GeoCatalogQuery):CatalogResolution {
  const response=entry.response,record=response.record;
  if(response.status==='STOPPED')return {status:'STOPPED',reason:'CATALOG_MONTH_STOPPED'};
  if(response.status==='AMBIGUOUS_MATCH')return {status:'AMBIGUOUS',reason:'CATALOG_MULTIPLE_CURRENT_VALUES'};
  if(response.status!=='RESOLVED')return {status:response.status==='UNRESOLVED'?'UNRESOLVED':'MISSING',reason:'CATALOG_NO_CURRENT_FORMAL_VALUE'};
  if(!record||response.projection!=='business-1'||response.simulationMonth!==query.month||response.countryCode!==entry.sourceScope.countryCode
    ||record.release.categoryCode!=='REGION_PRICE_AREA_BINDING'||record.release.releaseId!==response.bindingReleaseId
    ||record.data.priceAreaObjectId!==response.priceAreaObjectId||!response.priceAreaObjectId
    ||(query.priceAreaObjectId!==''&&query.priceAreaObjectId!==response.priceAreaObjectId)
    ||record.release.scopeType!==entry.sourceScope.scopeType||(record.release.ownerOemId??null)!==entry.sourceScope.ownerOemId)return {status:'UNRESOLVED',reason:'CATALOG_CONTENT_SCOPE_MISMATCH'};
  const selected=query.dimensions.countyObjectId||query.dimensions.cityObjectId||query.dimensions.provinceObjectId;
  if(!selected)return {status:'UNRESOLVED',reason:'CATALOG_ADMIN_PATH_INVALID'};
  const choice=result([record],{projection:'business-1',packageId:entry.packageId,formalRevision:entry.formalRevision},entry.sourceScope.countryCode,query.month,response.priceAreaObjectId);
  if(choice.status==='RESOLVED')choice.value.selectionContext!.selectedRegionObjectId=selected;
  return choice;
}

export function resolveScopedCatalog(view:ScopedCatalogView):CatalogResolution {
  const {response,query,sourceScope}=view;
  if(response.status==='STOPPED')return {status:'STOPPED',reason:'CATALOG_MONTH_STOPPED'};
  if(response.status==='AMBIGUOUS_MATCH')return {status:'AMBIGUOUS',reason:'CATALOG_MULTIPLE_CURRENT_VALUES'};
  if(response.status!=='RESOLVED'||!response.record)return {status:response.status==='UNRESOLVED'?'UNRESOLVED':'MISSING',reason:'CATALOG_NO_CURRENT_FORMAL_VALUE'};
  const record=response.record;
  if(response.priceAreaObjectId!==query.priceAreaObjectId
    ||record.release.scopeType!==sourceScope.scopeType||(record.release.ownerOemId??null)!==sourceScope.ownerOemId
    ||(response.countryCode!==undefined&&response.countryCode!==sourceScope.countryCode))return {status:'UNRESOLVED',reason:'CATALOG_CONTENT_SCOPE_MISMATCH'};
  // Reuse the original exact-value construction, not a synthetic installed catalog.
  return result([record],{projection:'business-1',packageId:view.packageId,formalRevision:view.formalRevision},sourceScope.countryCode,query.month,query.priceAreaObjectId);
}

export type GeoCatalogType = "proxy-tariffs" | "tou-plans";

export interface GeoQuery {
  catalogType?: GeoCatalogType;
  countryCode?: string;
  regionObjectId: string;
  priceAreaObjectId?: string;
  regionReleaseId?: string;
  gridAreaObjectId?: string | null;
  gridAreaReleaseId?: string | null;
  coverageType?: "COMBINATION" | "PROVINCE_DEFAULT";
  month: string;
  /** Only the region itself counts, without the default of its government seat. */
  exactRegion?: boolean;
}

export interface TouQuery {
  countryCode?: string;
  priceAreaObjectId: string;
  regionReleaseId?: string;
  gridAreaReleaseId?: string | null;
  month: string;
  city?: string;
  userCategory?: string;
  userType?: string;
  voltageLevel?: string;
  billingMode?: string | null;
}

export interface TariffQuery extends TouQuery {
  billingMode?: string | null;
  capacityBand?: string | null;
  taxIncluded?: boolean;
  priceComponent?: string | null;
}
export const proxyTariffDimensions=['userCategory','userType','voltageLevel','billingMode','capacityBand','taxIncluded','priceComponent'] as const;

export interface RetailTouTariffQuery {
  countryCode: string;
  priceAreaObjectId: string;
  month: string;
  usePurpose: "PRODUCTION";
  voltageBand: string;
}

// Calendar projection for display consumers only. Selection below compares explicit YYYY-MM.
export function chinaMonthWindow(month: string): { start: string; end: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("CATALOG_MONTH_INVALID");
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5));
  return { start: `${month}-01T00:00:00.000Z`,
    end: `${number === 12 ? year + 1 : year}-${String(number === 12 ? 1 : number + 1).padStart(2, "0")}-01T00:00:00.000Z` };
}
export function countryMonthWindow(month: string, _country: string, _catalog: VerifiedLocalCatalog) {
  return chinaMonthWindow(month);
}

export function inBusinessMonth(record: CatalogRecord, month: string): boolean {
  const r = record.release;
  return typeof r.businessMonth === "string" && r.businessMonth <= month
    && (r.businessEndMonth == null || month < r.businessEndMonth);
}
function stopped(record: CatalogRecord, month: string): boolean {
  return record.release.stoppedFromMonth != null && record.release.stoppedFromMonth <= month;
}
function checkQuery(country: string | undefined, month: string, catalog: Pick<VerifiedLocalCatalog,'contentScope'>): CatalogResolution | null {
  if (!country || !/^[A-Z]{2}$/.test(country)) return {status: "UNRESOLVED", reason: "CATALOG_COUNTRY_REQUIRED"};
  chinaMonthWindow(month);
  if (catalog.contentScope && catalog.contentScope.countryCode !== country)
    return {status: "UNRESOLVED", reason: "CATALOG_CONTENT_SCOPE_MISMATCH"};
  return null;
}
function result(records: CatalogRecord[], catalog: Pick<VerifiedLocalCatalog,'projection'|'packageId'|'formalRevision'>, countryCode: string, month: string,
  targetPriceAreaObjectId: string): CatalogResolution {
  const current = records.filter(r => inBusinessMonth(r, month));
  if (!current.length) return {status: "MISSING", reason: "CATALOG_NO_CURRENT_FORMAL_VALUE"};
  if (current.length !== 1) return {status: "AMBIGUOUS", reason: "CATALOG_MULTIPLE_CURRENT_VALUES"};
  const record = current[0]!;
  if (stopped(record, month)) return {status: "STOPPED", reason: "CATALOG_MONTH_STOPPED"};
  if (record.release.status !== "PUBLISHED") return {status: "MISSING", reason: "CATALOG_NO_CURRENT_FORMAL_VALUE"};
  const {release} = record;
  return {status: "RESOLVED", value: {
    ...(catalog.projection === "business-1" ? {business:{projection:"business-1" as const,formalRevision:catalog.formalRevision,record:JSON.parse(JSON.stringify(record))}} : {}),
    packageId: catalog.packageId, objectId: release.objectId, releaseId: release.releaseId,
    schemaVersion: release.schemaVersion, categoryCode: release.categoryCode, scopeType: release.scopeType,
    ...(release.ownerOemId ? {ownerOemId: release.ownerOemId} : {}),
    validFrom: release.validFrom, validTo: release.validTo, sourceRefs: JSON.parse(JSON.stringify(release.sourceRefs)),
    ...(record.sourceIssues ? {sourceIssues: JSON.parse(JSON.stringify(record.sourceIssues))} : {}),
    selectionContext: {countryCode, month, targetPriceAreaObjectId,
      sourcePriceAreaObjectId: String(record.data.priceAreaObjectId ?? targetPriceAreaObjectId)},
    data: JSON.parse(JSON.stringify(record.data)),
  }};
}
function scoped(records: CatalogRecord[], catalog: Pick<VerifiedLocalCatalog,'contentScope'>): CatalogRecord[] {
  return records.filter(r => !catalog.contentScope || (r.release.scopeType === catalog.contentScope.scopeType
    && (r.release.ownerOemId ?? null) === catalog.contentScope.ownerOemId));
}
/** A province or city with several price areas uses the area of its government seat, as the server does. */
export function resolveGeo(query: GeoQuery, catalog: import('./catalogTypes').GeoSelectionCatalog): CatalogResolution {
  const {exactRegion,...asked}=query,own=resolveRegionGeo(asked,catalog);
  const seat=exactRegion?undefined:catalog.regionSeats?.[query.regionObjectId];
  if(!seat||!(own.status==='AMBIGUOUS'||own.status==='MISSING'&&query.priceAreaObjectId))return own;
  const {regionReleaseId:_,...rest}=asked,seated=resolveRegionGeo({...rest,regionObjectId:seat},catalog);
  // Asking for one area only checks that it belongs here; another area keeps the first answer.
  return own.status==='AMBIGUOUS'||seated.status==='RESOLVED'?seated:own;
}
function resolveRegionGeo(query: GeoQuery, catalog: import('./catalogTypes').GeoSelectionCatalog): CatalogResolution {
  const invalid = checkQuery(query.countryCode, query.month, catalog); if (invalid) return invalid;
  const records = catalog["geo-grid"].records;
  const excluded = new Set(catalog.projection === "business-1" ? catalog["geo-grid"].selectionExclusions?.map(e=>e.releaseId) : []);
  const gap=(category:string,objectId:string,coverage?:string,record?:CatalogRecord):CatalogResolution|null=>{
    const absence=catalog["geo-grid"].absences?.find(a=>a.categoryCode===category && (a.scopeType ?? 'GLOBAL')==='GLOBAL'
      && a.ownerOemId == null && (category==='REGION_PRICE_AREA_BINDING'
        ? a.businessKey.regionObjectId===objectId && a.businessKey.coverageType===coverage : records.some(r=>r.release.categoryCode===category && r.release.objectId===objectId
          && (category==='ADMIN_REGION' ? a.businessKey.regionCode===r.data.regionCode : a.businessKey.priceAreaCode===r.data.priceAreaCode)))
      && a.validFrom.slice(0,7)<=query.month && (a.validTo==null || query.month<a.validTo.slice(0,7))
      && (!record || !((record.release.businessMonth != null && record.release.businessMonth > a.validFrom.slice(0,7))
        || (record.release.businessMonth != null && record.release.businessMonth >= a.validFrom.slice(0,7)
          && a.deletedReleaseId != null && record.release.releaseId !== a.deletedReleaseId))));
    return absence ? {status:absence.reason==='STOPPED'?'STOPPED':'MISSING',reason:'CATALOG_EXPLICIT_ABSENCE'} : null;
  };
  // Parent release IDs identify an object; select that object's explicit business-month
  // revision. A stale parent release must neither hide the current parent nor revive it.
  const path: CatalogRecord[] = [];
  let identity: string | undefined = query.regionObjectId;
  const seen = new Set<string>();
  while (identity) {
    if (seen.has(identity)) return {status:"MISSING",reason:"CATALOG_ADMIN_PATH_INVALID"};
    seen.add(identity);
    const versions = records.filter(r=>r.release.categoryCode === "ADMIN_REGION" && r.release.objectId === identity);
    if (!versions.length && catalog["geo-grid"].contractVersion !== "3.0.0") break;
    const current = versions.filter(r=>(r.release.businessMonth == null || r.release.businessMonth <= query.month)
      && (r.release.businessEndMonth == null || query.month < r.release.businessEndMonth) && !gap("ADMIN_REGION",identity!,undefined,r));
    if (!current.length) return gap("ADMIN_REGION",identity) ?? {status:"MISSING",reason:"CATALOG_NO_CURRENT_FORMAL_VALUE"};
    if (current.length !== 1) return {status:"AMBIGUOUS",reason:"CATALOG_MULTIPLE_CURRENT_VALUES"};
    const row=current[0]!;
    if (stopped(row,query.month)) return {status:"STOPPED",reason:"CATALOG_MONTH_STOPPED"};
    if (row.release.status !== "PUBLISHED" || row.data.active !== true) return {status:"MISSING",reason:"CATALOG_NO_CURRENT_FORMAL_VALUE"};
    path.push(row);
    const parent=row.data.parentRegionReleaseId;
    if (parent == null) break;
    identity=records.find(r=>r.release.categoryCode === "ADMIN_REGION" && r.release.releaseId === parent)?.release.objectId;
    if (!identity) return {status:"MISSING",reason:"CATALOG_ADMIN_PATH_INVALID"};
  }
  const root=path.find(r=>r.data.level === "COUNTRY");
  if(root && root.data.regionCode !== query.countryCode) return {status:"MISSING",reason:"CATALOG_COUNTRY_REGION_MISMATCH"};
  const bindings = records.filter(r => !excluded.has(r.release.releaseId) && r.release.scopeType === "GLOBAL"
    && r.release.categoryCode === "REGION_PRICE_AREA_BINDING" && inBusinessMonth(r, query.month)
    && !gap("REGION_PRICE_AREA_BINDING",r.data.regionObjectId,r.data.coverageType,r));
  const priceInheritance = query.countryCode === 'CN' && catalog['geo-grid'].contractVersion === '3.0.0';
  // TOU depends on formal GEO and policy validity, independently of monthly prices.
  const requiresPrice = priceInheritance && query.catalogType !== 'tou-plans';
  if(requiresPrice&&!catalog['proxy-tariffs'])return {status:'UNRESOLVED',reason:'CATALOG_PRICE_AVAILABILITY_UNREAD'};
  const availableArea = (id:string):boolean => (!requiresPrice || scoped(catalog['proxy-tariffs']?.records??[],catalog).some(r=>
    r.release.categoryCode==='PROXY_TARIFF' && r.release.status==='PUBLISHED' && inBusinessMonth(r,query.month)
    && !stopped(r,query.month) && r.data.billingPeriod===query.month && r.data.priceAreaObjectId===id
    && Array.isArray(r.data.rates) && r.data.rates.some((rate:any)=>rate.energyPrice!=null)))
    && (!priceInheritance || records.some(r=>r.release.categoryCode==='PRICE_AREA' && r.release.objectId===id && r.release.status==='PUBLISHED'
      && (r.release.businessMonth==null || r.release.businessMonth<=query.month) && (r.release.businessEndMonth==null || query.month<r.release.businessEndMonth)
      && !stopped(r,query.month) && !gap('PRICE_AREA',id,undefined,r)));
  let chosen: CatalogRecord[] = [];
  if (query.coverageType !== "PROVINCE_DEFAULT") {
    for (const id of path.length ? path.map(r=>r.release.objectId) : [query.regionObjectId]) {
      chosen=bindings.filter(r=>r.data.regionObjectId === id && r.data.coverageType === "COMBINATION" && (!priceInheritance || r.release.status==='PUBLISHED' && !stopped(r,query.month)) && availableArea(r.data.priceAreaObjectId));
      if(chosen.length) break;
      const missing=gap("REGION_PRICE_AREA_BINDING",id,"COMBINATION");if(missing && !priceInheritance)return missing;
    }
  }
  if(!chosen.length && query.coverageType !== "COMBINATION") {
    // Historical v1/v2 engineering packages allowed direct default bindings at a leaf.
    // Preserve that decoder behavior; v3/business packages use the formal province rule.
    const legacyDirect=catalog["geo-grid"].contractVersion !== "3.0.0" && bindings.some(r=>r.data.regionObjectId===query.regionObjectId && r.data.coverageType==='PROVINCE_DEFAULT');
    const province=legacyDirect ? query.regionObjectId : path.find(r=>r.data.level === "PROVINCE")?.release.objectId ?? query.regionObjectId;
    chosen=bindings.filter(r=>(r.data.regionObjectId === province && r.data.coverageType === "PROVINCE_DEFAULT")
      || (r.release.schemaVersion === "1.0.0" && (r.data.regionObjectId === query.regionObjectId
        || (query.regionReleaseId && r.data.regionReleaseId === query.regionReleaseId))));
    if(!chosen.length){const missing=gap("REGION_PRICE_AREA_BINDING",province,"PROVINCE_DEFAULT");if(missing)return missing;}
  }
  chosen=chosen.filter(r=>availableArea(r.data.priceAreaObjectId));
  // A selected city uses its own published binding; special county prices apply
  // when that county is selected. A province/default still requires precision.
  {
    const descends=(id:string):boolean=>{
      const visited=new Set<string>();
      while(id && !visited.has(id)) {
        if(id===query.regionObjectId)return true;
        visited.add(id);
        const candidates=records.filter(r=>r.release.categoryCode==='ADMIN_REGION' && r.release.objectId===id
          && (r.release.businessMonth == null || r.release.businessMonth <= query.month)
          && (r.release.businessEndMonth == null || query.month < r.release.businessEndMonth) && !gap("ADMIN_REGION",id,undefined,r));
        if(candidates.length!==1 || candidates[0]!.release.status!=='PUBLISHED' || stopped(candidates[0]!,query.month) || candidates[0]!.data.active!==true)return false;
        id=records.find(r=>r.release.releaseId===candidates[0]!.data.parentRegionReleaseId)?.release.objectId ?? '';
      }
      return false;
    };
    const descendantBindings=bindings.filter(r=>r.data.coverageType==='COMBINATION' && r.release.status==='PUBLISHED' && !stopped(r,query.month)
      && r.data.regionObjectId!==query.regionObjectId && descends(r.data.regionObjectId) && availableArea(r.data.priceAreaObjectId));
    if(query.priceAreaObjectId){
      const direct=chosen.filter(r=>r.data.priceAreaObjectId===query.priceAreaObjectId);
      chosen=direct; // A descendant-only aggregate has no exact binding for this project location.
    } else if(!(path[0]?.data.level==='CITY'&&chosen.length===1&&chosen[0]!.data.regionObjectId===query.regionObjectId&&chosen[0]!.data.coverageType==='COMBINATION')&&descendantBindings.some(r=>!chosen.some(c=>c.data.priceAreaObjectId===r.data.priceAreaObjectId)))
      return {status:'AMBIGUOUS',reason:'CATALOG_ADMIN_PATH_REQUIRES_DETAIL'};
  }
  chosen=chosen.filter(r=>(!query.priceAreaObjectId || r.data.priceAreaObjectId===query.priceAreaObjectId)
    && (query.gridAreaObjectId===undefined || r.data.gridAreaObjectId===query.gridAreaObjectId));
  const target = chosen[0]?.data.priceAreaObjectId;
  for (const [category, objectId] of [["PRICE_AREA", target], ["ADMIN_REGION", query.regionObjectId]]) {
    const all = records.filter(r => r.release.categoryCode === category && r.release.objectId === objectId);
    if (!all.length && catalog["geo-grid"].contractVersion !== "3.0.0") continue; // legacy package decoder only
    const current = all.filter(r => (r.release.businessMonth == null || r.release.businessMonth <= query.month)
      && (r.release.businessEndMonth == null || query.month < r.release.businessEndMonth) && !gap(category!,objectId!,undefined,r));
    if (!current.length && objectId){const missing=gap(category!,objectId);if(missing)return missing;}
    const usable = current.filter(r => !stopped(r, query.month));
    if (!usable.length) return current.length ? {status: "STOPPED", reason: "CATALOG_MONTH_STOPPED"}
      : {status: "MISSING", reason: "CATALOG_NO_CURRENT_FORMAL_VALUE"};
    if (usable.length > 1) return {status: "AMBIGUOUS", reason: "CATALOG_MULTIPLE_CURRENT_VALUES"};
    if (usable[0]!.release.status !== "PUBLISHED") return {status: "MISSING", reason: "CATALOG_NO_CURRENT_FORMAL_VALUE"};
  }
  const resolved=result(chosen, catalog, query.countryCode!, query.month, String(chosen[0]?.data.priceAreaObjectId ?? query.priceAreaObjectId ?? ""));
  if(resolved.status === 'RESOLVED' && path.length && catalog['geo-grid'].contractVersion === '3.0.0') resolved.value.selectionContext!.selectedRegionObjectId=query.regionObjectId;
  return resolved;
}
export function resolveTou(query: TouQuery, catalog: VerifiedLocalCatalog): CatalogResolution {
  const invalid = checkQuery(query.countryCode, query.month, catalog); if (invalid) return invalid;
  const chunk = catalog["tou-plans"];
  const mappings = (chunk.sourceMappings ?? []).filter(m => m.targetPriceAreaObjectId === query.priceAreaObjectId);
  if (mappings.length > 1) return {status: "AMBIGUOUS", reason: "CATALOG_TOU_SOURCE_AMBIGUOUS"};
  const source = mappings[0]?.sourcePriceAreaObjectId ?? query.priceAreaObjectId;
  if (chunk.records.some(r => r.release.categoryCode === "TOU_PLAN" && r.data.priceAreaObjectId === source
    && !["1.0.0", "2.0.0", "3.0.0", "4.0.0"].includes(r.release.schemaVersion)))
    return {status: "UNRESOLVED", reason: "CATALOG_TOU_VERSION_UNSUPPORTED"};
  const selected = result(scoped(chunk.records, catalog).filter(r => r.release.categoryCode === "TOU_PLAN" && ["3.0.0", "4.0.0"].includes(r.release.schemaVersion)
    && r.data.priceAreaObjectId === source), catalog, query.countryCode!, query.month, query.priceAreaObjectId);
  if (selected.status === "RESOLVED" && (!Array.isArray(selected.value.data.periods)
    || !selected.value.data.periods.some((p: any) => p.month === Number(query.month.slice(5)))))
    return {status: "MISSING", reason: "CATALOG_TOU_MONTH_MISSING"};
  return selected;
}
export function resolveProxyTariff(query: TariffQuery, catalog: VerifiedLocalCatalog): CatalogResolution {
  const invalid = checkQuery(query.countryCode, query.month, catalog); if (invalid) return invalid;
  const matches = scoped(catalog["proxy-tariffs"].records, catalog).filter(r => r.release.categoryCode === "PROXY_TARIFF"
    && r.data.priceAreaObjectId === query.priceAreaObjectId && r.data.billingPeriod === query.month
    && proxyTariffDimensions.every(k =>
      query[k as keyof TariffQuery] === undefined || query[k as keyof TariffQuery] === r.data[k]));
  return result(matches, catalog, query.countryCode!, query.month, query.priceAreaObjectId);
}
export function resolveRetailTouTariff(query: RetailTouTariffQuery, catalog: RetailSelectionCatalog): CatalogResolution {
  const invalid = checkQuery(query.countryCode, query.month, catalog); if (invalid) return invalid;
  const matches = scoped(catalog["retail-tou-tariffs"]?.records ?? [], catalog).filter(r => r.release.categoryCode === "RETAIL_TOU_TARIFF" && r.release.schemaVersion === "1.0.0"
    && r.data.countryCode === query.countryCode && r.data.priceAreaObjectId === query.priceAreaObjectId
    && r.data.billingPeriod === query.month && r.data.usePurpose === query.usePurpose && r.data.voltageBand === query.voltageBand);
  return result(matches, catalog, query.countryCode, query.month, query.priceAreaObjectId);
}
