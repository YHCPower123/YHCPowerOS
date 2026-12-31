import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { loadRegions } from '../../../../../packages/ui-components/src/map/regions';
import PostReviewPanel from './PostReviewPanel.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
// All numbers are invented.
const setting = { nearBps: 500, farBps: 1500, minProjects: 3 };
function page(owner = true, rows = [{ region: '440000', projects: 6, low: 875_000, ratio: 950_000, high: 1_125_000, factor: 900_000, suggested: 855_000 }] as Record<string, unknown>[]) {
  const calls: [string, string, unknown][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://t');
    calls.push([init?.method ?? 'GET', url.pathname.split('/admin/')[1]! + url.search, init?.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json(init?.method === 'PUT' ? { setting } : { setting, region: url.searchParams.get('region'), kind: url.searchParams.get('kind'), tooFew: 2, rows });
  });
  return { calls, w: mount(PostReviewPanel, { global: { provide: { adminProfile: ref({ owner }) } } }) };
}
const settle = async () => { await loadRegions(); await flushPromises(); await flushPromises(); };

it('shows the regions as a reference and offers nothing that writes into the resource data', async () => {
  const { w, calls } = page();
  await settle();
  expect(calls[0]).toEqual(['GET', 'post-review?region=&kind=PV', undefined]);
  const row = w.get('[data-region="440000"]').text();
  for (const text of ['广东', '95.0%', '87.5% ～ 112.5%', '0.9000', '0.8550', '6 个项目']) expect(row).toContain(text);
  expect(w.get('[data-only-reference]').text()).toContain('系统不会把这些数字写进');
  expect(w.get('[data-too-few]').text()).toContain('另有 2 个地区');
  expect(w.findAll('button').map(button => button.text()).filter(text => /采用|写入|复制|发布/.test(text))).toEqual([]);
  await w.get('[data-open]').trigger('click');
  await settle();
  expect(calls.at(-1)![1]).toBe('post-review?region=440000&kind=PV');
  expect(w.get('[data-region="440000"]').text()).toContain('没有写明下一级地区');
});
it('goes straight to the districts where there are no cities', async () => {
  const { w, calls } = page(true, [{ region: '110000', projects: 3, ratio: 900_000 }]);
  await settle();
  expect(w.get('[data-region="110000"]').text()).toContain('90.0%');
  expect(w.get('[data-region="110000"]').text()).not.toMatch(/～|NaN|undefined/);
  expect(w.get('[data-few]').text()).toContain('不到 5 个项目');
  await w.get('[data-open]').trigger('click');
  await settle();
  expect(calls.at(-1)![1]).toBe('post-review?region=110000&kind=PV&counties=true');
});
it('lets only the owner change the limits, and checks them', async () => {
  const other = page(false);
  await settle();
  expect(other.w.find('[data-setting-edit]').exists()).toBe(false);
  const { w, calls } = page();
  await settle();
  await w.get('[data-setting-edit]').trigger('click');
  await w.get('[data-projects]').setValue(1);
  await w.get('[data-setting-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('2 到 100');
  await w.get('[data-projects]').setValue(5);
  await w.get('[data-near]').setValue(4.5);
  await w.get('[data-setting-form]').trigger('submit');
  await settle();
  expect(calls.find(([method]) => method === 'PUT')).toEqual(['PUT', 'post-review/setting', { nearBps: 450, farBps: 1500, minProjects: 5 }]);
});
