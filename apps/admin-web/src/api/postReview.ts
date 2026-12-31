import { catalogFetch } from '../lib/acceptanceSession';

/** 后评估汇总: how far real projects are from their forecasts, per region. Shares and factors in millionths. */
export type ReviewSetting = Readonly<{ nearBps: number; farBps: number; minProjects: number }>;
export type ReviewRegion = Readonly<{ region: string; projects: number; ratio: number; /** Only from five projects on. */ low?: number; high?: number; factor?: number; suggested?: number }>;
export type ReviewSummary = Readonly<{ setting: ReviewSetting; region: string; kind: 'PV' | 'WIND'; tooFew: number; rows: readonly ReviewRegion[] }>;

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try { response = await catalogFetch('/api/v2/admin/post-review' + path, body ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined); }
  catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok && value) return value as T;
  throw new Error(response.status === 403 ? '这项设置只能由负责人修改。' : response.status === 422 ? '请检查填写的数字。' : '没有成功，请稍后再试。');
}
export const postReview = {
  /** `counties`: go straight to the districts, for 北京 and others that have no cities. */
  load: (region: string, counties: boolean, kind: string) => request<ReviewSummary>(`?region=${region}&kind=${kind}${counties ? '&counties=true' : ''}`),
  save: (setting: ReviewSetting) => request<{ setting: ReviewSetting }>('/setting', setting),
};
