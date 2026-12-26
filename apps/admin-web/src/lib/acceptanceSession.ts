import { computed, shallowRef } from 'vue';

/** How the owner may sign in to this site now. `setup`: a setup code from the server is waiting to be used. */
export type SignInWays = Readonly<{ wechat: boolean; password: boolean; setup: boolean }>;
export type AcceptanceProfile =
  | Readonly<{ mode: 'LOOPBACK_ACCEPTANCE'; environment: 'local' | 'staging';
      origin: string; clientId: string; credentialId: string }>
  | Readonly<{ mode: 'PLATFORM_ADMIN'; environment: 'staging' | 'production';
      origin: string; clientId: 'platform-admin'; signIn: SignInWays }>;
export type AcceptanceSession = Readonly<{ mode: AcceptanceProfile['mode']; environment: AcceptanceProfile['environment'];
  clientId: string; userId: string; displayName: string; csrfToken: string; expiresAt: string; credentialExpiresAt?: string }>;
export const acceptanceProfile = shallowRef<AcceptanceProfile | null>(null);
/** The administrator has a password besides WeChat. */
export const passwordSet = computed(() => acceptanceProfile.value?.mode === 'PLATFORM_ADMIN' && acceptanceProfile.value.signIn.password);
export const acceptanceSession = shallowRef<AcceptanceSession | null>(null);

export function configureAcceptance(profile: AcceptanceProfile | null): void {
  acceptanceProfile.value = profile;
  acceptanceSession.value = null;
}
export function clearAcceptanceSession(): void { acceptanceSession.value = null; }

export function sessionPath(profile: AcceptanceProfile): string {
  return profile.mode === 'PLATFORM_ADMIN' ? '/api/v2/admin-access/session' : '/api/v1/acceptance/session';
}

export function acceptSession(value: unknown): void {
  const p = acceptanceProfile.value;
  if (!p || !value || typeof value !== 'object') throw new Error('验收会话无效。');
  const s = value as Record<string, unknown>;
  const credentialExpiresAt = s.credentialExpiresAt;
  if (s.mode !== p.mode || s.environment !== p.environment || s.clientId !== p.clientId
      || typeof s.userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s.userId)
      || typeof s.displayName !== 'string' || !s.displayName || typeof s.csrfToken !== 'string' || !/^[0-9a-f]{64}$/.test(s.csrfToken)
      || typeof s.expiresAt !== 'string' || !Number.isFinite(Date.parse(s.expiresAt))
      || (p.mode === 'LOOPBACK_ACCEPTANCE' &&
          (typeof credentialExpiresAt !== 'string' || !Number.isFinite(Date.parse(credentialExpiresAt))))) {
    throw new Error('后台会话无效。');
  }
  // Only approved fields survive. Never store a raw credential or cookie token.
  acceptanceSession.value = Object.freeze({ mode: p.mode, environment: p.environment,
    clientId: p.clientId, userId: s.userId, displayName: s.displayName, csrfToken: s.csrfToken, expiresAt: s.expiresAt,
    ...(p.mode === 'LOOPBACK_ACCEPTANCE' && typeof credentialExpiresAt === 'string' ? { credentialExpiresAt } : {}) });
}

export function authenticatedActor(): string | null {
  if (!acceptanceProfile.value) return null;
  if (!acceptanceSession.value) throw new Error('请先登录后台。');
  return acceptanceSession.value.userId;
}

export function acceptanceTransport(fetcher: typeof fetch): typeof fetch {
  return fetcher === catalogFetch ? catalogFetch : (input, init) => catalogFetch(input, init, fetcher);
}

/** Business staff save drafts; steps that take effect are refused with one clear sentence on every page. */
async function explainRefusal(response: Response): Promise<Response> {
  if (response.status !== 403) return response;
  const detail = (await response.clone().json().catch(() => null) as { detail?: unknown } | null)?.detail;
  if (detail === 'ADMIN_OWNER_REQUIRED') throw new Error('这一步需要负责人操作。您可以先保存草稿，再请负责人核对。');
  if (detail === 'ADMIN_ROLE_REQUIRED') throw new Error('您的账号没有这部分内容的权限，请联系负责人开通。');
  return response;
}

export async function catalogFetch(input: RequestInfo | URL, init?: RequestInit, transport: typeof fetch = fetch): Promise<Response> {
  const profile = acceptanceProfile.value;
  if (!profile) return explainRefusal(await transport(input, init));
  const session = acceptanceSession.value;
  if (!session) throw new Error('后台会话已结束，请重新登录。');
  const url = new URL(input instanceof Request ? input.url : String(input), profile.origin);
  if (url.origin !== profile.origin || !url.pathname.startsWith('/api/') || url.username || url.password) {
    throw new Error('后台请求必须使用当前环境的固定入口。');
  }
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (headers.has('Authorization')) {
    // The existing local-admin gate still verifies the secret. Only the newly
    // approved exact storage maintenance paths may carry it alongside a session.
    const target=/^\/api\/v2\/admin\/catalog\/storage-revenue-references\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\/maintenance(\/preview)?$/.exec(url.pathname);
    const encoded=/^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(headers.get('Authorization')??'');
    let localUnlock=false;
    if(target&&encoded&&((target[1]&&method==='GET')||(!target[1]&&method==='POST'))){
      try{localUnlock=atob(encoded[1]!).startsWith('local-admin:');}catch{/* malformed credentials remain rejected */}
    }
    if(profile.mode !== 'LOOPBACK_ACCEPTANCE' || !localUnlock)throw new Error('后台会话不允许其他凭据传输。');
  }
  headers.set('X-YHCPower-Client-Id', profile.clientId);
  headers.set('X-YHCPower-Actor-Id', session.userId);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('X-CSRF-Token', session.csrfToken);
  const response = await transport(input, { ...init, headers, credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  if (response.status === 401 && acceptanceSession.value === session) clearAcceptanceSession();
  return explainRefusal(response);
}
