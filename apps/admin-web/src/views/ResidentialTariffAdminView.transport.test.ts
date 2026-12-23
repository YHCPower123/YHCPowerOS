import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import component from './ResidentialTariffAdminView.vue';
import { configureAcceptance } from '../lib/acceptanceSession';
import samples from '../../../../tests/fixtures/residential/review-samples.json';

// Real component + API adapter; only HTTP is synthetic. No backend/UI acceptance claim.
function record(country = 'CN', area = 'CN-area', scheme = 'STANDARD') {
  const data = structuredClone(samples.records[country === 'CN' ? 0 : 1]!);
  return { release: { releaseId: `${area}-${scheme}`, objectId: area, schemaVersion: '2.0.0',
    categoryCode: 'RETAIL_TOU_TARIFF', scopeType: 'GLOBAL', status: 'PUBLISHED', sourceRefs: [] },
  data: { ...data, countryCode: country, priceAreaObjectId: area, schemeCode: scheme,
    displayName: `SYNTHETIC ${country} ${area} ${scheme}`, effectiveFromMonth: '2023-01', effectiveToMonthExclusive: null as string|null } };
}
function context(countryCode = 'CN', year = '2026', month = '') {
  return { countryCode, year, month, location: { provinceObjectId: `${countryCode}-province`, cityObjectId: null, countyObjectId: null },
    priceAreaObjectId: null as string | null,
    priceAreas: [{objectId:`${countryCode}-area`,releaseId:`${countryCode}-area-r`,label:'SYNTHETIC area'}] };
}
function transport(records = [record()], beforePrice?: (query: URLSearchParams) => Promise<void>) {
  const geo: string[] = [];
  const priceRequests:URLSearchParams[]=[];
  const prices: {query:URLSearchParams;signal:AbortSignal|null|undefined}[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), 'http://synthetic.test');
    let body: unknown;
    if (url.pathname.startsWith('/api/v2/catalog/geo-grid/')) {
      geo.push(url.pathname);throw new Error('Resident context must use the supplied identity selection');
    } else if (url.pathname === '/api/v2/catalog/retail-tou-tariffs/residential/effective') {
      priceRequests.push(url.searchParams);
      const months=url.searchParams.getAll('businessMonths');
      const selected=async(month:string)=>{
        const query=new URLSearchParams(url.searchParams);query.set('businessMonth',month);
        prices.push({query,signal:init?.signal});await beforePrice?.(query);
        const found = records.find(r => r.data.countryCode === query.get('countryCode')
          && r.data.priceAreaObjectId === query.get('priceAreaObjectId') && r.data.schemeCode === query.get('schemeCode')
          && r.data.effectiveFromMonth<=month && (!r.data.effectiveToMonthExclusive||month<r.data.effectiveToMonthExclusive));
        return {status:found?'RESOLVED':'MISSING',record:found??null};
      };
      body=months.length?{months:await Promise.all(months.map(async businessMonth=>({businessMonth,...await selected(businessMonth)})))}:await selected(url.searchParams.get('businessMonth')!);
    } else if (url.pathname === '/api/v1/admin/catalog/retail-tou-tariffs') body = { items: records.map(r=>{
      const projected=structuredClone(r);delete (projected.data as {sourceNotes?:string}).sourceNotes;return projected;
    }) };
    else {
      body = records.find(r => url.pathname === `/api/v1/admin/catalog/retail-tou-tariffs/${r.release.releaseId}`);
      if (!body) throw new Error(`Unexpected request ${url.pathname}`);
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetcher);
  return { geo, prices, priceRequests,fetcher };
}
beforeEach(() => configureAcceptance(null));
afterEach(() => vi.unstubAllGlobals());

