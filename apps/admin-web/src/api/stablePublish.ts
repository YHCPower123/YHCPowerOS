import { catalogFetch } from '../lib/acceptanceSession';

/** Publishing the version of this test site for production. Only the author's own test site has it; elsewhere `state` is OFF. */
export type PublishedVersion = Readonly<{ version: string; release: string; publishedAt?: string | null }>;
export type PublishRun = Readonly<{ version: string | null; state: 'RUNNING' | 'DONE' | 'GITHUB_ONLY' | 'FAILED'; step: 'START' | 'SIGN' | 'MIRROR' | null; startedAt: string; address: string }>;
export type PublishBlock = 'UPDATER' | 'BUSY' | 'RUNNING' | 'PUBLISHED' | 'OLDER' | 'DESKTOP_UNTRIED' | 'DESKTOP_BUILDING' | 'DESKTOP_FAILED' | 'DESKTOP_MISSING' | 'DESKTOP_GONE';
export type StablePublish = Readonly<{ state: 'OFF' | 'NO_TOKEN' }> | Readonly<{ state: 'ON'; current: PublishedVersion | null; stable: PublishedVersion | null; run: PublishRun | null; blocked: PublishBlock | null }>;

const refusals: Readonly<Record<string, string>> = {
  PUBLISH_TOKEN: 'GitHub 不接受发布令牌，可能已经到期或权限不够。请到“系统配置 → 发布到正式服”换一个新的。',
  PUBLISH_NO_ANSWER: '暂时连不上 GitHub，请稍后重试。',
  PUBLISH_UNSURE: '没有等到 GitHub 的确认，可能已经开始发布。请等一分钟再看这里的结果，不要马上重复点。',
  PUBLISH_CHANGED: '测试服的情况刚有变化，请核对后再发布。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
};

async function request(init?: RequestInit): Promise<StablePublish> {
  const response = await catalogFetch('/api/v2/admin/system-update/stable', init).catch(() => null);
  const value = await response?.json().catch(() => null) as (StablePublish & { detail?: unknown }) | null;
  if (response?.ok && value) return value;
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail]) || '没有读取到发布情况，请稍后重试。');
}

export const stablePublish = {
  load: () => request(),
  start: (release: string) => request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ release }) }),
};
