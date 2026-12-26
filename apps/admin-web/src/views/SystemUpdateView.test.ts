import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SystemUpdateView from './SystemUpdateView.vue';

enableAutoUnmount(afterEach);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const current = { release: 'aaaaaaa', version: '0.1.93', builtAt: '2026-12-25T07:00:00Z' };
const available = { release: 'bbbbbbb', version: '0.1.94', builtAt: '2026-12-26T07:00:00Z', publishedAt: '2026-12-26T08:00:00Z', notes: ['电价页面更快'] };
const idle = { state: 'READY', waiting: false, current, previous: { ...current, release: 'ccccccc', version: '0.1.92' }, available, checkedAt: '2026-12-26T08:10:00Z', checkError: null, job: null, history: [] };
const job = { id: '1', action: 'update', release: 'bbbbbbb', version: '0.1.94', fromVersion: '0.1.93', by: '负责人', state: 'RUNNING', step: 'DOWNLOAD', percent: 40, startedAt: '2026-12-26T08:11:00Z', finishedAt: null, message: null };

function server(answers: (object | null)[]) {
  const sent: [string, unknown][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.method === 'POST') sent.push([String(input).split('/system-update')[1]!, init.body ? JSON.parse(String(init.body)) : undefined]);
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    return answer ? Response.json(answer) : new Response('', { status: 502 });
  });
  return sent;
}
const next = async () => { await vi.advanceTimersByTimeAsync(2000); await flushPromises(); };

it('updates after a confirmation and follows it while the site is away', async () => {
  const sent = server([idle, { ...idle, waiting: true }, { ...idle, job }, null, { ...idle, current: available, available: null, job: { ...job, state: 'DONE', step: null, percent: null } }]);
  const page = mount(SystemUpdateView);
  await flushPromises();
  expect(page.text()).toContain('电价页面更快');
  await page.get('[data-update]').trigger('click');
  expect(sent).toEqual([]);
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([['/update', { release: 'bbbbbbb' }]]);
  await next();
  expect(page.get('[data-running]').text()).toMatch(/下载\s*40%/);
  expect(page.get('[data-update]').attributes('disabled')).toBeDefined();
  await next();
  expect(page.text()).toContain('会自动恢复');
  await next();
  expect(page.get('[data-result]').text()).toContain('已更新到 0.1.94');
});

it('goes back to the previous version and says why an update failed', async () => {
  const failed = { ...idle, job: { ...job, state: 'FAILED', message: '签名不对' }, history: [{ ...job, state: 'FAILED', message: '签名不对' }] };
  const sent = server([failed]);
  const page = mount(SystemUpdateView);
  await flushPromises();
  expect(page.get('tbody').text()).toContain('签名不对');
  await page.get('[data-rollback]').trigger('click');
  expect(page.text()).toContain('换回 0.1.92');
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([['/rollback', { release: 'ccccccc' }]]);
});

it('lists the former versions, goes back to one of them and changes how many stay', async () => {
  const space = { versions: 5e8, each: 170 * 1048576, desktop: 0, backups: 0, free: 1048576 * 1000, total: 1e11, needed: 2 * 1024 ** 3 };
  const versions = [{ ...idle.previous, safe: true }, { ...current, release: 'ddddddd', version: '0.1.91', safe: true }, { ...current, release: 'eeeeeee', version: '0.1.90', safe: false }];
  const sent = server([{ ...idle, versions, keep: 5, space }]);
  const page = mount(SystemUpdateView);
  await flushPromises();
  expect(page.get('[data-versions]').text()).toContain('数据库已改动，不能退回');
  expect(page.find('[data-back=eeeeeee]').exists()).toBe(false);
  expect(page.find('[data-rollback]').exists()).toBe(false);
  expect(page.get('[data-short]').text()).toContain('更新至少需要');
  expect(page.get('[data-update]').attributes('disabled')).toBeDefined();
  await page.get('[data-back=ddddddd]').trigger('click');
  expect(page.text()).toContain('换回 0.1.91');
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(page.get('[data-keep-save]').attributes('disabled')).toBeDefined();
  await page.get('[data-keep]').setValue(2);
  expect(page.get('[data-versions]').text()).toContain('会马上删除');
  await page.get('.keep').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['/rollback', { release: 'ddddddd' }], ['/keep', { count: 2 }]]);
});

it('shows both lines and lets the owner choose one', async () => {
  const lines = [{ key: 'gitee', name: 'Gitee', state: 'READY', speed: 3 * 1048576, measuredAt: null }, { key: 'github', name: 'GitHub', state: 'DOWN', speed: null, measuredAt: null }];
  const sent = server([{ ...idle, lines, route: 'auto', job: { ...job, state: 'DONE' } }]);
  const page = mount(SystemUpdateView);
  await flushPromises();
  expect(page.get('[data-lines]').text()).toMatch(/Gitee\s*每秒 3\.0 MB\s*GitHub\s*连不上/);
  await page.get('[data-route=auto]').trigger('click');
  await page.get('[data-route=gitee]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([['/route', { route: 'gitee' }]]);
  expect(page.find('[data-result]').exists()).toBe(false);
});

it('says that a line is slow when the test file does not arrive in time', async () => {
  server([{ ...idle, lines: [{ key: 'github', name: 'GitHub', state: 'READY', speed: 0, measuredAt: null }], route: 'auto' }]);
  const page = mount(SystemUpdateView);
  await flushPromises();
  expect(page.get('[data-lines]').text()).toContain('能连上，但是很慢');
});

it('offers nothing without a working updater', async () => {
  server([{ state: 'MISSING' }]);
  const missing = mount(SystemUpdateView);
  await flushPromises();
  expect(missing.text()).toContain('还没有安装更新助手');
  server([{ ...idle, state: 'SILENT' }]);
  const silent = mount(SystemUpdateView);
  await flushPromises();
  expect(silent.get('[data-update]').attributes('disabled')).toBeDefined();
});

it('lists the files before the update, and names the ones that did not match after it', async () => {
  const files = { total: 5, changed: 2, groups: [{ key: 'web', total: 3, changed: 2 }, { key: 'app', total: 2, changed: 0 }], list: [{ name: 'web/a.js', change: 'NEW' }, { name: 'web/b.js', change: 'CHANGED' }] };
  const offered = { ...idle, available: { ...available, files } };
  server([offered, { ...offered, waiting: true }, { ...offered, job: { ...job, step: 'VERIFY', percent: 60, files: { ...files, checked: 3, wrong: [] } } },
    { ...offered, job: { ...job, state: 'FAILED', step: null, percent: null, message: '有 1 个文件没有下载完整', files: { ...files, checked: 4, wrong: [{ name: 'release/web/b.js', problem: 'DIFFERENT' }] } } }]);
  const page = mount(SystemUpdateView);
  await flushPromises();
  expect(page.get('[data-files]').text()).toContain('这次要更换 2 个文件，新版本共 5 个');
  expect(page.get('[data-files]').text()).toContain('web/a.js 新增');
  await page.get('[data-update]').trigger('click');
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  await next();
  expect(page.get('[data-running] [data-files]').text()).toContain('已经一致 3 个，共 5 个');
  await next();
  expect(page.get('[data-compared]').text()).toContain('比对没有通过');
  expect(page.get('[data-compared]').text()).toContain('release/web/b.js：和发布的不一样');
});
