import { catalogFetch } from '../lib/acceptanceSession';

/** Money is whole 分, rates are basis points (500 = 5%). */
export type Tier = Readonly<{ name: string; licenceFen: number; rateBps: number }>;
export type FeeRule = Readonly<{ revision: number; tiers: readonly Tier[]; dueDays: number; carryFen: number; minimumBps: number; stopDays: number; waitDays: number; changedAt: string | null; changedBy: string }>;
export type Term = Readonly<{ from: string; tier: string; licenceFen: number; rateBps: number; dueFen: number; paidOn: string | null; receipt: string; invoiceNo: string }>;
export type SiteShare = Readonly<{ site: string; orders: number; incomeFen: number; feeFen: number }>;
export type Month = Readonly<{ month: string; orders: number; incomeFen: number; feeFen: number; sites: readonly SiteShare[] }>;
export type Bill = Readonly<{ id: string; month: string; orders: number; incomeFen: number; feeFen: number; minimumFen: number; broughtFen: number; totalFen: number; state: 'CARRIED' | 'DUE' | 'PAID';
  dueOn: string | null; overdue: boolean; paidOn: string | null; receipt: string; invoiceNo: string }>;
export type ContractSite = Readonly<{ id: string; name: string; hint: string; lastReportAt: string | null; dataActive: boolean | null }>;
/** What a customer wants on its invoices. */
export type InvoiceProfile = Readonly<{ kind: 'NORMAL' | 'SPECIAL'; title: string; taxNo: string; address: string; phone: string; bank: string; account: string; email: string }>;
export type Contract = Readonly<{ id: string; name: string; sample: boolean; startsOn: string; endsOn: string | null; note: string; revision: number;
  stoppedAt: string | null; stoppedBy: string; canStop: boolean; invoice: InvoiceProfile | null;
  sites: readonly ContractSite[]; terms: readonly Term[]; running: readonly Month[] }>;
export type OwnedBill = Bill & Readonly<{ contractId: string; name: string; sample: boolean; sites: readonly SiteShare[] }>;
export type Settlement = Readonly<{ issuing: false } | { issuing: true; today: string; rule: FeeRule; contracts: readonly Contract[]; bills: readonly OwnedBill[];
  grants: readonly Readonly<{ id: string; name: string; hint: string }>[] }>;
export type Entry = Readonly<{ site: string; minimum: boolean; ref: string; refund: string; at: string; amountFen: number; rateBps: number; feeFen: number }>;
export type Payment = Readonly<{ paidOn: string | null; receipt: string; invoiceNo: string }>;

/** What this site owes under its own contract. */
export type ServiceFee = Readonly<{ issuing: true } | { issuing: false; hasCode: boolean; reportedAt: string | null; triedAt: string | null; error: string | null;
  contract: Readonly<{ name: string; site: string; startsOn: string; endsOn: string | null; stopped: boolean; invoice: InvoiceProfile | null }> | null; terms: readonly Term[]; bills: readonly Bill[] }>;

const refusals: Readonly<Record<string, string>> = {
  SETTLEMENT_OFF: '这个网站不对外收取技术服务费。',
  SETTLEMENT_UNAVAILABLE: '暂时读不到数据库，请稍后再试。',
  FEE_CHANGED: '刚被别人修改过，请刷新页面再改。',
  FEE_TIER_NAMES: '每一档都要有名称，而且不能重名。',
  FEE_NO_TIERS: '请先在“收费规则”里填写档位，再生成示例客户。',
  FEE_CONTRACT_EXISTS: '这家公司已经有合同了。一家公司只签一份合同，新的网站请加到原来的合同里。',
  FEE_CONTRACT_INPUT: '请填写公司名称，结束日不能早于开始日。',
  FEE_CONTRACT_UNKNOWN: '没有找到这份合同，请刷新页面。',
  FEE_GRANT_UNKNOWN: '没有找到这个网站的数据授权，请刷新页面。',
  FEE_SITE_TAKEN: '这个网站已经在另一份合同里了。',
  FEE_SITE_USED: '这个网站已经上报过订单，或者是合同里唯一的网站，不能移出。',
  FEE_TERM_PAST: '新档位最早从明天开始。',
  FEE_TERM_ORDER: '开始日要晚于上一次换档的日期。',
  FEE_PAID_IN_FUTURE: '收款日期不能晚于今天。',
  FEE_NOT_OVERDUE: '这家客户没有逾期够久的账单，不能停用。',
  FEE_CONTRACT_STOPPED: '这家客户已停用数据更新。请先恢复，再给它加网站。',
  FEE_BILL_UNKNOWN: '没有找到这张账单，请刷新页面。',
  SERVICE_CONTRACT_UNKNOWN: '没有找到这份合同，请刷新页面。',
  SERVICE_CUSTOMER_UNKNOWN: '没有找到这家客户，请刷新页面。',
  SERVICE_PROJECT_UNKNOWN: '有项目编号没有找到，请核对。',
  SERVICE_SIGNED: '合同已经签约，条款不能改。需要改时先改回草稿，已经收过款的请另登记一份。',
  SERVICE_SIGNED_ON: '请填写签约日期，不能晚于今天。',
  SERVICE_HAS_RECEIPTS: '已经登记过收款，不能改回草稿。',
  SERVICE_NOT_SIGNED: '签约以后才能登记收款。',
  SERVICE_RECEIPT_DAY: '收款日期不能晚于今天。',
  SERVICE_RECEIPT_UNKNOWN: '这一笔已经冲销过，请刷新页面。',
  SERVICE_TOO_MANY: '合同已达到上限，不能再添加。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
};

