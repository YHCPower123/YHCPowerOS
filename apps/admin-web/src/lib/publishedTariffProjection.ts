import type { CatalogRecord } from "../api/catalog";

const tierNames = { SHARP: "sharp", PEAK: "peak", FLAT: "flat", VALLEY: "valley", DEEP_VALLEY: "deepValley" } as const;

// UI-only punctuation normalization for labels originating from monthly source
// tables. Exact catalog/source values remain unchanged and visible in audit.
export function normalizeTariffDimension(value: unknown): string {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/\(\)/g, "");
}

// The published v3 record remains unchanged in the catalog. These cell maps
// are an Admin UI projection, not a second persisted price record.
export function projectPublishedTariffRow(record: CatalogRecord): Record<string, unknown> {
  const data = record.data;
  const pricesCnyPerKwh: Record<string, unknown> = { sharp: null, peak: null, flat: null, valley: null, deepValley: null };
  for (const rate of Array.isArray(data.rates) ? data.rates : []) {
    if (typeof rate !== "object" || rate === null) continue;
    const entry = rate as Record<string, unknown>;
    const key = tierNames[String(entry.tierCode) as keyof typeof tierNames];
    if (key) pricesCnyPerKwh[key] = entry.energyPrice ?? null;
  }
  const componentsCnyPerKwh: Record<string, unknown> = {};
  for (const component of Array.isArray(data.components) ? data.components : []) {
    if (typeof component !== "object" || component === null) continue;
    const entry = component as Record<string, unknown>;
    if (typeof entry.componentCode === "string") componentsCnyPerKwh[entry.componentCode] = entry.energyPrice ?? null;
  }
  const proxyPurchase = data.sourceWorkbookSha256
    ? data.agencyPurchasePriceCnyPerKwh
    : componentsCnyPerKwh.AGENCY_PURCHASE_PRICE ?? componentsCnyPerKwh.proxyPurchase;
  if (proxyPurchase !== undefined) componentsCnyPerKwh.proxyPurchase = proxyPurchase;
  return { ...data,
    pricesCnyPerKwh, componentsCnyPerKwh, __releaseId: record.release.releaseId,
    __publishedAt: record.release.publishedAt, __status: record.release.status, __version: record.release.version };
}
