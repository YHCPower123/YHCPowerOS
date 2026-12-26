import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AccountManagementView from '../../views/AccountManagementView.vue';

const person = (userId: string, extra = {}) => ({ userId, loginName: `login-${userId}`, displayName: `用户${userId}`, status: 'ACTIVE',
  brand: '源和储', expiresAt: null, registeredAt: '2026-11-10T20:00:00Z', phone: null, ...extra });
const summary = (userId: string, extra = {}) => ({ userId, registeredAt: '2026-11-10T20:00:00Z', phone: null, entitlements: null, balances: null,
  spentPoints: 0, spentAmountCny: '0.000', ...extra });
let answers: Record<string, (url: URL, init?: RequestInit) => Response>;
const calls = (part: string) => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes(part));

beforeEach(() => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); },
  });
  answers = {
    '/account-management/summary': () => Response.json({ items: [summary('a', { availablePoints: 1800, availableWalletFen: 1484, spentPoints: 1200, spentAmountCny: '1.200', entitlements: ['PERSONAL'], entitlementExpiresAt: '2027-01-10T20:00:00Z', addedProjects: 100 }),
      summary('b', { availablePoints: 0, availableWalletFen: 0 })] }),
    '/product-accounts/payment': () => Response.json({ enabled: true, balance: 4093, grants: [],
      ledger: [{ id: 'l1', delta: 2000, orderId: null, kind: 'WELCOME', recordedAt: '2026-11-10T00:00:00Z' }, { id: 'l2', delta: -7, orderId: null, kind: 'CONSUMPTION', recordedAt: '2026-11-10T00:00:00Z' }],
      orders: [{ id: 'order-a', kind: 'PERSONAL_MONTHLY', amountFen: 990, points: 0, state: 'FULFILLED', createdAt: '2026-11-10T00:00:00Z', expiresAt: '2026-11-11T00:00:00Z', paidAt: '2026-11-10T00:00:00Z' }] }),
    '/product-accounts/consumption': () => Response.json({ hasMore: false, items: [{ id: 'c1', at: '2026-11-10T00:00:00Z', operation: 'chat', ruleRevision: 3, delivered: true, modelCalls: [], platformDeliveries: [],
      modelAmountCny: '0.007', platformAmountCny: '0', totalAmountCny: '0.007', estimatedPoints: 7, deductedPoints: 7, deductedAmountCny: '0.007', settlementStatus: 'APPLIED' }] }),
    '/account-management/referrals': () => Response.json({ hasMore: false, items: [{ userId: 'r', displayName: '受邀用户', registeredAt: '2026-11-10T00:00:00Z', rewardPoints: 23 }] }),
    '/product-accounts/withdrawals': () => Response.json({ items: [
      { id: 'w1', userId: 'b', displayName: '用户b', loginName: 'login-b', amountFen: 5000, createdAt: '2026-11-10T00:00:00Z', state: 'SUBMITTED', note: null, receipt: null },
      { id: 'w2', userId: 'a', displayName: '用户a', loginName: 'login-a', amountFen: 100, createdAt: '2026-11-09T00:00:00Z', state: 'PAID', note: '已转', receipt: 'R1' }] }),
    '/product-accounts?': (_url, init) => init?.method === 'POST'
      ? Response.json({ user: { loginName: 'new-user' }, activationToken: 'code-once' })
      : Response.json({ items: [person('a', { phone: '138****1234' }), person('b'), person('c', { status: 'PENDING_ACTIVATION' })], total: 45 }),
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = Object.keys(answers).find(part => url.includes(part));
    return key ? answers[key]!(new URL(url, 'http://local'), init) : new Response('', { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function open(part = 'users') {
  const wrapper = mount(AccountManagementView, { attachTo: document.body });
  await wrapper.get(`[data-part=${part}]`).trigger('click'); await flushPromises();
  return wrapper;
}
const last = () => new URL(calls('/product-accounts?').at(-1)!, 'http://local').searchParams;

it('lists people with separate points and cash, telling zero from unknown', async () => {
  const wrapper = await open();
  const cells = wrapper.findAll('tbody tr').map(row => row.findAll('td').slice(1, 8).map(cell => cell.text()));
  expect(cells).toEqual([
    ['138****1234', '个人 OEM2027-01-11 到期', '1,800 点', '¥14.84', '1,200 点', '2026-11-11', '已激活'],
    ['未绑定', '—', '0 点', '¥0.00', '0 点', '2026-11-11', '已激活'],
    ['未绑定', '—', '—', '—', '—', '2026-11-11', '待激活']]);
  wrapper.unmount();
});

it('filters at once, searches on submit, pages and resets', async () => {
  const wrapper = await open();
  await wrapper.get('[data-page-next]').trigger('click'); await flushPromises();
  expect(last().get('offset')).toBe('20');
  await wrapper.get('[data-value=TEAM_OEM]').trigger('click'); await flushPromises();
  expect([last().get('tier'), last().get('offset')]).toEqual(['TEAM_OEM', '0']);
  await wrapper.get('[name=account-search]').setValue(' 1234 ');
  await wrapper.get('[aria-label=注册时间从]').setValue('2026-11-01');
  expect(last().get('search')).toBeNull();
  await wrapper.get('[data-account-query]').trigger('submit'); await flushPromises();
  expect([last().get('search'), last().get('registeredFrom'), last().get('tier')]).toEqual(['1234', '2026-11-01', 'TEAM_OEM']);
  await wrapper.get('[data-reset]').trigger('click'); await flushPromises();
  expect([last().get('search'), last().get('registeredFrom'), last().get('tier')]).toEqual([null, null, null]);
  wrapper.unmount();
});

it('opens one person and reads each kind of record only when asked', async () => {
  const wrapper = await open();
  await wrapper.get('[aria-label=查看用户a]').trigger('click'); await flushPromises();
  const drawer = wrapper.get('dialog');
  expect(drawer.text()).toContain('个人 OEM（按月）');
  expect(drawer.text()).toContain('¥9.90');
  expect(drawer.text()).toContain('100 个云端项目');
  expect(calls('/consumption?')).toHaveLength(0);
  const show = async (name: string) => { await drawer.findAll('.page-tabs button').find(button => button.text() === name)!.trigger('click'); await flushPromises(); };
  await show('源力点');
  expect(drawer.text()).toContain('首次登录赠送');
  expect(drawer.text()).toContain('-7 点');
  await show('消费记录');
  expect(drawer.text()).toContain('AI 对话');
  expect(drawer.text()).toContain('已扣 7 点');
  await show('推荐用户');
  expect(drawer.text()).toContain('受邀用户');
  expect(calls('/payment?')).toEqual(['/api/v2/admin/product-accounts/payment?userId=a']);
  await drawer.get('header button').trigger('click');
  expect(wrapper.find('dialog').exists()).toBe(false);
  wrapper.unmount();
});

it('shows the activation code once and keeps it out of browser storage', async () => {
  const wrapper = await open();
  await wrapper.get('[data-open-provision]').trigger('click'); await flushPromises();
  await wrapper.get('[name=account-login-name]').setValue('new-user');
  await wrapper.get('[name=account-display-name]').setValue('新用户');
  await wrapper.get('[data-account-provision]').trigger('submit'); await flushPromises();
  expect(wrapper.findAll<HTMLInputElement>('[data-activation] input').map(input => input.element.value)).toEqual(['new-user', 'code-once']);
  expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain('code-once');
  await wrapper.get('[data-activation] button').trigger('click');
  await wrapper.get('[data-open-provision]').trigger('click'); await flushPromises();
  expect(wrapper.find('[data-activation]').exists()).toBe(false);
  wrapper.unmount();
});

it('settles a withdrawal and leads from it to the person', async () => {
  const wrapper = await open('withdrawals');
  expect(wrapper.findAll('tbody tr')).toHaveLength(1);
  await wrapper.get('[data-review=w1]').trigger('click'); await flushPromises();
  await wrapper.get('[name=receipt]').setValue('R-2');
  await wrapper.get('[name=note]').setValue('已转账');
  await wrapper.get('dialog form').trigger('submit'); await flushPromises();
  const sent = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/withdrawals/w1'))![1]!;
  expect(JSON.parse(String(sent.body))).toEqual({ state: 'PAID', note: '已转账', receipt: 'R-2' });
  await wrapper.get('tbody td button').trigger('click'); await flushPromises();
  expect(last().get('search')).toBe('login-b');
  expect(wrapper.get<HTMLInputElement>('[name=account-search]').element.value).toBe('login-b');
  wrapper.unmount();
});
