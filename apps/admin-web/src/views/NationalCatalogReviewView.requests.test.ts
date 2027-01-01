import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import View from './NationalCatalogReviewView.vue';

// SYNTHETIC transport fixture. Real Vue, API encoding/decoding, annual GEO
// stitching and DOM rendering run together; no database or official prices.
const wrappers: ReturnType<typeof mount>[] = [];
type Call = { path: string; query: URLSearchParams; body: any; signal: AbortSignal | null | undefined };
let calls: Call[];
let pause: ((call: Call) => Promise<void> | undefined) | undefined;
let revision: number;
let override: ((call: Call) => Response | undefined) | undefined;
let ambiguous: boolean;
let stoppedMonth: string | undefined;
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
function areaFor(month: string) { return month < '2026-08' ? 'old-area' : 'new-area'; }
function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; }
function geo(country: string) {
  return { countryCode: country, status: 'RESOLVED', countries: ['CN', 'VN'].map(c => ({ countryCode: c, displayName: c, regionObjectId: c, regionReleaseId: c + '-r' })),
    regions: [{ regionCode: country + '-P', displayName: 'SYNTHETIC省', level: 'PROVINCE', regionObjectId: country + '-p', regionReleaseId: country + '-pr', parentRegionObjectId: country },
      { regionCode: country + '-C', displayName: 'SYNTHETIC市', level: 'CITY', regionObjectId: country + '-c', regionReleaseId: country + '-cr', parentRegionObjectId: country + '-p' }],
    priceAreas: (country === 'CN' ? ['old-area', 'new-area'] : ['vn-area']).map(id => ({ priceAreaObjectId: id, priceAreaReleaseId: id + '-r', priceAreaCode: id, displayName: id })) };
}
beforeEach(() => { vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
  calls = []; pause = undefined; override = undefined; revision = 1; ambiguous = false; stoppedMonth = undefined;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://synthetic');
    const call = { path: url.pathname, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : {}, signal: init?.signal };
    calls.push(call);
    await pause?.(call); // Deliberately permits late responses despite cancellation.
    const overridden = override?.(call); if (overridden) return overridden;
    if (call.path.includes('/catalog-import/')) return Response.json({ code: 'CATALOG_LEGACY_SCOPE_NOT_READY', message: 'SYNTHETIC closed legacy' }, { status: 503 });
    if (call.path.endsWith('/geo-grid/options')) return Response.json(geo(call.query.get('countryCode')!));
    if (call.path.endsWith('/geo-grid/resolve')) {
      const resolve = (month: string) => {
        if (month === stoppedMonth) return { businessMonth: month, status: 'STOPPED', priceAreaObjectId: null };
        if (ambiguous) return { businessMonth: month, status: call.body.priceAreaObjectId ? 'RESOLVED' : 'AMBIGUOUS_MATCH', priceAreaObjectId: call.body.priceAreaObjectId ?? null };
        const id = call.body.countryCode === 'VN' ? 'vn-area' : areaFor(month);
        return { businessMonth: month, status: call.body.priceAreaObjectId && call.body.priceAreaObjectId !== id ? 'MISSING' : 'RESOLVED', priceAreaObjectId: call.body.priceAreaObjectId && call.body.priceAreaObjectId !== id ? null : id };
      };
      return Response.json(call.body.businessMonths ? { contractVersion: '2.0.0', countryCode: call.body.countryCode, months: call.body.businessMonths.map(resolve) } : resolve(call.body.businessMonth));
    }
    const area = call.query.get('priceAreaObjectId')!;
    const year = Number(call.query.get('year'));
    if (call.path.endsWith('/published-year')) return Response.json({ priceAreaObjectId: area, year, items: months.filter(m => Number(m.slice(-2)) < 10).map(m => ({ release: { releaseId: `${area}-${m}-${revision}`, status: 'PUBLISHED' }, data: {
      priceAreaObjectId: area, billingPeriod: `${year}${m.slice(4)}`, city: null, userCategory: '工商业用电', userType: '一般工商业', voltageLevel: '不足1kV', billingMode: 'ENERGY_ONLY', rates: [{ tierCode: 'FLAT', energyPrice: area === 'old-area' ? '0' : String(revision) }], components: [], currency: 'CNY', energyUnit: 'CNY/kWh' } })) });
    if (call.path.endsWith('/effective-year')) return Response.json({ priceAreaObjectId: area, year, months: months.map((m, i) => ({ simulationMonth: `${year}${m.slice(4)}`, status: i < 9 ? 'RESOLVED' : 'MISSING', releaseId: i < 9 ? `${area}-${revision}` : null, sourceVersion: `${area}-${revision}`, periods: i < 9 ? [{ month: i + 1, dayTypeCode: 'ALL_DAYS', startMinute: 0, endMinute: 1440, tierCode: area === 'old-area' ? 'VALLEY' : 'PEAK', order: i + 1 }] : [] })) });
    throw new Error(`Unexpected test request ${call.path}`);
  }));
});
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); vi.unstubAllGlobals(); });
async function settle() { for (let i = 0; i < 8; i++) await flushPromises(); }
async function open(type: 'tou-plans' | 'proxy-tariffs') { const w = mount(View, { props: { initialCatalogType: type } }); wrappers.push(w); await settle(); return w; }
async function month(w: ReturnType<typeof mount>, value: string) { w.findComponent({ name: 'TariffClassificationFilter' }).vm.$emit('change', 'month', value); await settle(); }
function counts(rows = calls) { return { options: rows.filter(c => c.path.endsWith('/options')).length, single: rows.filter(c => c.body.businessMonth).length, batch: rows.filter(c => c.body.businessMonths).length, year: rows.filter(c => c.path.endsWith('-year')).length }; }

