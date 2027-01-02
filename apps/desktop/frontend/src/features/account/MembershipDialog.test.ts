import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
import MembershipDialog from './MembershipDialog.vue';

const offers = [{ sku: 'PERSONAL_MONTHLY', kind: 'PERSONAL_MONTHLY', amountFen: 1290, points: 9000 }, { sku: 'PERSONAL', kind: 'PERSONAL', amountFen: 88_000, points: 50_000 },
  { sku: 'TEAM', kind: 'TEAM', amountFen: 298_000, points: 50_000 }];
const view = (grants: object[] = []) => ({ enabled: true, balance: 0, offers, orders: [], grants });
const reader = { epoch: 1, connected: true, user: { userId: 'u' } } as never;
const open = (account: unknown = reader, request = { feature: '内部结构' }) => mount(MembershipDialog, { props: { request, account: account as never }, attachTo: document.body });
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { invoke.mockReset(); document.body.innerHTML = ''; });

it('offers every edition at the price of the platform and opens the checkout', async () => {
  invoke.mockResolvedValue(view());
  const page = open(); await flushPromises();
  expect(page.text()).toContain('内部结构仅对会员开放');
  expect(page.findAll('[data-edition]').map(card => card.get('strong').text())).toEqual(['¥12.90', '¥880', '¥2,980']);
  await page.get('[data-edition=personal] .buy').trigger('click'); await flushPromises();
  expect(page.get('.checkout-summary').text()).toContain('880');
  invoke.mockImplementation(async (_: string, input: { sku?: string }) => input.sku
    ? { ...offers[1], id: 'o', state: 'FULFILLED', qrImage: null, expiresAt: '' } : view([{ edition: 'PERSONAL', active: true }]));
  await page.get('[data-payment-channel=WECHAT]').trigger('click'); await flushPromises();
  expect(page.find('[data-membership-paid]').exists()).toBe(true);
  expect(page.emitted('opened')).toBeUndefined();
  await page.get('[data-membership-paid] button').trigger('click');
  expect(page.emitted('opened')).toHaveLength(1);
  page.unmount();
});

it('asks a visitor to sign in first and lets a member go straight on', async () => {
  const visitor = open({ epoch: 0, connected: false, user: null });
  expect(visitor.get('[data-edition=personal] strong').text()).toBe('¥980');
  await visitor.get('[data-edition=personal] .buy').trigger('click');
  expect(visitor.emitted('login')).toHaveLength(1);
  expect(invoke).not.toHaveBeenCalled();
  visitor.unmount();
  invoke.mockResolvedValue(view([{ edition: 'PERSONAL', active: true }]));
  const member = open(); await flushPromises();
  expect(member.emitted('opened')).toHaveLength(1);
  member.unmount();
  const team = open(reader, { feature: '寻优', team: true } as never); await flushPromises();
  expect(team.emitted('opened')).toBeUndefined();
  expect(team.findAll('[data-edition]')).toHaveLength(1);
  team.unmount();
});

it('shows a visitor how automatic renewal is ended', async () => {
  const page = open({ epoch: 0, connected: false, user: null });
  expect(page.get('[data-auto-renewal]').element.closest('dialog')!.open).toBe(false);
  await page.get('[data-open-renewal]').trigger('click'); await flushPromises();
  const guide = page.get('[data-auto-renewal]');
  expect(guide.element.closest('dialog')!.open).toBe(true);
  expect(guide.text()).toContain('¥9.90／月');
  expect(guide.text()).toContain('关闭扣费服务');
  page.unmount();
});
