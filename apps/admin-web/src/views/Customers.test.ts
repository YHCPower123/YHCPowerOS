import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { daysLater, reminderText, type CustomerOptions } from '../api/customers';
import { adminPages, mayOpen, savesDirectly } from '../lib/adminMenu';
import CustomerDealsView from './CustomerDealsView.vue';
import CustomerSettingsView from './CustomerSettingsView.vue';
import CustomersView from './CustomersView.vue';
import CustomerTodayView from './CustomerTodayView.vue';

const content = { assignTo: null, steps: [{ key: 'NEW', title: '新咨询' }, { key: 'QUOTED', title: '已报价' }], tags: ['重点客户'], lostReasons: ['价格'],
  reminders: { unpaid: true, expiringDays: 7, projectsFull: true, inactiveDays: null } };
const options = { revision: 3, content, me: 'boss', owner: true, staff: [{ id: 'boss', name: '负责人' }, { id: 'li', name: '小李' }],
  wants: { OEM: '开通 OEM', CUSTOM: '定制专属版本', OTHER: '其他' }, sources: { REGISTERED: '自己注册', PHONE: '电话' }, closed: { WON: '已成交', LOST: '未成交' }, regions: ['江苏苏州'] } as unknown as CustomerOptions;
const customer = { id: 'c1', registered: true, name: '王工', company: '甲厂', region: '江苏苏州', phone: '138****1234', source: 'REGISTERED', ownerId: null as string | null, ownerName: '', mine: false,
  tags: [], nextContactOn: null as string | null, doNotContact: false, tier: 'REGISTERED', expiresAt: null, lastUsedOn: '2026-12-26', registeredAt: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' };
const deal = { id: 'd1', wants: 'OEM', detail: '', amountFen: null, stage: 'NEW', lostReason: '', closedAt: null, createdAt: customer.createdAt, updatedAt: customer.createdAt };
const detail = { ...customer, reminders: [{ kind: 'ENQUIRY', detail: 'OEM', at: customer.createdAt }], deals: [deal], notes: [], orders: [],
  usage: { projects: 2, projectLimit: 10, companies: 3, operations: 1, referredBy: null, referred: 0, reachable: true } };

function server(answer: (path: string, body: any) => unknown) {
  const sent: [string, string, any][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input).replace('/api/v2/admin/customers', ''), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method && init.method !== 'GET') sent.push([init.method, path, body]);
    if (path === '/options') return Response.json(options);
    const value = answer(path, body);
    return value instanceof Response ? value : Response.json(value);
  });
  return sent;
}
beforeEach(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true; }; HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); }; });
afterEach(() => vi.unstubAllGlobals());

it('opens for colleagues who follow up customers, the settings only for the owner', () => {
  const li = { owner: false, roles: ['CUSTOMERS'] as const };
  for (const key of ['customer-today', 'customers', 'customer-deals']) { expect(mayOpen(li, adminPages.get(key)!)).toBe(true); expect(savesDirectly.has(key)).toBe(false); }
  expect(mayOpen(li, adminPages.get('customer-settings')!)).toBe(false);
  expect(mayOpen(li, adminPages.get('accounts')!)).toBe(false);
});

it('says why somebody should be contacted', () => {
  const text = (kind: string, value: string) => reminderText(options, { kind, detail: value, at: '' } as never);
  expect(text('UNPAID', 'PERSONAL_MONTHLY:9900')).toBe('下单没有付款：个人 OEM（按月） ¥99.00');
  expect(text('EXPIRING', '2020-01-01')).toContain('已在');
  expect(text('PROJECTS_FULL', '8/10')).toBe('云端项目快满了，已用 8 个，共 10 个');
});

