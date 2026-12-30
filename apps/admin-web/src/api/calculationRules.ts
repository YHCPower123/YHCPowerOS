import type { GridCapacityRule } from '@yhcpower/domain/grid-capacity';
import { catalogFetch } from '../lib/acceptanceSession';
import type { AccountAccessRule } from './accountAccess';
import type { DeviceTemplateRule } from './deviceTemplates';
import type { ModelLibraryRule, SceneRule, TwinRule, VisualRule } from './models3d';

/** Where a province or city takes data that is kept per county. */
export interface RegionDataRule { weatherBasis: 'GOVERNMENT_SEAT'; seats: Record<string, string> }
export interface RuleContents { GRID_CAPACITY: GridCapacityRule; REGION_DATA: RegionDataRule; ACCOUNT_ACCESS: AccountAccessRule;
  MODELS_3D: ModelLibraryRule; SCENES_3D: SceneRule; VISUAL_3D: VisualRule; TWINS_3D: TwinRule; DEVICE_TEMPLATES: DeviceTemplateRule }
export type RuleKey = keyof RuleContents;
export interface CalculationRuleState<T = GridCapacityRule> {
  countryCode: string; ruleKey: RuleKey; revision: number;
  draft: T | null; published: T | null;
  publishedRevision: number; publishedAt: string | null;
  /** From the published default production schedule; maintained there only. */
  monthWeights: string[] | null;
}
export interface PublishedRule<T = GridCapacityRule> {
  publishedRevision: number; content: T; note: string; publishedBy: string | null; publishedAt: string;
}

const messages: Record<string, string> = {
  CALCULATION_RULE_REVISION_CONFLICT: '其他人刚刚改过这条规则。请重新读取后再修改。',
  CALCULATION_RULE_DRAFT_MISSING: '没有可发布的草稿，请先保存草稿。',
  CALCULATION_RULE_VERSION_NOT_FOUND: '没有找到这个历史版本，请重新读取。',
  CALCULATION_RULE_STORAGE_UNAVAILABLE: '规则暂时无法读取或保存，请稍后重试。',
};

async function send<T>(key: RuleKey, action = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await catalogFetch(`/api/v2/admin/calculation-rules/${key}${action}?countryCode=CN`,
    body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => null);
  if (response.ok) return value as T;
  const detail = typeof value?.detail === 'string' ? value.detail as string : '';
  if (detail.startsWith('CALCULATION_RULE_INVALID:')) throw new Error(detail.slice('CALCULATION_RULE_INVALID:'.length) + '。');
  throw new Error(messages[detail] ?? (response.status === 401 || response.status === 403
    ? '当前账号不能维护这条规则，请重新登录管理员账号。' : '操作没有完成，请稍后重试。'));
}

export const readCalculationRule = () => send<CalculationRuleState>('GRID_CAPACITY');
export type TouArea = Readonly<{ name: string; source: string }>;
export const readTouAreas = async () => (await send<{ items: TouArea[] }>('REGION_DATA', '/tou-areas')).items;

export function calculationRuleApi<K extends RuleKey>(key: K) {
  type State = CalculationRuleState<RuleContents[K]>;
  return {
    read: () => send<State>(key),
    history: async () => (await send<{ items: PublishedRule<RuleContents[K]>[] }>(key, '/history')).items,
    save: (expectedRevision: number, content: RuleContents[K]) => send<State>(key, '/draft', 'PUT', { expectedRevision, content }),
    discard: (expectedRevision: number) => send<State>(key, '/discard', 'POST', { expectedRevision }),
    publish: (expectedRevision: number, note: string) => send<State>(key, '/publish', 'POST', { expectedRevision, note }),
    restore: (expectedRevision: number, publishedRevision: number) =>
      send<State>(key, '/restore', 'POST', { expectedRevision, publishedRevision }),
  };
}
