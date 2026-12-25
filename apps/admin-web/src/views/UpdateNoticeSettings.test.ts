import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import UpdateNoticeSettings from './UpdateNoticeSettings.vue';
import { catalogFetch } from '../lib/acceptanceSession';

vi.mock('../lib/acceptanceSession', () => ({ catalogFetch: vi.fn() }));

it('writes the notes for the version on the download page and previews what users see', async () => {
  const fetch = vi.mocked(catalogFetch);
  fetch.mockResolvedValueOnce(Response.json({ revision: 1, enabled: true, version: '0.1.93', notes: '' }))
    .mockResolvedValueOnce(Response.json({ revision: 2, enabled: true, version: '0.1.93', notes: '1. 启动更快\n新增更新公告' }));
  const view = mount(UpdateNoticeSettings);
  await flushPromises();
  expect(view.text()).toContain('0.1.93');
  await view.get('textarea').setValue('1. 启动更快\n新增更新公告');
  await view.get('button[type=button]').trigger('click');
  expect(view.get('h3').text()).toBe('源和储 0.1.93 可以更新了');
  expect(view.findAll('li').map(item => item.text())).toEqual(['启动更快', '新增更新公告']);
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual(
    { expectedRevision: 1, enabled: true, version: '0.1.93', notes: '1. 启动更快\n新增更新公告' });
  expect(view.text()).toContain('更新公告已保存');
  view.unmount();
});
