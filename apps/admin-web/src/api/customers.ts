import { catalogFetch } from '../lib/acceptanceSession';
import { day, fen } from '../lib/displayText';
import { orderTitles, type AccountPaymentOverview } from './accountManagement';

/** Following up registered users and customers added by hand. */
export type Wants = 'OEM' | 'TEAM_OEM' | 'CUSTOM' | 'ENERGY' | 'COOPERATION' | 'OTHER';
export type Source = 'REGISTERED' | 'PHONE' | 'WECHAT' | 'EXHIBITION' | 'REFERRAL' | 'OTHER';
export type Way = 'PHONE' | 'WECHAT' | 'VISIT' | 'MESSAGE' | 'OTHER';
export type Tier = 'REGISTERED' | 'OEM' | 'TEAM_OEM';
export type Reminder = Readonly<{ kind: 'ENQUIRY' | 'UNPAID' | 'EXPIRING' | 'PROJECTS_FULL' | 'INACTIVE'; detail: string; at: string }>;
export type Deal = Readonly<{ id: string; wants: Wants; detail: string; amountFen: number | null; stage: string; lostReason: string;
  closedAt: string | null; createdAt: string; updatedAt: string }>;
/** `phone` is covered; `mine`: this person may write here. */
export type Customer = Readonly<{ id: string; registered: boolean; name: string; company: string; region: string; phone: string; source: Source;
  ownerId: string | null; ownerName: string; mine: boolean; tags: readonly string[]; nextContactOn: string | null; doNotContact: boolean;
  tier: Tier | null; expiresAt: string | null; lastUsedOn: string | null; registeredAt: string | null; createdAt: string }>;
export type ListedCustomer = Customer & Readonly<{ stage: string | null }>;
export type WaitingCustomer = Customer & Readonly<{ due: boolean; reminders: readonly Reminder[]; lastNote: string | null; notedAt: string | null }>;
export type CustomerDetail = Customer & Readonly<{ reminders: readonly Reminder[]; deals: readonly Deal[];
  notes: readonly Readonly<{ id: number; way: Way | 'SYSTEM'; content: string; by: string; at: string }>[];
  orders: readonly Readonly<Pick<AccountPaymentOverview['orders'][number], 'id' | 'kind' | 'amountFen' | 'state' | 'createdAt' | 'paidAt'> & { gift?: boolean }>[];
  usage: Readonly<{ projects: number; projectLimit: number | null; companies: number; operations: number; referredBy: string | null; referred: number; reachable: boolean }> | null }>;
export type CustomerSettings = Readonly<{ assignTo: string | null; steps: readonly Readonly<{ key: string; title: string }>[]; tags: readonly string[];
  lostReasons: readonly string[]; reminders: Readonly<{ unpaid: boolean; expiringDays: number | null; projectsFull: boolean; inactiveDays: number | null }> }>;
export type CustomerOptions = Readonly<{ revision: number; content: CustomerSettings; me: string; owner: boolean; staff: readonly Readonly<{ id: string; name: string }>[];
  wants: Readonly<Record<Wants, string>>; sources: Readonly<Record<Source, string>>; closed: Readonly<Record<string, string>>; regions: readonly string[] }>;
export type CustomerFilter = Readonly<{ search: string; owner: string; tier: string; stage: string; region: string; tag: string }>;

const refusals: Readonly<Record<string, string>> = {
  CUSTOMER_NOT_FOUND: '这位客户已经由其他同事负责，或者已经合并。',
  CUSTOMER_NOT_TAKEN: '请先领取这位客户。',
  CUSTOMER_TAKEN: '这位客户刚被其他同事领取。',
  CUSTOMER_PHONE_KNOWN: '这个电话已经在另一位客户的资料里，请先按电话后四位查找。查不到时，那位客户由其他同事负责。',
  CUSTOMER_NAME_REQUIRED: '请填写客户的称呼。',
  CUSTOMER_COLLEAGUE_UNKNOWN: '这位同事没有“客户跟进”权限，请在“后台人员”里勾选后再试。',
  CUSTOMER_DO_NOT_CONTACT: '这位客户已标记为不再联系。',
  CUSTOMER_NOT_REACHABLE: '这位用户还没有打开过小程序，收不到消息。',
  CUSTOMER_MERGE_REFUSED: '只能把手工添加的客户合并到一位注册用户。',
  CUSTOMER_DEAL_INVALID: '请选择进展；没有成交时还要选择原因。',
  CUSTOMER_SETTINGS_CHANGED: '设置刚被其他人改过，请刷新页面后再保存。',
  CUSTOMER_STEP_IN_USE: '还有商机停在被删除的步骤，请先修改这些商机。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
  ADMIN_ROLE_REQUIRED: '您没有“客户跟进”权限，请联系负责人开通。',
};

