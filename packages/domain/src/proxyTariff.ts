import { CatalogContractValidationError, parseCatalogReleaseEnvelope, type CatalogReleaseEnvelope } from "./catalogCore.ts";
import { TIER_CODES, type CatalogValidationIssue, type TierCode, type TouPlanReleaseRecord, type TouPlanReleaseRecordV2 } from "./touPeriod.ts";

export type ProxyTariffRate = Readonly<{ tierCode: TierCode; energyPrice: number }>;
export type ProxyTariffData = Readonly<{
  regionReleaseId: string;
  gridAreaReleaseId: string | null;
  userCategoryCode: string;
  voltageLevelCode: string;
  billingPeriod: string;
  touPlanReleaseId: string;
  currency: "CNY";
  energyUnit: "CNY/kWh";
  taxIncluded: boolean;
  rates: readonly ProxyTariffRate[];
}>;
export type ProxyTariffReleaseRecord = Readonly<{ release: CatalogReleaseEnvelope; data: ProxyTariffData }>;
export type ProxyTariffComponent = Readonly<{ componentCode: string; energyPrice: number }>;
export type ProxyTariffDataV2 = Readonly<{
  regionReleaseId: string; gridAreaReleaseId: string | null; city: string | null; gridZone: string | null; userCategory: string | null; userType: string | null;
  voltageLevel: string | null; billingMode: string | null; capacityBand: string | null; billingPeriod: string | null; touPlanReleaseId: string | null;
  currency: "CNY"; energyUnit: "CNY/kWh"; taxIncluded: boolean; rates: readonly ProxyTariffRate[];
  capacityPriceCnyPerKvaMonth: number | null; demandPriceCnyPerKwMonth: number | null; components: readonly ProxyTariffComponent[];
  priceComponent: string | null; dataStatus: string | null; sourceLevel: string | null; sourceName: string | null; sourceUrl: string | null; publishDate: string | null; collectDate: string | null;
}>;
export type ProxyTariffReleaseRecordV2 = Readonly<{ release: CatalogReleaseEnvelope; data: ProxyTariffDataV2 }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const BILLING = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const fail = (field: string): never => { throw new CatalogContractValidationError(field); };
function object(value: unknown, field: string): Record<string, unknown> { if (value === null || typeof value !== "object" || Array.isArray(value)) return fail(field); return value as Record<string, unknown>; }
function exact(v: Record<string, unknown>, fields: readonly string[], path: string) { if (Object.keys(v).length !== fields.length || Object.keys(v).some((k) => !fields.includes(k))) fail(path); }
function text(v: unknown, field: string): string { return typeof v === "string" && v.trim() ? v : fail(field); }
function uuid(v: unknown, field: string): string { const x = text(v, field); return UUID.test(x) ? x : fail(field); }
function code(v: unknown, field: string): string { const x = text(v, field); return CODE.test(x) ? x : fail(field); }
function nonNegativeNumber(v: unknown, field: string): number { return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fail(field); }
function finiteNumber(v: unknown, field: string): number { return typeof v === "number" && Number.isFinite(v) ? v : fail(field); }
function nullableText(v: unknown, field: string): string | null { return v === null ? null : text(v, field); }
function nullableUuid(v: unknown, field: string): string | null { return v === null ? null : uuid(v, field); }
function nullablePrice(v: unknown, field: string): number | null { return v === null ? null : nonNegativeNumber(v, field); }

export function parseProxyTariffRelease(input: unknown): ProxyTariffReleaseRecord {
  const root = object(input, "/"); exact(root, ["release", "data"], "/");
  const release = parseCatalogReleaseEnvelope(root.release);
  if (release.categoryCode !== "PROXY_TARIFF" || release.schemaVersion !== "1.0.0") fail("/release/schemaVersion");
  const raw = object(root.data, "/data");
  exact(raw, ["regionReleaseId", "gridAreaReleaseId", "userCategoryCode", "voltageLevelCode", "billingPeriod", "touPlanReleaseId", "currency", "energyUnit", "taxIncluded", "rates"], "/data");
  if (!Array.isArray(raw.rates) || raw.rates.length === 0) fail("/data/rates");
  const seen = new Set<string>();
  const rawRates = raw.rates as unknown[];
  const rates = rawRates.map((item, index): ProxyTariffRate => {
    const path = `/data/rates/${index}`; const value = object(item, path); exact(value, ["tierCode", "energyPrice"], path);
    const tier = text(value.tierCode, `${path}/tierCode`);
    if (!TIER_CODES.includes(tier as TierCode) || seen.has(tier)) fail(`${path}/tierCode`);
    seen.add(tier);
    const energyPrice = nonNegativeNumber(value.energyPrice, `${path}/energyPrice`);
    return { tierCode: tier as TierCode, energyPrice };
  });
  const billingPeriod = text(raw.billingPeriod, "/data/billingPeriod"); if (!BILLING.test(billingPeriod)) fail("/data/billingPeriod");
  if (raw.currency !== "CNY") fail("/data/currency"); if (raw.energyUnit !== "CNY/kWh") fail("/data/energyUnit"); if (typeof raw.taxIncluded !== "boolean") fail("/data/taxIncluded");
  const taxIncluded = raw.taxIncluded as boolean;
  return { release, data: { regionReleaseId: uuid(raw.regionReleaseId, "/data/regionReleaseId"), gridAreaReleaseId: raw.gridAreaReleaseId === null ? null : uuid(raw.gridAreaReleaseId, "/data/gridAreaReleaseId"), userCategoryCode: code(raw.userCategoryCode, "/data/userCategoryCode"), voltageLevelCode: code(raw.voltageLevelCode, "/data/voltageLevelCode"), billingPeriod, touPlanReleaseId: uuid(raw.touPlanReleaseId, "/data/touPlanReleaseId"), currency: "CNY", energyUnit: "CNY/kWh", taxIncluded, rates } };
}

