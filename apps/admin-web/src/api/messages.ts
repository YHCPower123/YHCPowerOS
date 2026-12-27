import { catalogFetch } from '../lib/acceptanceSession';

/** Messages to the administrators' WeCom group, and messages to registered users. */
export type NoticeKind = 'DAILY' | 'PAYMENT' | 'WITHDRAWAL' | 'REGISTRATION' | 'SYSTEM' | 'ENQUIRY';
export type WorkRecord = Readonly<{ id: number; kind: NoticeKind | 'TEST'; content: string; state: string; reason: string | null; at: string }>;
export type WorkNotices = Readonly<{ revision: number; enabled: boolean; kinds: readonly NoticeKind[]; dailyTime: string; robotConfigured: boolean;
  records: readonly WorkRecord[] }>;

export type Topic = 'account' | 'project' | 'article' | 'alarm';
export type Channel = 'mini' | 'service';
export type SavedTemplate = Readonly<{ templateId: string; title: string; fields: Readonly<Record<string, string>> }>;
export type TopicSettings = Readonly<{ topic: Topic; title: string; enabled: boolean; templates: Readonly<Partial<Record<Channel, SavedTemplate>>> }>;
export type UserRecord = Readonly<{ id: number; at: string; user: string; topic: Topic; title: string; detail: string; state: string;
  channel: Channel | null; reason: string | null }>;
export type UserMessages = Readonly<{ users: number; channels: Readonly<Partial<Record<Topic, Readonly<Partial<Record<Channel | 'off', number>>>>>>;
  allowed: Readonly<Partial<Record<Topic, number>>>; records: readonly UserRecord[]; daysBefore: number; topics: readonly TopicSettings[]; wechatConfigured: boolean }>;
export type OfferedTemplate = Readonly<{ templateId: string; title: string; fields: readonly Readonly<{ key: string; label: string }>[];
  proposal: Readonly<Record<string, string>> }>;

const refusals: Readonly<Record<string, string>> = {
  WECOM_ADDRESS_REQUIRED: '请先填写企业微信机器人地址。',
  WECOM_ADDRESS_INVALID: '机器人地址不对，请在企业微信里重新复制完整地址。',
  WORK_NOTICE_CHANGED: '设置刚被其他人改过，请刷新页面后再保存。',
  WECHAT_NOT_CONFIGURED: '这台服务器还没有配置微信账号，暂时读取不到模板。',
  WECHAT_UNAVAILABLE: '微信暂时没有回应，请稍后再试。',
  MESSAGE_TEMPLATE_INVALID: '模板内容有变化，请重新读取模板后再选。',
  MESSAGE_ARTICLE_NOT_PUBLISHED: '这篇文章还没有发布给用户，请先在知识库发布。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
};

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await catalogFetch(`/api/v2/admin/${path}`, body === undefined ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok) return value as T;
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail])
    || (response.status === 422 ? '填写的内容不完整，请核对后再保存。' : '操作没有完成，请稍后重试。'));
}

export const workNotices = {
  load: () => request<WorkNotices>('work-notices'),
  save: (body: { expectedRevision: number; enabled: boolean; kinds: readonly NoticeKind[]; dailyTime: string; webhook?: string }) =>
    request<WorkNotices>('work-notices', 'PUT', body),
  preview: async () => (await request<{ content: string }>('work-notices/daily')).content,
  test: () => request<WorkNotices>('work-notices/test', 'POST'),
};
export const userMessages = {
  load: (before?: number) => request<UserMessages>(`user-messages${before ? `?before=${before}` : ''}`),
  saveTopic: (topic: Topic, body: { enabled: boolean; daysBefore?: number }) => request<UserMessages>(`user-messages/topics/${topic}`, 'PUT', body),
  templates: async (channel: Channel) => (await request<{ items: OfferedTemplate[] }>(`user-messages/templates/${channel}`)).items,
  saveTemplate: (channel: Channel, topic: Topic, body: { templateId: string; fields: Record<string, string> }) =>
    request<UserMessages>(`user-messages/templates/${channel}/${topic}`, 'PUT', body),
  removeTemplate: (channel: Channel, topic: Topic) => request<UserMessages>(`user-messages/templates/${channel}/${topic}`, 'DELETE'),
  broadcast: (body: { key: string; title: string; detail: string; articleId?: string }) =>
    request<UserMessages & { queued: number }>('user-messages/broadcast', 'POST', body),
};

export const beijing = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
