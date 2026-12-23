import { catalogFetch } from '../lib/acceptanceSession';

export interface AccountSummary {
  userId: string;
  registeredAt: string;
  phone: string | null;
  entitlements: ('PERSONAL' | 'TEAM')[] | null;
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
  grants: { organizationId: string; edition: 'PERSONAL' | 'TEAM' | 'PERSONAL_MONTHLY' }[];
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

export function entitlementLabel(entitlements: AccountSummary['entitlements'] | undefined) {
  if (!entitlements) return '—';
  return entitlements.map(sku => sku === 'PERSONAL' ? '个人 OEM' : '团队 OEM').join('、') || '免费版';
}
