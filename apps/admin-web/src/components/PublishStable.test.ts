import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PublishStable from './PublishStable.vue';

enableAutoUnmount(afterEach);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const ready = { state: 'ON', current: { version: '0.2.36', release: 'aaaaaaa' }, stable: { version: '0.2.35', release: 'ccccccc', publishedAt: '2026-12-27T13:58:08Z' }, run: null, blocked: null };
const run = { version: '0.2.36', state: 'RUNNING', step: 'SIGN', startedAt: '2026-12-27T16:00:00Z', address: 'https://github.com/x' };
function server(answers: object[]) {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
    if (init?.method === 'POST') sent.push(JSON.parse(String(init.body)));
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    return Response.json(answer, { status: 'detail' in answer ? 409 : 200 });
  });
  return sent;
}

it('publishes after a confirmation and follows it to the end', async () => {
  const sent = server([ready, { ...ready, run, blocked: 'RUNNING' }, { ...ready, stable: { ...ready.current, publishedAt: null }, run: { ...run, state: 'DONE', step: null }, blocked: 'PUBLISHED' }]);
  const page = mount(PublishStable);
  await flushPromises();
  await page.get('[data-publish-start]').trigger('click');
  expect(sent).toEqual([]);
  expect(page.get('.confirm').text()).toContain('0.2.36（aaaaaaa）');
  await page.get('[data-publish-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([{ release: 'aaaaaaa' }]);
  expect(page.get('[data-run]').text()).toContain('正在签名并发布');
  expect(page.get('[data-publish-start]').attributes('disabled')).toBeDefined();
  await vi.advanceTimersByTimeAsync(5000); await flushPromises();
  expect(page.get('[data-run]').text()).toContain('发布成功');
  expect(page.get('[data-publish-start]').attributes('disabled')).toBeDefined();
});

it('says why it cannot publish, and is not there on other sites', async () => {
  server([{ ...ready, blocked: 'DESKTOP_FAILED' }]);
  const page = mount(PublishStable);
  await flushPromises();
  expect(page.get('[data-blocked]').text()).toContain('没有通过制作或安装测试');
  expect(page.get('[data-publish-start]').attributes('disabled')).toBeDefined();
  server([{ state: 'OFF' }]);
  const other = mount(PublishStable);
  await flushPromises();
  expect(other.find('section').exists()).toBe(false);
});

it('leads to the place for the token and names a refused one', async () => {
  server([{ state: 'NO_TOKEN' }]);
  const open = vi.fn(), page = mount(PublishStable, { global: { provide: { openAdminPage: open } } });
  await flushPromises();
  await page.get('[data-settings]').trigger('click');
  expect(open).toHaveBeenCalledWith('site-config', 'publish');
  server([{ detail: 'PUBLISH_TOKEN' }]);
  const refused = mount(PublishStable);
  await flushPromises();
  expect(refused.get('[role=alert]').text()).toContain('换一个新的');
});
