// Host adapter for the browser edition. It answers the few commands that a
// signed-in browser may use, over the same-origin account cookie. Anything that
// needs the installed application is refused here, so a page can never pretend
// that a local operation ran.
import type { ProductAccountStatus } from '../application/productAccount';
import type { CloudProjectState } from './projectFiles';
import type { WebModel } from '../web-model/webModel';
import { createWebAssistant } from './webAssistant';
import { createWebCatalog } from './webCatalog';
import { createMonthReads, readYears } from './webMonths';
import { browserAnswers, createPublishedReads } from './publishedReads';
import { createWebPrices, type Place } from './webPrices';
import { createWebConversations } from './webConversationStore';
import { browserTables, createWebProjectStore, type CloudDraft, type CloudSummary } from './webProjectStore';

type Args = Record<string, unknown>;
type SessionUser = { userId: string; displayName: string; expiresAt?: string };

const sessionPath = '/api/v2/account/web-login/session';
const cloudPath = '/api/v2/projects/cloud';
const paymentPath = '/api/v2/account/payment';
export const webSessionEvent = 'yhcpower:web-session';
/** Something that this page may show was published; the event carries the names of the contents. */
export const webPublishedEvent = 'yhcpower:web-published';

let epoch = 0;
let user: SessionUser | null = null;
let signInAvailable = true;
const knowledgeContents = ['knowledge', 'models-3d'];
let publicKnowledge: unknown = null;
let knowledge: { cards?: { id: string; version: number; visibility?: string; reader?: Record<string, unknown> }[] } | null = null;

const status = (): ProductAccountStatus => ({
  epoch, connected: user !== null,
  user: user && { userId: user.userId, loginName: '', displayName: user.displayName, ...(user.expiresAt ? { expiresAt: user.expiresAt } : {}) },
});
function setUser(next: SessionUser | null) {
  if (next?.userId !== user?.userId) {
    epoch++; knowledge = null; catalog.clear(); conversations.clear();
    // Whoever signs out leaves nothing behind; a page that starts keeps what this person read before.
    if (user) void published.clear();
  }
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
  const good = response.ok || response.status === 304;
  if (owner !== epoch && good) throw Error('ACCOUNT_STALE_OPERATION');
  if (good) return response;
  const detail = (await response.json().catch(() => null) as { detail?: unknown } | null)?.detail;
  if (response.status === 401) throw Error('ACCOUNT_SESSION_REQUIRED');
  throw Error(typeof detail === 'string' && /^[A-Z][A-Z0-9_]{2,80}$/.test(detail) ? detail : `WEB_HTTP_${response.status}`);
}
const read = async <T>(path: string, init?: RequestInit) => await (await send(path, init)).json() as T;
const published = createPublishedReads({
  heads: () => read('/api/v2/sync/heads', { credentials: 'omit', cache: 'no-cache' }),
  send: (path, tag) => send(path, tag ? { headers: { 'If-None-Match': tag } } : {}),
  store: browserAnswers(),
  owner: () => user?.userId ?? '',
});
published.onPublished(contents => window.dispatchEvent(new CustomEvent(webPublishedEvent, { detail: contents })));
const catalog = createWebCatalog({ text: published.text, bytes: async path => (await send(path)).arrayBuffer() });
const prices = createWebPrices(published);
const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit =>
  ({ method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const projectPath = (id: string) => `${cloudPath}/${encodeURIComponent(id)}`;
const savePackage = (body: Args) => read<{ revision?: string }>(`${cloudPath}/h5`, json('POST', body));
const projects = createWebProjectStore({
  tables: browserTables(),
  owner: () => user?.userId ?? null,
  cloud: {
    state: () => read<CloudProjectState>(cloudPath),
    head: id => read<{ revision: string }>(projectPath(id)),
    summary: id => read<CloudSummary>(`${projectPath(id)}/summary`),
    draft: id => read<CloudDraft>(`${projectPath(id)}/draft`),
    save: body => savePackage({ ...body, attachments: [] }),
    remove: id => send(projectPath(id), { method: 'DELETE' }),
    addFiles: savePackage,
    file: async (id, sha256) => (await send(`${projectPath(id)}/files/${sha256}`)).arrayBuffer(),
  },
});
/** True when the last list of projects could not show every one of them. */
export const webProjectsIncomplete = () => projects.incomplete;
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  // Whoever comes back from the admin sees what was published there.
  if (document.visibilityState === 'visible' && user) void published.check();
  if (document.visibilityState === 'hidden' && user) void projects.flush().catch(() => {});
});

