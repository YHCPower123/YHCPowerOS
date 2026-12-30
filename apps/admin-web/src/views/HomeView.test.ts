import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import HomeView from './HomeView.vue';

const answers: Record<string, unknown> = {
  overview: { drafts: [{ page: 'tou', count: 2 }], latestMonths: [], recent: [] },
  'business-summary': { users: { total: 1234, waiting: 3, today: 2, month: 40, signedIn: 90 }, gifts: { totalFen: 398000, monthFen: 990, count: 2 }, withdrawals: { waiting: 1, waitingFen: 5000 },
    payments: { totalFen: 1234500, orders: 12, todayFen: 0, monthFen: 99900, monthTopUpFen: 50000, monthOrders: 3, refundedFen: 0 },
    days: [{ day: '2026-12-22', users: 1, paidFen: 0 }, { day: '2026-12-23', users: 2, paidFen: 99900 }] },
  'system-health': { startedAt: new Date().toISOString(), database: { ready: false, answerMs: null, sizeBytes: null }, disk: { ready: true, usedPercent: 30, freeBytes: 2 ** 34 }, backup: null },
};
function render(profile: object) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const name = String(input).split('?')[0]!.split('/').at(-1)!; asked.push(name);
    return new Response(JSON.stringify(answers[name] ?? {}), { status: answers[name] ? 200 : 404, headers: { 'content-type': 'application/json' } });
  }));
  return { asked, wrapper: mount(HomeView, { global: { provide: { adminProfile: ref(profile), openAdminPage: () => undefined } } }) };
}
afterEach(() => vi.unstubAllGlobals());

it('sums up users, payments and the system for the owner', async () => {
  const { wrapper } = render({ owner: true, roles: [] });
  await flushPromises();
  expect(wrapper.get('[data-business]').text()).toContain('1,234 人');
  expect(wrapper.get('[data-business]').text()).toContain('¥999.00');
  expect(wrapper.findAll('[data-daily-bars]')).toHaveLength(2);
  expect(wrapper.get('[data-system]').text()).toContain('连不上');
  expect(wrapper.get('[data-system]').text()).toContain('未接入');
  wrapper.unmount();
});

it('never asks for accounts, money or the system on behalf of other staff', async () => {
  const { wrapper, asked } = render({ owner: false, roles: ['DATA'] });
  await flushPromises();
  expect(asked).toEqual(['overview']);
  expect(wrapper.text()).toContain('分时时段');
  wrapper.unmount();
});

it('says when users got no map today, only to those who can change it', async () => {
  const before = answers.overview;
  answers.overview = { ...before as object, mapRefused: true };
  const owner = render({ owner: true, roles: [] }).wrapper, other = render({ owner: false, roles: ['DATA'] }).wrapper;
  await flushPromises();
  expect(owner.get('[data-map-refused]').text()).toContain('用量已满');
  expect(other.find('[data-map-refused]').exists()).toBe(false);
  answers.overview = before; owner.unmount(); other.unmount();
});
