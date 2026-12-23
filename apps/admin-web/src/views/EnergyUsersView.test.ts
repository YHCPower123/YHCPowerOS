// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import EnergyUsersView from './EnergyUsersView.vue';
import { catalogFetch } from '../lib/acceptanceSession';

vi.mock('../lib/acceptanceSession', async original => ({ ...await original<object>(), catalogFetch: vi.fn() }));

it('lists how much each user manages, page by page, and starts a search at the first page', async () => {
  const read = vi.mocked(catalogFetch);
  read.mockImplementation(async url => new Response(JSON.stringify(String(url).includes('search=%E7%94%B2') ? { users: 0, companies: 0, parks: 0, items: [] } : {
    users: 21, companies: 40, parks: 3, items: [{ userId: 'u', displayName: '用户甲', companies: 2, parks: 1, updatedAt: '2026-12-23T04:00:00Z' }] })));
  const view = mount(EnergyUsersView); await flushPromises();
  expect(view.text()).toContain('21 个用户'); expect(view.get('tbody').text()).toContain('用户甲'); expect(view.get('tbody').text()).toContain('12:00');
  await view.get('[data-page-next]').trigger('click'); await flushPromises();
  expect(String(read.mock.lastCall![0])).toContain('offset=20');
  await view.get('input').setValue('甲'); await view.get('form').trigger('submit'); await flushPromises();
  expect(String(read.mock.lastCall![0])).toContain('offset=0');
  expect(view.text()).toContain('没有找到');
  read.mockResolvedValue(new Response('{}', { status: 503 }));
  await view.get('form').trigger('submit'); await flushPromises();
  expect(view.get('[role=alert]').text()).toContain('暂时无法读取');
});
