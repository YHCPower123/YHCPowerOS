import {indexPriceLibrary,freezeProjection} from "./priceLibraryIndex";
import { resolveGeo, resolveProxyTariff, resolveRetailTouTariff, resolveTou } from "./catalogResolver";
import type { CatalogRecord, ResolvedCatalogValue, VerifiedLocalCatalog } from "./catalogTypes";

export interface PriceLibraryQuery {
  countryCode?: string;
  regionObjectId: string;
  priceAreaObjectId?: string;
  year: number;
  month: string | null;
  city?: string;
  userCategory?: string;
  userType?: string;
  voltageLevel?: string;
  billingMode?: string;
  taxIncluded?: boolean;
}

export interface PriceLibraryTouRow {
  month: string;
  value: ResolvedCatalogValue;
  intervals: Array<{ month: number; dayTypeCode: string; startMinute: number; endMinute: number; tierCode: string; order: number }>;
}

export interface PriceLibraryTariffRow {
  month: string;
  value: ResolvedCatalogValue;
}

export interface PriceLibraryResult {
  priceAreaByMonth: Record<string,string>;
  touPriceAreaByMonth?: Record<string,string>;
  geoAmbiguousMonths: string[];
  priceAreaObjectId: string | null;
  tou: PriceLibraryTouRow[];
  tariff: PriceLibraryTariffRow[];
  retail: PriceLibraryTariffRow[];
  copyRecordIds: { tou: string[]; tariff: string[] };
  ambiguous: string[];
}

function months(query: PriceLibraryQuery): string[] {
  if (!Number.isInteger(query.year) || query.year < 2000 || query.year > 9999) throw new Error("PRICE_LIBRARY_YEAR_INVALID");
  if (query.month !== null) {
    if (query.month !== `${query.year}-${query.month.slice(5)}` || !/^\d{4}-(0[1-9]|1[0-2])$/.test(query.month))
      throw new Error("PRICE_LIBRARY_MONTH_INVALID");
    return [query.month];
  }
  return Array.from({ length: 12 }, (_, index) => `${query.year}-${String(index + 1).padStart(2, "0")}`);
}

function matchDimension(selected: string | undefined, recordValue: unknown): boolean {
  return selected === undefined || selected === recordValue;
}

function matchList(selected: string | undefined, recordValue: unknown): boolean {
  return selected === undefined || (Array.isArray(recordValue) && (recordValue.length === 0 || recordValue.includes(selected) || recordValue.includes("ALL")));
}

function firstMatching(values: unknown, selected: string | undefined): string | undefined {
  if (selected !== undefined) return selected;
  return Array.isArray(values) ? values.find((value): value is string => typeof value === "string" && value !== "ALL") : undefined;
}

function candidateRows(records: CatalogRecord[], area: string, month: string, query: PriceLibraryQuery, kind: "tou" | "tariff"): CatalogRecord[] {
  return records.filter((row) => {
    if (row.release.status !== "PUBLISHED" || !(kind === "tou" ? ["3.0.0", "4.0.0"] : ["3.0.0"]).includes(row.release.schemaVersion)) return false;
    const data = row.data;
    if (data.priceAreaObjectId !== area) return false;
    if (kind === "tariff") return data.billingPeriod === month
      && matchDimension(query.userCategory, data.userCategory)
      && matchDimension(query.userType, data.userType) && matchDimension(query.voltageLevel, data.voltageLevel)
      && matchDimension(query.billingMode, data.billingMode)
      && (query.taxIncluded === undefined || query.taxIncluded === data.taxIncluded);
    // Price classifications do not constrain the region's TOU schedule.
    return Array.isArray(data.periods) && data.periods.some((period: Record<string, unknown>) => period.month === Number(month.slice(5)));
  });
}

