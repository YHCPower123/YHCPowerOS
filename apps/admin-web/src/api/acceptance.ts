import { acceptSession, acceptanceProfile, catalogFetch, clearAcceptanceSession, configureAcceptance,
  sessionPath, type AcceptanceProfile, type SignInWays } from '../lib/acceptanceSession';

const requestOptions: RequestInit = { credentials: 'same-origin', redirect: 'error', cache: 'no-store' };

/** A server from before the password signs in with WeChat only. */
function signInWays(value: unknown): SignInWays {
  const ways = value && typeof value === 'object' ? value as Record<string, unknown> : { wechat: true };
  return { wechat: ways.wechat === true, password: ways.password === true, setup: ways.setup === true };
}

export async function discoverAcceptance(): Promise<'DISABLED' | AcceptanceProfile['mode']> {
  const response = await fetch('/api/v1/acceptance/entry', requestOptions);
  if (!response.ok) throw new Error('后台访问配置不可用。');
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object') throw new Error('后台访问配置无效。');
  const p = value as Record<string, unknown>;
  if (p.mode === 'DISABLED') { configureAcceptance(null); return 'DISABLED'; }

  const environment = p.environment;
  const privateAdminOrigin = typeof p.origin === 'string' && typeof environment === 'string'
    && new RegExp('^http://admin-' + (environment === 'production' ? 'production' : 'staging')
      + '\\.yhcpower\\.localhost:[0-9]+$').test(p.origin);
  const publicAdminOrigin = typeof p.origin === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(p.origin);
  let profile: AcceptanceProfile;
  if (p.mode === 'PLATFORM_ADMIN' && (environment === 'production' || environment === 'staging')
      && p.clientId === 'platform-admin' && typeof p.origin === 'string'
      && (privateAdminOrigin || publicAdminOrigin) && p.origin === location.origin) {
    profile = { mode: p.mode, environment, origin: p.origin, clientId: p.clientId, signIn: signInWays(p.signIn) };
  } else if (p.mode === 'LOOPBACK_ACCEPTANCE' && (environment === 'local' || environment === 'staging')) {
    const candidates = [
      { environment: 'local', origin: 'http://127.0.0.1:18205', clientId: 'admin-local-acceptance', credentialId: 'accept-20261003-local-admin' },
      { environment: 'staging', origin: 'http://localhost:18302', clientId: 'admin-staging-acceptance', credentialId: 'accept-20261003-staging-admin' },
      { environment: 'local', origin: 'http://127.0.0.1:18458', clientId: 'admin-local-knowledge-acceptance', credentialId: 'accept-20261003-local-knowledge-admin' },
    ];
    const exact = candidates.find(candidate => candidate.environment === environment
      && candidate.origin === p.origin && candidate.origin === location.origin
      && candidate.clientId === p.clientId && candidate.credentialId === p.credentialId);
    if (!exact) throw new Error('验收访问入口不匹配。');
    profile = { mode: p.mode, environment, origin: exact.origin, clientId: exact.clientId, credentialId: exact.credentialId };
  } else {
    throw new Error('后台访问入口不匹配。');
  }

  configureAcceptance(profile);
  const current = await fetch(sessionPath(profile), { ...requestOptions, headers: { 'X-YHCPower-Client-Id': profile.clientId } });
  if (current.ok) acceptSession(await current.json());
  else if (current.status !== 401) throw new Error('后台会话不可用。');
  return profile.mode;
}

export async function loginAcceptance(secret: string): Promise<void> {
  const p = acceptanceProfile.value;
  if (p?.mode !== 'LOOPBACK_ACCEPTANCE') throw new Error('后台访问配置不可用。');
  const body = { credentialId: p.credentialId, secret };
  const response = await fetch(sessionPath(p), { ...requestOptions, method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-YHCPower-Client-Id': p.clientId },
    body: JSON.stringify(body) });
  if (!response.ok) throw new Error('登录凭据无效、已到期或暂时不可用。');
  acceptSession(await response.json());
}

export type AdminWechatChallenge = { qrImage: string; expiresAt: string; mode?: 'mini-program' };

