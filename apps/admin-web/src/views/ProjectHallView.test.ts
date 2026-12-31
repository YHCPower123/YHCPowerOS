// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const fetcher = vi.hoisted(() => vi.fn());
vi.mock('../lib/acceptanceSession', () => ({ catalogFetch: fetcher }));
import ProjectHallView from './ProjectHallView.vue';

const levels = (level: string) => ({ VISITOR: level, REGISTERED: level, OEM: level, TEAM_OEM: level });
const rule = (key: string) => ({ tiers: {}, addOn: {}, rules: [{ key: 'everyone', name: '所有人可用', levels: levels('USE') }, { key: 'hidden', name: '不显示', levels: levels('HIDE') }],
  modules: { knowledge: { desktop: 'everyone', web: 'everyone' }, 'project-hall': { desktop: key, web: key } } });
let state: Record<string, unknown>, grants: Record<string, unknown>[], sent: [string, string, unknown][];
beforeEach(() => {
  state = { revision: 4, draft: null, published: rule('hidden'), publishedRevision: 3, publishedAt: '2026-12-30T00:00:00Z' }; grants = []; sent = [];
  fetcher.mockReset().mockImplementation(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null, method = init.method ?? 'GET';
    if (method !== 'GET') sent.push([method, url, body]);
    if (url.includes('/product-accounts')) return Response.json({ items: [{ userId: 'u-1', displayName: '演示用户', phone: '' }], total: 1 });
    if (url.includes('/project-hall/')) {
      if (method === 'PUT') grants = [{ userId: 'u-1', name: '演示用户', ended: false, changedBy: '负责人', ...body }];
      if (method === 'DELETE') grants = [];
      return Response.json({ grants });
    }
    if (method === 'PUT') state = { ...state, revision: 5, draft: body.content };
    if (url.includes('/publish')) state = { ...state, revision: 6, draft: null, published: state.draft };
    return Response.json(state);
  });
});
async function open(part: string) {
  const w = mount(ProjectHallView);
  await flushPromises();
  expect(w.text()).toContain('桌面端：不显示，网页端：不显示');
  await w.get(`[data-part=${part}]`).trigger('click');
  await flushPromises();
  return w;
}

it('opens the hall for one account and closes it again', async () => {
  const w = await open('accounts');
  await w.get('form').trigger('submit'); await flushPromises();
  await w.get('[data-choose]').trigger('click');
  await w.get('[name=until]').setValue('2027-01-31');
  await w.get('[data-grant]').trigger('submit'); await flushPromises();
  expect(sent).toEqual([['PUT', '/api/v2/admin/project-hall/grants/u-1', { until: '2027-01-31', note: '' }]]);
  expect(w.get('[data-granted]').text()).toContain('2027-01-31');
  await w.get('[data-stop]').trigger('click'); await flushPromises();
  expect(w.find('[data-granted]').exists()).toBe(false);
});

it('changes only the hall in the shared rule, and never sends out the draft of somebody else', async () => {
  const w = await open('range');
  await w.get('[name=web]').setValue('everyone');
  state = { ...state, draft: rule('hidden') };
  await w.get('[data-range]').trigger('submit'); await flushPromises();
  expect(w.get('[role=alert]').text()).toContain('还没发布的修改');
  expect(sent).toEqual([]);
  state = { ...state, draft: null };
  await w.get('[data-range]').trigger('submit'); await flushPromises();
  expect(sent.map(([method]) => method)).toEqual(['PUT', 'POST']);
  expect((sent[0]![2] as { content: ReturnType<typeof rule> }).content.modules).toEqual({ knowledge: { desktop: 'everyone', web: 'everyone' }, 'project-hall': { desktop: 'hidden', web: 'everyone' } });
  expect(w.get('[role=status]').text()).toContain('已保存');
});
