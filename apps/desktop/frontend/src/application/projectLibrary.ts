import type { CouplingCommon, EnergyBillInput, ModelCode } from "./couplingTypes";
import type { HourlyImport } from "./couplingImports";
import type { ScheduleStatistics } from "./loadConfigurations";
import { billCellOrigin, couplingModelLabels } from "./couplingProjection";

export const projectModels = (["PV", "WIND", "STORAGE", "CHARGING", "DIESEL"] as const)
  .map((code, index) => ({ code, label: couplingModelLabels[code], badge: "光风储充柴"[index]! }));
export type ProjectLibraryFilter = "ALL" | ModelCode | "COMBINED" | "WITH_PROPOSALS";
export const projectLibraryFilters: { id: ProjectLibraryFilter; label: string }[] = [
  { id: "ALL", label: "全部项目" },
  ...projectModels.map(({ code, label }) => ({ id: code, label: `${label}项目` })),
  { id: "COMBINED", label: "组合项目" },
  { id: "WITH_PROPOSALS", label: "含已保存方案" },
];

export interface ProjectLibrarySources {
  common: Pick<CouplingCommon, "countryCode" | "businessMonth">;
  bill: Pick<EnergyBillInput, "months" | "loadPolicy" | "userEnergyEntered">;
  load: Pick<HourlyImport, "timestamps" | "series" | "origin"> | null;
}

export interface ProjectLibraryCoverage {
  billMonths: number | null;
  loadMonths: number;
  simulatedLoad: boolean;
  review: string;
}

const hasValue = (value: string | null | undefined) => value != null && value !== "";
const hasExplicitBillValue = (row: EnergyBillInput["months"][number]) =>
  hasValue(row.reportedTotalKwh)
  || row.bandPrices.some((value, index) => hasValue(value) && row.origins?.bandPrices[index] === "USER")
  || (hasValue(row.agencyPurchasePriceCnyPerKwh) && row.origins?.agencyPurchasePrice === "USER")
  || hasValue(row.billing?.maximumDemandKw);

export function projectLibraryCoverage(
  sources: ProjectLibrarySources, statistics?: ScheduleStatistics | null,
): ProjectLibraryCoverage {
  const { bill, load } = sources;
  const months = new Set(bill.months.map(row => row.month));
  const loadMonths = new Set<string>();
  const power = load?.series.load_kw;
  load?.timestamps.forEach((timestamp, index) => {
    const month = timestamp.slice(0, 7);
    if (months.has(month) && hasValue(power?.[index])) loadMonths.add(month);
  });
  const simulatedLoad = load?.origin === "GENERATED" && loadMonths.size > 0;
  const measuredLoad = !simulatedLoad && loadMonths.size > 0;
  const entered = bill.months.filter(row => hasExplicitBillValue(row) || (
    (!measuredLoad || bill.userEnergyEntered) &&
    (hasValue(row.totalKwh) && billCellOrigin(row, "totalKwh") === "USER"
     || row.bandKwh.some((value, index) => hasValue(value) && billCellOrigin(row, "bandKwh", index) === "USER"))
  ));
  // Older drafts can label both bill values and values projected from uploaded
  // load as USER. A fully overlapping set cannot prove which bills were supplied.
  const ambiguous = measuredLoad && bill.userEnergyEntered && entered.length > 0
    && entered.every(row => loadMonths.has(row.month)) && entered.length === loadMonths.size
    && entered.some(row => !hasExplicitBillValue(row));
  const billMonths = ambiguous ? null : new Set(entered.map(row => row.month)).size;
  const checks = statistics?.billReview?.filter(row => months.has(row.month)
    && row.coefficient !== null && typeof row.matches === "boolean") ?? [];
  const review = simulatedLoad && billMonths === 0 ? "模拟"
    : checks.length ? `${checks.filter(row => row.matches).length}吻合` : "待校验";
  return { billMonths, loadMonths: loadMonths.size, simulatedLoad, review };
}
