import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ImportRow, PriceBook, PriceItem, ResidentialPrice } from '../api/residentialPrices';

const api = vi.hoisted(() => ({ readPriceBook: vi.fn(), savePrice: vi.fn(), stopPrice: vi.fn(), discardPriceDraft: vi.fn(), downloadPrices: vi.fn(), comparePrices: vi.fn() }));
vi.mock('../api/residentialPrices', async load => ({ ...await load<object>(), ...api }));
import ResidentialPricesView from './ResidentialPricesView.vue';

const tier = (upTo: string | null, price: string) => ({ upTo, price, PEAK: null, FLAT: null, VALLEY: null });
const price = (name: string, area: string, extra: Partial<ResidentialPrice> = {}): ResidentialPrice => ({ name, priceAreaObjectId: area, regionObjectIds: [], fromMonth: '2026-01', toMonth: null,
  tierBasis: 'YEAR', timeOfUse: 'NONE', seasons: [{ months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], tiers: [tier('2160', '0.51'), tier(null, '0.81')], hours: {} }], source: '', sourceUrl: '', note: '', ...extra });
const item = (id: string, status: PriceItem['status'], value: ResidentialPrice): PriceItem => ({ id, objectId: `object-${id}`, status, changedAt: '', price: value });
const book = (items: PriceItem[]): PriceBook => ({ items, earlier: 0, regions: [], provinces: [{ id: 'p1', name: '甲省', code: '1' }, { id: 'p2', name: '乙省', code: '2' }],
  areas: [{ id: 'a1', name: '甲省电网', code: 'A', provinces: ['p1'] }, { id: 'a2', name: '乙省电网', code: 'B', provinces: ['p2'] }] });

async function open(owner = true) {
  const page = mount(ResidentialPricesView, { global: { provide: { adminProfile: ref({ owner }) } } });
  await flushPromises(); return page;
}
beforeEach(() => { vi.resetAllMocks(); api.readPriceBook.mockResolvedValue(book([item('1', 'PUBLISHED', price('甲省', 'a1'))])); });

it('shows every place with its tiers and names the areas that have no price', async () => {
  const page = await open();
  const row = page.get('[data-price-row="甲省"]').text();
  for (const text of ['全年', '0.51', '2160 度以内/年', '0.81', '2160 度以上/年', '没有', '已发布']) expect(row).toContain(text);
  expect(page.get('[data-price-missing]').text()).toContain('乙省电网');
  expect(page.get('[data-price-missing]').text()).not.toContain('甲省电网');
});

it('leaves publishing and stopping to the owner', async () => {
  const page = await open(false);
  expect(page.find('[data-price-stop]').exists()).toBe(false);
  await page.get('[data-price-edit]').trigger('click');
  expect(page.get('[data-price-save]').text()).toBe('保存草稿');
});

it('stops a price only after a yes', async () => {
  const page = await open(), ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await page.get('[data-price-stop]').trigger('click'); expect(api.stopPrice).not.toHaveBeenCalled();
  await page.get('[data-price-stop]').trigger('click'); await flushPromises(); expect(api.stopPrice).toHaveBeenCalledWith('object-1');
  ask.mockRestore();
});

it('checks a workbook first, then saves only what is new or changed, and names what was refused', async () => {
  const row = (change: ImportRow['change'], name: string, problem: string | null = null): ImportRow => ({ lines: [2], name, problem, change, price: problem ? null : price(name, 'a2') });
  api.comparePrices.mockResolvedValue([row('NEW', '乙'), row('CHANGED', '丙'), row('SAME', '丁'), row('PROBLEM', '戊', '没有填电价')]);
  api.savePrice.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('这个月份已有价格。'));
  const page = await open(), field = page.get('[data-price-upload]');
  Object.defineProperty(field.element, 'files', { value: [new File(['x'], 'a.xlsx')] });
  await field.trigger('change'); await flushPromises();
  expect(api.savePrice).not.toHaveBeenCalled();
  expect(page.get('[data-price-import]').text()).toContain('第 2 行 戊：没有填电价');
  await page.get('[data-price-confirm]').trigger('click'); await flushPromises();
  expect(api.savePrice.mock.calls.map(call => [call[0].name, call[1]])).toEqual([['乙', true], ['丙', true]]);
  expect(page.text()).toContain('已发布 1 条，1 条没有成功');
  expect(page.text()).toContain('丙：这个月份已有价格。');
});
