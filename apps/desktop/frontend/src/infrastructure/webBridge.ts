// Host adapter for the browser edition. It answers the few commands that a
// signed-in browser may use, over the same-origin account cookie. Anything that
// needs the installed application is refused here, so a page can never pretend
// that a local operation ran.
import type { ProductAccountStatus } from '../application/productAccount';
import type { CloudProjectState } from './projectFiles';
import type { WebModel } from '../web-model/webModel';
import { createWebCatalog } from './webCatalog';

type Args = Record<string, unknown>;
type SessionUser = { userId: string; displayName: string; expiresAt?: string };

const sessionPath = '/api/v2/account/web-login/session';
const cloudPath = '/api/v2/projects/cloud';
const paymentPath = '/api/v2/account/payment';
export const webSessionEvent = 'yhcpower:web-session';
export const webProjectFileLimit = { count: 4, bytes: 5 * 1024 * 1024 };

let epoch = 0;
let user: SessionUser | null = null;
let signInAvailable = true;
let publicKnowledge: unknown = null;
let knowledge: { cards?: { id: string; version: number; reader?: Record<string, unknown> }[] } | null = null;

const status = (): ProductAccountStatus => ({
  epoch, connected: user !== null,
  user: user && { userId: user.userId, loginName: '', displayName: user.displayName, ...(user.expiresAt ? { expiresAt: user.expiresAt } : {}) },
});
function setUser(next: SessionUser | null) {
  if (next?.userId !== user?.userId) { epoch++; knowledge = null; catalog.clear(); }
  user = next;
}
export function webSignInAvailable() { return signInAvailable; }

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const owner = epoch;
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...init });
  if (response.status === 401 && user && owner === epoch) {
    setUser(null);
    window.dispatchEvent(new Event(webSessionEvent));
  }
  if (owner !== epoch && response.ok) throw Error('ACCOUNT_STALE_OPERATION');
  if (response.ok) return response;
  const detail = (await response.json().catch(() => null) as { detail?: unknown } | null)?.detail;
  if (response.status === 401) throw Error('ACCOUNT_SESSION_REQUIRED');
  throw Error(typeof detail === 'string' && /^[A-Z][A-Z0-9_]{2,80}$/.test(detail) ? detail : `WEB_HTTP_${response.status}`);
}
const read = async <T>(path: string, init?: RequestInit) => await (await send(path, init)).json() as T;
const catalog = createWebCatalog(send);
const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit =>
  ({ method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function readSession() {
  try {
    const next = await read<SessionUser>(sessionPath);
    signInAvailable = true;
    setUser(next);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    // 404 means that this server has no web sign-in. Any other failure keeps the account and is asked again later.
    signInAvailable = code === 'ACCOUNT_SESSION_REQUIRED';
    if (signInAvailable || code === 'WEB_HTTP_404') setUser(null);
  }
  return status();
}

// A browser holds no installed package. The query contract still wants an
// identity, so every live server read carries this fixed marker.
const liveRead = { packageId: '0'.repeat(64), formalRevision: 1 };
async function queryCatalog({ scope, query, localOnly }: Args) {
  if (localOnly) throw Error('CATALOG_LOCAL_RESULT_UNAVAILABLE');
  const from = scope as { countryCode: string; scopeType: string; ownerOemId: string | null };
  const ask = query as { catalogType: string; priceAreaObjectId: string; month?: string; navigation?: boolean; collection?: boolean; latestValidMonth?: boolean; dimensions?: Record<string, string | boolean> };
  const dimensions = ask.dimensions ?? {};
  let response: unknown;
  if (ask.navigation) {
    response = await read(`/api/v2/catalog/geo-grid/options?${new URLSearchParams({ countryCode: from.countryCode, businessMonth: ask.month ?? '' })}`);
  } else if (ask.catalogType === 'geo-grid') {
    const type = String(dimensions.catalogType ?? 'tou-plans');
    response = await read(`/api/v2/catalog/geo-grid/resolve?${new URLSearchParams({ catalogType: type, includeNavigation: 'false', projection: 'business-1' })}`,
      json('POST', { contractVersion: '2.0.0', countryCode: from.countryCode, businessMonth: ask.month,
        scope: { scopeType: from.scopeType, ownerOemId: from.ownerOemId }, provinceObjectId: dimensions.provinceObjectId,
        cityObjectId: dimensions.cityObjectId ?? null, countyObjectId: dimensions.countyObjectId ?? null, gridAreaObjectId: null, priceAreaObjectId: null }));
  } else if (ask.catalogType === 'tou-plans' || ask.catalogType === 'proxy-tariffs') {
    const [endpoint, month] = ask.catalogType === 'tou-plans' ? ['tou-plans/effective', 'simulationMonth']
      : ask.collection ? ['proxy-tariffs/current', 'businessMonth'] : ['proxy-tariffs/effective', 'billingPeriod'];
    const params = new URLSearchParams({ countryCode: from.countryCode, scopeType: from.scopeType, priceAreaObjectId: ask.priceAreaObjectId, projection: 'business-1' });
    if (ask.latestValidMonth) params.set('latestValidMonth', 'true');
    else params.set(month, ask.month ?? '');
    for (const [key, value] of Object.entries(dimensions)) params.set(key, String(value));
    response = await read(`/api/v2/catalog/${endpoint}?${params}`);
  } else throw Error('WEB_DESKTOP_ONLY');
  return { ...liveRead, sourceScope: scope, response };
}

async function knowledgeImage({ articleId, articleVersion, size }: Args) {
  const declared = [knowledge, publicKnowledge as typeof knowledge].flatMap(item => item?.cards ?? [])
    .find(card => card.id === articleId && card.version === articleVersion)?.reader?.[size === 'thumbs' ? 'thumbnail' : 'image'];
  if (typeof declared !== 'string' || !/^\/knowledge-v2\/assets\/(?:thumbs|covers)\/[a-z0-9-]+-landscape\.jpg$/.test(declared)) throw Error('KNOWLEDGE_IMAGE_INVALID');
  return (await send(declared, { headers: { 'x-yhc-article-id': String(articleId), 'x-yhc-article-version': String(articleVersion) } })).arrayBuffer();
}

const paymentHeaders = { 'x-yhc-oem-contract': '2', 'x-yhc-payment-contract': '2', 'x-yhc-account-funds-contract': '1' };
function payment({ sku, orderId, channel, replaceOrderId, balance, promotionLink, withdrawal }: Args) {
  if (promotionLink || withdrawal || balance) throw Error('WEB_DESKTOP_ONLY');
  if (sku) return read(`${paymentPath}/orders`, json('POST', { sku, ...(channel ? { channel } : {}), ...(replaceOrderId ? { replaceOrderId } : {}) }, paymentHeaders));
  if (orderId) return read(`${paymentPath}/orders/${encodeURIComponent(String(orderId))}/check`, { method: 'POST', headers: paymentHeaders });
  return read(paymentPath, { headers: paymentHeaders });
}

// Simulations run in this browser on the model that the site hands out.
let model: Promise<WebModel> | null = null;
const webModel = () => model ??= import('../web-model/webModel').then(({ createWebModel }) => createWebModel());

// A request names published weather; the model checks it against the signed metadata.
const bound = async (request: Args): Promise<Args> => request.models
  ? { ...request, models: await Promise.all((request.models as { modelCode: string; input: Args }[]).map(async model =>
    model.modelCode === 'PV' ? { ...model, input: await catalog.bindGeometry(model.input) } : model)) }
  : catalog.bindGeometry(request);

const commands: Record<string, (args: Args) => unknown> = {
  product_account_status: readSession,
  async product_account_profile({ displayName }) {
    if (typeof displayName !== 'string') return readSession();
    setUser(await read<SessionUser>(sessionPath, json('PATCH', { displayName })));
    return status();
  },
  async logout_product_account() {
    await send(sessionPath, { method: 'DELETE' });
    setUser(null);
    return status();
  },
  sync_personal_products: () => ({ uploaded: 0, pending: 0, conflicts: 0 }),
  list_unbound_products: () => ({ items: [], total: 0 }),
  list_product_conflicts: () => ({ items: [] }),
  product_account_payment: payment,
  ...catalog.commands,
  query_catalog: queryCatalog,
  async read_public_platform_knowledge({ refresh }) {
    if (refresh) publicKnowledge = await read('/api/v2/knowledge/public-snapshot', { credentials: 'omit' });
    return publicKnowledge;
  },
  read_knowledge_home: () => read('/api/v2/knowledge/home', { credentials: 'omit' }),
  async read_platform_knowledge({ refresh }) {
    if (!user) { if (refresh) throw Error('KNOWLEDGE_AUTHORIZATION_REQUIRED'); return null; }
    if (refresh) knowledge = await read('/api/v2/knowledge/snapshot');
    return knowledge;
  },
  read_knowledge_image: knowledgeImage,
  read_models_3d: () => read('/api/v2/models-3d', { credentials: 'omit' }),
  read_model_3d_file: async ({ file }) => (await send(`/api/v2/models-3d/files/${encodeURIComponent(String(file))}`, { credentials: 'omit', cache: 'default' })).arrayBuffer(),
  account_models_3d: ({ path, save, remove }) => read(String(path), save ? json('PUT', save) : { method: remove ? 'DELETE' : 'GET' }),
  read_desktop_ai_status: () => read('/api/v2/ai/status'),
  read_account_access: () => read('/api/v2/account/access?client=web'),
  read_cloud_project_state: () => read<CloudProjectState>(cloudPath),
  read_platform_contact: ({ countryCode }) =>
    read(`/api/v2/system/platform-contact?${new URLSearchParams({ countryCode: String(countryCode) })}`, { headers: { 'x-yhc-platform-contact-contract': '2' } }),
  read_wechat_support: () => read('/api/v2/system/platform-contact/wechat-support'),
  async execute_coupled_resident({ action, payload }) {
    const input = payload as Args;
    return (await webModel()).resident(String(action), action === 'prepare' ? { ...input, request: await bound(input.request as Args) } : input);
  },
  async calculate_formal_simulation({ request }) {
    const input = request as Args;
    return (await webModel()).formal({ ...input, payload: await bound(input.payload as Args) });
  },
  preview_load_configuration: async ({ request }) => (await webModel()).load(request as Args),
  cancel_formal_calculation: async () => { if (model) (await model).cancelFormal(); },
  scene_pv_preview: async ({ request }) => (await webModel()).preview('pv', request),
  scene_wind_preview: async ({ request }) => (await webModel()).preview('wind', request),
  compute_storage_scene_sizing: async ({ request }) => (await webModel()).preview('storage', request),
  compute_storage_window_budget: async ({ request }) => (await webModel()).preview('storage', request),
  open_wechat_support({ url }) { window.open(String(url), '_blank', 'noopener'); },
};

export async function webInvoke<T>(command: string, args: Args = {}): Promise<T> {
  const run = Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (!run) throw Error('WEB_DESKTOP_ONLY');
  if (typeof args.accountEpoch === 'number' && args.accountEpoch !== epoch) throw Error('ACCOUNT_STALE_OPERATION');
  return await run(args) as T;
}

export const askWebAi = <T>(body: Args) => read<T>('/api/v2/ai/chat', json('POST', body));

export interface WebProject {
  projectId: string; name: string; revision: string; source?: string;
  attachments: { name: string; sha256: string; bytes: number }[];
}
export const readWebProject = (id: string) => read<WebProject>(`${cloudPath}/${id}`);
export const webProjectFileUrl = (id: string, sha256: string) => `${cloudPath}/${id}/files/${sha256}`;

export async function saveWebProject(input: { projectId: string; name: string; revision?: string; files: readonly File[]; temporaryTransfer: boolean }) {
  const { files, ...body } = input;
  if (files.length > webProjectFileLimit.count) throw Error('WEB_PROJECT_FILE_COUNT');
  if (files.some(file => !file.size || file.size > webProjectFileLimit.bytes)) throw Error('WEB_PROJECT_FILE_SIZE');
  const attachments = await Promise.all(files.map(file => new Promise<{ name: string; base64: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, base64: String(reader.result).split(',', 2)[1] ?? '' });
    reader.onerror = () => reject(Error('WEB_PROJECT_FILE_READ'));
    reader.readAsDataURL(file);
  })));
  return read<{ projectId: string }>(`${cloudPath}/h5`, json('POST', { ...body, attachments }));
}
