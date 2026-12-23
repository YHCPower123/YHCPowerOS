import {
  CatalogContractValidationError,
  parseCatalogReleaseEnvelope,
  type CatalogReleaseEnvelope,
} from "./catalogCore.ts";

export const TIER_CODES = ["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"] as const;
export type TierCode = (typeof TIER_CODES)[number];
export type CatalogIssueSeverity = "BLOCK" | "WARNING" | "INFO";
export type CatalogValidationIssue = Readonly<{
  severity: CatalogIssueSeverity;
  code: string;
  message: string;
  fieldPath: string;
}>;
export type TouPeriod = Readonly<{
  month: number;
  dayTypeCode: string;
  startMinute: number;
  endMinute: number;
  tierCode: TierCode;
  order: number;
}>;
export type TouPlanData = Readonly<{
  regionReleaseId: string;
  gridAreaReleaseId: string | null;
  displayName: string;
  userCategoryCode: string;
  voltageLevelCode: string;
  periods: readonly TouPeriod[];
}>;
export type TouPlanReleaseRecord = Readonly<{ release: CatalogReleaseEnvelope; data: TouPlanData }>;
export type TouPlanDataV2 = Readonly<{
  regionReleaseId: string;
  gridAreaReleaseId: string | null;
  displayName: string;
  applicableCities: readonly string[];
  applicableUserCategories: readonly string[];
  applicableUserTypes: readonly string[];
  periods: readonly TouPeriod[];
}>;
export type TouPlanReleaseRecordV2 = Readonly<{ release: CatalogReleaseEnvelope; data: TouPlanDataV2 }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const fail = (field: string): never => { throw new CatalogContractValidationError(field); };
function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fail(field);
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, names: readonly string[], field: string): void {
  const keys = Object.keys(value);
  if (keys.length !== names.length || keys.some((key) => !names.includes(key))) fail(field);
}
function string(value: unknown, field: string): string {
  return typeof value === "string" && value.trim() ? value : fail(field);
}
function code(value: unknown, field: string): string {
  const result = string(value, field);
  return CODE.test(result) ? result : fail(field);
}
function uuid(value: unknown, field: string): string {
  const result = string(value, field);
  return UUID.test(result) ? result : fail(field);
}
function integer(value: unknown, min: number, max: number, field: string): number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max
    ? value as number : fail(field);
}

export function parseTouPlanRelease(input: unknown): TouPlanReleaseRecord {
  const root = object(input, "/");
  exact(root, ["release", "data"], "/");
  const release = parseCatalogReleaseEnvelope(root.release);
  if (release.categoryCode !== "TOU_PLAN" || release.schemaVersion !== "1.0.0") fail("/release/schemaVersion");
  const raw = object(root.data, "/data");
  exact(raw, ["regionReleaseId", "gridAreaReleaseId", "displayName", "userCategoryCode", "voltageLevelCode", "periods"], "/data");
  if (!Array.isArray(raw.periods) || raw.periods.length === 0) fail("/data/periods");
  const rawPeriods = raw.periods as unknown[];
  const periods = rawPeriods.map((item, index): TouPeriod => {
    const path = `/data/periods/${index}`;
    const value = object(item, path);
    exact(value, ["month", "dayTypeCode", "startMinute", "endMinute", "tierCode", "order"], path);
    const startMinute = integer(value.startMinute, 0, 1439, `${path}/startMinute`);
    const endMinute = integer(value.endMinute, 1, 1440, `${path}/endMinute`);
    if (endMinute <= startMinute) fail(`${path}/endMinute`);
    const tierCode = string(value.tierCode, `${path}/tierCode`);
    if (!TIER_CODES.includes(tierCode as TierCode)) fail(`${path}/tierCode`);
    return {
      month: integer(value.month, 1, 12, `${path}/month`),
      dayTypeCode: code(value.dayTypeCode, `${path}/dayTypeCode`),
      startMinute,
      endMinute,
      tierCode: tierCode as TierCode,
      order: integer(value.order, 1, Number.MAX_SAFE_INTEGER, `${path}/order`),
    };
  });
  if (new Set(periods.map((period) => period.order)).size !== periods.length) fail("/data/periods/order");
  return {
    release,
    data: {
      regionReleaseId: uuid(raw.regionReleaseId, "/data/regionReleaseId"),
      gridAreaReleaseId: raw.gridAreaReleaseId === null ? null : uuid(raw.gridAreaReleaseId, "/data/gridAreaReleaseId"),
      displayName: string(raw.displayName, "/data/displayName"),
      userCategoryCode: code(raw.userCategoryCode, "/data/userCategoryCode"),
      voltageLevelCode: code(raw.voltageLevelCode, "/data/voltageLevelCode"),
      periods,
    },
  };
}