async function wechatRequest(action: 'start' | 'poll' | 'cancel'): Promise<Response> {
  const profile = acceptanceProfile.value;
  if (profile?.mode !== 'PLATFORM_ADMIN') throw new Error('管理员微信登录不可用。');
  const response = await fetch('/api/v2/admin-access/wechat/' + action, {
    ...requestOptions, method: 'POST', headers: { 'X-YHCPower-Client-Id': profile.clientId },
  });
  if (!response.ok) throw new Error('管理员微信登录未完成，请重新获取二维码。');
  return response;
}

export async function startAdminWechat(): Promise<AdminWechatChallenge> {
  const value = await (await wechatRequest('start')).json();
  const mini = value?.mode === 'mini-program';
  if (typeof value?.qrImage !== 'string' || value.qrImage.length > (mini ? 262144 : 65000)
      || !(mini ? /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/ : /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/).test(value.qrImage)
      || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) {
    throw new Error('无法获取有效的管理员登录二维码。');
  }
  return { qrImage: value.qrImage, expiresAt: value.expiresAt, ...(mini ? { mode: 'mini-program' as const } : {}) };
}

export async function pollAdminWechat(): Promise<{state: 'waiting' | 'scanned' | 'expired' | 'confirmed'; session?: unknown}> {
  const value = await (await wechatRequest('poll')).json();
  if (!['waiting', 'scanned', 'expired', 'confirmed'].includes(value?.state)) {
    throw new Error('管理员微信登录状态无效。');
  }
  return value;
}

export async function cancelAdminWechat(): Promise<void> {
  await wechatRequest('cancel');
}

const passwordRefusals: Readonly<Record<string, string>> = {
  ADMIN_PASSWORD_WRONG: '密码不对。',
  ADMIN_PASSWORD_WEAK: '密码太简单。至少 10 个字符，不能只有数字，也不要重复同几个字符。',
  ADMIN_PASSWORD_LOCKED: '错误次数太多，请 15 分钟后再试。',
  ADMIN_SETUP_CODE_WRONG: '安装码不对，或者已经用过。请在服务器上重新取得一个。',
};
async function passwordAnswer(response: Response): Promise<Response> {
  if (response.ok) return response;
  const detail = (await response.json().catch(() => null) as { detail?: unknown } | null)?.detail;
  throw new Error((typeof detail === 'string' && passwordRefusals[detail]) || '没有成功，请稍后再试。');
}

/** Signs the owner in with the password, or sets a new one with a setup code. */
export async function passwordSignIn(password: string, code?: string): Promise<void> {
  const profile = acceptanceProfile.value;
  if (profile?.mode !== 'PLATFORM_ADMIN') throw new Error('后台访问配置不可用。');
  const response = await fetch('/api/v2/admin-access/' + (code === undefined ? 'password' : 'setup'), { ...requestOptions, method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-YHCPower-Client-Id': profile.clientId },
    body: JSON.stringify(code === undefined ? { password } : { code, password }) });
  const session: unknown = await (await passwordAnswer(response)).json();
  acceptanceProfile.value = { ...profile, signIn: { ...profile.signIn, password: true, setup: profile.signIn.setup && code === undefined } };
  acceptSession(session);
}

/** Everyone signed in with the old password is signed out by the server. */
export async function changePassword(password: string, current: string): Promise<void> {
  await passwordAnswer(await catalogFetch('/api/v2/admin-access/password', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, ...(current ? { current } : {}) }) }));
  const profile = acceptanceProfile.value;
  if (profile?.mode === 'PLATFORM_ADMIN') acceptanceProfile.value = { ...profile, signIn: { ...profile.signIn, password: true } };
}

export async function logoutAcceptance(): Promise<void> {
  const p = acceptanceProfile.value;
  if (!p) return;
  const response = await catalogFetch(sessionPath(p), { method: 'DELETE' });
  if (response.status !== 204 && response.status !== 401) throw new Error('退出尚未确认，请重试。');
  clearAcceptanceSession();
}
