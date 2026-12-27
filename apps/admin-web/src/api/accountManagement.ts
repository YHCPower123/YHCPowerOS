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
  ledger: { id: string; delta: number; recordedAt: string; orderId: string | null; kind?: 'REFERRAL' | 'PURCHASE' | 'WELCOME' | 'CONSUMPTION' }[];
  orders: {
    id: string;
    kind: 'POINTS' | 'PERSONAL' | 'TEAM' | 'PERSONAL_MONTHLY' | 'CASH_TOPUP' | 'PROJECT_PACK';
    amountFen: number;
    points: number;
    state: 'WAITING' | 'FULFILLED' | 'CLOSED';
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

const editionNames: Record<OemEdition, string> = { TEAM: '团队 OEM', PERSONAL: '个人 OEM', PERSONAL_MONTHLY: '个人 OEM（按月）' };
/** What an order was for, as every list names it. */
export const orderTitles: Readonly<Record<AccountPaymentOverview['orders'][number]['kind'], string>> = { POINTS: '源力点充值', PERSONAL: '个人 OEM', TEAM: '团队 OEM',
  PERSONAL_MONTHLY: '个人 OEM（按月）', CASH_TOPUP: '账户充值', PROJECT_PACK: '云端项目加购' };
export const orderStates: Readonly<Record<AccountPaymentOverview['orders'][number]['state'], string>> = { WAITING: '待支付', FULFILLED: '已支付', CLOSED: '已关闭' };
export function entitlementLabel(entitlements: AccountSummary['entitlements'] | undefined) {
  if (!entitlements) return '—';
  return entitlements.map(edition => editionNames[edition] ?? edition).join('、') || '免费版';
}
