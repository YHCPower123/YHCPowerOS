import type { PriceAreaAdministrativeSelection, PriceAreaResolution, PublishedTariffYear, TouEffectiveYear } from "../api/catalog";

type Resolver = (selection: PriceAreaAdministrativeSelection, month: string, requestedAreaId: string | null) => Promise<PriceAreaResolution>;
type TariffYearLoader = (areaId: string, year: number) => Promise<PublishedTariffYear>;
type TouYearLoader = (areaId: string, year: number) => Promise<TouEffectiveYear>;

async function areasByMonth(selection: PriceAreaAdministrativeSelection, year: number, requestedAreaId: string | null, resolve: Resolver, cityDefaultAreaIds: readonly string[]): Promise<readonly { month: string; areaId: string | null }[]> {
  const months = Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
  const resolved = await Promise.all(months.map(async month => {
    const initial = await resolve(selection, month, requestedAreaId);
    if (initial.status !== "AMBIGUOUS_MATCH" || requestedAreaId || selection.countyObjectId) return initial;
    for (const candidateId of cityDefaultAreaIds) {
      const candidate = await resolve(selection, month, candidateId);
      if (candidate.status === "RESOLVED" && candidate.priceAreaObjectId === candidateId) return candidate;
    }
    return initial;
  }));
  return months.map((month, index) => {
    const result = resolved[index]!;
    return { month, areaId: result.status === "RESOLVED" ? result.priceAreaObjectId : null };
  });
}

export async function loadTariffYearForAdministrativeSelection(selection: PriceAreaAdministrativeSelection, year: number, requestedAreaId: string | null, resolve: Resolver, fetchYear: TariffYearLoader, cityDefaultAreaIds: readonly string[] = []): Promise<PublishedTariffYear> {
  const areas = await areasByMonth(selection, year, requestedAreaId, resolve, cityDefaultAreaIds);
  const distinct = [...new Set(areas.map(entry => entry.areaId).filter((id): id is string => Boolean(id)))];
  const years = new Map(await Promise.all(distinct.map(async areaId => [areaId, await fetchYear(areaId, year)] as const)));
  const forMonths = (key: "items" | "stoppedItems") => areas.flatMap(({ month, areaId }) => areaId ? (years.get(areaId)![key] ?? []).filter(item => item.data.billingPeriod === month) : []);
  return { priceAreaObjectId: distinct.length === 1 ? distinct[0]! : "MULTIPLE_MONTHLY_AREAS", resolvedPriceAreaByMonth: Object.fromEntries(areas.map(({ month, areaId }) => [month, areaId])), year,
    items: forMonths("items"), stoppedItems: forMonths("stoppedItems") };
}

export async function loadTouYearForAdministrativeSelection(selection: PriceAreaAdministrativeSelection, year: number, requestedAreaId: string | null, resolve: Resolver, fetchYear: TouYearLoader, cityDefaultAreaIds: readonly string[] = []): Promise<TouEffectiveYear> {
  const areas = await areasByMonth(selection, year, requestedAreaId, resolve, cityDefaultAreaIds);
  const distinct = [...new Set(areas.map(entry => entry.areaId).filter((id): id is string => Boolean(id)))];
  const years = new Map(await Promise.all(distinct.map(async areaId => [areaId, await fetchYear(areaId, year)] as const)));
  const sourceIds = [...new Set([...years.values()].map(value => value.sourcePriceAreaObjectId).filter(Boolean))];
  return { priceAreaObjectId: distinct.length === 1 ? distinct[0]! : "MULTIPLE_MONTHLY_AREAS", resolvedPriceAreaByMonth: Object.fromEntries(areas.map(({ month, areaId }) => [month, areaId])), ...(sourceIds.length === 1 ? { sourcePriceAreaObjectId: sourceIds[0] } : {}), year,
    months: areas.map(({ month, areaId }) => {
      if (!areaId) return { simulationMonth: month, status: "MISSING" as const, releaseId: null, sourceVersion: null, effectiveMonth: null, validFrom: null, publishedAt: null, periods: [] };
      const resolvedMonth = years.get(areaId)!.months.find(item => item.simulationMonth === month);
      if (!resolvedMonth) throw new Error(`${month} 的分时时段没有读到，请刷新后重试。`);
      return resolvedMonth;
    }) };
}