async function send(path: string, method = 'GET', body?: unknown): Promise<Response> {
  const response = await catalogFetch(`/api/v2/admin/customers${path}`, body === undefined ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (response.ok) return response;
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail])
    || (response.status === 422 ? '填写的内容不完整或格式不对，请核对后再保存。' : '操作没有完成，请稍后重试。'));
}
const request = async <T>(...args: Parameters<typeof send>): Promise<T> => await (await send(...args)).json() as T;
const query = (values: Readonly<Record<string, string | number>>) => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '').map(([key, value]) => [key, String(value)]));

export const customerApi = {
  options: () => request<CustomerOptions>('/options'),
  saveSettings: (expectedRevision: number, content: CustomerSettings) => request<CustomerOptions>('/settings', 'PUT', { expectedRevision, content }),
  today: () => request<{ total: number; items: WaitingCustomer[] }>('/today'),
  list: (filter: CustomerFilter, page: number) => request<{ total: number; items: ListedCustomer[] }>(`?${query({ ...filter, page })}`),
  deals: (stage: string, owner: string, page: number) => request<{ total: number; stages: Record<string, { count: number; amountFen: number }>; items: (Deal & { customer: Customer })[] }>(
    `/deals?${query({ stage, owner, page })}`),
  detail: (id: string) => request<CustomerDetail>(`/${id}`),
  create: (body: { name: string; company: string; region: string; phone: string; source: string }) => request<CustomerDetail>('', 'POST', body),
  change: (id: string, body: Partial<{ name: string; company: string; region: string; phone: string; tags: readonly string[]; doNotContact: boolean; nextContactOn: string | null }>) =>
    request<CustomerDetail>(`/${id}`, 'PUT', body),
  claim: (id: string) => request<CustomerDetail>(`/${id}/claim`, 'POST'),
  assign: (id: string, ownerId: string | null) => request<CustomerDetail>(`/${id}/assign`, 'PUT', { ownerId }),
  note: (id: string, body: { way: string; content: string; nextContactOn: string | null }) => request<CustomerDetail>(`/${id}/notes`, 'POST', body),
  dismiss: (id: string) => request<CustomerDetail>(`/${id}/dismiss`, 'POST'),
  addDeal: (id: string, body: { wants: Wants; detail: string; amountFen: number | null }) => request<CustomerDetail>(`/${id}/deals`, 'POST', body),
  changeDeal: (id: string, deal: string, body: { wants: Wants; detail: string; amountFen: number | null; stage: string; lostReason: string }) =>
    request<CustomerDetail>(`/${id}/deals/${deal}`, 'PUT', body),
  phone: async (id: string) => (await request<{ phone: string }>(`/${id}/phone`, 'POST')).phone,
  message: (id: string, body: { key: string; title: string; detail: string }) => request<CustomerDetail>(`/${id}/message`, 'POST', body),
  merge: (id: string, into: string) => request<CustomerDetail>(`/${id}/merge`, 'POST', { into }),
  async export(filter: CustomerFilter): Promise<void> {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await (await send('/export', 'POST', filter)).blob());
    link.download = `客户-${day(new Date().toISOString())}.xlsx`;
    link.click();
    URL.revokeObjectURL(link.href);
  },
};

export const wayTitles: Readonly<Record<Way | 'SYSTEM', string>> = { PHONE: '电话', WECHAT: '微信', VISIT: '见面', MESSAGE: '小程序消息', OTHER: '其他', SYSTEM: '记录' };
export const tierTitle = (row: Pick<Customer, 'tier'>) => row.tier ? { REGISTERED: '免费版', OEM: 'OEM', TEAM_OEM: '团队 OEM' }[row.tier] : '未注册';
export const stageTitle = (options: CustomerOptions, stage: string | null) => stage === null ? '—'
  : options.content.steps.find(step => step.key === stage)?.title ?? options.closed[stage] ?? '—';
export const today = () => day(new Date().toISOString());
/** The day after so many days, as a date field takes it. */
export const daysLater = (days: number) => day(new Date(Date.now() + days * 86_400_000).toISOString());

export function reminderText(options: CustomerOptions, reminder: Reminder): string {
  const { kind, detail } = reminder;
  if (kind === 'ENQUIRY') return `提交咨询：${options.wants[detail as Wants] ?? '其他'}`;
  if (kind === 'UNPAID') { const [order, amount] = detail.split(':'); return `下单没有付款：${orderTitles[order as keyof typeof orderTitles] ?? '订单'} ${fen(Number(amount))}`; }
  if (kind === 'EXPIRING') return detail < today() ? `OEM 已在 ${detail} 到期` : `OEM ${detail} 到期`;
  if (kind === 'PROJECTS_FULL') return `云端项目快满了，已用 ${detail.replace('/', ' 个，共 ')} 个`;
  return `${detail} 以后没有再使用`;
}
