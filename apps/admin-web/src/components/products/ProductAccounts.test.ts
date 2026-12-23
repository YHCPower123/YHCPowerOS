import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import ProductAccounts from './ProductAccounts.vue';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('renders points and cash balances separately, including zero', async () => {
  const rows = ['paid', 'empty', 'missing'].map(userId => ({
    userId, loginName: userId, displayName: userId, status: 'ACTIVE', brand: '源和储', expiresAt: null,
  }));
  const summary = {
    registeredAt: '2026-11-10T00:00:00Z', phone: null, entitlements: null, balances: null,
    spentPoints: 0, spentAmountCny: '0.000',
  };
  vi.stubGlobal('fetch', async (url: string) => url.includes('/account-management/summary?')
    ? Response.json({ items: [
      { ...summary, userId: 'paid', availablePoints: 1800, availableWalletFen: 1484, spentPoints: 1200 },
      { ...summary, userId: 'empty', availablePoints: 0, availableWalletFen: 0 },
    ] })
    : Response.json({ items: rows, total: rows.length }));
  const wrapper = mount(ProductAccounts, { props: { country: 'CN' } });
  try {
    await flushPromises();
    const balance = wrapper.findAll('tbody tr').map(row => row.get('td:nth-child(7)').text());
    expect(balance).toEqual(['1,800 点', '0 点', '—']);
    expect(wrapper.get('th:nth-child(8)').text()).toBe('可用余额');
    const cash = wrapper.findAll('tbody tr').map(row => row.get('td:nth-child(8)').text());
    expect(cash).toEqual(['¥14.84', '¥0.00', '—']);
  } finally {
    wrapper.unmount();
  }
});

