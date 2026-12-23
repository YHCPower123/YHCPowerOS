import type { Overview } from '../api/adminStaff';

const thisMonth = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
/** Pages whose monthly data does not reach the current month yet. */
export const monthsBehind = (overview: Overview | null, month = thisMonth()): ReadonlySet<string> =>
  new Set(overview?.latestMonths.filter(row => !row.month || row.month < month).map(row => row.page) ?? []);
