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
  expect(w.text()).toContain('桌面端已关闭，网页端已关闭');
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

it('turns the hall on and off for one client, at once, and never sends out the draft of somebody else', async () => {
  const w = await open('switch'), press = async (to: string) => { await w.get(`[data-switch=desktop] [data-value=${to}]`).trigger('click'); await flushPromises(); };
  state = { ...state, draft: rule('hidden') };
  await press('open');
  expect(w.get('[role=alert]').text()).toContain('还没发布的修改');
  expect(sent).toEqual([]);
  state = { ...state, draft: null };
  await press('open');
  expect(sent.map(([method]) => method)).toEqual(['PUT', 'POST']);
  expect((sent[0]![2] as { content: ReturnType<typeof rule> }).content.modules).toEqual({ knowledge: { desktop: 'everyone', web: 'everyone' }, 'project-hall': { desktop: 'everyone', web: 'hidden' } });
  expect(w.get('[role=status]').text()).toContain('已打开，桌面端');
  expect(w.findAll('[name=who-desktop] option').map(row => row.text())).toEqual(['所有人可用']);
  await press('closed');
  expect(w.get('[role=status]').text()).toContain('已关闭');
  expect(w.find('[name=who-desktop]').exists()).toBe(false);
  expect(sent).toHaveLength(4);
});

it('can close a module even when no rule hides any more', async () => {
  state = { ...state, published: { ...rule('everyone'), rules: rule('everyone').rules.slice(0, 1) } };
  const w = mount(ProjectHallView);
  await flushPromises();
  await w.get('[data-switch=desktop] [data-value=closed]').trigger('click'); await flushPromises();
  const content = (sent[0]![2] as { content: ReturnType<typeof rule> }).content;
  expect(content.modules['project-hall']).toEqual({ desktop: 'closed', web: 'everyone' });
  expect(content.rules[1]).toMatchObject({ key: 'closed', levels: levels('HIDE') });
});