it.each(['tou-plans', 'proxy-tariffs'] as const)('%s reuses identity navigation and exact annual facts on month/all-year changes', async type => {
  const w = await open(type); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  const start = calls.length;
  await month(w, '08');
  console.info('SYNTHETIC_UI_REQUESTS month', type, counts(calls.slice(start)));
  expect(counts(calls.slice(start))).toEqual({ options: 0, single: 1, batch: 0, year: 0 });
  expect(w.get('[data-actual-price-area="new-area"]').attributes('aria-pressed')).toBe('true');
  const loaded = calls.length; await month(w, '');
  expect(counts(calls.slice(loaded))).toEqual({ options: 0, single: 0, batch: 0, year: 0 });
  if (type === 'proxy-tariffs') {
    expect(w.get('.content-head-actions').text()).toContain('9 条正式电价明细');
    const rows = w.findComponent({ name: 'TariffMonthlyMatrix' }).props('rows');
    expect(rows.find((r: any) => r.billingPeriod === '2026-07').pricesCnyPerKwh.flat).toBe('0');
    expect(rows.find((r: any) => r.billingPeriod === '2026-08').pricesCnyPerKwh.flat).toBe('1');
  } else {
    const periods = w.findComponent({ name: 'TouReviewMatrix' }).props('periods');
    expect(periods.find((p: any) => p.month === 7).tierCode).toBe('VALLEY');
    expect(periods.find((p: any) => p.month === 8).tierCode).toBe('PEAK');
  }
  const beforeRefresh = calls.length; revision = 2;
  w.findComponent({ name: 'CatalogRangeMaintenancePanel' }).vm.$emit('changed'); await settle();
  expect(counts(calls.slice(beforeRefresh)).batch).toBe(1);
  expect(counts(calls.slice(beforeRefresh)).year).toBe(2);
});

it('shows loading instead of zero and counts only the displayed proxy range including an empty month', async () => {
  const w = await open('proxy-tariffs'); await month(w, '07');
  const pending = deferred(); pause = c => c.path.endsWith('/published-year') ? pending.promise : undefined;
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  expect(w.get('.content-head-actions').text()).toContain('正在读取');
  expect(w.get('.content-head-actions').text()).not.toContain('0 条');
  pending.resolve(); await settle();
  expect(w.get('.content-head-actions').text()).toContain('1 条正式电价明细');
  await month(w, '10');
  expect(w.get('.content-head-actions').text()).toContain('0 条正式电价明细');
  expect(w.get('[data-official-tariff-year]').text()).toContain('当前区域、月份和分类下没有正式电价记录');
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
});

it('ignores a late monthly area response and keeps CN annual results out of VN', async () => {
  const w = await open('proxy-tariffs'); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  const pending = deferred(); pause = c => c.body.businessMonth === '2026-08' ? pending.promise : undefined;
  await month(w, '08'); await month(w, '09'); pending.resolve(); await settle();
  expect(w.get('[data-actual-price-area="new-area"]').attributes('aria-pressed')).toBe('true');
  await w.get('[data-country-select]').setValue('VN'); await settle();
  expect(w.find('[data-actual-price-area="new-area"]').exists()).toBe(false);
  expect(w.find('[data-official-tariff-year]').exists()).toBe(false);
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
});

it('does not report the annual proxy total for an empty displayed month', async () => {
  const w = await open('proxy-tariffs'); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  await month(w, '10');
  expect(w.get('.content-head-actions').text()).toContain('0 条正式电价明细');
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
});

it.each(['tou-plans', 'proxy-tariffs'] as const)('%s hides retained annual data when monthly authorization fails', async type => {
  const w = await open(type); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  override = c => c.body.businessMonth === '2026-08' ? Response.json({ message: 'SYNTHETIC scope revoked' }, { status: 403 }) : undefined;
  await month(w, '08');
  expect(w.text()).toContain('SYNTHETIC scope revoked');
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
  expect(w.find('.effective-month-versions').exists()).toBe(false);
  expect(w.find('[data-official-tou-timeline] .tou-matrix').exists()).toBe(false);
  expect(w.get('.content-head-actions').text()).not.toMatch(/[1-9]\d* 条正式电价明细/);
});

