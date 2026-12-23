/** Next year is offered too: its prices are usually announced before the year starts. */
export function catalogYears(now = new Date()): readonly string[] {
  const last = Math.max(now.getFullYear() + 1, 2026);
  return Array.from({ length: last - 2023 + 1 }, (_, index) => String(2023 + index));
}
export function currentCatalogYear(now = new Date()): string { return String(Math.max(now.getFullYear(), 2023)); }
