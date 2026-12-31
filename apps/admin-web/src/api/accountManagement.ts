import { catalogFetch } from '../lib/acceptanceSession';

/** What can be paid for: for good, or by the month. */
export type OemEdition = 'PERSONAL' | 'TEAM' | 'PERSONAL_MONTHLY';
export interface AccountSummary {
  userId: string;
  registeredAt: string;
  phone: string | null;
  /** The editions that are valid now; empty for a free account. */
  entitlements: OemEdition[] | null;
  /** When the monthly edition ends (ISO time); null when nothing ends. */
  entitlementExpiresAt?: string | null;
  /** Cloud projects bought on top, valid now. */
  addedProjects?: number;
  balances: { personal: number; team: number } | null;
  availablePoints?: number;
  availableWalletFen?: number;
  spentPoints: number;
  spentAmountCny: string;
}

export interface ReferredAccount {
  userId: string;
  displayName: string;
  registeredAt: string;
  rewardPoints: number;
}

export interface AccountPaymentOverview {
  enabled: boolean;
  balance: number;
  grants: { organizationId: string; edition: OemEdition }[];
  ledger: { id: string; delta: number; recordedAt: string; orderId: string | null; kind?: 'GIFT' | 'GIFT_END' | 'REFERRAL' | 'PURCHASE' | 'WELCOME' | 'CONSUMPTION' }[];
  orders: {
    id: string;
    kind: 'POINTS' | 'PERSONAL' | 'TEAM' | 'PERSONAL_MONTHLY' | 'CASH_TOPUP' | 'PROJECT_PACK' | 'SPACE_PACK';
    amountFen: number;
    points: number;
    state: 'WAITING' | 'FULFILLED' | 'CLOSED';
    /** GIFT: given by the platform; the amount is what it would have cost. */
    channel?: string;
    createdAt: string;
    expiresAt: string;
    paidAt: string | null;
  }[];
}

async function read<T>(resource: string, query: URLSearchParams, signal: AbortSignal): Promise<T> {
  const response = await catalogFetch('/api/v2/admin/account-management/' + resource + '?' + query, { signal });
  if (!response.ok) throw new Error('暂时无法读取，请重试。');
  return response.json() as Promise<T>;
}

export function accountSummaries(country: string, userIds: string[], signal: AbortSignal) {
  const query = new URLSearchParams({ countryCode: country });
  for (const id of userIds) query.append('userId', id);
  return read<{ items: AccountSummary[] }>('summary', query, signal);
}

export function referredAccounts(userId: string, offset: number, signal: AbortSignal) {
  const query = new URLSearchParams({ userId, offset: String(offset), countryCode: 'CN' });
  return read<{ items: ReferredAccount[]; hasMore: boolean }>('referrals', query, signal);
}

