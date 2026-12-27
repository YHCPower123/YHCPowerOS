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
  await flushPromises();
  expect(view.text()).toContain('301 MB');
  await view.get('[name=downloadVersion]').setValue('0.1.89');
  await view.get('[name=downloadNote]').setValue('内有新能源学习资料');
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(requests.at(-1)).toMatchObject({ method: 'PUT', body: { expectedRevision: 3, version: '0.1.89', note: '内有新能源学习资料' } });
  expect(view.text()).toContain('已保存');

  answer = 409;
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(view.get('[role=alert]').text()).toContain('重新读取');

  await view.findAll('input[type=checkbox]')[1]!.setValue(true);
  expect(view.get('button[type=submit]').attributes('disabled')).toBeDefined();
});

it('asks for the new installer on the net disks and notes when it is there', async () => {
  const sent: { channels: { version?: string }[] }[] = [];
  const old = { ...page, version: '0.2.23', channels: page.channels.map((channel, index) => ({ ...channel, version: index ? '' : '0.2.22' })) };
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.body) sent.push(JSON.parse(String(init.body)));
    return Response.json(sent.length ? { ...old, ...sent.at(-1) } : old);
  }));
  const view = mount(DownloadPageSettings);
  await flushPromises();
  expect(view.get('[data-behind]').text()).toContain('百度网盘（现在是 0.2.22）');
  await view.get('[data-uploaded]').trigger('click');
  await flushPromises();
  expect(sent[0]!.channels.map(channel => channel.version)).toEqual(['0.2.23', '', '', '']);
  expect(view.find('[data-behind]').exists()).toBe(false);
});
