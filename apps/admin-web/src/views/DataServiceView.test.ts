import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { codesFrom, feeOf } from '../api/dataService';
import { adminPages, savesDirectly } from '../lib/adminMenu';
import DataServiceView from './DataServiceView.vue';

enableAutoUnmount(afterEach);
afterEach(() => { vi.unstubAllGlobals(); window.location.hash = ''; });
// All names and figures are invented.
const contract = { id: 'c1', partyId: null, customer: '示例融资公司', title: '合同 01', basis: 'FINANCING', baseFen: 100000005, rateBps: 33, dueFen: 330000, receivedFen: 0, openFen: 330000, state: 'DRAFT', signedOn: null, note: '', revision: 1, changedBy: '负责人', projects: [{ code: 'YP00000001', name: '一号厂房' }], receipts: [] };
const line = { id: 'l1', fen: 200000, day: '2026-12-30', bankRef: '流水 1', note: '', by: '负责人', back: false, takenBack: false };
const services = (contracts: object[]) => ({ today: '2026-12-31', contracts, parties: [{ id: 'p1', name: '某某能源' }] });
const check = { open: true, changedBy: '', changedAt: '2026-12-31T00:00:00Z', packs: 3, revoked: 1, last30Days: { same: 5, different: 2, gone: 1 } };
function server(contracts: object[]) {
  const sent: [string, string, unknown][] = [];
  let open = true;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input).split('/admin/')[1]!, body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method) sent.push([init.method, path, body]);
    if (path === 'settlement/financing-check') { if (body) open = body.open; return Response.json({ ...check, open }); }
    return Response.json(services(contracts));
  });
  return sent;
}
async function page(contracts: object[], part: string) {
  const sent = server(contracts), w = mount(DataServiceView);
  await flushPromises();
  const cards = w.findAll('button').map(one => one.text());
  await w.findAll('button').find(one => one.text().includes(part))!.trigger('click'); await flushPromises();
  return { w, sent, cards };
}

it('reckons as the server and reads codes however they are divided', () => {
  expect([feeOf(100000005, 33), feeOf(50, 100), feeOf(49, 100), feeOf(9_000_000_000_000_001, 10000)]).toEqual([330000, 1, 0, 9_000_000_000_000_001]);
  expect(codesFrom(' yp00000001，YP00000002、yp00000001\nYP00000003 ')).toEqual(['YP00000001', 'YP00000002', 'YP00000003']);
  expect(adminPages.get('data-service')!.role).toBe('OWNER'); expect(savesDirectly.has('data-service')).toBe(true);
});
it('writes down a contract, with the lawyer in mind', async () => {
  const { w, sent, cards } = await page([contract, { ...contract, id: 'c2', state: 'SIGNED' }], '按合同金额或融资金额');
  expect(cards.some(text => text.includes('1 份待收款'))).toBe(true); expect(w.get('[data-lawyer]').text()).toContain('律师');
  await w.get('[data-service-new]').trigger('click');
  await w.get('[data-service-title]').setValue('合同 02'); await w.get('[data-service-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('公司名称');
  await w.get('[data-service-company]').setValue('示例公司'); await w.get('[data-service-base]').setValue('1000000.05'); await w.get('[data-service-rate]').setValue('0.333');
  await w.get('[data-service-form]').trigger('submit'); expect(w.get('[role=alert]').text()).toContain('最多两位小数');
  await w.get('[data-service-rate]').setValue('0.33'); expect(w.get('[data-service-due]').text()).toContain('3,300');
  await w.get('[data-service-projects]').setValue('YP1'); await w.get('[data-service-form]').trigger('submit'); expect(w.get('[role=alert]').text()).toContain('YP1');
  await w.get('[data-service-projects]').setValue('yp00000001'); await w.get('[data-service-form]').trigger('submit'); await flushPromises();
  expect(sent).toEqual([['POST', 'settlement/services', { partyId: null, company: '示例公司', title: '合同 02', basis: 'CONTRACT', baseFen: 100000005, rateBps: 33, projects: ['YP00000001'], note: '' }]]);
});
it('signs, writes down what came in and takes a wrong line back', async () => {
  const { w, sent } = await page([contract, { ...contract, id: 'c2', state: 'SIGNED', signedOn: '2026-12-01', receipts: [line, { ...line, id: 'l2', takenBack: true }, { ...line, id: 'l3', fen: -200000, back: true }], receivedFen: 200000, openFen: 130000 }], '按合同金额或融资金额');
  const one = w.get('[data-service=c1]'), two = w.get('[data-service=c2]');
  expect(one.find('[data-service-receive]').exists()).toBe(false); expect(two.find('[data-service-draft]').exists()).toBe(false); expect(two.findAll('[data-line-back]')).toHaveLength(1);
  await one.get('[data-service-sign]').trigger('click'); await one.get('[data-sign-form]').trigger('submit'); await flushPromises();
  await two.get('[data-service-receive]').trigger('click');
  expect((two.get('[data-receive-amount]').element as HTMLInputElement).value).toBe('1300');
  await two.get('[data-receive-form]').trigger('submit'); await flushPromises();
  await two.get('[data-line-back]').trigger('click'); await two.get('[data-line-back-sure]').trigger('click'); await flushPromises();
  await two.get('[data-service-edit]').trigger('click'); expect(w.get('[data-service-base]').attributes('disabled')).toBeDefined(); expect(w.get('[data-service-note]').attributes('disabled')).toBeUndefined();
  expect(sent).toEqual([['PUT', 'settlement/services/c1/state', { state: 'SIGNED', signedOn: '2026-12-31', expectedRevision: 1 }], ['POST', 'settlement/services/c2/receipts', { amountFen: 130000, day: '2026-12-31', bankRef: '', note: '' }], ['POST', 'settlement/services/c2/receipts/l1/back', { note: '' }]]);
});
it('closes the public page for whoever did not sign in', async () => {
  const { w, sent } = await page([], '登录后才能用');
  expect(w.get('[data-check]').text()).toContain('不一致 2 次');
  await w.get('[data-check-turn]').trigger('click'); await flushPromises();
  expect(sent).toEqual([['PUT', 'settlement/financing-check', { open: false }]]); expect(w.get('[data-check] h3').text()).toBe('登录后才能核对');
});
