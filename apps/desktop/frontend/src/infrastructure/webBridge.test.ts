// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn();
let heads: Record<string, number> | null = null;
beforeEach(() => {
  vi.resetModules(); fetchMock.mockReset(); heads = null;
  // The publication counters are asked for beside every other read.
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => path !== '/api/v2/sync/heads' ? fetchMock(path, init)
    : Promise.resolve(heads ? reply({ sequence: Object.values(heads).reduce((sum, value) => sum + value, 0), contents: heads, checkAfterSeconds: 300 }) : reply({}, 503)));
});
afterEach(() => vi.unstubAllGlobals());
const signedIn = async () => {
  const bridge = await import('./webBridge');
  fetchMock.mockResolvedValueOnce(reply({ userId: 'u1', displayName: '网页用户' }));
  const status = await bridge.webInvoke<{ epoch: number; connected: boolean }>('product_account_status');
  return { ...bridge, status };
};

it('refuses commands that need the installed application', async () => {
  const { webInvoke } = await import('./webBridge');
  for (const command of ['save_project_draft', 'run_simulation', 'toString']) await expect(webInvoke(command)).rejects.toThrow('WEB_DESKTOP_ONLY');
  await expect(webInvoke('product_account_payment', { withdrawal: { amountFen: 1 } })).rejects.toThrow('WEB_DESKTOP_ONLY');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('drops the account when the cookie session ends', async () => {
  const { webInvoke, webSessionEvent, status } = await signedIn();
  expect(status.connected).toBe(true);
  const ended = vi.fn();
  window.addEventListener(webSessionEvent, ended);
  fetchMock.mockResolvedValueOnce(reply({ detail: 'ACCOUNT_SESSION_REQUIRED' }, 401));
  await expect(webInvoke('read_cloud_project_state')).rejects.toThrow('ACCOUNT_SESSION_REQUIRED');
  expect(ended).toHaveBeenCalledTimes(1);
  await expect(webInvoke('list_products', { accountEpoch: status.epoch })).rejects.toThrow('ACCOUNT_STALE_OPERATION');
});

it('sends a file of the building record as it is and reads it back', async () => {
  const { webInvoke, status } = await signedIn();
  fetchMock.mockResolvedValueOnce(reply({ started: true })).mockResolvedValueOnce(new Response('abc'));
  const data = new Blob(['x']);
  await webInvoke('add_build_file', { accountEpoch: status.epoch, project: 'p', step: 's', name: '东 侧.jpg', mime: 'image/jpeg', signed: false, data });
  const [path, init] = fetchMock.mock.calls.at(-1)! as [string, RequestInit];
  expect(new URL(path, 'https://x.test').pathname).toBe('/api/v2/account/projects/p/build/steps/s/files');
  expect(new URL(path, 'https://x.test').searchParams.get('name')).toBe('东 侧.jpg');
  expect([init.method, init.body, new Headers(init.headers).get('content-type')]).toEqual(['POST', data, 'image/jpeg']);
  expect((await webInvoke<ArrayBuffer>('read_build_file', { project: 'p', file: 'f', sha256: 'x' })).byteLength).toBe(3);
  await expect(webInvoke('keep_build_file', {})).rejects.toThrow('WEB_DESKTOP_ONLY');
});

it('reads platform products and never claims personal ones', async () => {
  const { webInvoke } = await signedIn();
  expect(await webInvoke('list_products', { countryCode: 'CN', query: { source: 'PERSONAL' } })).toEqual({ items: [], total: 0 });
  fetchMock.mockResolvedValueOnce(reply({ items: [1], total: 1 }));
  await webInvoke('list_products', { countryCode: 'CN', query: { source: 'PLATFORM', category: 'STORAGE', brand: '' } });
  expect(fetchMock.mock.lastCall![0]).toBe('/api/v2/catalog/products?countryCode=CN&category=STORAGE&limit=200&offset=0');
});

it('offers sign-in only while the server answers', async () => {
  const { webInvoke, webSignInAvailable } = await signedIn();
  fetchMock.mockResolvedValueOnce(reply({}, 502));
  expect(await webInvoke('product_account_status')).toMatchObject({ connected: true });
  expect(webSignInAvailable()).toBe(false);
  fetchMock.mockResolvedValueOnce(reply({}, 401));
  expect(await webInvoke('product_account_status')).toMatchObject({ connected: false });
  expect(webSignInAvailable()).toBe(true);
});

it('reads one month of a tariff from the month endpoint', async () => {
  const { webInvoke } = await signedIn();
  const query = { catalogType: 'proxy-tariffs', priceAreaObjectId: 'a', month: '2026-01', dimensions: { taxIncluded: true } };
  const scope = { countryCode: 'CN', scopeType: 'GLOBAL', ownerOemId: null };
  fetchMock.mockResolvedValueOnce(reply({ record: 1 }));
  await webInvoke('query_catalog', { scope, query });
  expect(fetchMock.mock.lastCall![0]).toBe('/api/v2/catalog/proxy-tariffs/effective?countryCode=CN&scopeType=GLOBAL&priceAreaObjectId=a&projection=business-1&taxIncluded=true&billingPeriod=2026-01');
  fetchMock.mockResolvedValueOnce(reply({ items: [] }));
  await webInvoke('query_catalog', { scope, query: { ...query, collection: true, dimensions: {} } });
  expect(fetchMock.mock.lastCall![0]).toContain('/proxy-tariffs/current?');
  expect(fetchMock.mock.lastCall![0]).toContain('businessMonth=2026-01');
});

it('reads the residential price of an area for one month', async () => {
  const { webInvoke } = await signedIn();
  const answer = { projection: 'business-1', countryCode: 'CN', priceAreaObjectId: 'a', billingPeriod: '2026-11', status: 'MISSING', record: null };
  fetchMock.mockResolvedValueOnce(reply(answer));
  const found = await webInvoke('query_catalog', { scope: { countryCode: 'CN', scopeType: 'GLOBAL', ownerOemId: null },
    query: { catalogType: 'retail-tou-tariffs', priceAreaObjectId: 'a', month: '2026-11', dimensions: { voltageKv: '0.22', timeOfUse: false, regionObjectId: 'r' } } });
  expect(fetchMock.mock.lastCall![0]).toBe('/api/v2/catalog/retail-tou-tariffs/residential/effective?countryCode=CN&priceAreaObjectId=a&businessMonth=2026-11&projection=business-1&voltageKv=0.22&timeOfUse=false&regionObjectId=r');
  expect(found).toMatchObject({ response: answer });
});

it('reads the months of a year together and hands out each one', async () => {
  const { webInvoke } = await signedIn();
  const scope = { countryCode: 'CN', scopeType: 'GLOBAL', ownerOemId: null };
  const months = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`);
  const ask = (query: Record<string, unknown>) => Promise.all(months.map(async month =>
    (await webInvoke<{ response: unknown }>('query_catalog', { scope, query: { priceAreaObjectId: 'a', month, dimensions: {}, ...query } })).response));

  const year = () => reply({ months: months.map(simulationMonth => ({ simulationMonth })) });
  fetchMock.mockResolvedValueOnce(year());
  expect(await ask({ catalogType: 'tou-plans' })).toEqual(months.map(simulationMonth => ({ simulationMonth })));
  expect(fetchMock.mock.lastCall![0]).toMatch(/\/tou-plans\/effective-year\?.*year=2026&includeRecords=true$/);
  fetchMock.mockResolvedValueOnce(year());
  expect(await ask({ catalogType: 'proxy-tariffs', collection: true })).toHaveLength(12);
  expect(fetchMock.mock.lastCall![0]).toMatch(/\/proxy-tariffs\/current\?.*year=2026$/);
  fetchMock.mockResolvedValueOnce(reply({ months: months.map((_, index) => ({ record: index })) }));
  expect(await ask({ catalogType: 'proxy-tariffs', dimensions: { billingMode: 'x' } })).toEqual(months.map((_, record) => ({ record })));
  expect(fetchMock.mock.lastCall![0]).toMatch(/\/proxy-tariffs\/effective-year\?.*billingMode=x&year=2026$/);
  expect(fetchMock).toHaveBeenCalledTimes(4);

  fetchMock.mockResolvedValueOnce(reply({ detail: 'CATALOG_DOWN' }, 503));
  await expect(ask({ catalogType: 'tou-plans' })).rejects.toThrow('CATALOG_DOWN');
  // One month of a year may fail while the others have an answer.
  fetchMock.mockImplementation(async (path: string) => path.includes('billingPeriod=2026-03') || path.includes('effective-year')
    ? reply({ detail: 'NO_SUCH_MONTH' }, 422) : reply({ record: 1 }));
  const alone = await Promise.allSettled(months.map(month => webInvoke('query_catalog', { scope, query: { catalogType: 'proxy-tariffs', priceAreaObjectId: 'a', month, dimensions: { city: 'x' } } })));
  expect(alone.map(result => result.status)).toEqual(months.map((_, index) => index === 2 ? 'rejected' : 'fulfilled'));
});

it('answers a price page from one read, reads the other provinces ahead, and asks again after a publication', async () => {
  heads = { regions: 1, tou: 1, 'proxy-tariffs': 1, rules: 1, knowledge: 1 };
  const { webInvoke, webPublishedEvent } = await signedIn();
  const scope = { countryCode: 'CN', scopeType: 'GLOBAL', ownerOemId: null };
  const months = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`);
  const book = (area: string) => {
    const binding = { countryCode: 'CN', months: months.map(businessMonth => ({ businessMonth, status: 'RESOLVED', priceAreaObjectId: area })) };
    const parts = [{ priceAreaObjectId: area, months: months.map(simulationMonth => ({ simulationMonth, area })) }];
    return { bindings: { 'tou-plans': binding, 'proxy-tariffs': binding }, periods: parts, prices: parts };
  };
  fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'https://x');
    if (url.pathname.endsWith('/options')) return reply({ regions: ['p1', 'p2', 'p3'].map(regionObjectId => ({ regionObjectId, level: 'PROVINCE' })) });
    if ((init?.headers as Record<string, string> | undefined)?.['If-None-Match']) return new Response(null, { status: 304, headers: { ETag: '"1"' } });
    return new Response(JSON.stringify(book(`area-${url.searchParams.get('provinceObjectId')}`)), { headers: { ETag: '"1"' } });
  });
  const asked = () => fetchMock.mock.calls.map(call => new URL(call[0], 'https://x')).filter(url => url.pathname === '/api/v2/catalog/price-book').map(url => url.searchParams.get('provinceObjectId'));
  const query = async (value: Record<string, unknown>) => (await webInvoke<{ response: Record<string, unknown> }>('query_catalog', { scope, query: { priceAreaObjectId: '', dimensions: {}, ...value } })).response;
  const show = async (province: string) => Promise.all(months.flatMap(month => ['tou-plans', 'proxy-tariffs'].map(async catalogType => {
    const place = await query({ catalogType: 'geo-grid', month, dimensions: { provinceObjectId: province, catalogType } });
    return query({ catalogType, month, priceAreaObjectId: place.priceAreaObjectId, ...(catalogType === 'proxy-tariffs' ? { collection: true } : {}) });
  })));

  await query({ navigation: true, month: '2026-12' });
  expect(await show('p1')).toEqual(months.flatMap(simulationMonth => [{ simulationMonth, area: 'area-p1' }, { simulationMonth, area: 'area-p1' }]));
  expect(asked()).toEqual(['p1']);
  await vi.waitFor(() => expect(asked()).toEqual(['p1', 'p2', 'p3']));
  expect((await show('p3'))[0]).toEqual({ simulationMonth: '2026-01', area: 'area-p3' });
  expect(asked()).toHaveLength(3);

  // Something else was published: nothing is asked again. Prices were: the server is asked, and nothing is sent twice.
  const published = vi.fn();
  window.addEventListener(webPublishedEvent, published);
  heads = { ...heads, knowledge: 2 };
  document.dispatchEvent(new Event('visibilitychange'));
  await show('p1');
  expect(asked()).toHaveLength(3);
  heads = { ...heads, 'proxy-tariffs': 2 };
  document.dispatchEvent(new Event('visibilitychange'));
  await show('p1');
  expect(asked().slice(0, 4)).toEqual(['p1', 'p2', 'p3', 'p1']);
  // The bridges of the tests before this one listen to the same window.
  expect([...new Set(published.mock.calls.map(call => String(call[0].detail)))]).toEqual(['knowledge', 'proxy-tariffs']);
  await webInvoke('logout_product_account');
});
