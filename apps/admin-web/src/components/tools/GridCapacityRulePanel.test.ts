import { flushPromises, mount } from '@vue/test-utils';
import type { Component } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import release from '../../../../../tests/fixtures/calculation-rules-current.json';
import GridCapacityRulePanel from './GridCapacityRulePanel.vue';
import MonthEnergyRulePanel from './MonthEnergyRulePanel.vue';

const { gridCapacity: published, monthWeights } = release;
function server() {
  const state = { countryCode: 'CN', ruleKey: 'GRID_CAPACITY', revision: 1, draft: null as unknown, published: published as unknown,
    publishedRevision: 1, publishedAt: '2026-12-22T00:00:00Z', monthWeights };
  const calls: [string, string, any][] = [];
  const history = () => [{ publishedRevision: 1, content: published, note: '首次发布', publishedBy: null, publishedAt: state.publishedAt }];
  let refusal: string | null = null;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET', body = init.body ? JSON.parse(String(init.body)) : null, path = String(url).split('?')[0]!;
    if (!path.includes('/calculation-rules/')) return new Response('{}', { status: 404 });
    if (method !== 'GET') calls.push([method, path.split('/').at(-1)!, body]);
    if (method !== 'GET' && refusal) return new Response(JSON.stringify({ detail: refusal }), { status: 422 });
    if (path.endsWith('/history')) return new Response(JSON.stringify({ items: history() }));
    if (method !== 'GET') state.revision++;
    if (path.endsWith('/draft')) state.draft = body.content;
    if (path.endsWith('/publish')) { state.published = state.draft; state.draft = null; state.publishedRevision++; }
    return new Response(JSON.stringify(state));
  }));
  return { calls, refuse: (detail: string) => { refusal = detail; } };
}
async function open(part: string, panel: Component = GridCapacityRulePanel) {
  const view = mount(panel); await flushPromises();
  if (part) await view.get(`[data-part=${part}]`).trigger('click');
  return view;
}
afterEach(() => vi.unstubAllGlobals());

it('compares a changed size with the published rule, saves it as a draft and publishes only after confirmation', async () => {
  const { calls } = server(), view = await open('transformer');
  expect(view.get('[data-before]').text()).toBe('1600 kVA');
  await view.get('[data-tiers]').setValue('315，500，630，800，1000，1250，2000');
  expect(view.get('[data-before]').text()).toBe('1600 kVA');expect(view.get('[data-after]').text()).toBe('2000 kVA');
  expect(view.emitted('guard')!.at(-1)).toEqual([true]);
  await view.get('[data-save]').trigger('click'); await flushPromises();
  expect(calls[0]).toMatchObject(['PUT', 'draft', { expectedRevision: 1, content: { COMMERCIAL_INDUSTRIAL: { tiers: ['315', '500', '630', '800', '1000', '1250', '2000'] } } }]);
  expect(calls[0]![2].content.UTILITY_SCALE).toEqual(published.UTILITY_SCALE);
  await view.get('[data-publish]').trigger('click'); expect(calls).toHaveLength(1);
  await view.get('[data-note]').setValue('去掉不用的档位'); await view.get('[data-confirm-publish]').trigger('click'); await flushPromises();
  expect(calls[1]).toEqual(['POST', 'publish', { expectedRevision: 2, note: '去掉不用的档位' }]);
  expect(view.text()).toContain('已发布第 2 版'); expect(view.find('[data-draft-tag]').exists()).toBe(false);
});
it('shows why a rule was refused and keeps what was typed', async () => {
  const api = server(), view = await open('transformer');
  await view.get('[data-factor]').setValue('abc'); await view.get('[data-save]').trigger('click'); await flushPromises();
  expect(api.calls).toHaveLength(0); expect(view.get('[role=alert]').text()).toContain('工商业系数');
  api.refuse('CALCULATION_RULE_INVALID:档位必须大于 0，并从小到大排列，不能重复');
  await view.get('[data-factor]').setValue('4'); await view.get('[data-tiers]').setValue('500 315'); await view.get('[data-save]').trigger('click'); await flushPromises();
  expect(view.get('[role=alert]').text()).toContain('从小到大排列'); expect((view.get('[data-factor]').element as HTMLInputElement).value).toBe('4');
});
it('tries out households and step-up stations in their own units', async () => {
  server(); const household = await open('household');
  await household.get('[data-trial]').setValue('1.2');
  expect(household.get('[data-after]').text()).toBe('16 kW');
  const view = await open('station');
  await view.get('[data-trial]').setValue('120');
  expect(view.get('[data-after]').text()).toBe('110 kV（也可用 220 kV），150000 kVA');
});
it('extends one month by the published weights and leaves their maintenance to the load schedule', async () => {
  server(); const view = await open('', MonthEnergyRulePanel);
  expect(view.findAll('[data-weight]')).toHaveLength(12); expect(view.get('[data-annual]').text()).toBe('120 万度');
});
