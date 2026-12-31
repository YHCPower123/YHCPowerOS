import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hall, hallPortKey, readHall, type HallDetail, type HallPort } from '../../application/projectHall';
import HallMenu from './HallMenu.vue';
import HallPage from './HallPage.vue';

enableAutoUnmount(afterEach);
// Invented numbers.
const card = { id: 'l1', no: 'DT1', sample: false, state: 'LISTED', sought: 'EPC', kind: 'CI', size: '1 MW', regionCode: '320506', region: '江苏省苏州市吴中区', title: '苏州市吴中区 工商业光伏 1 MW', clear: false, who: 'OTHER',
  brokerageFen: 1_000_000, firstBps: 5000, firstFen: 500_000, depositFen: 20_000, quoteUntil: '2099-01-01', canQuote: false, chosen: false, asked: false };
const full = (more: object): HallDetail => ({ ...card, files: [], quotes: [], roles: [], gridOn: null, money: null, account: null, reference: null, heldFen: 0, ...more }) as never;
let epoch = 0, port: Record<string, ReturnType<typeof vi.fn>> & { epoch: number };
beforeEach(() => { port = { epoch: ++epoch, overview: vi.fn(async () => ({ listings: [card], roles: [], quotes: [], ready: true })), read: vi.fn(async () => full({})), change: vi.fn(), publish: vi.fn(), accept: vi.fn(), add: vi.fn(), file: vi.fn(), points: vi.fn() } as never; });
async function page() {
  const w = mount({ components: { HallPage, HallMenu }, template: '<div><HallMenu/><HallPage/></div>' }, { global: { provide: { [hallPortKey as symbol]: shallowRef(port as unknown as HallPort) } } });
  await flushPromises(); return w;
}

it('keeps the story for whoever was not let in', async () => {
  port.overview!.mockRejectedValue(Error('PROJECT_HALL_CLOSED'));
  const w = await page();
  expect(hall.state).toBe('CLOSED'); expect(w.find('[data-real-hall]').exists()).toBe(false); expect(w.find('[data-hall]').exists()).toBe(true);
});
it('leads from a masked card over the deposit to the account and its reference', async () => {
  const w = await page();
  expect(w.findAll('[data-hall-page]')).toHaveLength(4);
  await w.get('[data-hall-card=l1]').trigger('click'); await flushPromises();
  expect(w.find('[data-hall-masked]').exists()).toBe(true); expect(w.find('[data-hall-quote]').exists()).toBe(false);
  port.change!.mockResolvedValue(full({ reference: 'DT1-1', account: { bank: '示例银行', name: '示例公司', number: '000' } }));
  await w.get('[data-hall-pay]').trigger('click'); await flushPromises();
  expect(port.change).toHaveBeenCalledWith('l1', 'POST', '/deposit', undefined);
  expect(w.get('[data-hall-account]').text()).toContain('示例银行'); expect(w.get('[data-hall-reference]').text()).toBe('DT1-1');
});
it('offers a role first and opens it after it was confirmed', async () => {
  const role = { role: 'SURVEY', name: '现场勘察', us: false, holder: 'h1', person: '甲', accepted: false, doneAt: null, checkedAt: null, mine: true, bps: 500, locked: false, dueFen: 0, paidFen: 0, openFen: 0, heldFen: 0, payBy: null, paidOn: null };
  port.read!.mockResolvedValue(full({ roles: [role] })); port.change!.mockResolvedValue(full({ clear: true, who: 'ROLE', title: '示例车间', roles: [{ ...role, accepted: true }] }));
  const w = await page(); hall.listing = 'l1'; await nextTick(); await flushPromises();
  expect(w.get('[data-hall-own-role]').text()).toContain('5%'); expect(w.find('[data-hall-masked]').exists()).toBe(true);
  await w.get('[data-hall-take]').trigger('click'); await flushPromises();
  expect(port.change).toHaveBeenCalledWith('l1', 'PUT', '/roles/h1', { step: 'ACCEPT', on: true });
  expect(w.text()).toContain('示例车间'); expect(w.find('[data-hall-quote]').exists()).toBe(false); expect(w.find('[data-hall-done]').exists()).toBe(true);
});
it('publishes only with the statement about tenders, as whole 分 and basis points', async () => {
  const w = await page(); port.publish!.mockResolvedValue(full({ state: 'DRAFT', who: 'OWNER', clear: true }));
  hall.project = { id: 'p1', name: '示例车间' }; await nextTick();
  await w.get('[name=sought][value=EPC]').setValue(true);
  for (const [name, value] of [['brokerage', '123.45'], ['first', '40'], ['deposit', '10'], ['until', '2099-01-01']]) await w.get(`[name=${name}]`).setValue(value);
  await w.get('[data-hall-terms]').trigger('submit'); expect(port.publish).not.toHaveBeenCalled(); expect(w.get('[role=alert]').text()).toContain('招标');
  await w.get('[name=no-tender]').setValue(true); await w.get('[data-hall-terms]').trigger('submit'); await flushPromises();
  expect(port.publish).toHaveBeenCalledWith('p1', { sought: 'EPC', brokerageFen: 12345, firstBps: 4000, depositFen: 1000, quoteUntil: '2099-01-01', note: '', noTender: true });
  expect(w.get<HTMLButtonElement>('[data-hall-submit]').element.disabled).toBe(true);
});
it('keeps nothing of the account before', async () => {
  await page(); hall.listing = 'l1';
  await readHall({ epoch: ++epoch, overview: async () => ({ listings: [], roles: [], quotes: [], ready: true }) } as never);
  expect(hall.listing).toBe(''); expect(hall.overview!.listings).toEqual([]);
});
