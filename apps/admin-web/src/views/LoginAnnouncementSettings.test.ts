import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import LoginAnnouncementSettings from './LoginAnnouncementSettings.vue';
import { catalogFetch } from '../lib/acceptanceSession';

vi.mock('../lib/acceptanceSession', () => ({ catalogFetch: vi.fn() }));

it('edits, previews and saves the enabled announcement with a revision', async () => {
  const fetch = vi.mocked(catalogFetch);
  fetch.mockResolvedValueOnce(Response.json({ revision: 1, enabled: false, autoCloseSeconds: 0, title: '', body: '' }));
  const value = { enabled: true, autoCloseSeconds: 15, title: '桌面版本公告', body: '<p><strong>可以在线升级</strong></p>' };
  fetch.mockResolvedValueOnce(Response.json({ revision: 2, ...value }));
  const view = mount(LoginAnnouncementSettings);
  try {
    const details = view.get('details');
    details.element.open = true;
    await details.trigger('toggle');
    await flushPromises();
    await view.get('input[type=checkbox]').setValue(true);
    expect(view.get('button[type=submit]').attributes('disabled')).toBeDefined();
    await view.get('input[type=number]').setValue(15);
    await view.get('input[type=text]').setValue(value.title);
    await view.get('textarea').setValue(value.body);
    await view.get('button[type=button]').trigger('click');
    expect(view.get('iframe').attributes('srcdoc')).toContain('<p><strong>可以在线升级</strong></p>');
    await view.get('form').trigger('submit');
    await flushPromises();
    const [path, init] = fetch.mock.calls[1]!;
    expect(path).toBe('/api/v2/admin/system/login-announcement');
    expect(JSON.parse(String(init?.body))).toEqual({ expectedRevision: 1, ...value });
    expect(view.text()).toContain('登录公告已保存');
  } finally {
    view.unmount();
    fetch.mockReset();
  }
});
