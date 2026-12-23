import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import PublicationsView from './PublicationsView.vue';

afterEach(() => vi.unstubAllGlobals());

it('lists every content with its amount, drafts and how users receive it', async () => {
  const row = { key: 'tou', title: '分时时段', group: '基础数据', page: 'tou', delivery: 'COPY', published: 120, drafts: 2,
    lastChangedAt: '2026-12-01T02:30:00+00:00', sequence: 3 };
  const seen: string[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    seen.push(String(input));
    return Response.json({ checkAfterSeconds: 300, items: [row,
      { ...row, key: 'carbon', title: '碳排放因子', page: 'carbon', delivery: 'LIVE', published: 0, drafts: 0, lastChangedAt: null },
      { ...row, key: 'products', title: '产品', group: '产品与场景', page: 'products', drafts: 0 }] });
  });
  const wrapper = mount(PublicationsView);
  await flushPromises();
  expect(seen).toEqual(['/api/v2/admin/publications']);
  expect(wrapper.findAll('h3').map(title => title.text())).toEqual(['基础数据', '产品与场景']);
  const cells = wrapper.findAll('tbody tr').map(line => line.findAll('td').map(cell => cell.text()));
  expect(cells[0]).toEqual(['分时时段', '120 条', '2 份', '2026/12/1 10:30', '发布后自动同步']);
  expect(cells[1]).toEqual(['碳排放因子', '还没有', '', '', '使用时读取最新内容']);
  expect(wrapper.get('a').attributes('href')).toBe('#/tou');
  expect(wrapper.text()).toContain('约 5 分钟内自动更新');
  expect(wrapper.text()).toContain('有 2 份草稿还没有发布');
  wrapper.unmount();
});