export function parseProxyTariffReleaseV2(input: unknown): ProxyTariffReleaseRecordV2 {
  const root = object(input, "/"); exact(root, ["release", "data"], "/"); const release = parseCatalogReleaseEnvelope(root.release);
  if (release.categoryCode !== "PROXY_TARIFF" || release.schemaVersion !== "2.0.0") fail("/release/schemaVersion");
  const raw = object(root.data, "/data"); const fields = ["regionReleaseId","gridAreaReleaseId","city","gridZone","userCategory","userType","voltageLevel","billingMode","capacityBand","billingPeriod","touPlanReleaseId","currency","energyUnit","taxIncluded","rates","capacityPriceCnyPerKvaMonth","demandPriceCnyPerKwMonth","components","priceComponent","dataStatus","sourceLevel","sourceName","sourceUrl","publishDate","collectDate"] as const; exact(raw, fields, "/data");
  if (!Array.isArray(raw.rates)) fail("/data/rates"); const rateSeen = new Set<string>();
  const rateItems=raw.rates as unknown[];
  const rates = rateItems.map((item:unknown, index:number): ProxyTariffRate => { const path=`/data/rates/${index}`; const value=object(item,path); exact(value,["tierCode","energyPrice"],path); const tier=text(value.tierCode,`${path}/tierCode`); if(!TIER_CODES.includes(tier as TierCode)||rateSeen.has(tier)) fail(`${path}/tierCode`); rateSeen.add(tier); return {tierCode:tier as TierCode,energyPrice:nonNegativeNumber(value.energyPrice,`${path}/energyPrice`)}; });
  if (!Array.isArray(raw.components)) fail("/data/components"); const componentSeen=new Set<string>();
  const componentItems=raw.components as unknown[];
  const components=componentItems.map((item:unknown,index:number):ProxyTariffComponent=>{const path=`/data/components/${index}`;const value=object(item,path);exact(value,["componentCode","energyPrice"],path);const componentCode=text(value.componentCode,`${path}/componentCode`);if(componentSeen.has(componentCode))fail(`${path}/componentCode`);componentSeen.add(componentCode);return{componentCode,energyPrice:finiteNumber(value.energyPrice,`${path}/energyPrice`)};});
  const billingPeriod=nullableText(raw.billingPeriod,"/data/billingPeriod");if(billingPeriod!==null&&!BILLING.test(billingPeriod))fail("/data/billingPeriod");if(raw.currency!=="CNY")fail("/data/currency");if(raw.energyUnit!=="CNY/kWh")fail("/data/energyUnit");if(typeof raw.taxIncluded!=="boolean")fail("/data/taxIncluded");
  const taxIncluded=raw.taxIncluded as boolean;
  return {release,data:{regionReleaseId:uuid(raw.regionReleaseId,"/data/regionReleaseId"),gridAreaReleaseId:raw.gridAreaReleaseId===null?null:uuid(raw.gridAreaReleaseId,"/data/gridAreaReleaseId"),city:nullableText(raw.city,"/data/city"),gridZone:nullableText(raw.gridZone,"/data/gridZone"),userCategory:nullableText(raw.userCategory,"/data/userCategory"),userType:nullableText(raw.userType,"/data/userType"),voltageLevel:nullableText(raw.voltageLevel,"/data/voltageLevel"),billingMode:nullableText(raw.billingMode,"/data/billingMode"),capacityBand:nullableText(raw.capacityBand,"/data/capacityBand"),billingPeriod,touPlanReleaseId:nullableUuid(raw.touPlanReleaseId,"/data/touPlanReleaseId"),currency:"CNY",energyUnit:"CNY/kWh",taxIncluded,rates,capacityPriceCnyPerKvaMonth:nullablePrice(raw.capacityPriceCnyPerKvaMonth,"/data/capacityPriceCnyPerKvaMonth"),demandPriceCnyPerKwMonth:nullablePrice(raw.demandPriceCnyPerKwMonth,"/data/demandPriceCnyPerKwMonth"),components,priceComponent:nullableText(raw.priceComponent,"/data/priceComponent"),dataStatus:nullableText(raw.dataStatus,"/data/dataStatus"),sourceLevel:nullableText(raw.sourceLevel,"/data/sourceLevel"),sourceName:nullableText(raw.sourceName,"/data/sourceName"),sourceUrl:nullableText(raw.sourceUrl,"/data/sourceUrl"),publishDate:nullableText(raw.publishDate,"/data/publishDate"),collectDate:nullableText(raw.collectDate,"/data/collectDate")}};
}

