// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import PowerLedgerView from './PowerLedgerView.vue';
import { catalogFetch } from '../lib/acceptanceSession';

vi.mock('../lib/acceptanceSession', async original => ({ ...await original<object>(), catalogFetch: vi.fn() }));
const project = { id: 'r', code: 'YP00001001', name: '甲厂屋顶', kind: 'CI', place: '', pvKw: 500, windKw: 0, storageKwh: 0, sample: false, until: null, meters: 0, hasRight: false, pvWh: 0, loadWh: 0, days: 0, owner: '用户甲', ownerId: 'u' };

it('registers who owns the electricity only when the shares add up', async () => {
  const send = vi.mocked(catalogFetch), body = (path: string) => JSON.parse(String(send.mock.calls.find(([url, init]) => String(url).endsWith(path) && init?.method)![1]!.body));
  send.mockImplementation(async (url, init) => Response.json(init?.method ? { saved: true } : String(url).includes('/companies') ? { items: [{ id: 'a', name: '甲公司', creditCode: null, checked: false }, { id: 'b', name: '乙公司', creditCode: null, checked: true }] }
    : String(url).endsWith('/r') ? { project, meters: [], rights: [], months: [], days: [] } : { items: [project, { ...project, id: 's', code: 'SL00000001', name: '示例工厂光储', sample: true, until: 1798625700, days: 59 }] }));
  const view = mount(PowerLedgerView); await flushPromises();
  expect(view.text()).toContain('1 个项目，1 个示例');
  await view.get('[data-part=projects]').trigger('click');
  expect(view.text()).toContain('待登记电表'); expect(view.find('[data-ledger-edit=SL00000001]').exists()).toBe(false);
  await view.get('[data-ledger-edit=YP00001001]').trigger('click'); await flushPromises();
  await view.get('[data-right-new]').trigger('click');
  const form = view.get('[data-right-form]'), register = () => form.get('.actions:last-child .primary');
  for (const input of form.findAll('input[maxlength="200"]')) await input.setValue('合同 1 号');
  for (const select of form.findAll('select')) await select.setValue('a');
  await form.findAll('input[type=number]')[0]!.setValue(45.5);
  expect(form.text()).toContain('现在合计 45.5%'); expect(register().attributes('disabled')).toBeDefined();
  await form.findAll('button').find(b => b.text() === '再加一方')!.trigger('click');
  await form.findAll('select')[1]!.setValue('b'); await form.findAll('input[type=number]')[1]!.setValue(54.5);
  await form.trigger('submit'); await flushPromises();
  expect(body('/r/rights').energy.PV).toEqual({ basis: '合同 1 号', parties: [{ company: 'a', share: 4550 }, { company: 'b', share: 5450 }] });
  expect(view.text()).toContain('权属已登记');
});

it('enters green certificates for a finished month and leaves the open one alone', async () => {
  const send = vi.mocked(catalogFetch), carbon = { state: 'BOOKED', revision: 1, fingerprint: null, body: null, factors: [], grams: null, parties: [], green: [{ kind: 'CERT_SOLD', wh: 3_000_000, document: 'A' }] };
  send.mockReset(); send.mockImplementation(async (url, init) => Response.json(init?.method ? { saved: true } : String(url).includes('/companies') ? { items: [] }
    : String(url).endsWith('/r') ? { project, meters: [], rights: [], days: [], months: [{ month: '2026-12', carbon: { ...carbon, state: 'OPEN', green: [] } }, { month: '2026-11', carbon }] } : { items: [project] }));
  const view = mount(PowerLedgerView); await flushPromises();
  await view.get('[data-part=projects]').trigger('click'); await view.get('[data-ledger-edit=YP00001001]').trigger('click'); await flushPromises();
  expect(view.find('[data-green="2026-12"]').exists()).toBe(false);
  await view.get('[data-green="2026-11"]').trigger('click');
  await view.get('[data-green-form] input[type=number]').setValue(5); await view.get('[data-green-form]').trigger('submit'); await flushPromises();
  const call = send.mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(String(call[0])).toMatch(/\/r\/green\/2026-11-01$/); expect(JSON.parse(String(call[1]!.body))).toEqual({ items: [{ kind: 'CERT_SOLD', count: 5, document: 'A' }] });
});
