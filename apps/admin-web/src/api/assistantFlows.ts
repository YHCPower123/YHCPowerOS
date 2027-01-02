import standard from '../../../../contracts/assistant-flow/v1/default.json';
import { catalogFetch } from '../lib/acceptanceSession';

export interface FlowStep { action: string; title: string; ask: string }
export interface Flow { key: string; name: string; enabled: boolean; begins: string[]; steps: FlowStep[] }
export interface FlowConfiguration { countryCode: string; parameters: { flows: Flow[] }; [field: string]: unknown }
interface Release { releaseId: string; version: number; configuration: FlowConfiguration }
export interface FlowState {
  countryCode: string; revision: number; status: 'MISSING' | 'DRAFT' | 'PUBLISHED' | 'STOPPED' | 'REMOVED';
  draft: Release | null; current: Release | null; template?: FlowConfiguration | null;
}
/** The flows that the program knows, with every step in its order. */
export const standardFlows: readonly Flow[] = standard.flows;

const root = '/api/v2/admin/system/assistant-flows/ASSISTANT_FLOWS';

export function assistantFlowApi(country: string) {
  async function call(path = '', method = 'GET', body?: unknown) {
    const response = await catalogFetch(`${root}${path}?countryCode=${country}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      throw Error(response.status === 409 ? '其他人刚刚改过，请重新读取。' : response.status === 403 ? '当前账号不能做这项操作。'
        : response.status === 422 ? '请检查填写的内容后重试。' : '读取或保存没有完成，请稍后重试。');
    }
    return response.json();
  }
  function state(value: FlowState): FlowState {
    if (value?.countryCode !== country || !Number.isSafeInteger(value.revision)) throw Error('流程内容不能读取，请刷新后重试。');
    return value;
  }
  return {
    read: async () => state(await call()),
    save: async (expectedRevision: number, configuration: FlowConfiguration) => state(await call('', 'PUT', { expectedRevision, configuration })),
    /** The server checks the draft and hands out the proof that the publication needs. */
    async publish(expectedRevision: number) {
      const { validationFingerprint } = await call('/validate', 'POST', { expectedRevision });
      return state(await call('/publish', 'POST', { expectedRevision, validationFingerprint }));
    },
    stop: async (expectedRevision: number, expectedReleaseId: string | null) => state(await call('/stop', 'POST', { expectedRevision, expectedReleaseId })),
  };
}