export function validateProxyTariff(tariff: ProxyTariffReleaseRecord | ProxyTariffReleaseRecordV2, tou: TouPlanReleaseRecord | TouPlanReleaseRecordV2 | null): readonly CatalogValidationIssue[] {
  const v2 = "city" in tariff.data;
  if (tou === null || tariff.data.touPlanReleaseId !== tou.release.releaseId) {
    const issues: CatalogValidationIssue[] = [{ severity: v2 ? "WARNING" : "BLOCK", code: v2 ? "TOU_RELEASE_NOT_LINKED" : "TOU_RELEASE_NOT_FOUND", message: v2 ? "No exact TOU release is linked; the published tariff remains available as partial catalog data." : "The exact referenced TOU release is unavailable.", fieldPath: "/data/touPlanReleaseId" }];
    if (!v2) return issues;
    const data = tariff.data as ProxyTariffDataV2;
    for (const field of ["city","gridZone","userCategory","userType","voltageLevel","billingMode","billingPeriod"] as const) if (data[field] === null) issues.push({ severity: "WARNING", code: "TARIFF_DIMENSION_UNSPECIFIED", message: `${field} is not supplied in this published partial tariff.`, fieldPath: `/data/${field}` });
    if (data.rates.length === 0) issues.push({ severity: "WARNING", code: "TARIFF_RATE_NOT_PROVIDED", message: "No energy-price tier is supplied in this published partial tariff.", fieldPath: "/data/rates" });
    return issues;
  }
  const issues: CatalogValidationIssue[] = [];
  let mismatch = tariff.release.scopeType !== tou.release.scopeType || tariff.release.ownerOemId !== tou.release.ownerOemId || tariff.data.regionReleaseId !== tou.data.regionReleaseId || tariff.data.gridAreaReleaseId !== tou.data.gridAreaReleaseId;
  if ("userCategoryCode" in tariff.data && "userCategoryCode" in tou.data) mismatch ||= tariff.data.userCategoryCode !== tou.data.userCategoryCode || tariff.data.voltageLevelCode !== tou.data.voltageLevelCode;
  else if ("userCategory" in tariff.data && "applicableUserCategories" in tou.data) mismatch ||= tariff.data.userCategory === null || tariff.data.userType === null || !tou.data.applicableUserCategories.includes(tariff.data.userCategory) || !tou.data.applicableUserTypes.includes(tariff.data.userType);
  else mismatch = true;
  const severity: "BLOCK" | "WARNING" = v2 ? "WARNING" : "BLOCK";
  if (mismatch) issues.push({ severity, code: "CATALOG_SCOPE_MISMATCH", message: "Tariff and TOU applicability do not match.", fieldPath: "/data/touPlanReleaseId" });
  if (v2) {
    const data = tariff.data as ProxyTariffDataV2;
    for (const field of ["city","gridZone","userCategory","userType","voltageLevel","billingMode","billingPeriod"] as const) if (data[field] === null) issues.push({ severity: "WARNING", code: "TARIFF_DIMENSION_UNSPECIFIED", message: `${field} is not supplied in this published partial tariff.`, fieldPath: `/data/${field}` });
    if (data.rates.length === 0) issues.push({ severity: "WARNING", code: "TARIFF_RATE_NOT_PROVIDED", message: "No energy-price tier is supplied in this published partial tariff.", fieldPath: "/data/rates" });
    if (data.billingPeriod === null) return issues;
  }
  const billingPeriod = tariff.data.billingPeriod;
  if (billingPeriod === null) return issues;
  const month = Number(billingPeriod.slice(5));
  const required = new Set(tou.data.periods.filter((p) => p.month === month).map((p) => p.tierCode));
  if (required.size === 0) issues.push({ severity, code: "TOU_BILLING_MONTH_UNCOVERED", message: "Referenced TOU has no periods for the tariff billing month.", fieldPath: "/data/billingPeriod" });
  const available = new Set(tariff.data.rates.map((r) => r.tierCode));
  for (const tier of required) if (!available.has(tier)) issues.push({ severity, code: "TARIFF_RATE_MISSING", message: `Missing rate for ${tier}.`, fieldPath: "/data/rates" });
  return issues;
}