it('opens only the selected account’s records from the single paginated directory', async () => {
  const rows = [
    { userId: 'id-a', loginName: 'account-a', displayName: '甲', status: 'ACTIVE', brand: '源和储', expiresAt: null },
    { userId: 'id-b', loginName: 'account-b', displayName: '乙', status: 'PENDING_ACTIVATION', brand: '源和储', expiresAt: null },
  ];
  const prototype = HTMLDialogElement.prototype;
  const originalModal = Object.getOwnPropertyDescriptor(prototype, 'showModal');
  const originalClose = Object.getOwnPropertyDescriptor(prototype, 'close');
  Object.defineProperties(prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    } },
  });
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/account-management/summary?')) return Response.json({ items: [{
      userId: 'id-a', registeredAt: '2026-11-10T00:00:00Z', phone: '199****1234',
      entitlements: ['PERSONAL'], balances: { personal: 80, team: 15 },
      spentPoints: 75, spentAmountCny: '0.075',
    }] });
    if (url.includes('/account-management/referrals?')) return Response.json({
      items: [{ userId: 'referred-a', displayName: '受邀用户', registeredAt: '2026-11-10T00:00:00Z', rewardPoints: 23 }], hasMore: false,
    });
    if (url.endsWith('wechat-demo?userId=id-a')) return Response.json({ account: {
      userId: 'id-a', phone: '199****1234', lastLogin: null, wechatBound: true,
      balances: { personal: 80, team: 15 }, grants: [], orders: [],
      referrals: { registrations: 2, earnedPoints: 23 },
      ledger: [{ eventId: 'referral-a', kind: 'REFERRAL', orderId: null, teamId: null, points: 23, paidAt: '2026-11-10T00:00:00Z' }],
    } });
    if (url.endsWith('wechat-demo?userId=id-b')) return Response.json({ account: null });
    if (url.endsWith('payment?userId=id-a')) return Response.json({
      enabled: true, balance: 4093, grants: [{ organizationId: 'org-a', edition: 'PERSONAL' }],
      ledger: [
        { id: 'points-a', delta: 100, orderId: 'order-a', recordedAt: '2026-11-10T00:00:00Z' },
        { id: 'welcome-a', delta: 2000, orderId: null, recordedAt: '2026-11-10T00:00:00Z' },
        { id: 'referral-b', delta: 2000, orderId: null, kind: 'REFERRAL', recordedAt: '2026-11-10T00:00:00Z' },
        { id: 'ai-a', delta: -7, orderId: null, recordedAt: '2026-11-10T00:00:00Z' },
      ],
      orders: [{ id: 'order-a', kind: 'POINTS', amountFen: 1234, points: 100, state: 'FULFILLED',
        createdAt: '2026-11-10T00:00:00Z', expiresAt: '2026-11-11T00:00:00Z', paidAt: '2026-11-10T00:00:00Z' }],
    });
    if (url.endsWith('payment?userId=id-b')) return Response.json({ enabled: false, balance: 0, grants: [], ledger: [], orders: [] });
    if (url.includes('/product-accounts/consumption?')) return Response.json({ items: [{
      id: 'consumption-a', at: '2026-11-10T00:00:00Z', operation: 'CHAT', delivered: true, ruleRevision: 1,
      estimatedPoints: 7, deductedPoints: 7, deductedAmountCny: '0.007', totalAmountCny: '0.007',
      modelAmountCny: '0.007', platformAmountCny: '0.000', modelCalls: [], platformDeliveries: [],
      settlementMode: 'LIVE', settlementStatus: 'APPLIED',
    }], hasMore: false });
    return Response.json({ items: rows, total: 2 });
  });
  vi.stubGlobal('fetch', fetcher);
  const wrapper = mount(ProductAccounts, { props: { country: 'CN', wechatDetails: true } });
  try {
    await flushPromises();
    expect(wrapper.findAll('table')).toHaveLength(1);
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(wrapper.get('table').text()).toContain('注册日期');
    expect(wrapper.get('table').text()).toContain('¥0.075');
    await wrapper.get('button[aria-label="查看甲的详情"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('199****1234');
    await wrapper.findAll('dialog nav button').find(button => button.text() === '推荐用户')!.trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('2 人');
    expect(wrapper.get('dialog').text()).toContain('受邀用户');
    await wrapper.findAll('dialog nav button').find(button => button.text() === '消费记录')!.trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog[open]').text()).toContain('80 / 15 点');
    expect(wrapper.get('dialog').text()).toContain('推荐注册奖励');
    expect(wrapper.get('dialog').text()).toContain('已实际扣点');
    expect(fetcher.mock.calls.some(([url]) => url.includes('/product-accounts/payment?'))).toBe(false);
    await wrapper.findAll('dialog nav button').find(button => button.text() === '支付与源力点')!.trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('4,093 点');
    expect(wrapper.get('dialog').text()).toContain('¥12.34');
    expect(wrapper.get('dialog').text()).toContain('个人 OEM');
    expect(wrapper.get('dialog').text()).toContain('+100 点');
    expect(wrapper.get('dialog').text()).toContain('+2,000 点');
    expect(wrapper.get('dialog').text()).toContain('首次登录赠送');
    expect(wrapper.get('dialog').text()).toContain('推荐注册奖励');
    expect(wrapper.get('dialog').text()).toContain('联网 AI 扣点');
    await wrapper.get('dialog button').trigger('click');
    await wrapper.get('button[aria-label="查看乙的详情"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog[open]').text()).toContain('待激活');
    expect(wrapper.get('dialog').text()).toContain('没有微信或支付记录');
    expect(wrapper.get('dialog').text()).not.toContain('199****1234');
    await wrapper.findAll('dialog nav button').find(button => button.text() === '支付与源力点')!.trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('暂无支付订单');
    expect(wrapper.get('dialog').text()).not.toContain('order-a');
    expect(fetcher.mock.calls.map(([url]) => url).filter(url => url.includes('/product-accounts/payment?'))).toEqual([
      '/api/v2/admin/product-accounts/payment?userId=id-a',
      '/api/v2/admin/product-accounts/payment?userId=id-b',
    ]);
    expect(fetcher.mock.calls.map(([url]) => url).filter(url => url.includes('wechat-demo'))).toEqual([
      '/api/v2/admin/product-accounts/wechat-demo?userId=id-a',
      '/api/v2/admin/product-accounts/wechat-demo?userId=id-b',
    ]);
  } finally {
    wrapper.unmount();
    if (originalModal) Object.defineProperty(prototype, 'showModal', originalModal);
    else Reflect.deleteProperty(prototype, 'showModal');
    if (originalClose) Object.defineProperty(prototype, 'close', originalClose);
    else Reflect.deleteProperty(prototype, 'close');
  }
});
