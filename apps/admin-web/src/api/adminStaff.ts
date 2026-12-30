import { catalogFetch } from '../lib/acceptanceSession';
import type { AdminRole } from '../lib/adminMenu';

export type AdminProfile = Readonly<{ userId: string; displayName: string; owner: boolean; roles: readonly AdminRole[] }>;
export type StaffMember = Readonly<{ userId: string; displayName: string; roles: readonly AdminRole[]; active: boolean; createdAt: string; lastLoginAt: string | null }>;
export type LogKind = 'CHANGE' | 'LOGIN';
export type LogEntry = Readonly<{ id: number; at: string; person: string; module: string; action: string; target: string; succeeded: boolean }>;
export type Overview = Readonly<{ drafts: readonly { page: string; count: number }[];
  /** 天地图 turned down map requests of users today. */
  mapRefused?: boolean;
  latestMonths: readonly { page: string; month: string | null }[]; recent: readonly LogEntry[] }>;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await catalogFetch(`/api/v2/admin/${path}`, init);
  const value = await response.json().catch(() => null) as { detail?: string } | null;
  if (response.ok) return value as T;
  throw new Error(value?.detail === 'ADMIN_STAFF_ACCOUNT_NOT_FOUND' ? '没有找到这个用户账号，请重新选择。'
    : value?.detail === 'ADMIN_STAFF_IS_OWNER' ? '负责人本身拥有全部权限，不需要添加。'
    : response.status === 422 ? '请填写姓名，并至少选择一项权限。' : '暂时无法读取或保存，请稍后重试。');
}

export const fetchAdminProfile = () => request<AdminProfile>('me');
export const fetchOverview = () => request<Overview>('overview');
export const fetchStaff = async () => (await request<{ items: StaffMember[] }>('staff')).items;
export const saveStaff = async (userId: string, value: { displayName: string; roles: readonly AdminRole[]; active: boolean }) =>
  (await request<{ items: StaffMember[] }>(`staff/${encodeURIComponent(userId)}`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })).items;
export function fetchLogs(kind: LogKind, search = '', before?: number) {
  const query = new URLSearchParams({ kind, search, ...(before ? { before: String(before) } : {}) });
  return request<{ items: LogEntry[]; next: number | null }>(`operation-logs?${query}`);
}

/** Totals for the home page. Money is in 分; days and months follow Beijing time. */
export type BusinessSummary = Readonly<{
  users: Readonly<{ total: number; waiting: number; today: number; month: number; signedIn: number }>;
  payments: Readonly<{ totalFen: number; orders: number; todayFen: number; monthFen: number; monthTopUpFen: number; monthOrders: number; refundedFen: number }>;
  /** Given away at the price of the day; not part of the payments. */
  gifts: Readonly<{ totalFen: number; monthFen: number; count: number }>;
  withdrawals: Readonly<{ waiting: number; waitingFen: number }>;
  days: readonly Readonly<{ day: string; users: number; paidFen: number }>[] }>;
export type SystemHealth = Readonly<{ startedAt: string; database: Readonly<{ ready: boolean; answerMs: number | null; sizeBytes: number | null }>;
  disk: Readonly<{ ready: boolean; usedPercent: number; freeBytes: number }>; backup: Readonly<{ ready: boolean; lastAt: string | null; offsite?: Readonly<{ ready: boolean; lastAt: string | null }> | null }> | null }>;
export const fetchBusinessSummary = () => request<BusinessSummary>('business-summary');
export const fetchSystemHealth = () => request<SystemHealth>('system-health');

export type Publication = Readonly<{ key: string; title: string; group: string; page: string; delivery: 'COPY' | 'LIVE';
  published: number; drafts: number; lastChangedAt: string | null; sequence: number }>;
export const fetchPublications = () => request<{ items: Publication[]; checkAfterSeconds: number }>('publications');

/** How much each user manages in energy management; what is inside stays with the user. */
export type EnergyUsers = Readonly<{ users: number; companies: number; parks: number;
  items: readonly Readonly<{ userId: string; displayName: string; companies: number; parks: number; updatedAt: string }>[] }>;
export const fetchEnergyUsers = (search: string, offset: number) =>
  request<EnergyUsers>(`energy-workspaces?${new URLSearchParams({ search, offset: String(offset) })}`);
