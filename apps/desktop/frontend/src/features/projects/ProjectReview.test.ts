import { flushPromises, mount } from '@vue/test-utils';
import { computed } from 'vue';
import { expect, it, vi } from 'vitest';
import type { BuildPort } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';
import { forecastFrom, forecastReaderKey, handForecast, reviewFault, reviewPage, share, type Forecast, type ForecastBody, type ProjectReview as Review, type ReviewMonth, type ReviewYear } from '../../application/postReview';
import { builtProjectsKey } from '../tools/builtProjects';
import ProjectReview from './ProjectReview.vue';

const project = { id: 'p', code: 'YP00000001', name: '一号厂房屋顶' } as ProjectRecord;
// All numbers are invented.
const of = (numerator: number, denominator = 1) => ({ numerator: String(numerator), denominator: String(denominator) });
const flow = (source: string, sink: string, value: number) => ({ source, sink, energyKwhExact: of(value), purchaseValueCnyExact: null });
/** A saved result that begins in October: 1000 kWh a month, 100 of them curtailed, 300 sold; 1/3 less in year 2. */
function opened(more: { wind?: boolean; finance?: boolean; revision?: number } = {}) {
  const year = (number: number, part: number) => ({ year: number, months: Array.from({ length: 12 }, (_, at) => ({ month: `${at < 3 ? 2026 : 2027}-${String((at + 9) % 12 + 1).padStart(2, '0')}`,
    generationKwh: { PV: of(1000 * part, 3), WIND: of(more.wind ? 200 : 0), DIESEL: of(50) },
    flows: [flow('PV', 'BASE_LOAD', 500), flow('PV', 'STORAGE', 100), flow('PV', 'GRID', 300), flow('PV', 'CURTAILMENT', 100), flow('STORAGE', 'BASE_LOAD', 90), flow('GRID', 'BASE_LOAD', 999)] })) });
  const line = (code: string, kind: string, amountCny: string | null) => ({ code, kind, amountCny, quantity: null, quantityUnit: '', internalTransactionId: null });
  const lines = [line('marketExport', 'INCOME', '1200.01'), line('selfConsumptionContract', 'INCOME', '3000'), line('avoidedCost', 'INCOME', '55'), line('internalSupply_STORAGE', 'INCOME', '777'), line('operation', 'EXPENSE', '9'), line('carbon', 'POTENTIAL', '8')];
  const metadata = { pvGenerationReference: { status: 'PUBLISHED', hours: '1100', resourceHours: '1222.222222', correctionRatio: '0.9' } };
  return { draft: { revision: more.revision ?? 4 }, archive: { draftRevision: 4, createdAt: '2026-12-01T02:03:04Z', content: { projectName: ' 示例测算 ' }, calculation: { selection: { actual: { physicalRequestId: 'a', financeRequestId: 'b' }, baselines: {} }, records: {
    a: { boundRequest: { payload: { models: [{ modelCode: 'PV', input: { radiation: { metadataCanonicalJson: JSON.stringify(metadata) } } }, { modelCode: 'WIND', input: { equipment: { regionalCoefficient: '0.16' } } }] } },
      result: { methodVersion: 'M', contractVersion: '1.5.0', models: [{ modelCode: 'PV', physical: { capacityKw: '12.5' } }, ...(more.wind ? [{ modelCode: 'WIND', physical: { capacityKw: '5' } }] : []), { modelCode: 'STORAGE', physical: { capacityKw: '100' } }], projection: { years: [year(1, 3), year(2, 2)] } } },
    b: { result: { operatingAccounts: more.finance === false ? undefined : [{ scopeCode: 'PV', years: [{ year: 1, lines }, { year: 2, lines: [line('marketExport', 'INCOME', null)] }] }, { scopeCode: 'STORAGE', years: [] }] } } } } } } as unknown as Parameters<typeof forecastFrom>[0];
}

