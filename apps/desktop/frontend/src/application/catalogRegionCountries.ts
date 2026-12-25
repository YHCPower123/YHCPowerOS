import type { CatalogRecord } from "./catalogTypes";

export type PriceCountry = Readonly<{ code: string; label: string }>;
export type PriceRegion = Readonly<{ id: string; label: string }>;
export type PriceLocality = PriceRegion & Readonly<{ level: "CITY" | "DISTRICT" | "COUNTY" }>;

// One collator for all names: asking for the locale at every comparison costs more than the comparison.
const byName = new Intl.Collator("zh-CN");

export function activeCatalogRegions(records: readonly CatalogRecord[], businessMonth?: string): readonly CatalogRecord[] {
  if (businessMonth != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth)) throw new Error("CATALOG_MONTH_INVALID");
  const latest = new Map<string, CatalogRecord>();
  const ambiguous = new Set<string>();
  for (const item of records) {
    if (item.release.categoryCode !== "ADMIN_REGION") continue;
    const r = item.release;
    if (businessMonth == null && r.status !== "PUBLISHED") continue;
    if (businessMonth != null && ((r.businessMonth != null && r.businessMonth > businessMonth)
      || (r.businessEndMonth != null && businessMonth >= r.businessEndMonth)
      || (r.stoppedFromMonth != null && businessMonth >= r.stoppedFromMonth))) continue;
    const current = latest.get(r.objectId);
    if (!current || businessMonth == null) latest.set(r.objectId, item);
    else if (r.releaseId !== current.release.releaseId) ambiguous.add(r.objectId);
  }
  return [...latest.values()].filter(item => !ambiguous.has(item.release.objectId) && item.release.status === "PUBLISHED" && item.data.active === true);
}

export function catalogRegionCountries(records: readonly CatalogRecord[], businessMonth?: string): Readonly<{
  countries: readonly PriceCountry[];
  regionsByCountry: Readonly<Record<string, readonly PriceRegion[]>>;
  childrenByParent: Readonly<Record<string, readonly PriceLocality[]>>;
}> {
  const active = activeCatalogRegions(records, businessMonth);
  const countries = new Map<string, PriceCountry>();
  countries.set("CN", { code: "CN", label: "中国" });
  const countryByRelease = new Map<string, string>();
  for (const item of active) {
    if (item.data.level !== "COUNTRY" || typeof item.data.regionCode !== "string" || !item.data.regionCode.trim()) continue;
    countries.set(item.data.regionCode, { code: item.data.regionCode, label: String(item.data.displayName) });
    for (const release of records) if (release.release.objectId === item.release.objectId) countryByRelease.set(release.release.releaseId, item.data.regionCode);
  }
  const regionsByCountry: Record<string, PriceRegion[]> = Object.fromEntries([...countries.keys()].map(code => [code, []]));
  for (const item of active) {
    if (item.data.level !== "PROVINCE") continue;
    const parent = item.data.parentRegionReleaseId;
    const code = parent == null ? (String(item.data.regionCode).startsWith("CN_") ? "CN" : undefined) : countryByRelease.get(String(parent));
    if (!code || !regionsByCountry[code]) continue;
    regionsByCountry[code].push({ id: item.release.objectId, label: String(item.data.displayName) });
  }
  for (const regions of Object.values(regionsByCountry)) regions.sort((left, right) => byName.compare(left.label, right.label));
  const activeIds = new Set(active.map(item => item.release.objectId));
  const parentByRelease = new Map(records.filter(item => activeIds.has(item.release.objectId))
    .map(item => [item.release.releaseId, item.release.objectId]));
  const childrenByParent: Record<string, PriceLocality[]> = {};
  for (const item of active) {
    if (item.data.level !== "CITY" && item.data.level !== "DISTRICT" && item.data.level !== "COUNTY") continue;
    const parentId = parentByRelease.get(String(item.data.parentRegionReleaseId));
    if (!parentId) continue;
    (childrenByParent[parentId] ??= []).push({ id: item.release.objectId,
      label: String(item.data.displayName), level: item.data.level });
  }
  for (const children of Object.values(childrenByParent)) children.sort((left, right) => byName.compare(left.label, right.label));
  return {
    countries: [...countries.values()].sort((left, right) => left.code === "CN" ? -1 : right.code === "CN" ? 1 : byName.compare(left.label, right.label)),
    regionsByCountry,
    childrenByParent,
  };
}
