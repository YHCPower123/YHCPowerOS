import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import LoginAnnouncementDialog from './LoginAnnouncementDialog.vue';
import { invokeDesktopCommand } from '../infrastructure/desktopBridge';

vi.mock('../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: vi.fn() }));
const invoke = vi.mocked(invokeDesktopCommand);
const notice = (autoCloseSeconds: number) => ({ announcement: {
  title: '新版本可用',
  body: '<h2>版本说明</h2><p>请在线升级。</p><script>unsafeContent()</script><img src="https://example.test/banner.png" onerror="unsafeContent()">',
  autoCloseSeconds,
} });

afterEach(() => {
  vi.useRealTimers();
  invoke.mockReset();
});

it('loads once per login, renders H5 in isolation and closes on the configured timer', async () => {
  invoke.mockResolvedValue(notice(2));
  const dialog = mount(LoginAnnouncementDialog, { props: { sessionKey: null } });
  try {
    expect(invoke).not.toHaveBeenCalled();
    await dialog.setProps({ sessionKey: 'first' });
    await flushPromises();
    // Use the real timer for the initial request and a short timeout for the visible popup.
    expect(invoke).toHaveBeenCalledExactlyOnceWith('read_login_announcement', {});
    const frame = dialog.get('iframe');
    expect(frame.attributes('sandbox')).not.toContain('allow-scripts');
    expect(frame.attributes('srcdoc')).toContain('<h2>版本说明</h2>');
    expect(frame.attributes('srcdoc')).toContain('https://example.test/banner.png');
    expect(frame.attributes('srcdoc')).not.toContain('unsafeContent');
    await dialog.setProps({ sessionKey: 'first' });
    expect(invoke).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(dialog.find('iframe').exists()).toBe(false), { timeout: 2600 });
  } finally {
    dialog.unmount();
  }
});

it('ignores disabled and stale sessions and supports closing a persistent notice', async () => {
  let finish!: (value: unknown) => void;
  invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ announcement: null }).mockResolvedValueOnce(notice(0));
  const dialog = mount(LoginAnnouncementDialog, { props: { sessionKey: 'old' } });
  try {
    await dialog.setProps({ sessionKey: 'disabled' });
    finish(notice(10));
    await flushPromises();
    expect(dialog.find('iframe').exists()).toBe(false);
    await dialog.setProps({ sessionKey: 'next' });
    await flushPromises();
    expect(dialog.get('iframe').attributes('srcdoc')).toContain('新版本可用');
    await dialog.get('button').trigger('click');
    expect(dialog.find('iframe').exists()).toBe(false);
  } finally {
    dialog.unmount();
  }
});

it('waits while another notice is open and only then starts its closing time', async () => {
  vi.useFakeTimers();
  invoke.mockResolvedValue(notice(2));
  const dialog = mount(LoginAnnouncementDialog, { props: { sessionKey: 'first', hold: true } });
  try {
    await vi.advanceTimersByTimeAsync(5000);
    expect(dialog.get('dialog').attributes('open')).toBeUndefined();
    await dialog.setProps({ hold: false });
    expect(dialog.find('iframe').exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1900);
    expect(dialog.find('iframe').exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(dialog.find('iframe').exists()).toBe(false);
  } finally {
    dialog.unmount();
  }
});
