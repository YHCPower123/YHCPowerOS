import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import TeamsView from './TeamsView.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

const team = { id: 't1', name: '某某新能源', owner: '张三', members: 18, seats: 20, extraSteps: 0, active: true, createdAt: '2026-12-01T02:00:00Z' };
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

it('says how teams come about while there is none', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ ...list, teams: [] }));
  const page = mount(TeamsView);
  await flushPromises();
  expect(page.text()).toContain('在桌面端自己建立团队');
});
