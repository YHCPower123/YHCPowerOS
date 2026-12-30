import { catalogFetch } from '../lib/acceptanceSession';

export type SectionKey = 'official' | 'mini' | 'loginCode' | 'miniUpload' | 'sms' | 'wechatPay' | 'alipay' | 'virtualPay' | 'voice' | 'render' | 'storage' | 'signing' | 'publish' | 'filing' | 'map' | 'verification';
/** `kept` names the secrets that are saved. Their contents never come back from the server. */
export type SectionState = Readonly<{ source: 'ADMIN' | 'SERVER' | 'NONE'; values: Readonly<Record<string, string>>; kept: readonly string[] }>;
export type SiteConfig = Readonly<{ revision: number; applied: boolean; origin: string; addresses: Readonly<Partial<Record<SectionKey, string>>>;
  /** True on a test site. */
  alipaySandbox: boolean;
  /** What the owner enters at WeChat, and a code to try it. Missing on a test site: WeChat's rule opens the released mini program. */
  loginLink?: Readonly<{ prefix: string; page: string; trial: string }> | null;
  /** True only on the test site whose versions become the ones for production. */
  publisher?: boolean; sections: Readonly<Record<SectionKey, SectionState>> }>;
export type CheckResult = 'OK' | 'APP_ID' | 'APP_SECRET' | 'ADDRESS_NOT_ALLOWED' | 'NO_ANSWER' | 'STORAGE_KEY' | 'STORAGE_BUCKET' | 'STORAGE_NO_ANSWER'
  | 'STORAGE_DOWNLOAD_KEY' | 'STORAGE_DOWNLOAD_BUCKET' | 'STORAGE_CDN_KEY' | 'STORAGE_CDN_SOURCE' | 'STORAGE_CDN_OPEN' | 'STORAGE_CDN_NO_ANSWER'
  | 'SIGN_OK' | 'SIGN_LOGIN' | 'SIGN_NO_CERTIFICATE' | 'SIGN_EXPIRED' | 'SIGN_NO_ANSWER' | 'SIGN_PROGRAM_MISSING'
  | 'VIRTUAL_OK' | 'VIRTUAL_KEY' | 'VIRTUAL_NOT_OPEN' | 'VIRTUAL_MINI_MISSING'
  | 'PUBLISH_OK' | 'PUBLISH_TOKEN' | 'PUBLISH_RIGHTS' | 'PUBLISH_NO_ANSWER';

const refusals: Readonly<Record<string, string>> = {
  SITE_CONFIG_REVISION: '配置刚被别人修改过，请刷新页面再改。',
  SITE_CONFIG_REFUSED: '这几项放在一起不能使用。请核对是不是同一个账号的，公钥要用平台提供的，不是自己的。',
  SITE_CONFIG_UNREADABLE: '保存过的配置不能读取，没有改动它。请联系维护人员检查服务器上的密钥文件。',
  SITE_CONFIG_NOT_SAVED: '服务器没有保存成功，请检查硬盘空间。',
  SITE_CONFIG_NOT_AVAILABLE: '这台服务器还不能在后台填写配置，请先更新到新版本。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
  PAYMENT_CHANNEL_UNAVAILABLE: '小程序内付款还没有启用。请核对上面的内容，并确认“微信小程序”也已填写。',
};
/** The server names the field that it could not accept. */
export class FieldRefused extends Error {
  constructor(readonly field: string) { super('标红的一项没有填好，请按下面的说明核对。'); }
}

async function request<T>(path = '', init?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await catalogFetch('/api/v2/admin/system/site-config' + path, init); }
  catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok && value) return value as T;
  const detail = typeof value?.detail === 'string' ? value.detail : '';
  if (detail.startsWith('SITE_CONFIG_INPUT:')) throw new FieldRefused(detail.slice(18));
  throw new Error(refusals[detail] ?? '没有成功，请稍后再试。');
}

/** An article that WeChat must know before the mini program can sell it. */
export type MiniGoods = Readonly<{ id: string; name: string; amountFen: number }>;
export type MiniGoodsResult = 'READY' | 'EXISTS' | 'KEY' | 'BUSY' | 'FAILED' | 'NO_ANSWER';

export const siteConfig = {
  miniGoods: () => request<{ sandbox: boolean; items: readonly MiniGoods[] }>('/virtualPay/goods'),
  setUpMiniGoods: (id: string) => request<{ result: MiniGoodsResult }>('/virtualPay/goods/' + encodeURIComponent(id), { method: 'POST' }),
  load: () => request<SiteConfig>(),
  save: (section: SectionKey, expectedRevision: number, values: Readonly<Record<string, string>>) => request<SiteConfig>('/' + section, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision, values }) }),
  remove: (section: SectionKey, expectedRevision: number) => request<SiteConfig>(`/${section}?expectedRevision=${expectedRevision}`, { method: 'DELETE' }),
  check: (section: SectionKey) => request<{ result: CheckResult }>(`/${section}/validate`, { method: 'POST' }),
};
