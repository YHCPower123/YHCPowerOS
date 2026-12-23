import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import View from './views/NationalCatalogReviewView.vue';
import GeoGridView from './views/GeoGridAdminView.vue';
import { acceptSession, configureAcceptance } from './lib/acceptanceSession';

afterEach(() => { configureAcceptance(null); vi.unstubAllGlobals(); });

it('loads the existing formal GEO maintenance view with its authenticated actor and closed legacy imports', async () => {
  const userId = 'ec6fca6f-708b-4192-a2d4-a530cb06fca5';
  configureAcceptance({ mode: 'LOOPBACK_ACCEPTANCE', environment: 'local', origin: 'http://127.0.0.1:18205',
    clientId: 'admin-local-acceptance', credentialId: 'accept-20261003-local-admin' });
  acceptSession({ mode: 'LOOPBACK_ACCEPTANCE', environment: 'local', clientId: 'admin-local-acceptance', userId,
    displayName: 'SYNTHETIC', csrfToken: 'a'.repeat(64), expiresAt: '2032-06-04T20:00:00Z', credentialExpiresAt: '2032-06-11T12:00:00Z' });
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(new Headers(init?.headers).get('X-YHCPower-Actor-Id')).toBe(userId);
    if (String(input).includes('catalog-import')) return Response.json({ detail: 'CATALOG_LEGACY_SCOPE_NOT_READY' }, { status: 503 });
    return Response.json({ items: [{ release: { releaseId: 'synthetic-release', categoryCode: 'ADMIN_REGION', status: 'PUBLISHED', version: 1 },
      data: { regionCode: 'CN', displayName: 'SYNTHETIC中国', level: 'COUNTRY' } }] });
  });
  vi.stubGlobal('fetch', transport);
  const wrapper = mount(GeoGridView);
  try {
    expect((wrapper.get('.toolbar input').element as HTMLInputElement).value).toBe(userId);
    const load = wrapper.findAll('button').find(button => button.text() === '读取版本')!;
    expect(load.attributes('disabled')).toBeUndefined();
    await load.trigger('click'); await flushPromises();
    expect(wrapper.text()).toContain('synthetic-release');
    expect(transport).toHaveBeenCalledTimes(1);
  } finally { wrapper.unmount(); }
});

it('uses the real component and API transport for CN formal province/city then VN residential selection', async () => {
  const profile = { mode: 'LOOPBACK_ACCEPTANCE' as const, environment: 'local' as const,
    origin: 'http://127.0.0.1:18205', clientId: 'admin-local-acceptance', credentialId: 'accept-20261003-local-admin' };
  const userId = 'ec6fca6f-708b-4192-a2d4-a530cb06fca5';
  configureAcceptance(profile);
  acceptSession({ mode: profile.mode, environment: profile.environment, clientId: profile.clientId, userId,
    displayName: 'SYNTHETIC', csrfToken: 'a'.repeat(64), expiresAt: '2032-06-04T20:00:00Z', credentialExpiresAt: '2032-06-11T12:00:00Z' });
  const calls: string[] = [];
  const missingAuth: string[] = [];
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), profile.origin);
    const headers = new Headers(init?.headers);
    calls.push(url.pathname);
    if (headers.get('X-YHCPower-Client-Id') !== profile.clientId || headers.get('X-YHCPower-Actor-Id') !== userId) {
      missingAuth.push(url.pathname); return Response.json({ detail: 'SESSION_REQUIRED' }, { status: 401 });
    }
    if (init?.method === 'POST') expect(headers.get('X-CSRF-Token')).toBe('a'.repeat(64));
    if (url.pathname.includes('/catalog-import/')) return Response.json({ detail: 'CATALOG_LEGACY_SCOPE_NOT_READY' }, { status: 503 });
    if (url.pathname.endsWith('/geo-grid/options')) {
      const country = url.searchParams.get('countryCode')!;
      return Response.json({ countryCode: country, status: 'RESOLVED', countries: ['CN', 'VN'].map(code => ({
        countryCode: code, displayName: code, regionObjectId: code, regionReleaseId: code + '-r' })),
        regions: [{ regionCode: country + '-P', displayName: 'SYNTHETIC省', level: 'PROVINCE', regionObjectId: country + '-p', regionReleaseId: country + '-pr', parentRegionObjectId: country },
          { regionCode: country + '-C', displayName: 'SYNTHETIC市', level: 'CITY', regionObjectId: country + '-c', regionReleaseId: country + '-cr', parentRegionObjectId: country + '-p' }],
        priceAreas: [{ priceAreaCode: country, displayName: 'SYNTHETIC价区', priceAreaObjectId: country + '-area', priceAreaReleaseId: country + '-ar' }],
        residentialAreaBindings:[{regionObjectId:country+'-p',priceAreaObjectId:country+'-area',coverageType:'PROVINCE_DEFAULT'}] });
    }
    if (url.pathname.endsWith('/geo-grid/resolve')) {
      const request = JSON.parse(String(init?.body));
      const result = { status: 'RESOLVED', priceAreaObjectId: `${request.countryCode}-area` };
      return Response.json(request.businessMonths ? { contractVersion: '2.0.0', countryCode: request.countryCode,
        months: request.businessMonths.map((businessMonth: string) => ({ businessMonth, ...result })) } : result);
    }
    if (url.pathname.endsWith('/effective-year')) return Response.json({ priceAreaObjectId: 'CN-area', year: 2026,
      months: Array.from({ length: 12 }, (_, i) => ({ simulationMonth: `2026-${String(i + 1).padStart(2, '0')}`, status: 'MISSING', releaseId: null, periods: [] })) });
    if (url.pathname.includes('/admin/catalog/')) return Response.json({ items: [] });
    throw new Error('Unexpected synthetic test route: ' + url.pathname);
  });
  vi.stubGlobal('fetch', transport);
  const wrapper = mount(View, { props: { initialCatalogType: 'tou-plans' } });
  try {
    await flushPromises();
    expect(missingAuth).toEqual([]);
    expect(wrapper.text()).toContain('来源导入暂不可用');
    await wrapper.get('[data-region-cascade] select').setValue('CN-P'); await flushPromises();
    expect(wrapper.get('[data-region-cascade]').text()).toContain('SYNTHETIC市');
    await wrapper.findAll('[data-region-cascade] select')[1]!.setValue('CN-C'); await flushPromises();
    expect(calls).not.toContain('/api/v1/admin/catalog-import/regions');
    // Navigate through the original table, preserving the same authenticated transport.
    const category = wrapper.findAll('.filter-row').find(row => row.find('strong').text() === '用电分类')!;
    await category.findAll('button').find(button => button.text() === '居民用电')!.trigger('click'); await flushPromises();
    await wrapper.get('[data-country-select]').setValue('VN'); await flushPromises();
    await wrapper.get('[data-region-cascade] select').setValue('VN-P'); await flushPromises();
    expect(wrapper.get('[data-residential-view]').text()).toContain('暂无居民电价');
    expect(missingAuth).toEqual([]);
    expect(calls).toContain('/api/v1/admin/catalog/retail-tou-tariffs');
  } finally { wrapper.unmount(); }
});