it('takes the forecast out of a saved result without calculating again', () => {
  const { body, changed } = forecastFrom(opened(), 'c');
  expect(changed).toBe(false);
  expect(body.months.map(row => row.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(body.months[0]).toEqual({ month: 1, pvWh: 900_000, windWh: 0, selfWh: 600_000 });
  expect([body.yearWh, body.watts]).toEqual([10_800_000, 12_500]);
  // Only money from outside; a year with an unknown amount has none.
  expect(body.years).toEqual([{ ppm: 1_000_000, revenueFen: 420_001, savedFen: 5_500 }, { ppm: 629_630, revenueFen: null, savedFen: 0 }]);
  expect(body.factors).toEqual({ pvReferenceHours: '1100', pvResourceHours: '1222.222222', pvCorrection: '0.9', windCoefficient: '0.16' });
  expect(body.calculation).toEqual({ projectId: 'c', name: '示例测算', savedAt: '2026-12-01T02:03:04Z', method: 'M', contract: '1.5.0' });
  expect(forecastFrom(opened({ revision: 5 }), 'c').changed).toBe(true);
  const both = forecastFrom(opened({ wind: true }), 'c').body;
  expect([both.months[0]!.windWh, both.watts, both.years[0]!.revenueFen]).toEqual([200_000, 17_500, null]);   // No account for the wind part.
  expect(forecastFrom(opened({ finance: false }), 'c').body.years[0]!.revenueFen).toBeNull();
  expect(() => forecastFrom({ ...opened(), archive: null }, 'c')).toThrow('POST_REVIEW_NO_RESULT');
});
it('checks a typed yearly figure', () => {
  const form = { yearKwh: '1200000', self: '70', revenue: '1000', decline: '0.5' }, body = handForecast(form, 1000) as ForecastBody;
  expect([body.yearWh, body.selfPpm, body.years.length, body.years[1]]).toEqual([1_200_000_000, 700_000, 25, { ppm: 995_000, revenueFen: 99_500, savedFen: null }]);
  expect((handForecast({ yearKwh: '5', self: '', revenue: '', decline: '' }, null) as ForecastBody).years).toEqual([{ ppm: 1_000_000, revenueFen: null, savedFen: null }]);
  for (const wrong of [{ yearKwh: '' }, { yearKwh: '0' }, { self: '101' }, { revenue: 'x' }, { decline: '6' }]) expect(typeof handForecast({ ...form, ...wrong }, null)).toBe('string');
  expect([share(949_000), share(null), reviewFault(Error('BUILD_REVIEW_START'))]).toEqual(['94.9%', '—', '投运日期不能晚于今天。']);
});

const forecast: Forecast = { ...forecastFrom(opened(), 'c').body, id: 'f1', version: 1, createdAt: '2026-12-02T00:00:00Z' };
const month = (name: string, more: Partial<ReviewMonth> = {}): ReviewMonth => ({ month: `${name}-01`, year: 1, from: 'HAND', wh: 850_000, selfWh: null, missingMinutes: 0, lack: null, included: false, counts: true, typed: null, fen: null, fenFrom: null, forecastWh: 900_000, forecastSelfWh: 600_000, hours: 68_000, ratio: 944_444, verdict: 'LOW', ...more });
const year = (more: Partial<ReviewYear> = {}): ReviewYear => ({ year: 1, from: '2026-10-01', to: '2026-12-01', counted: 1, full: false, wh: 850_000, forecastWh: 900_000, ratio: 944_444, verdict: null, hours: 68_000, forecastHours: 72_000, self: null, selfMonths: 0, forecastSelf: 666_667, fen: null, paidMonths: 0, forecastFen: null, moneyRatio: null, moneyVerdict: null, causes: [], note: '', ...more });
const review = (more: Partial<Review> = {}): Review => ({ canChange: true, retired: false, running: true, today: '2027-01-01', startDay: '2026-10-01', proposedStart: null, projectWatts: 12_500, bands: { nearBps: 500, farBps: 1500 }, forecasts: [forecast], forecastId: 'f1',
  months: [month('2026-10'), month('2026-11', { from: 'LEDGER', lack: 'HOURS', missingMinutes: 120, counts: false, ratio: null, verdict: null }), month('2026-12', { from: null, wh: null, counts: false, ratio: null, verdict: null })], years: [year()], ...more });

async function page(first: Review, read = vi.fn(async (id: string) => forecastFrom(opened(), id))) {
  const port = { review: vi.fn<BuildPort['review']>().mockResolvedValue(first) };
  const w = mount(ProjectReview, { props: { project, port: port as unknown as BuildPort }, global: { provide: { [builtProjectsKey as symbol]: { list: computed(() => [{ id: 'c', name: '示例测算' }]) }, [forecastReaderKey as symbol]: read } } });
  await flushPromises();
  return { w, port, read };
}

it('starts with a calculation project and saves its forecast', async () => {
  const { w, port, read } = await page(review({ forecasts: [], forecastId: null, startDay: null, proposedStart: '2026-10-08', months: [], years: [] }));
  expect(w.find('[data-section=year]').exists()).toBe(false);
  await w.get('[data-forecast-pick]').trigger('click');
  expect((w.get('[data-forecast-keep]').element as HTMLButtonElement).disabled).toBe(true);
  await w.get('[data-forecast-choice]').setValue('c');
  await flushPromises();
  expect(read).toHaveBeenCalledWith('c');
  for (const text of ['示例测算', '10,800 度', '66.7%', '4,200.01 元', '0.9', '1100 小时']) expect(w.get('[data-forecast-facts]').text()).toContain(text);
  await w.get('[data-forecast-form]').trigger('submit');
  expect(port.review).toHaveBeenLastCalledWith('p', 'POST', '/forecasts', forecastFrom(opened(), 'c').body);
  await flushPromises();
  await w.get('[data-start-proposed]').trigger('click');
  await w.get('[data-start-form]').trigger('submit');
  expect(port.review).toHaveBeenLastCalledWith('p', 'PUT', '', { startDay: '2026-10-08' });
});
it('says why a project cannot give a forecast', async () => {
  const { w } = await page(review({ forecasts: [], forecastId: null }), vi.fn(async () => { throw Error('POST_REVIEW_NO_RESULT'); }));
  await w.get('[data-forecast-pick]').trigger('click');
  await w.get('[data-forecast-choice]').setValue('c');
  await flushPromises();
  expect(w.get('[role=alert]').text()).toContain('还没有保存测算结果');
});
it('shows where every month comes from, what is left out, and takes typed figures', async () => {
  const { w, port } = await page(review());
  expect(w.get('[data-review-partial]').text()).toContain('已计入 1 个月');
  expect(w.get('[data-review-month="2026-11-01"]').text()).toContain('约 2 小时没有记录，没有计入');
  expect(w.findAll('[data-chart-bar=real]')).toHaveLength(2);
  expect(w.findAll('[data-chart-bar=forecast]')).toHaveLength(3);
  await w.get('[data-review-month="2026-12-01"] [data-review-edit]').trigger('click');
  expect(w.find('[data-review-include]').exists()).toBe(false);
  await w.get('[data-review-generation]').setValue('100');
  await w.get('[data-review-self]').setValue('101');
  await w.get('[data-review-month-form]').trigger('submit');
  expect(w.get('[data-review-month-form]').text()).toContain('自用电量不能超过发电量');
  await w.get('[data-review-self]').setValue('60.5');
  await w.get('[data-review-money]').setValue('88.10');
  await w.get('[data-review-month-form]').trigger('submit');
  expect(port.review).toHaveBeenLastCalledWith('p', 'PUT', '/months/2026-12', { generationKwh: '100', selfKwh: '60.5', receivedFen: 8810, included: false });
  await flushPromises();
  await w.get('[data-review-month="2026-11-01"] [data-review-edit]').trigger('click');
  expect(w.get('[data-review-month-form]').text()).toContain('填写的发电量不会采用');
  await w.get('[data-review-include]').setValue(true);
  await w.get('[data-review-month-form]').trigger('submit');
  expect(port.review).toHaveBeenLastCalledWith('p', 'PUT', '/months/2026-11', { generationKwh: null, selfKwh: null, receivedFen: null, included: true });
});
it('judges a full year in plain words and keeps the causes', async () => {
  const { w, port } = await page(review({ years: [year({ full: true, counted: 12, verdict: 'LOW', causes: ['DIRT'], note: '示例说明' })] }));
  expect(w.get('[data-review-verdict]').text()).toContain('发电量偏低');
  expect(w.get('[data-section=causes]').text()).toContain('清洗不足。示例说明');
  await w.get('[data-causes-edit]').trigger('click');
  await w.get('[data-cause=CURTAILED]').setValue(true);
  await w.get('[data-causes-form]').trigger('submit');
  expect(port.review).toHaveBeenLastCalledWith('p', 'PUT', '/years/1', { causes: ['DIRT', 'CURTAILED'], note: '示例说明' });
});
it('lets a member read and change nothing', async () => {
  const { w } = await page(review({ canChange: false }));
  expect(w.findAll('button').map(row => row.text())).toEqual(['返回项目档案', '保存打印版']);
});
it('makes a page to print that runs nothing of a name', () => {
  const now = review({ years: [year({ note: '<script>x</script>', causes: ['WEATHER'] })] }), html = reviewPage({ name: '<img src=x onerror=alert(1)>', code: 'YP1' }, now, now.years[0]!);
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<script>');
  const text = new DOMParser().parseFromString(html, 'text/html').body.textContent!;
  for (const part of ['2026年10月', '电量台账', '没有计入', '天气', '±5%', '<img src=x', '满 12 个月后给出']) expect(text).toContain(part);
});
