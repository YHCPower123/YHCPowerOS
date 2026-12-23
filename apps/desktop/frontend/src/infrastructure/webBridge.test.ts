// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn();
beforeEach(() => { vi.resetModules(); fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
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

it('reads platform products and never claims personal ones', async () => {
  const { webInvoke } = await signedIn();
  expect(await webInvoke('list_products', { countryCode: 'CN', query: { source: 'PERSONAL' } })).toEqual({ items: [], total: 0 });
  fetchMock.mockResolvedValueOnce(reply({ items: [1], total: 1 }));
  await webInvoke('list_products', { countryCode: 'CN', query: { source: 'PLATFORM', category: 'STORAGE', brand: '' } });
  expect(fetchMock.mock.lastCall![0]).toBe('/api/v2/catalog/products?countryCode=CN&category=STORAGE&limit=200&offset=0');
});

it('rejects oversized attachments before upload', async () => {
  const { saveWebProject } = await import('./webBridge');
  const file = (size: number) => ({ size, name: 'a' }) as File;
  const save = (files: File[]) => saveWebProject({ projectId: 'p', name: 'n', files, temporaryTransfer: true });
  await expect(save(Array(5).fill(file(1)))).rejects.toThrow('WEB_PROJECT_FILE_COUNT');
  await expect(save([file(6 * 1024 * 1024)])).rejects.toThrow('WEB_PROJECT_FILE_SIZE');
  expect(fetchMock).not.toHaveBeenCalled();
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
  expect(fetchMock.mock.lastCall![0]).toBe('/api/v2/catalog/proxy-tariffs/effective?countryCode=CN&scopeType=GLOBAL&priceAreaObjectId=a&projection=business-1&billingPeriod=2026-01&taxIncluded=true');
  fetchMock.mockResolvedValueOnce(reply({ items: [] }));
  await webInvoke('query_catalog', { scope, query: { ...query, collection: true, dimensions: {} } });
  expect(fetchMock.mock.lastCall![0]).toContain('/proxy-tariffs/current?');
  expect(fetchMock.mock.lastCall![0]).toContain('businessMonth=2026-01');
});
