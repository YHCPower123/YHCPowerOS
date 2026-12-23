import { catalogFetch } from '../lib/acceptanceSession';

export type ExpertPage = 'BASICS' | 'ASSUMPTIONS' | 'ANALYSIS' | 'FINANCE' | 'OPTIMIZATION' | 'PROPOSAL';
export type ProjectCondition = 'SAVED_RESULT' | 'PROPOSAL' | 'OPTIMIZATION_RESULT';

export interface KnowledgeRule {
  articleId: string;
  aliases: string[];
  related: { question: string; articleId?: string }[];
}

export interface ProjectRule {
  id: string;
  page: ExpertPage;
  label: string;
  aliases: string[];
  related: { question: string; requires?: ProjectCondition; targetId?: string }[];
}

export interface AiRuleConfig {
  name: string;
  notes: string;
  chat: { role: string; style: string };
  bill: { guidance: string };
  knowledge: KnowledgeRule[];
  project: ProjectRule[];
}

export interface AiRuleRelease {
  version: number;
  releaseId: string;
  contentSha256: string;
  config: AiRuleConfig;
}

export interface AiRuleState {
  revision: number;
  draft: AiRuleConfig;
  active: AiRuleRelease;
  history: AiRuleRelease[];
}

export class AiRuleRequestError extends Error {
  constructor(readonly status: number) {
    super(status === 409 ? '规则已在其他会话更新，请重新读取。' :
      status === 401 || status === 403 ? '当前账号没有修改 AI 问答规则的权限。' :
      status === 422 ? '请核对必填项、文本长度及关联的文章和专家节点。' :
      'AI 问答规则暂时无法读取，请稍后重试。');
  }
}

const endpoint = '/api/v2/admin/system/ai-rules';

async function request(suffix = '', method = 'GET', body?: unknown): Promise<AiRuleState> {
  const response = await catalogFetch(endpoint + suffix, body === undefined ? { method } : {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new AiRuleRequestError(response.status);
  return await response.json() as AiRuleState;
}

export const aiRuleAdmin = {
  read: () => request(),
  save: (expectedRevision: number, draft: AiRuleConfig) => request('', 'PUT', { expectedRevision, draft }),
  publish: (expectedRevision: number) => request('/publish', 'POST', { expectedRevision }),
  restore: (expectedRevision: number, version: number) => request('/restore', 'POST', { expectedRevision, version }),
};