export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await catalogFetch('/api/v2/admin/' + path, method === 'GET' ? undefined : { method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok && value) return value as T;
  const detail = value?.detail, message = (detail as { message?: unknown } | null)?.message;
  throw new Error((typeof detail === 'string' && refusals[detail]) || (typeof message === 'string' && message) || (response.status === 422 ? '有内容没有填对，请核对后再试。' : '没有成功，请稍后再试。'));
}

const base = 'settlement';
export const settlement = {
  load: () => request<Settlement>(base),
  rule: (input: { tiers: readonly Tier[]; dueDays: number; carryFen: number; minimumBps: number; stopDays: number; waitDays: number; expectedRevision: number }) => request<Settlement>(base + '/rule', 'PUT', input),
  create: (input: { name: string; grantIds: readonly string[]; tier: Tier; startsOn: string; note: string }) => request<Settlement>(base + '/contracts', 'POST', input),
  change: (id: string, input: { name: string; endsOn: string | null; note: string; expectedRevision: number }) => request<Settlement>(`${base}/contracts/${id}`, 'PUT', input),
  addSite: (id: string, grantId: string) => request<Settlement>(`${base}/contracts/${id}/sites`, 'POST', { grantId }),
  removeSite: (id: string, site: string) => request<Settlement>(`${base}/contracts/${id}/sites/${site}`, 'DELETE'),
  stop: (id: string) => request<Settlement>(`${base}/contracts/${id}/stop`, 'POST'),
  reopen: (id: string) => request<Settlement>(`${base}/contracts/${id}/stop`, 'DELETE'),
  term: (id: string, fromDay: string, tier: Tier) => request<Settlement>(`${base}/contracts/${id}/terms`, 'POST', { fromDay, tier }),
  licencePaid: (id: string, day: string, payment: Payment) => request<Settlement>(`${base}/contracts/${id}/terms/${day}/payment`, 'PUT', payment),
  billPaid: (bill: string, payment: Payment) => request<Settlement>(`${base}/bills/${bill}/payment`, 'PUT', payment),
  entries: (id: string, month: string) => request<{ entries: Entry[] }>(`${base}/contracts/${id}/entries/${month}`).then(value => value.entries),
  sample: () => request<Settlement>(base + '/sample', 'POST'),
  noSample: () => request<Settlement>(base + '/sample', 'DELETE'),
};
export const serviceFee = {
  load: () => request<ServiceFee>('service-fee'),
  run: () => request<ServiceFee>('service-fee/run', 'POST'),
  invoice: (input: InvoiceProfile) => request<ServiceFee>('service-fee/invoice', 'PUT', input),
  entries: (month: string) => request<{ entries: Entry[] }>(`service-fee/entries/${month}`).then(value => value.entries),
  code: (month: string) => request<PayCode>(`service-fee/bills/${month}/code`, 'POST'),
  check: (month: string) => request<ServiceFee>(`service-fee/bills/${month}/check`, 'POST'),
};
/** The code to scan for one bill. The money goes straight to the other side of the contract. */
export type PayCode = Readonly<{ month: string; amountFen: number; qrImage: string; expiresAt: string }>;

/** 500 → 5%, 250 → 2.5% */
export const percent = (bps: number): string => `${bps / 100}%`;
/** 2026-03 → 2026 年 3 月 */
export const monthName = (month: string): string => `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;
/** Whole 分 from what was typed in yuan, or null when it is no amount. */
export const toFen = (text: string | number): number | null => { const value = Math.round(Number(text) * 100); return String(text).trim() !== '' && Number.isFinite(value) && value >= 0 ? value : null; };
/** With how much income in all the dearer tier with the lower rate is the cheaper one. */
export const turningFen = (low: Tier, high: Tier): number | null => high.licenceFen > low.licenceFen && low.rateBps > high.rateBps
  ? Math.round((high.licenceFen - low.licenceFen) * 10000 / (low.rateBps - high.rateBps)) : null;
export const billState = (bill: Bill): string => bill.state === 'PAID' ? '已收款' : bill.state === 'CARRIED' ? '金额小，并入下月' : bill.overdue ? '已逾期' : '待付款';
