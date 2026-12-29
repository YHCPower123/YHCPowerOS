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
    '/product-accounts/gifts/preview': (_url, init) => { const { kind, months = 1, points = 50000 } = JSON.parse(String(init?.body));
      return Response.json({ amountFen: kind === 'POINTS' ? points / 10 : kind === 'TEAM' ? 298000 : 990 * months, points, expiresAt: JSON.parse(String(init?.body)).months ? '2027-04-10T20:00:00Z' : null }); },
    '/gifts/g1/revoke/preview': () => Response.json({ kind: 'PERSONAL_MONTHLY', points: 9000, returnedFen: 1980, edition: 'ENDED', expiresAt: null }),
    '/gifts/g1/revoke': () => Response.json({ kind: 'PERSONAL_MONTHLY', points: 9000, returnedFen: 1980, edition: 'ENDED', expiresAt: null }),
    '/product-accounts/gifts?': () => Response.json({ total: 1, totalFen: 2970, monthFen: 990, items: [{ id: 'g1', userId: 'b', displayName: '用户b', loginName: 'login-b',
      kind: 'PERSONAL_MONTHLY', points: 24000, amountFen: 2970, note: '答谢', givenBy: '管理员', createdAt: '2026-11-10T00:00:00Z',
      endsAt: '2027-02-10T00:00:00Z', pointsLeft: 9000, pointsReturned: 0, returnedFen: 0, revokedAt: null, revokedBy: '', revokeNote: null, state: 'ACTIVE' }] }),
    '/product-accounts/gifts': () => Response.json({ id: 'g' }),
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
  await drawer.get('header .quiet').trigger('click');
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

it('gives points or an edition at its price, once, and tells what was given', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const settled = async () => { vi.advanceTimersByTime(300); await flushPromises(); };
  const wrapper = await open();
  await wrapper.get('[aria-label=赠送给用户a]').trigger('click'); await settled();
  const kind = (value: string) => wrapper.get<HTMLInputElement>(`[name=gift-kind][value=${value}]`);
  expect(kind('PERSONAL').element.checked).toBe(true);
  await kind('PERSONAL').setValue(true); await wrapper.get('[name=gift-months]').setValue(3); await settled();
  const asked = () => JSON.parse(String(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/gifts/preview')).at(-1)![1]!.body));
  expect(asked()).toEqual({ userId: 'a', kind: 'PERSONAL_MONTHLY', months: 3 });
  expect(wrapper.get('[data-gift] dl').text()).toContain('2027-04-1');
  await kind('TEAM').setValue(true); await wrapper.get('[name=gift-term][value=false]').setValue(true); await settled();
  expect(asked()).toEqual({ userId: 'a', kind: 'TEAM' });
  expect(wrapper.find('[name=gift-months]').exists()).toBe(false);
  expect(wrapper.get('[data-gift-value]').text()).toBe('¥2,980.00');
  await kind('POINTS').setValue(true);
  await wrapper.get('[name=gift-points]').setValue(20000); await settled();
  expect(wrapper.get('[data-gift-value]').text()).toBe('¥20.00');
  expect(wrapper.get('[data-gift] .primary').attributes('disabled')).toBeDefined();
  await wrapper.get('[name=gift-note]').setValue('补偿');
  const sent = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/gifts')).map(([, init]) => JSON.parse(String(init!.body)));
  const works = answers['/product-accounts/gifts']!;
  answers['/product-accounts/gifts'] = () => { throw new TypeError('offline'); };
  await wrapper.get('[data-gift]').trigger('submit'); await flushPromises();
  expect(wrapper.get('[data-gift]').text()).toContain('不会重复赠送');
  answers['/product-accounts/gifts'] = works;
  await wrapper.get('[data-gift]').trigger('submit'); await flushPromises();
  expect(sent()).toHaveLength(2);
  expect(sent()[1]).toEqual(sent()[0]);
  expect(sent()[0]).toMatchObject({ userId: 'a', kind: 'POINTS', points: 20000, amountFen: 2000, note: '补偿' });
  expect(wrapper.find('[data-gift]').exists()).toBe(false);
  expect(wrapper.get('[role=status]').text()).toBe('已送给用户a：20,000 点，长期有效，赠送金 ¥20.00。');
  vi.useRealTimers();
  wrapper.unmount();
});

it('lists what was given and leads to the person', async () => {
  const wrapper = await open('gifts');
  expect(wrapper.text()).toContain('赠送金合计 ¥29.70，本月 ¥9.90');
  expect(wrapper.get('tbody tr').text()).toMatch(/个人 OEM.*24,000 点.*2027-02-10.*有效.*还剩 9,000 点/);
  await wrapper.get('tbody button').trigger('click'); await flushPromises();
  expect(last().get('search')).toBe('login-b');
  wrapper.unmount();
});

it('takes a gift back after showing what goes', async () => {
  const wrapper = await open('gifts');
  await wrapper.get('[aria-label="撤回送给用户b的个人 OEM"]').trigger('click'); await flushPromises();
  const box = wrapper.get('[data-gift-revoke]');
  expect(box.text()).toContain('马上失效'); expect(box.text()).toContain('9,000 点');
  expect(box.get('[data-returned]').text()).toBe('¥19.80');
  expect(box.get('.danger').attributes('disabled')).toBeDefined();
  await box.get('[name=revoke-note]').setValue('送错了');
  await box.trigger('submit'); await flushPromises();
  const sent = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/gifts/g1/revoke'))![1]!;
  expect(JSON.parse(String(sent.body))).toEqual({ note: '送错了' });
  expect(wrapper.find('[data-gift-revoke]').exists()).toBe(false);
  expect(wrapper.get('[role=status]').text()).toBe('已撤回送给用户b的个人 OEM，收回 9,000 点，赠送金减少 ¥19.80。');
  wrapper.unmount();
});
