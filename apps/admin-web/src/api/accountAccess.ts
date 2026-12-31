import { catalogFetch } from '../lib/acceptanceSession';

export type Tier = 'VISITOR' | 'REGISTERED' | 'OEM' | 'TEAM_OEM';
export type SavingTier = Exclude<Tier, 'VISITOR'>;
export type Level = 'USE' | 'VIEW' | 'HIDE';
export type Client = 'desktop' | 'web';
export interface AccessRule { key: string; name: string; levels: Record<Tier, Level> }
/** `keepDays` null: kept long term. */
export interface ProjectTerms { projects: number; keepDays: number | null }
/** More cloud projects for OEM users, bought for one year at a time. */
export interface AddOn { projects: number; yearlyPriceFen: number }
/** Photos and files of 工程记录 on the server: MB for one file and for each kind of user, and more room bought for a year. */
export interface BuildFiles { fileMb: number; spaceMb: Record<SavingTier, number>; addOn: { gb: number; yearlyPriceFen: number } }
export interface AccountAccessRule { tiers: Record<SavingTier, ProjectTerms>; addOn: AddOn; buildFiles: BuildFiles; rules: AccessRule[]; modules: Record<string, Record<Client, string>> }
export type AccessModule = Readonly<{ key: string; title: string; group: string; signIn: readonly Client[]; displayOnWeb: boolean }>;
export type AccessCatalog = Readonly<{ tiers: readonly { key: Tier; title: string }[]; clients: readonly { key: Client; title: string }[]; modules: readonly AccessModule[] }>;
export type ProjectUsage = Readonly<{ userId: string; displayName: string; loginName: string; tier: SavingTier; used: number; limit: number; added: number; ownLimit: number | null; keepDays: number | null; temporary: number; ending: number }>;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await catalogFetch(`/api/v2/admin/${path}`, init);
  const value = await response.json().catch(() => null);
  if (response.ok) return value as T;
  throw new Error(response.status === 422 ? '请填写 0 到 10000 之间的整数。' : response.status === 401 || response.status === 403
    ? '当前账号不能修改，请用负责人账号登录。' : '暂时无法读取或保存，请稍后重试。');
}
export const fetchAccessCatalog = () => request<AccessCatalog>('account-access/modules');
export const fetchProjectUsage = (search: string, page: number) =>
  request<{ total: number; items: ProjectUsage[] }>(`cloud-projects?${new URLSearchParams({ search, page: String(page) })}`);
export const saveProjectLimit = (userId: string, projects: number | null) =>
  request(`cloud-projects/${encodeURIComponent(userId)}/limit`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projects }) });

/** Why a rule cannot be chosen for a module on this client, or an empty text when it can. */
export function unsuitable(module: AccessModule, client: Client, rule: AccessRule): string {
  if (client === 'web' && module.displayOnWeb && Object.values(rule.levels).includes('USE')) return '网页端只能展示';
  return module.signIn.includes(client) && rule.levels.VISITOR === 'USE' ? '需要登录' : '';
}