function strings(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value)) fail(field);
  const items = value as unknown[];
  const result = items.map((item: unknown, index: number) => string(item, `${field}/${index}`));
  if (new Set(result).size !== result.length) fail(field);
  return result;
}

export function parseTouPlanReleaseV2(input: unknown): TouPlanReleaseRecordV2 {
  const root = object(input, "/"); exact(root, ["release", "data"], "/");
  const release = parseCatalogReleaseEnvelope(root.release);
  if (release.categoryCode !== "TOU_PLAN" || release.schemaVersion !== "2.0.0") fail("/release/schemaVersion");
  const raw = object(root.data, "/data");
  exact(raw, ["regionReleaseId", "gridAreaReleaseId", "displayName", "applicableCities", "applicableUserCategories", "applicableUserTypes", "periods"], "/data");
  if (!Array.isArray(raw.periods)) fail("/data/periods");
  const periodItems = raw.periods as unknown[];
  const periods = periodItems.map((item: unknown, index: number): TouPeriod => {
    const path = `/data/periods/${index}`; const value = object(item, path);
    exact(value, ["month", "dayTypeCode", "startMinute", "endMinute", "tierCode", "order"], path);
    const startMinute = integer(value.startMinute, 0, 1439, `${path}/startMinute`); const endMinute = integer(value.endMinute, 1, 1440, `${path}/endMinute`);
    if (endMinute <= startMinute) fail(`${path}/endMinute`);
    const tierCode = string(value.tierCode, `${path}/tierCode`); if (!TIER_CODES.includes(tierCode as TierCode)) fail(`${path}/tierCode`);
    return { month: integer(value.month, 1, 12, `${path}/month`), dayTypeCode: code(value.dayTypeCode, `${path}/dayTypeCode`), startMinute, endMinute, tierCode: tierCode as TierCode, order: integer(value.order, 1, Number.MAX_SAFE_INTEGER, `${path}/order`) };
  });
  if (new Set(periods.map((period: TouPeriod) => period.order)).size !== periods.length) fail("/data/periods/order");
  return { release, data: { regionReleaseId: uuid(raw.regionReleaseId, "/data/regionReleaseId"), gridAreaReleaseId: raw.gridAreaReleaseId === null ? null : uuid(raw.gridAreaReleaseId, "/data/gridAreaReleaseId"), displayName: string(raw.displayName, "/data/displayName"), applicableCities: strings(raw.applicableCities, "/data/applicableCities"), applicableUserCategories: strings(raw.applicableUserCategories, "/data/applicableUserCategories"), applicableUserTypes: strings(raw.applicableUserTypes, "/data/applicableUserTypes"), periods } };
}

export function validateTouPlan(record: TouPlanReleaseRecord | TouPlanReleaseRecordV2): readonly CatalogValidationIssue[] {
  const issues: CatalogValidationIssue[] = [];
  if ("applicableCities" in record.data) {
    if (record.data.periods.length === 0) issues.push({ severity: "WARNING", code: "TOU_PERIOD_NOT_PROVIDED", message: "The administrator published an explicit empty TOU table.", fieldPath: "/data/periods" });
    if (record.data.applicableCities.length === 0 || record.data.applicableUserCategories.length === 0 || record.data.applicableUserTypes.length === 0) issues.push({ severity: "WARNING", code: "TOU_APPLICABILITY_UNSPECIFIED", message: "One or more TOU applicability dimensions were published empty.", fieldPath: "/data" });
  }
  const months = new Set(record.data.periods.map((period) => period.month));
  if (months.size < 12) issues.push({ severity: "WARNING", code: "TOU_MONTH_COVERAGE_PARTIAL", message: "TOU plan covers fewer than twelve months.", fieldPath: "/data/periods" });
  const groups = new Map<string, TouPeriod[]>();
  for (const period of record.data.periods) {
    const key = `${period.month}:${period.dayTypeCode}`;
    groups.set(key, [...(groups.get(key) ?? []), period]);
  }
  for (const periods of groups.values()) {
    const ordered = [...periods].sort((a, b) => a.startMinute - b.startMinute || a.order - b.order);
    let cursor = 0;
    for (const period of ordered) {
      if (period.startMinute < cursor) issues.push({ severity: "BLOCK", code: "TOU_PERIOD_OVERLAP", message: "TOU periods overlap for the same month and day type.", fieldPath: "/data/periods" });
      if (period.startMinute > cursor) issues.push({ severity: "WARNING", code: "TOU_PERIOD_GAP", message: "TOU periods do not cover the full day.", fieldPath: "/data/periods" });
      cursor = Math.max(cursor, period.endMinute);
    }
    if (cursor < 1440) issues.push({ severity: "WARNING", code: "TOU_PERIOD_GAP", message: "TOU periods do not cover the full day.", fieldPath: "/data/periods" });
  }
  return issues;
}