it('takes a customer, reads the phone on request and writes down what was said', async () => {
  let now: any = detail;
  const sent = server((path, body) => {
    if (path === '/today') return { total: 1, items: [{ ...now, due: false, lastNote: null, notedAt: null }] };
    if (path.endsWith('/claim')) now = { ...now, ownerId: 'li', ownerName: '小李', mine: true };
    if (path.endsWith('/phone')) return { phone: '13800001234' };
    if (path.endsWith('/notes')) now = { ...now, reminders: [], nextContactOn: body.nextContactOn, notes: [{ id: 1, way: body.way, content: body.content, by: '小李', at: customer.createdAt }] };
    return now;
  });
  const page = mount(CustomerTodayView, { attachTo: document.body });
  await flushPromises();
  expect(page.text()).toContain('提交咨询：开通 OEM');
  await page.get('tbody button').trigger('click');
  await flushPromises();
  expect(page.find('[data-note]').exists()).toBe(false);
  expect(page.find('[data-read-phone]').exists()).toBe(false);
  await page.get('[data-claim]').trigger('click');
  await flushPromises();
  await page.get('[data-read-phone]').trigger('click');
  await flushPromises();
  expect(page.get('[data-phone]').text()).toBe('13800001234');
  await page.get('[name=note]').setValue('下周再谈');
  await page.findAll('.sheet .chip-list button')[2]!.trigger('click');
  // Leaving with something typed asks first.
  await page.get('[data-close]').trigger('click');
  expect(page.find('[data-drop]').exists()).toBe(true);
  await page.get('[data-note]').trigger('submit');
  await flushPromises();
  expect(sent.at(-1)).toEqual(['POST', '/c1/notes', { way: 'PHONE', content: '下周再谈', nextContactOn: daysLater(7) }]);
  expect(page.get('.notes').text()).toContain('下周再谈');
  expect(sent.map(row => row[1])).toEqual(['/c1/claim', '/c1/phone', '/c1/notes']);
  page.unmount();
});

it('asks for a reason when a deal is lost and keeps cents right', async () => {
  const sent = server(path => path.startsWith('/deals') ? { total: 1, stages: { NEW: { count: 1, amountFen: 0 } }, items: [{ ...deal, customer }] } : { ...detail, mine: true });
  const page = mount(CustomerDealsView, { attachTo: document.body });
  await flushPromises();
  expect(page.get('[data-sum=NEW]').text()).toContain('1 个');
  await page.get('tbody button').trigger('click');
  await flushPromises();
  await page.findAll('.page-tabs button')[1]!.trigger('click');
  await page.get('.sheet td button').trigger('click');
  await page.get('[name=amount]').setValue('1999.99');
  await page.get('[name=stage]').setValue('LOST');
  await page.get('[name=lost-reason]').setValue('价格');
  await page.get('[data-deal-form]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['PUT', '/c1/deals/d1', { wants: 'OEM', detail: '', amountFen: 199999, stage: 'LOST', lostReason: '价格' }]]);
  page.unmount();
});

it('adds a customer and says when the phone is already known', async () => {
  const sent = server((path, body) => body ? Response.json({ detail: 'CUSTOMER_PHONE_KNOWN' }, { status: 409 }) : { total: 0, items: [] });
  const page = mount(CustomersView, { attachTo: document.body });
  await flushPromises();
  await page.get('[data-add]').trigger('click');
  await flushPromises();
  await page.get('[name=new-name]').setValue('赵工');
  await page.get('[name=new-phone]').setValue('021 5555 6666');
  await page.get('[data-add-form]').trigger('submit');
  await flushPromises();
  expect(sent[0]![2]).toMatchObject({ name: '赵工', phone: '021 5555 6666', source: 'PHONE' });
  expect(page.get('dialog [role=alert]').text()).toContain('另一位客户');
  page.unmount();
});

it('saves the settings as one and holds the page while something is unsaved', async () => {
  const sent = server((_, body) => ({ ...options, revision: 4, content: body.content }));
  const page = mount(CustomerSettingsView);
  await flushPromises();
  await page.get('[data-part=assign]').trigger('click');
  await page.get('[name=assign-to]').setValue('li');
  expect(page.emitted('guard')?.at(-1)).toEqual([true]);
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(sent[0]).toEqual(['PUT', '/settings', { expectedRevision: 3, content: { ...content, assignTo: 'li' } }]);
  expect(page.emitted('guard')?.at(-1)).toEqual([false]);
});