describe('residential annual transport', () => {
  it('uses the selected identity for all twelve policy months and retains distinct policy versions', async () => {
    const first=record(),second=record();
    first.data.effectiveToMonthExclusive='2026-08';
    second.release.releaseId='CN-policy-next';second.data.effectiveFromMonth='2026-08';
    const t = transport([first,second]);
    const w = mount(component, { props: { context: context() } });
    await flushPromises();
    expect(t.geo).toHaveLength(0);
    expect(t.priceRequests).toHaveLength(1);
    expect(t.priceRequests[0]!.getAll('businessMonths')).toHaveLength(12);
    expect(t.prices.map(({query:p}) => [p.get('businessMonth'), p.get('priceAreaObjectId')])).toEqual(
      Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}`, 'CN-area']));
    expect(w.text()).toContain('这一年有多份电价');
    w.unmount();
  });

  it('requests only the explicit policy month and uses the direct area without GEO calls', async () => {
    const t = transport();
    const w = mount(component, { props: { context: context('CN', '2026', '07') } });
    await flushPromises();
    expect(t.prices).toHaveLength(1);
    expect(t.prices[0]!.query.get('businessMonth')).toBe('2026-07');
    expect(t.fetcher).toHaveBeenCalledTimes(2);
    const listUrl=new URL(String(t.fetcher.mock.calls[0]![0]),'http://test');
    expect(Object.fromEntries(listUrl.searchParams)).toEqual({countryCode:'CN',priceAreaObjectId:'CN-area',schemaVersion:'2.0.0',fromMonth:'2026-07',toMonthExclusive:'2026-08'});
    expect(t.fetcher.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
    w.unmount();
    const direct = mount(component, { props: { context: { ...context(), location: null, priceAreaObjectId: 'CN-area' } } });
    await flushPromises();
    expect(t.geo).toHaveLength(0);
    expect(t.prices).toHaveLength(13);
    direct.unmount();
  });

  it('loads complete source notes only when the user opens trace details',async()=>{
    const source=record();source.data.sourceNotes='SYNTHETIC backend trace only';
    const t=transport([source]);const w=mount(component,{props:{context:context('CN','2026','07')}});
    await flushPromises();expect(t.fetcher).toHaveBeenCalledTimes(2);
    expect(w.text()).not.toContain('SYNTHETIC backend trace only');
    await w.get('[data-source-detail]').trigger('click');await flushPromises();
    expect(t.fetcher).toHaveBeenCalledTimes(3);
    expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('SYNTHETIC backend trace only');w.unmount();
  });

  it('retains missing policy months without falling back to another source', async () => {
    const first=record(),second=record();
    first.data.effectiveToMonthExclusive='2026-02';
    second.release.releaseId='CN-policy-next';second.data.effectiveFromMonth='2026-05';
    const t = transport([first,second]);
    const w = mount(component, { props: { context: context() } });
    await flushPromises();
    expect(t.geo).toHaveLength(0);
    expect(t.prices).toHaveLength(12);
    expect(w.text()).toContain('以下月份暂无居民电价：2026-02、2026-03、2026-04');
    w.unmount();
  });

  it.each(['missing','ambiguous'])('does not query prices for %s identity selections',async kind=>{
    const t=transport();const selected=context();
    selected.priceAreas=kind==='missing'?[]:[...selected.priceAreas,{objectId:'CN-second',releaseId:'second-r',label:'SYNTHETIC second'}];
    const w=mount(component,{props:{context:selected}});await flushPromises();
    expect(t.prices).toHaveLength(0);expect(t.geo).toHaveLength(0);
    expect(w.text()).toContain(kind==='ambiguous'?'这个省分几个电价区域':'还没有居民电价');w.unmount();
  });

  it.each(['country', 'year', 'unmount'])('ignores aborted late resident prices after %s changes', async change => {
    let release!: () => void;
    const pending = new Promise<void>(done => { release = done; });
    const t = transport([record(), record('VN', 'VN-area')], query =>
      query.get('countryCode') === 'CN' && query.get('businessMonth')!.startsWith('2026') ? pending : Promise.resolve());
    const w = mount(component, { props: { context: context() } });
    await flushPromises();
    expect(t.prices).toHaveLength(12);
    if (change === 'unmount') w.unmount();
    else await w.setProps({ context: change === 'country' ? context('VN') : context('CN', '2027') });
    await flushPromises();
    expect(t.prices.slice(0,12).every(p=>p.signal?.aborted)).toBe(true);
    release();
    await flushPromises();
    expect(t.prices).toHaveLength(change === 'unmount' ? 12 : 24);
    for (const {query:p} of t.prices.slice(12)) {
      expect(p.get('countryCode')).toBe(change === 'country' ? 'VN' : 'CN');
      expect(p.get('businessMonth')!.startsWith(change === 'year' ? '2027' : '2026')).toBe(true);
    }
    expect(t.geo).toHaveLength(0);
    if (change !== 'unmount') {
      expect((w.get('[data-currency]').element as HTMLInputElement).value).toBe(change === 'country' ? 'VND' : 'CNY');
      expect(w.findAll('[data-tier-row]')).toHaveLength(change === 'country' ? 6 : 3);
      w.unmount();
    }
  });

  it('keeps the selected identity when changing residential schemes', async () => {
    const t = transport([record('CN', 'CN-area', 'A'), record('CN', 'CN-area', 'B')]);
    const w = mount(component, { props: { context: context() } });
    await flushPromises();
    expect(t.prices).toHaveLength(0);
    await w.get('[data-residential-scheme]').setValue('A');
    await flushPromises();
    await w.get('[data-residential-scheme]').setValue('B');
    await flushPromises();
    expect(t.geo).toHaveLength(0);
    expect(t.prices).toHaveLength(24);
    expect(t.prices.map(({query:p}) => p.get('schemeCode'))).toEqual([...Array(12).fill('A'), ...Array(12).fill('B')]);
    w.unmount();
  });
});
