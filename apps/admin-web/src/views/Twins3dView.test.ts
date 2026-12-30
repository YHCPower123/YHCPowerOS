// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { nextTick, ref, shallowRef } from 'vue';
import { sampleProjects, shippedTwins } from '../../../../packages/ui-components/src/model3d/twins';
import { catalogFetch } from '../lib/acceptanceSession';
import { pagePartShell } from '../lib/pageParts';
import Twins3dView from './Twins3dView.vue';

vi.mock('../lib/acceptanceSession', async original => ({ ...await original<object>(), catalogFetch: vi.fn() }));

it('shows the twins as cards, gives a project to one twin only and lists what users made', async () => {
  const saved: unknown[] = [];
  const state = { countryCode: 'CN', ruleKey: 'TWINS_3D', revision: 1, draft: null, published: { twins: shippedTwins }, publishedRevision: 1, publishedAt: null, monthWeights: null };
  vi.mocked(catalogFetch).mockImplementation(async (url, init) => {
    if (String(url).endsWith('/admin/twins-3d')) return new Response(JSON.stringify({ items: [{ name: '一厂', site: 'pv', user: '用户甲', updatedAt: '2026-12-30T04:00:00Z' }] }));
    if (init?.method === 'PUT') { const body = JSON.parse(String(init.body)); saved.push(body.content); return new Response(JSON.stringify({ ...state, revision: 2, draft: body.content })); }
    return new Response(JSON.stringify(String(url).includes('/history') ? { items: [] } : state));
  });
  const part = ref(''), view = mount(Twins3dView, { global: { provide: { [pagePartShell as symbol]: { part, parts: shallowRef([]), open: (key: string) => { part.value = key; } } }, stubs: { TwinPicture: true } } });
  await flushPromises();
  expect(view.findAll('[data-twin]')).toHaveLength(2);
  expect(view.get('[data-twin=example-factory]').text()).toContain('工厂光储充综合示例');
  expect(view.get('[data-user-twins] tbody').text()).toContain('用户甲');
  await view.get('[data-add-twin]').trigger('click'); await nextTick();
  await view.get('[data-twin-name]').setValue('综合工厂'); await view.get('[data-twin-site]').setValue('storage');
  const project = sampleProjects[1]!.id;
  expect(view.text()).toContain('现在用“光储充工厂”');
  await view.get(`input[value="${project}"]`).setValue(true);
  await view.get('[data-save]').trigger('click'); await flushPromises();
  const [{ twins }] = saved as [{ twins: { name: string; site: string; projects: string[] }[] }];
  expect(twins.filter(twin => twin.projects.includes(project)).map(twin => [twin.name, twin.site])).toEqual([['综合工厂', 'storage']]);
});