export async function accountPaymentOverview(userId: string, signal: AbortSignal): Promise<AccountPaymentOverview> {
  const query = new URLSearchParams({ userId });
  const response = await catalogFetch('/api/v2/admin/product-accounts/payment?' + query, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('暂时无法读取支付记录。');
  return response.json() as Promise<AccountPaymentOverview>;
}

/** What the platform can give: an edition as it is sold, or points. */
export type GiftKind = OemEdition | 'POINTS';
export type GiftContent = Readonly<{ userId: string; kind: GiftKind; months?: number; points?: number }>;
export type GiftQuote = Readonly<{ amountFen: number; points: number; expiresAt: string | null }>;
export type GiftRecord = Readonly<{ id: string; userId: string; displayName?: string; loginName?: string; kind: GiftKind; points: number;
  amountFen: number; note: string; givenBy: string; createdAt: string; endsAt: string | null; pointsLeft: number; pointsReturned: number; returnedFen: number;
  revokedAt: string | null; revokedBy: string; revokeNote: string | null; state: 'ACTIVE' | 'USED' | 'ENDED' | 'REVOKED' }>;
/** What leaves the account when a gift is taken back. KEPT: the user has paid for the edition since. */
export type GiftReturn = Readonly<{ kind: GiftKind; points: number; returnedFen: number; edition: 'ENDED' | 'SHORTENED' | 'KEPT' | null; expiresAt: string | null }>;
export type GiftPage = Readonly<{ total: number; totalFen: number; monthFen: number; items: readonly GiftRecord[] }>;
export class GiftError extends Error { constructor(readonly code: string, message: string) { super(message); } }

const gifts = '/api/v2/admin/product-accounts/gifts';
const giftProblems: Readonly<Record<string, string>> = {
  OEM_EDITION_ALREADY_OWNED: '这位用户已经有这个版本，不用再送。',
  GIFT_PAYMENT_PENDING: '这位用户正在付款购买这个版本，请过 15 分钟再试。',
  GIFT_VALUE_CHANGED: '价格刚刚有变化，请核对新的赠送金后再确认。',
  GIFT_CHANGED: '这次赠送已经提交过，请到赠送记录里核对。',
  GIFT_USER_NOT_FOUND: '没有找到这位用户，请刷新用户列表。',
  GIFT_NOT_FOUND: '没有找到这笔赠送，请刷新赠送记录。',
  GIFT_ALREADY_REVOKED: '这笔赠送已经撤回过了，请刷新赠送记录。',
  GIFT_NOTHING_LEFT: '这笔赠送已经用完或到期，没有可以撤回的了。',
  GIFT_POINTS_IN_USE: '用户正在使用源力点，请过几分钟再试。',
  ADMIN_OWNER_REQUIRED: '只有总管理员可以赠送和撤回。',
};
async function giftRequest<T>(address: string, init: RequestInit, problem: string): Promise<T> {
  const response = await catalogFetch(address, { cache: 'no-store', ...init });
  if (response.ok) return response.json() as Promise<T>;
  const code = String((await response.json().catch(() => null) as { detail?: unknown } | null)?.detail ?? '');
  throw new GiftError(code, giftProblems[code] ?? problem);
}
const posted = (body: unknown, signal?: AbortSignal): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
export const quoteGift = (content: GiftContent, signal: AbortSignal) => giftRequest<GiftQuote>(gifts + '/preview', posted(content, signal), '暂时算不出赠送金，请重试。');
export const giveGift = (content: GiftContent & Readonly<{ requestId: string; amountFen: number; note: string }>) =>
  giftRequest<unknown>(gifts, posted(content), '没有收到结果，请再点一次确认，不会重复赠送。');
export const giftRecords = (offset: number, signal: AbortSignal) => giftRequest<GiftPage>(`${gifts}?offset=${offset}`, { signal }, '暂时无法读取赠送记录，请重试。');

export const quoteRevocation = (id: string, signal: AbortSignal) => giftRequest<GiftReturn>(`${gifts}/${id}/revoke/preview`, { method: 'POST', signal }, '暂时查不到可以撤回多少，请重试。');
export const revokeGift = (id: string, note: string) => giftRequest<GiftReturn>(`${gifts}/${id}/revoke`, posted({ note }), '没有收到结果，请刷新赠送记录核对。');

const editionNames: Record<OemEdition, string> = { TEAM: '团队 OEM', PERSONAL: '个人 OEM', PERSONAL_MONTHLY: '个人 OEM（按月）' };
/** What an order was for, as every list names it. */
export const orderTitles: Readonly<Record<AccountPaymentOverview['orders'][number]['kind'], string>> = { POINTS: '源力点充值', PERSONAL: '个人 OEM', TEAM: '团队 OEM',
  PERSONAL_MONTHLY: '个人 OEM（按月）', CASH_TOPUP: '账户充值', PROJECT_PACK: '云端项目加购', SPACE_PACK: '工程记录空间' };
export const giftTitle = (kind: GiftKind) => kind === 'POINTS' ? '源力点' : kind === 'TEAM' ? '团队 OEM' : '个人 OEM';
export const orderStates: Readonly<Record<AccountPaymentOverview['orders'][number]['state'], string>> = { WAITING: '待支付', FULFILLED: '已支付', CLOSED: '已关闭' };
export function entitlementLabel(entitlements: AccountSummary['entitlements'] | undefined) {
  if (!entitlements) return '—';
  return entitlements.map(edition => editionNames[edition] ?? edition).join('、') || '免费版';
}
