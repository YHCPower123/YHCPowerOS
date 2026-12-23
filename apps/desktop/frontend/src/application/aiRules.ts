import type { ComputedRef, InjectionKey } from 'vue';
import type { ProjectAiCard, ProjectAiPage, ProjectAiState } from './projectAi';

export interface AiRuleRelated {
  question: string;
  requires?: 'SAVED_RESULT' | 'PROPOSAL' | 'OPTIMIZATION_RESULT';
  targetId?: string;
}
export interface ProjectAiRule {
  id: string;
  page: ProjectAiPage;
  label: string;
  aliases: string[];
  related: AiRuleRelated[];
}
export interface AiRuleRelease {
  version: number;
  releaseId: string;
  contentSha256: string;
  config: { name: string; notes: string; project: ProjectAiRule[] };
}
export const aiRuleVersionKey: InjectionKey<ComputedRef<number | null>> = Symbol('ai-rule-version');

// A rule can choose a reviewed lookup. It cannot add a read path, expression or write action.
const projectNodes = new Map<string, readonly [ProjectAiPage, string]>([
  ['project-tariff', ['BASICS', '峰谷价差']],
  ['capacity-tier', ['ASSUMPTIONS', '推荐装机档位']],
  ['saved-generation', ['ANALYSIS', '发电量']],
  ['saved-irr', ['FINANCE', 'IRR']],
  ['optimization-scope', ['OPTIMIZATION', '寻优范围']],
  ['saved-proposals', ['PROPOSAL', '已保存方案']],
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const bounded = (value: unknown, max: number, empty = false): value is string =>
  typeof value === 'string' && (empty || value.trim().length > 0) && Array.from(value).length <= max && !value.includes('\0');
const requirements = new Set(['SAVED_RESULT', 'PROPOSAL', 'OPTIMIZATION_RESULT']);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const object = asRecord(value);
  if (!object) return JSON.stringify(value);
  return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonical(object[key])).join(',') + '}';
}

export async function verifyAiRuleRelease(value: unknown): Promise<AiRuleRelease> {
  const release = asRecord(value);
  const config = asRecord(release?.config);
  const fail = () => new Error('AI_RULE_RELEASE_INVALID');
  if (!release || !Number.isSafeInteger(release.version) || Number(release.version) < 1
    || !bounded(release.releaseId, 64) || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(release.releaseId)
    || !bounded(release.contentSha256, 64) || !/^[\da-f]{64}$/iu.test(release.contentSha256)
    || !config || Object.keys(config).length !== 3 || !bounded(config.name, 160) || !bounded(config.notes, 4000, true)
    || !Array.isArray(config.project) || config.project.length > projectNodes.size) throw fail();
  const ids = new Set<string>();
  for (const value of config.project) {
    const node = asRecord(value);
    if (!node || Object.keys(node).length !== 5 || typeof node.id !== 'string' || ids.has(node.id)
      || projectNodes.get(node.id)?.[0] !== node.page || !projectNodes.has(node.id)
      || !bounded(node.label, 160) || !Array.isArray(node.aliases) || node.aliases.length > 30
      || !node.aliases.every(alias => bounded(alias, 160))
      || !Array.isArray(node.related) || node.related.length > 12) throw fail();
    ids.add(node.id);
    for (const value of node.related) {
      const item = asRecord(value);
      if (!item || Object.keys(item).some(key => !['question', 'requires', 'targetId'].includes(key))
        || !bounded(item.question, 160)
        || ('requires' in item && (typeof item.requires !== 'string' || !requirements.has(item.requires)))
        || ('targetId' in item && (typeof item.targetId !== 'string' || !projectNodes.has(item.targetId)))) throw fail();
    }
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(config)));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== release.contentSha256.toLowerCase()) throw fail();
  return {version: release.version, releaseId: release.releaseId, contentSha256: hex, config} as AiRuleRelease;
}

const normalized = (value: string) => value.toLowerCase().replace(/[\s\p{P}]/gu, '');

export function indexedProjectQuestion(text: string, rules: readonly ProjectAiRule[]): string {
  const query = normalized(text);
  const ranked = rules.flatMap(node => node.aliases.map(normalized).filter(alias => alias && query.includes(alias))
    .map(alias => ({node, size: alias.length}))).sort((a, b) => b.size - a.size);
  const first = ranked[0];
  if (!first || ranked.some(hit => hit.size === first.size && hit.node.id !== first.node.id)) return text;
  const term = projectNodes.get(first.node.id)?.[1];
  // Keep time, scope and explicit business terms from the original question.
  return term && !text.includes(term) ? text + ' ' + term : text;
}

export function projectRelatedQuestions(card: ProjectAiCard | undefined, state: ProjectAiState | null,
  rules: readonly ProjectAiRule[], currentQuestion = ''): string[] {
  if (!card?.rows.length || !state) return [];
  const rule = rules.find(item => item.page === card.page);
  const presentIds = new Set(rules.map(item => item.id));
  const seen = new Set([normalized(currentQuestion)]);
  const result: string[] = [];
  for (const relation of rule?.related ?? []) {
    if (relation.targetId && !presentIds.has(relation.targetId)) continue;
    if (relation.requires === 'SAVED_RESULT' && !state.result) continue;
    if (relation.requires === 'PROPOSAL' && !(Number(state.proposalCount) > 0)) continue;
    if (relation.requires === 'OPTIMIZATION_RESULT' && !state.details?.facts.some(f =>
      f.page === 'OPTIMIZATION' && f.label === '当前选中结果' && f.value)) continue;
    const key = normalized(relation.question);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(relation.question);
    if (result.length === 3) break;
  }
  return result;
}