it('keeps ambiguous explicit area choices distinct and does not fall back after a monthly stop', async () => {
  ambiguous = true;
  const w = await open('proxy-tariffs'); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
  await w.get('[data-actual-price-area="old-area"]').trigger('click'); await settle();
  expect(w.findComponent({ name: 'TariffMonthlyMatrix' }).props('rows')[0].pricesCnyPerKwh.flat).toBe('0');
  await w.get('[data-actual-price-area="new-area"]').trigger('click'); await settle();
  expect(w.findComponent({ name: 'TariffMonthlyMatrix' }).props('rows')[0].pricesCnyPerKwh.flat).toBe('1');
  stoppedMonth = '2026-08'; await month(w, '08');
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
  expect(w.get('.content-head-actions').text()).toContain('0 条正式电价明细');
  expect(calls.filter(c => c.body.businessMonth === '2026-08').at(-1)!.body.priceAreaObjectId).toBe(null);
});

it('resets an explicit area on month change and offers the newly applicable area as before', async () => {
  ambiguous = true;
  const w = await open('proxy-tariffs'); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  await w.get('[data-actual-price-area="old-area"]').trigger('click'); await settle();
  ambiguous = false; await month(w, '08');
  expect(w.get('[data-actual-price-area="new-area"]').attributes('aria-pressed')).toBe('true');
  expect(w.findComponent({ name: 'TariffMonthlyMatrix' }).props('rows')[0].pricesCnyPerKwh.flat).toBe('1');
});

it.each(['tou-plans', 'proxy-tariffs'] as const)('%s removes the old month when a new ambiguity is observed', async type => {
  const w = await open(type); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  ambiguous = true; await month(w, '08');
  expect(w.findAll('[data-actual-price-area]')).toHaveLength(2);
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
  expect(w.find('.effective-month-versions').exists()).toBe(false);
});

it.each(['tou-plans', 'proxy-tariffs'] as const)('%s retries a late mismatched annual snapshot once without exposing its wrong area', async type => {
  const w = await open(type); await month(w, '08');
  const pending = deferred(); let batches = 0;
  pause = c => c.body.businessMonths && ++batches === 1 ? pending.promise : undefined;
  override = c => c.body.businessMonths ? Response.json({ contractVersion: '2.0.0', countryCode: 'CN', months: months.map(businessMonth => ({ businessMonth, status: 'RESOLVED', priceAreaObjectId: 'old-area' })) }) : undefined;
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  // The single-month resolution already chose new-area while annual is late.
  expect(w.get('[data-actual-price-area="new-area"]').attributes('aria-pressed')).toBe('true');
  pending.resolve(); await settle();
  expect(calls.filter(c => c.body.businessMonths)).toHaveLength(2);
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
  expect(w.find('.effective-month-versions').exists()).toBe(false);
  expect(w.text()).toContain('价区归属');
});

it('does not let a late year response overwrite the newly selected year', async () => {
  const w = await open('proxy-tariffs'); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  const pending = deferred(); pause = c => c.path.endsWith('/published-year') && c.query.get('year') === '2025' ? pending.promise : undefined;
  const filter = w.findComponent({ name: 'TariffClassificationFilter' });
  filter.vm.$emit('change', 'year', '2025'); await settle();
  filter.vm.$emit('change', 'year', '2024'); await settle();
  pending.resolve(); await settle();
  expect(w.findComponent({ name: 'TariffMonthlyMatrix' }).props('rows').map((r: any) => r.billingPeriod)).toEqual(['2024-07']);
});

it('does not reuse annual prices across a remounted scope denied by the catalog API', async () => {
  const w = await open('proxy-tariffs'); await month(w, '07');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  expect(w.find('[data-tariff-monthly-matrix]').exists()).toBe(true);
  wrappers.shift()!.unmount();
  override = c => c.path.endsWith('/published-year') ? Response.json({ message: 'SYNTHETIC catalog scope denied' }, { status: 403 }) : undefined;
  const next = await open('proxy-tariffs'); await month(next, '07');
  await next.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  expect(next.text()).toContain('SYNTHETIC catalog scope denied');
  expect(next.find('[data-tariff-monthly-matrix]').exists()).toBe(false);
  expect(next.get('.content-head-actions').text()).toContain('读取失败');
});
it('opens the proxy prices on the latest year with prices until a year is picked', async () => {
  vi.setSystemTime(new Date('2027-01-01T04:00:00Z'));
  let latest = '2026-12';
  override = call => call.path.endsWith('/admin/overview') ? Response.json({ drafts: [], recent: [], latestMonths: [{ page: 'proxy-tariffs', month: latest }] }) : undefined;
  const year = (w: ReturnType<typeof mount>) => (w.findComponent({ name: 'TariffClassificationFilter' }).props('values') as { year: string }).year;
  const w = await open('proxy-tariffs');
  expect(year(w)).toBe('2026');
  await w.get('[data-region-cascade] select').setValue('CN-P'); await settle();
  expect(calls.filter(call => call.path.endsWith('/published-year')).every(call => call.query.get('year') === '2026')).toBe(true);
  w.findComponent({ name: 'TariffClassificationFilter' }).vm.$emit('change', 'year', '2027'); await settle();
  expect(year(w)).toBe('2027');
  latest = '2027-01';
  expect(year(await open('proxy-tariffs'))).toBe('2027');
  expect(year(await open('tou-plans'))).toBe('2027');
});
