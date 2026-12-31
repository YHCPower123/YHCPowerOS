import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TeamLibrary from './TeamLibrary.vue';
import TeamWallet from './TeamWallet.vue';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
enableAutoUnmount(afterEach);
beforeEach(() => { invoke.mockReset(); });
const calls = () => invoke.mock.calls.filter(([name]) => name === 'account_team').map(([, args]) => [args.method, args.tail, args.body]);

const line = { id: 'l', kind: 'SPEND', points: -30, balance: 970, member: '李四', operation: 'chat', note: null, at: '2026-12-31T17:00:00Z' };
const members = [{ id: 'o', name: '张三', role: 'OWNER', used: 0, limit: null, ownLimit: false, left: null }, { id: 'a', name: '王五', role: 'ADMIN', used: 0, limit: 200, ownLimit: false, left: 200 }, { id: 'm', name: '李四', role: 'MEMBER', used: 30, limit: 200, ownLimit: false, left: 170 }];

it('shows a member the balance, the own use and what is left, and nothing of others', async () => {
  invoke.mockResolvedValue({ wallet: { balance: 100, me: { used: 30, limit: 200, left: 170 }, lines: [line] } });
  const page = mount(TeamWallet, { props: { epoch: 1, role: 'MEMBER', people: 'x' } });
  await flushPromises();
  expect(page.get('[data-team-balance]').text()).toBe('100');
  expect(page.get('[data-team-left]').text()).toBe('100');   // Never more than there is.
  expect(page.find('[data-team-default]').exists() || page.find('[data-team-use]').exists()).toBe(false);
  expect(page.get('[data-team-lines]').text()).toContain('AI 对话');
});

it('lets who manages the team set the limits: none, an amount, or no team points at all', async () => {
  invoke.mockResolvedValue({ wallet: { balance: 970, me: { used: 0, limit: 200, left: 200 }, defaultLimit: 200, members, lines: [line] } });
  const page = mount(TeamWallet, { props: { epoch: 1, role: 'ADMIN', people: 'x' } });
  await flushPromises();
  const rows = page.findAll('[data-team-use]');
  // An admin changes members only.
  expect(rows.map(row => row.find('button').exists())).toEqual([false, false, true]);
  await page.get('[data-team-default]').trigger('click');
  await page.get('[data-team-limit] select').setValue('FREE');
  await page.get('[data-team-limit]').trigger('submit');
  await flushPromises();
  await page.findAll('[data-team-use]')[2]!.get('button').trigger('click');
  expect(page.get<HTMLSelectElement>('[data-team-limit] select').element.value).toBe('DEFAULT');
  await page.get('[data-team-limit] select').setValue('NONE');
  await page.get('[data-team-limit]').trigger('submit');
  await flushPromises();
  await page.findAll('[data-team-use]')[2]!.get('button').trigger('click');
  await page.get('[data-team-limit] select').setValue('MOST');
  await page.get('[data-team-limit] input').setValue(50);
  await page.get('[data-team-limit]').trigger('submit');
  await flushPromises();
  expect(calls().slice(1)).toEqual([['PUT', '/wallet', { limit: null }], ['PUT', '/wallet/members/m', { own: true, limit: 0 }], ['PUT', '/wallet/members/m', { own: true, limit: 50 }]]);
});

const id = 'TEAM-00000000-0000-4000-8000-000000000001';
const entry = { id, title: '示例验收要求', summary: '', shown: true, version: 1, updatedAt: '2026-12-31T17:00:00Z', files: 0 };
const library = (manages: boolean, active = true) => ({ manages, active, most: 500, mostFiles: 20, articles: [entry] });
const article = { shown: true, files: [], card: { id, version: 1, title: entry.title, summary: '', categoryId: 'TEAM', kind: 'KNOWLEDGE', sourceVersion: null, publishedAt: entry.updatedAt, layers: [{ id: 'ARTICLE', text: '先看外观。' }], sources: [], externalSource: null } };

it('lets a member read and nothing more', async () => {
  invoke.mockImplementation(async (_name, args) => args.tail === '/knowledge' ? library(false) : article);
  const page = mount(TeamLibrary, { props: { epoch: 1 } });
  await flushPromises();
  expect(['[data-team-article-new]', '[data-team-article-show]'].some(what => page.find(what).exists()) || page.text().includes('删除')).toBe(false);
  await page.get('[data-team-entry] .title').trigger('click');
  await flushPromises();
  expect(page.get('[data-team-article]').text()).toContain('先看外观。');
  expect(page.find('[data-team-article-edit]').exists()).toBe(false);
});

it('adds, changes, hides and removes an article; a change names the version it was written from', async () => {
  invoke.mockImplementation(async (_name, args) => args.tail === '/knowledge' && args.method === 'GET' || args.tail.endsWith('/shown') || args.method === 'DELETE' ? library(true) : article);
  const page = mount(TeamLibrary, { props: { epoch: 1 } });
  await flushPromises();
  await page.get('[data-team-article-new]').trigger('click');
  await page.findAll('[data-team-article-form] input')[0]!.setValue(' 示例验收要求 ');
  await page.get('[data-team-article-form] textarea').setValue('先看外观。');
  await page.get('[data-team-article-form]').trigger('submit');
  await flushPromises();
  await page.get('[data-team-article-edit]').trigger('click');
  await page.get('[data-team-article-form] textarea').setValue('先看外观，再测。');
  invoke.mockRejectedValueOnce('TEAM_ARTICLE_CHANGED');
  await page.get('[data-team-article-form]').trigger('submit');
  await flushPromises();
  // Nothing typed is lost when somebody else was faster.
  expect(page.get('[role="alert"]').text()).toContain('别人刚改过');
  expect(page.get<HTMLTextAreaElement>('textarea').element.value).toBe('先看外观，再测。');
  await page.findAll('[data-team-article-form] button').at(-1)!.trigger('click');
  await page.get('[data-team-article-back]').trigger('click');
  await flushPromises();
  await page.get('[data-team-article-show]').trigger('click');
  await flushPromises();
  await page.findAll('[data-team-entry] button').find(button => button.text() === '删除')!.trigger('click');
  await page.get('[data-team-article-sure]').trigger('click');
  await flushPromises();
  expect(calls().filter(([method]) => method !== 'GET')).toEqual([
    ['POST', '/knowledge', { title: '示例验收要求', summary: '', text: '先看外观。' }],
    ['PUT', `/knowledge/${id}`, { title: '示例验收要求', summary: '', text: '先看外观，再测。', expectedVersion: 1 }],
    ['PUT', `/knowledge/${id}/shown`, { shown: false }], ['DELETE', `/knowledge/${id}`, null]]);
});

it('offers no writing once the team edition has ended', async () => {
  invoke.mockResolvedValue(library(true, false));
  const page = mount(TeamLibrary, { props: { epoch: 1 } });
  await flushPromises();
  expect(page.find('[data-team-article-new]').exists()).toBe(false);
  expect(page.get('[data-team-entry]').text()).toContain('隐藏');
});
