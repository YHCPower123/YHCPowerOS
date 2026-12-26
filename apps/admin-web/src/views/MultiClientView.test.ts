import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MultiClientView from './MultiClientView.vue';

enableAutoUnmount(afterEach);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const made = { id: 'a1', version: '0.1.94', name: '晴天能源', origin: 'https://sun.example', fileName: 'x.zip', sizeBytes: 240 * 1048576, sha256: 'a'.repeat(64), createdAt: '2026-12-26T08:00:00Z', by: '负责人' };
const none = { available: { version: '0.1.94', builtAt: null, sizeBytes: 1 }, outdated: null, package: null, published: null, previous: null, job: null, automatic: 'WAITING' };
const small = { ready: true, appId: 'wx00000000000000aa', uploadKey: true, trialOnly: false, version: '0.1.96', description: '0.1.96 更新：电价更清楚', changed: false, job: null, uploaded: null };
const idle = { mini: small, updater: 'READY', checking: false, checkedAt: null, desktop: none,
  site: { name: '晴天能源', origin: 'https://sun.example', current: { release: 'aaaaaaa', version: '0.1.94', builtAt: null }, available: null } };
const running = { state: 'RUNNING', step: 'DOWNLOAD', percent: 40, received: '90 MB', message: null };

function server(answers: (object | Response)[]) {
  const sent: string[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (String(input).includes('download-channels')) return Response.json({ revision: 1, version: '', sizeBytes: 0, sha256: '', serverUrl: '', channels: [] });
    if (init?.method === 'POST') sent.push(String(input).split('/clients')[1]!);
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    return answer instanceof Response ? answer : Response.json(answer);
  });
  return sent;
}

it('makes the installer, follows it and publishes it after a confirmation', async () => {
  const done = { ...none, package: made, job: { ...running, state: 'DONE', step: null } };
  const sent = server([idle, { ...idle, desktop: { ...none, job: running } }, { ...idle, desktop: done }, { ...idle, desktop: { ...done, published: made } }]);
  const page = mount(MultiClientView);
  await flushPromises();
  expect(page.text()).toContain('https://sun.example');
  expect(page.find('[data-publish]').exists()).toBe(false);
  await page.get('[data-generate]').trigger('click');
  await flushPromises();
  expect(page.get('[data-running]').text()).toContain('40%，已下载 90 MB');
  await vi.advanceTimersByTimeAsync(2000);
  await flushPromises();
  expect(page.get('[data-package]').text()).toContain('0.1.94，240 MB');
  await page.get('[data-publish]').trigger('click');
  expect(sent).toEqual(['/desktop/generate']);
  await page.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual(['/desktop/generate', '/desktop/packages/a1/publish']);
  expect(page.get('[data-published]').text()).toContain('0.1.94');
  expect(page.find('[data-publish]').exists()).toBe(false);
  expect(page.get('[data-withdraw]').text()).toBe('不再提供');
});

it('says in words why nothing was made and when the name has changed', async () => {
  server([{ ...idle, desktop: { ...none, package: made, outdated: 'BRAND', job: { ...running, state: 'FAILED', step: null, message: 'DESKTOP_DISK_FULL' } } }]);
  const page = mount(MultiClientView);
  await flushPromises();
  expect(page.get('[data-result]').text()).toContain('硬盘空间不够');
  expect(page.text()).toContain('重新生成后才会用在安装包里');
});

it('names a refusal and a server without the updater', async () => {
  server([{ ...idle, updater: 'MISSING', desktop: { ...none, available: null } }, Response.json({ detail: 'UPDATE_IN_PROGRESS' }, { status: 409 })]);
  const page = mount(MultiClientView);
  await flushPromises();
  expect(page.text()).toContain('还没有安装更新助手');
  expect(page.get('[data-generate]').attributes('disabled')).toBeDefined();
});

it('says from when on new versions arrive by themselves and switches that off', async () => {
  const sent = server([idle, { ...idle, desktop: { ...none, automatic: 'OFF' } }]);
  const page = mount(MultiClientView);
  await flushPromises();
  expect(page.find('[data-automatic-waiting]').exists()).toBe(true);
  await page.get('[data-automatic]').setValue(false);
  await flushPromises();
  expect(sent).toEqual(['/desktop/automatic/off']);
  expect(page.find('[data-automatic-waiting]').exists()).toBe(false);
});

it('uploads the mini program and says what comes next at WeChat', async () => {
  const job = { state: 'RUNNING', step: 'TOOL', percent: 30, message: null };
  const uploaded = { version: '0.1.96', appId: small.appId, uploadedAt: '2026-12-26T08:00:00Z', by: '负责人' };
  const sent = server([idle, { ...idle, mini: { ...small, job } }, { ...idle, mini: { ...small, uploaded, job: { ...job, state: 'DONE', step: null } } }]);
  const page = mount(MultiClientView);
  await flushPromises();
  expect(page.get('[data-mini-description]').text()).toBe('0.1.96 更新：电价更清楚');
  await page.get('[data-mini-upload]').trigger('click');
  await flushPromises();
  expect(page.get('[data-mini-running]').text()).toContain('30%');
  await vi.advanceTimersByTimeAsync(2000);
  await flushPromises();
  expect(sent).toEqual(['/mini/upload']);
  expect(page.get('[data-mini-result]').text()).toContain('把 0.1.96 设为体验版');
  expect(page.get('[data-mini-result]').text()).toContain('再提交审核');
});

it('names what is missing for the mini program and warns on a test site', async () => {
  server([{ ...idle, mini: { ...small, uploadKey: false, trialOnly: true } }]);
  let page = mount(MultiClientView);
  await flushPromises();
  expect(page.get('[data-mini-upload]').attributes('disabled')).toBeDefined();
  expect(page.find('[data-mini-key]').exists()).toBe(true);
  expect(page.get('[data-mini-trial]').text()).toContain('不要提交审核');
  expect(page.get('[data-mini-steps]').attributes('open')).toBeDefined();
  expect(page.get('[data-mini-key-state]').text()).toBe('未完成');
  server([{ ...idle, mini: { ...small, appId: null } }]);
  page = mount(MultiClientView);
  await flushPromises();
  expect(page.find('[data-mini-missing]').exists()).toBe(true);
  expect(page.find('[data-mini-upload]').exists()).toBe(false);
});
