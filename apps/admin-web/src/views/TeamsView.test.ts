import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import TeamsView from './TeamsView.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

const team = { id: 't1', name: '某某新能源', owner: '张三', members: 18, seats: 20, extraSteps: 0, active: true, createdAt: '2026-12-01T02:00:00Z', points: 1234 };
const list = { teams: [team], more: false, page: 1, included: 20, step: 10 };

it('lists the teams and gives one of them more seats', async () => {
  const sent: [string, string, unknown][] = [];
  const answers: object[] = [list, { ...list, teams: [{ ...team, seats: 40, extraSteps: 2 }] }];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.method) sent.push([init.method, String(input).split('/admin/')[1]!, JSON.parse(String(init.body))]);
    return Response.json(answers.shift());
  });
  const page = mount(TeamsView);
  await flushPromises();
  expect(page.get('[data-team]').text()).toContain('18 / 20');
  await page.get('[data-seats]').trigger('click');
  await page.get('[data-seats-form] input').setValue(2);
  expect(page.get('[data-seats-form]').text()).toContain('共 40 人');
  await page.get('[data-seats-form]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['PUT', 'teams/t1', { extraSteps: 2 }]]);
  expect(page.get('[role="status"]').text()).toBe('已把“某某新能源”的名额改为 40 人。');
  expect(page.get('[data-team]').text()).toContain('18 / 40');
});

it('enters points into the wallet of a team after a second look, and once only when it is sent again', async () => {
  const sent: { entryId: string; points: number; note: string }[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (!String(input).endsWith('/t1/points')) return Response.json(list);
    if (!init?.method) return Response.json({ balance: 1234, lines: [] });
    sent.push(JSON.parse(String(init.body)));
    if (sent.length === 1) throw new TypeError('offline');
    return Response.json({ balance: 1222, lines: [{ id: 'l', kind: 'ADMIN', points: -12, balance: 1222, member: null, note: '登记错了', staff: '示例负责人', at: '2026-12-31T02:00:00Z' }] });
  });
  const page = mount(TeamsView);
  await flushPromises();
  expect(page.get('[data-team]').text()).toContain('1,234');
  await page.get('[data-points]').trigger('click');
  await flushPromises();
  const form = page.get('[data-points-form]');
  await form.get('select').setValue('TAKE');
  await form.get('input[type="number"]').setValue(12);
  await form.get('input[maxlength]').setValue('登记错了');
  await form.trigger('submit');
  expect(sent).toEqual([]);
  expect(form.text()).toContain('确定给“某某新能源”扣减 12 点吗？');
  await form.trigger('submit');
  await flushPromises();
  expect(page.get('[role="alert"]').text()).toContain('暂时连不上服务器');
  await form.trigger('submit');
  await form.trigger('submit');
  await flushPromises();
  expect(sent.map(({ points, note }) => [points, note])).toEqual([[-12, '登记错了'], [-12, '登记错了']]);
  expect(sent[0]!.entryId).toBe(sent[1]!.entryId);
  expect(page.get('[data-balance]').text()).toBe('1,222');
  expect(page.get('[data-point-line]').text()).toContain('示例负责人');
});

it('says how teams come about while there is none', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ ...list, teams: [] }));
  const page = mount(TeamsView);
  await flushPromises();
  expect(page.text()).toContain('在桌面端自己建立团队');
});