const askWebAi = <T>(body: Args) => read<T>('/api/v2/ai/chat', json('POST', body));
const conversations = createWebConversations(askWebAi);
const assistant = createWebAssistant({ send, owner: () => user?.userId ?? '' });

let countersAsked = false, sessionRead: Promise<ProductAccountStatus> | null = null;
/** Several parts of a page ask at the same moment who is signed in; one question answers them all. */
const readSession = () => sessionRead ??= askSession().finally(() => { sessionRead = null; });
async function askSession() {
  // Asked together with the session, so that the first read need not wait.
  if (!countersAsked) { countersAsked = true; void published.check(); }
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
const monthReads = createMonthReads();
const catalogRead = async (path: string) => JSON.parse(await published.text(path)) as unknown;

let provinces: { countryCode: string; ids: string[] } = { countryCode: '', ids: [] }, readAhead = 0;
/** Someone who looks at one province often looks at the next one: read them while nothing else happens. */
function readOtherProvinces(place: Place, year: string) {
  const turn = ++readAhead, owner = epoch;
  if (provinces.countryCode !== place.countryCode || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const places = provinces.ids.filter(id => id !== place.provinceObjectId).map(provinceObjectId => ({ ...place, provinceObjectId }));
  setTimeout(() => void prices.ahead(places, year, () => turn === readAhead && owner === epoch && document.visibilityState === 'visible'), 300);
}

async function queryCatalog({ scope, query, localOnly }: Args) {
  if (localOnly) throw Error('CATALOG_LOCAL_RESULT_UNAVAILABLE');
  const from = scope as { countryCode: string; scopeType: string; ownerOemId: string | null };
  const ask = query as { catalogType: string; priceAreaObjectId: string; month?: string; navigation?: boolean; collection?: boolean; latestValidMonth?: boolean; dimensions?: Record<string, string | boolean> };
  const dimensions = ask.dimensions ?? {}, month = ask.month ?? '';
  let response: unknown;
  if (ask.navigation) {
    response = await catalogRead(`/api/v2/catalog/geo-grid/options?${new URLSearchParams({ countryCode: from.countryCode, businessMonth: month })}`);
    provinces = { countryCode: from.countryCode, ids: ((response as { regions?: { level: string; regionObjectId: string }[] }).regions ?? [])
      .filter(region => region.level === 'PROVINCE').map(region => region.regionObjectId) };
  } else if (ask.catalogType === 'geo-grid') {
    const type = String(dimensions.catalogType ?? 'tou-plans') as 'tou-plans' | 'proxy-tariffs';
    readAhead++; // What was asked for now goes first.
    const place: Place = { countryCode: from.countryCode, scopeType: from.scopeType, ownerOemId: from.ownerOemId,
      provinceObjectId: String(dimensions.provinceObjectId), cityObjectId: dimensions.cityObjectId ? String(dimensions.cityObjectId) : null, countyObjectId: dimensions.countyObjectId ? String(dimensions.countyObjectId) : null };
    response = await prices.area(place, type, month);
    if (response === undefined) {
      const path = `/api/v2/catalog/geo-grid/resolve?${new URLSearchParams({ catalogType: type, includeNavigation: 'false', projection: 'business-1' })}`;
      response = await read(path, json('POST', { contractVersion: '2.0.0', countryCode: from.countryCode,
        scope: { scopeType: from.scopeType, ownerOemId: from.ownerOemId }, provinceObjectId: place.provinceObjectId,
        cityObjectId: place.cityObjectId, countyObjectId: place.countyObjectId, gridAreaObjectId: null, priceAreaObjectId: null, businessMonth: month }));
    } else if (!place.cityObjectId && !place.countyObjectId) readOtherProvinces(place, month.slice(0, 4));
  } else if (ask.catalogType === 'tou-plans' || ask.catalogType === 'proxy-tariffs') {
    const [endpoint, monthKey] = ask.catalogType === 'tou-plans' ? ['tou-plans/effective', 'simulationMonth']
      : ask.collection ? ['proxy-tariffs/current', 'businessMonth'] : ['proxy-tariffs/effective', 'billingPeriod'];
    const params = new URLSearchParams({ countryCode: from.countryCode, scopeType: from.scopeType, priceAreaObjectId: ask.priceAreaObjectId, projection: 'business-1' });
    if (ask.latestValidMonth) params.set('latestValidMonth', 'true');
    for (const [key, value] of Object.entries(dimensions)) params.set(key, String(value));
    const path = (name: string, more: Record<string, string> = {}) => `/api/v2/catalog/${name}?${new URLSearchParams([...params, ...Object.entries(more)])}`;
    const everything = !Object.keys(dimensions).length, tou = ask.catalogType === 'tou-plans' && everything;
    if (ask.latestValidMonth) response = await catalogRead(path(endpoint));
    else {
      if (tou || ask.collection && everything) response = await prices.records(from, ask.catalogType, ask.priceAreaObjectId, month);
      if (response !== undefined) { /* The answer of the place already had it. */ }
      else if (!tou && !ask.collection) response = await monthReads(path(endpoint), month, {
        one: wanted => catalogRead(path(endpoint, { [monthKey]: wanted })),
        // A year with a month that has an error of its own is asked for month by month.
        many: months => readYears(months, monthKey, async year => {
          const answer = await catalogRead(path(`${endpoint}-year`, { year })) as { months: Record<string, unknown>[] };
          return { months: answer.months.map((item, index) => ({ item, [monthKey]: `${year}-${String(index + 1).padStart(2, '0')}` })) };
        }).then(found => Object.fromEntries(Object.entries(found).map(([wanted, row]) => [wanted, row.item])), () => ({})),
      });
      else response = await monthReads(path(endpoint), month, {
        one: wanted => catalogRead(path(endpoint, { [monthKey]: wanted })),
        many: months => readYears(months, 'simulationMonth', year => catalogRead(tou
          ? path('tou-plans/effective-year', { year, includeRecords: 'true' }) : path(endpoint, { year })) as Promise<{ months: Record<string, unknown>[] }>),
      });
    }
  } else if (ask.catalogType === 'retail-tou-tariffs') {
    response = await catalogRead(`/api/v2/catalog/retail-tou-tariffs/residential/effective?${new URLSearchParams({
      countryCode: from.countryCode, priceAreaObjectId: ask.priceAreaObjectId, businessMonth: month, projection: 'business-1',
      ...Object.fromEntries(Object.entries(dimensions).map(([key, value]) => [key, String(value)])) })}`);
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
    await projects.leave().catch(() => {});
    await send(sessionPath, { method: 'DELETE' });
    sessionRead = null; // An answer from before signing out is of no use to anyone who asks now.
    setUser(null);
    return status();
  },
  sync_personal_products: () => ({ uploaded: 0, pending: 0, conflicts: 0 }),
  list_unbound_products: () => ({ items: [], total: 0 }),
  list_product_conflicts: () => ({ items: [] }),
  product_account_payment: payment,
  ...catalog.commands,
  ...projects.commands,
  ...conversations.commands,
  ...assistant.commands,
  query_catalog: queryCatalog,
  async read_public_platform_knowledge({ refresh }) {
    if (refresh) publicKnowledge = JSON.parse(await published.text('/api/v2/knowledge/public-snapshot', { contents: knowledgeContents, refresh: true }));
    return publicKnowledge;
  },
  read_knowledge_home: () => read('/api/v2/knowledge/home', { credentials: 'omit' }),
  async read_platform_knowledge({ refresh }) {
    if (!user) { if (refresh) throw Error('KNOWLEDGE_AUTHORIZATION_REQUIRED'); return null; }
    // The list without the articles; each article is read when it is opened. Who may read what is asked every time.
    if (refresh) knowledge = JSON.parse(await published.text('/api/v2/knowledge/outline', { contents: knowledgeContents, refresh: true }));
    return knowledge;
  },
  async read_knowledge_article({ id }) {
    const path = `/api/v2/knowledge/articles/${encodeURIComponent(String(id))}`;
    const listed = knowledge?.cards?.find(card => card.id === id);
    // The right to a member article ends some day, so its text is not kept in the browser.
    if (listed?.visibility === 'MEMBER') return (await read<{ card: unknown }>(path)).card;
    const card = async (refresh: boolean) => (JSON.parse(await published.text(path, { contents: knowledgeContents, refresh })) as { card: { version: number } }).card;
    const kept = await card(false);
    return kept.version === listed?.version ? kept : card(true);
  },
  read_knowledge_image: knowledgeImage,
  read_models_3d: () => read('/api/v2/models-3d', { credentials: 'omit' }),
  read_model_3d_file: async ({ file }) => (await send(`/api/v2/models-3d/files/${encodeURIComponent(String(file))}`, { credentials: 'omit', cache: 'default' })).arrayBuffer(),
  account_models_3d: ({ path, save, remove }) => read(String(path), save ? json('PUT', save) : { method: remove ? 'DELETE' : 'GET' }),
  account_team: ({ method, tail, body }) => read(`/api/v2/team${String(tail)}`, body ? json(String(method), body) : { method: String(method) }),
  account_projects: ({ method, tail, body }) => read(`/api/v2/account/projects${String(tail)}`, body ? json(String(method), body) : { method: String(method) }),
  account_build: ({ method, path, body }) => read(String(path), body ? json(String(method), body) : { method: String(method) }),
  add_build_file: ({ project, step, name, mime, signed, data }) => read(`/api/v2/account/projects/${encodeURIComponent(String(project))}/build/steps/${encodeURIComponent(String(step))}/files?${new URLSearchParams({ name: String(name), signed: String(signed) })}`,
    { method: 'POST', headers: { 'Content-Type': String(mime) }, body: data as Blob }),
  read_build_file: async ({ project, file }) => (await send(`/api/v2/account/projects/${encodeURIComponent(String(project))}/build/files/${encodeURIComponent(String(file))}`)).arrayBuffer(),
  add_hall_file: ({ listing, quote, kind, name, mime, data }) => read(`/api/v2/account/hall/listings/${encodeURIComponent(String(listing))}/files?${new URLSearchParams({ name: String(name), ...(quote ? { quote: String(quote) } : { kind: String(kind) }) })}`,
    { method: 'POST', headers: { 'Content-Type': String(mime) }, body: data as Blob }),
  read_hall_file: async ({ listing, file }) => (await send(`/api/v2/account/hall/listings/${encodeURIComponent(String(listing))}/files/${encodeURIComponent(String(file))}`)).arrayBuffer(),
  add_team_file: ({ article, name, mime, data }) => read(`/api/v2/team/knowledge/${encodeURIComponent(String(article))}/files?${new URLSearchParams({ name: String(name) })}`,
    { method: 'POST', headers: { 'Content-Type': String(mime) }, body: data as Blob }),
  read_team_file: async ({ article, file }) => (await send(`/api/v2/team/knowledge/${encodeURIComponent(String(article))}/files/${encodeURIComponent(String(file))}`)).arrayBuffer(),
  add_green_file: ({ project, certificate, name, mime, data }) => read(`/api/v2/account/projects/${encodeURIComponent(String(project))}/green/${encodeURIComponent(String(certificate))}/files?${new URLSearchParams({ name: String(name) })}`,
    { method: 'POST', headers: { 'Content-Type': String(mime) }, body: data as Blob }),
  read_green_file: async ({ project, file }) => (await send(`/api/v2/account/projects/${encodeURIComponent(String(project))}/green/files/${encodeURIComponent(String(file))}`)).arrayBuffer(),
  power_ledger: ({ tail }) => read(`/api/v2/account/power-ledger${String(tail)}`),
  read_energy_map: ({ tail }) => read(`/api/v2/energy-map${String(tail)}?client=web`, { cache: 'no-cache' }),
  read_desktop_ai_status: () => read('/api/v2/ai/status'),
  submit_enquiry: ({ enquiry }) => read('/api/v2/account/enquiries', json('POST', enquiry)),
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
