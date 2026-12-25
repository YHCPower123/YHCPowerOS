import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import DownloadPageSettings from './DownloadPageSettings.vue';

const page = { revision: 3, version: '0.1.87', sizeBytes: 315781984, sha256: 'a'.repeat(64), serverUrl: '', channels: [
  { id: 'baidu', url: 'https://pan.baidu.com/s/abc', code: 'ra2u', enabled: true },
  { id: 'quark', url: '', code: '', enabled: false },
  { id: 'wework', url: '', code: '', enabled: false },
  { id: 'feishu', url: '', code: '', enabled: false }] };
afterEach(() => vi.unstubAllGlobals());

it('shows and saves the download page', async () => {
  const requests: { method: string; body: unknown }[] = [];
  let answer = 200;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push({ method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ ...page, revision: requests.length + 2 }), { status: init?.method === 'PUT' ? answer : 200 });
  }));
  const view = mount(DownloadPageSettings, { attachTo: document.body });
  if (!requests.length) await view.get('details').trigger('toggle');
  await flushPromises();
  expect(view.text()).toContain('301 MB');
  await view.get('[name=downloadVersion]').setValue('0.1.89');
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(requests.at(-1)).toMatchObject({ method: 'PUT', body: { expectedRevision: 3, version: '0.1.89' } });
  expect(view.text()).toContain('已保存');

  answer = 409;
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(view.get('[role=alert]').text()).toContain('重新读取');

  await view.findAll('input[type=checkbox]')[1]!.setValue(true);
  expect(view.get('button[type=submit]').attributes('disabled')).toBeDefined();
});
