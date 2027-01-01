import { fetchOverview } from '../api/adminStaff';
/** Next year is offered too: its prices are usually announced before the year starts. */
export function catalogYears(now = new Date()): readonly string[] {
  const last = Math.max(now.getFullYear() + 1, 2026);
  return Array.from({ length: last - 2023 + 1 }, (_, index) => String(2023 + index));
}
export function currentCatalogYear(now = new Date()): string { return String(Math.max(now.getFullYear(), 2023)); }
/** In January the prices of the new year are not in yet: a price page opens on the latest year that has some. */
export async function openingPriceYear(page: 'proxy-tariffs' | 'spot', now = new Date()): Promise<string> {
  const current = currentCatalogYear(now);
  const month = await fetchOverview().then(value => value.latestMonths.find(row => row.page === page)?.month, () => null);
  const latest = /^\d{4}-\d{2}$/.test(month ?? '') ? month!.slice(0, 4) : current;
  return latest < current ? latest : current;
}
