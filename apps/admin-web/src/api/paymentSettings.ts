import { catalogFetch } from '../lib/acceptanceSession';

export type PaymentRechargeTier = { code: string; amountFen: number; points: number };
type PaymentSettingsValues = {
  paymentEnabled: boolean;
  aiDebitEnabled: boolean;
  rechargeTiers: PaymentRechargeTier[];
  welcomeLoginPoints: number;
  referralRewardPoints?: number;
  personalOemPriceFen: number;
  teamOemPriceFen: number;
};
type MonthlyOemSettings = { personalOemMonthlyPriceFen: number; personalOemMonthlyBonusPoints: number };
/** Go to the wallet of the team with every purchase or renewal of the team edition. */
type TeamPointSettings = { teamOemTeamPoints: number };
type PromotionSettings = { promotionRateBps: number; promotionWaitDays: number };
export type PaymentSettings = PaymentSettingsValues & Partial<MonthlyOemSettings & PromotionSettings & TeamPointSettings> & {
  revision: number; wechatConfigured: boolean; alipayConfigured?: boolean;
};
export type PaymentSettingsUpdate = PaymentSettingsValues & MonthlyOemSettings & Partial<PromotionSettings & TeamPointSettings> & { expectedRevision: number };

const endpoint = '/api/v2/admin/system/payment';

export async function fetchPaymentSettings(): Promise<PaymentSettings> {
  const response = await catalogFetch(endpoint, { cache: 'no-store' });
  if (!response.ok) throw new Error('暂时无法读取支付设置。');
  return response.json() as Promise<PaymentSettings>;
}

export async function savePaymentSettings(update: PaymentSettingsUpdate): Promise<PaymentSettings> {
  const response = await catalogFetch(endpoint, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update),
  });
  if (response.status === 409) throw new Error('支付设置已被更新，请重新读取后再编辑。');
  if (response.status === 422) {
    const body = await response.json().catch(() => null);
    if (body?.detail === 'WECHAT_PAY_CREDENTIALS_NOT_CONFIGURED') {
      throw new Error('请先到“系统管理”的“系统配置”里填写微信支付或支付宝。');
    }
    throw new Error('请核对首登赠送、推荐奖励、充值档位、OEM 价格和推广设置。');
  }
  if (!response.ok) throw new Error('暂时无法保存支付设置。');
  return response.json() as Promise<PaymentSettings>;
}