export function projectPriceLibrary(catalog: VerifiedLocalCatalog, query: PriceLibraryQuery): PriceLibraryResult {
  if (!query.countryCode)
    throw new Error("CATALOG_COUNTRY_REQUIRED");
  const result: PriceLibraryResult = { priceAreaByMonth: {}, touPriceAreaByMonth: {}, geoAmbiguousMonths: [], priceAreaObjectId: null, tou: [], tariff: [], retail: [],
    copyRecordIds: { tou: [], tariff: [] }, ambiguous: [] };
  const seenTou = new Set<string>();
  const seenTariff = new Set<string>();
  const seenRetail = new Set<string>();
  const countryCode = query.countryCode;
  for (const month of months(query)) {
    const selection = { countryCode, regionObjectId: query.regionObjectId, month,
      ...(query.priceAreaObjectId ? { priceAreaObjectId: query.priceAreaObjectId } : {}) };
    const touGeo = resolveGeo({...selection, catalogType: "tou-plans"}, catalog);
    if (touGeo.status === "AMBIGUOUS") result.geoAmbiguousMonths.push(month);
    if (touGeo.status === "RESOLVED" && typeof touGeo.value.data.priceAreaObjectId === "string") {
      const area = touGeo.value.data.priceAreaObjectId;
      result.touPriceAreaByMonth![month] = area;
      const mappings = (catalog["tou-plans"].sourceMappings ?? []).filter((item) => item.targetPriceAreaObjectId === area);
      if (mappings.length > 1) result.ambiguous.push(`${month}:TOU_SOURCE`);
      const touSourceArea = mappings[0]?.sourcePriceAreaObjectId ?? area;
      for (const candidate of mappings.length > 1 ? [] : candidateRows(catalog["tou-plans"].records, touSourceArea, month, query, "tou")) {
        const data = candidate.data;
        const city = firstMatching(data.applicableCities, query.city);
        const resolved = resolveTou({ countryCode, priceAreaObjectId: area, month,
          ...(city ? { city } : {}),
        }, catalog);
        if (resolved.status === "AMBIGUOUS") { result.ambiguous.push(`${month}:TOU_PLAN`); continue; }
        if (resolved.status !== "RESOLVED" || resolved.value.releaseId !== candidate.release.releaseId) continue;
        const key = `${month}:${resolved.value.releaseId}`;
        if (seenTou.has(key)) continue;
        seenTou.add(key);
        const intervals = Array.isArray(resolved.value.data.periods) ? resolved.value.data.periods.filter((part: Record<string, unknown>) => part.month === Number(month.slice(5))) : [];
        result.tou.push({ month, value: resolved.value, intervals });
        if (!result.copyRecordIds.tou.includes(resolved.value.releaseId)) result.copyRecordIds.tou.push(resolved.value.releaseId);
      }
    }
    const geo = resolveGeo(selection, catalog);
    if (geo.status !== "RESOLVED") {
      if (geo.status === "AMBIGUOUS" && !result.geoAmbiguousMonths.includes(month)) result.geoAmbiguousMonths.push(month);
      continue;
    }
    const area = geo.value.data.priceAreaObjectId;
    if (typeof area !== "string" || (query.priceAreaObjectId && area !== query.priceAreaObjectId)) continue;
    result.priceAreaByMonth[month] = area;
    for (const candidate of candidateRows(catalog["proxy-tariffs"].records, area, month, query, "tariff")) {
      const data = candidate.data;
      const resolved = resolveProxyTariff({ countryCode, priceAreaObjectId: area, month,
        ...(["city", "userCategory", "userType", "voltageLevel", "billingMode", "taxIncluded", "priceComponent"] as const)
          .reduce((values, key) => data[key] === undefined ? values : { ...values, [key]: data[key] }, {}),
      }, catalog);
      if (resolved.status === "AMBIGUOUS") { result.ambiguous.push(`${month}:PROXY_TARIFF`); continue; }
      if (resolved.status !== "RESOLVED" || resolved.value.releaseId !== candidate.release.releaseId) continue;
      const key = `${month}:${resolved.value.releaseId}`;
      if (seenTariff.has(key)) continue;
      seenTariff.add(key);
      result.tariff.push({ month, value: resolved.value });
      if (!result.copyRecordIds.tariff.includes(resolved.value.releaseId)) result.copyRecordIds.tariff.push(resolved.value.releaseId);
    }
    for (const candidate of catalog["retail-tou-tariffs"]?.records ?? []) {
      if (candidate.release.status !== "PUBLISHED" || candidate.release.categoryCode !== "RETAIL_TOU_TARIFF"
        || candidate.data.countryCode !== countryCode || candidate.data.priceAreaObjectId !== area
        || candidate.data.billingPeriod !== month || candidate.data.usePurpose !== "PRODUCTION"
        || (query.voltageLevel && candidate.data.voltageBand !== query.voltageLevel)) continue;
      const resolved = resolveRetailTouTariff({ countryCode, priceAreaObjectId: area, month,
        usePurpose: "PRODUCTION", voltageBand: String(candidate.data.voltageBand) }, catalog);
      if (resolved.status === "AMBIGUOUS") { result.ambiguous.push(`${month}:RETAIL_TOU_TARIFF`); continue; }
      if (resolved.status !== "RESOLVED" || resolved.value.releaseId !== candidate.release.releaseId) continue;
      const key = `${month}:${resolved.value.releaseId}`;
      if (seenRetail.has(key)) continue;
      seenRetail.add(key);
      result.retail.push({ month, value: resolved.value });
    }
  }
  const areas=[...new Set([...Object.values(result.priceAreaByMonth),...Object.values(result.touPriceAreaByMonth ?? {})])];
  result.priceAreaObjectId=areas.length===1?areas[0]!:null;
  return result;
}

/** One immutable catalog generation per UI consumer; replacement creates a new cache.
 * No authorization decisions are cached. Results cannot mutate the owned snapshot. */
export function createPriceLibraryProjector(catalog:VerifiedLocalCatalog):(query:PriceLibraryQuery)=>PriceLibraryResult {
 const indexed=indexPriceLibrary(catalog),results=new Map<string,PriceLibraryResult>();
 return query=>{
  const key=JSON.stringify(query,Object.keys(query).sort());
  const hit=results.get(key);if(hit){results.delete(key);results.set(key,hit);return hit;}
  const result=freezeProjection(projectPriceLibrary(indexed(query.regionObjectId),query));
  if(results.size>=64)results.delete(results.keys().next().value!);
  results.set(key,result);return result;
 };
}
