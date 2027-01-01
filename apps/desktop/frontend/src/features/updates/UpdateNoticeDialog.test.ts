import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import UpdateNoticeDialog from './UpdateNoticeDialog.vue';
import { isNewerVersion, type UpdateInsideResult } from '../../application/updateNotice';
import type { SoftwareCandidate, SoftwareStatus } from '../../application/softwareUpdateWorkflow';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';

vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: vi.fn() }));
const invoke = vi.mocked(invokeDesktopCommand);
const answer = (version: string) => ({ currentVersion: '0.1.92', notice: { version, notes: '启动更快', sizeBytes: 330 * 1024 * 1024 } });
const idle = () => reactive({ candidate: null as SoftwareCandidate | null, status: 'unchecked' as SoftwareStatus, lastError: '',
  progress: null as { downloadedBytes: number; totalBytes: number } | null });
const open = (software = idle(), updateInside = vi.fn(async (): Promise<UpdateInsideResult> => 'page')) =>
  mount(UpdateNoticeDialog, { props: { productName: '绿能云', software, updateInside, signedIn: false } });

afterEach(() => { invoke.mockReset(); vi.useRealTimers(); });

it('compares versions by number', () => {
  expect(isNewerVersion('0.1.100', '0.1.92')).toBe(true);
  expect(isNewerVersion('0.1.92', '0.1.92')).toBe(false);
  expect(isNewerVersion('0.1.91', '0.1.92')).toBe(false);
  expect(isNewerVersion('new', '0.1.92')).toBe(false);
});

it.each([['0.1.92'], ['0.1.87']])('stays away when %s is published and lets other notices through', async version => {
  invoke.mockResolvedValue(answer(version));
  const view = open();
  await flushPromises();
  expect(view.find('[data-update-notice]').exists()).toBe(false);
  expect(view.emitted('settled')).toHaveLength(1);
  view.unmount();
});

it('shows the product name in use and opens the download page when this build cannot update itself', async () => {
  invoke.mockImplementation(async name => name === 'read_update_notice' ? answer('0.1.93') : undefined);
  const view = open();
  await flushPromises();
  expect(view.get('h3').text()).toBe('绿能云 0.1.93 可以更新了');
  expect(view.text()).toContain('启动更快');
  expect(view.emitted('settled')).toBeUndefined();
  await view.get('[data-update-now]').trigger('click');
  await flushPromises();
  expect(invoke).toHaveBeenLastCalledWith('open_desktop_download_page', {});
  expect(view.get('[role=status]').text()).toContain('下载页已在浏览器打开');
  await view.get('[data-update-later]').trigger('click');
  expect(view.find('[data-update-notice]').exists()).toBe(false);
  expect(view.emitted('settled')).toHaveLength(1);
  view.unmount();
});

it('downloads inside, then restarts; a failure offers a retry and the download page', async () => {
  invoke.mockImplementation(async name => name === 'read_update_notice' ? answer('0.1.93') : undefined);
  const software = idle();
  const inside = vi.fn(async () => { software.status = 'downloading'; software.progress = { downloadedBytes: 45, totalBytes: 100 }; return 'started' as const; });
  const view = open(software, inside);
  await flushPromises();
  await view.get('[data-update-now]').trigger('click');
  await flushPromises();
  expect(inside).toHaveBeenCalledExactlyOnceWith('0.1.93');
  expect(view.get('[role=status]').text()).toBe('正在下载 45%');
  Object.assign(software, { status: 'failed', lastError: '下载未完成', progress: null });
  await flushPromises();
  expect(view.get('[data-update-now]').text()).toBe('重试');
  expect(view.find('[data-update-page]').exists()).toBe(true);
  Object.assign(software, { status: 'downloaded', lastError: '' });
  await flushPromises();
  await view.get('[data-update-restart]').trigger('click');
  expect(view.emitted('install')).toHaveLength(1);
  expect(invoke).not.toHaveBeenCalledWith('open_desktop_download_page', {});
  view.unmount();
});

it('says how much the update fetches, not how large the installer is', async () => {
  invoke.mockResolvedValue(answer('0.1.93'));
  const software = idle();
  const view = open(software);
  await flushPromises();
  expect(view.text()).toContain('安装包约 330 MB');
  software.candidate = { id: '1', currentVersion: '0.1.92', version: '0.1.93', notes: '', sizeBytes: 1_282_475 };
  await flushPromises();
  expect(view.text()).toContain('本次只需下载约 1.2 MB');
  expect(view.text()).not.toContain('安装包');
  view.unmount();
});

it('does not hold back other notices when the network is slow', async () => {
  vi.useFakeTimers();
  invoke.mockReturnValue(new Promise(() => {}));
  const view = open();
  await vi.advanceTimersByTimeAsync(5000);
  expect(view.emitted('settled')).toHaveLength(1);
  view.unmount();
});

it('never opens the web page by itself when the new version cannot be reached', async () => {
  invoke.mockImplementation(async name => name === 'read_update_notice' ? answer('0.1.93') : undefined);
  const view = open(idle(), vi.fn(async () => 'failed' as const));
  await flushPromises();
  await view.get('[data-update-now]').trigger('click');
  await flushPromises();
  expect(invoke).not.toHaveBeenCalledWith('open_desktop_download_page', {});
  expect(view.get('[role=status]').text()).toContain('暂时没有取到新版本');
  expect(view.get('[data-update-now]').text()).toBe('重试');
  await view.get('[data-update-page]').trigger('click');
  expect(invoke).toHaveBeenCalledWith('open_desktop_download_page', {});
  view.unmount();
});

it('steps aside for the sign-in and then goes on by itself', async () => {
  invoke.mockImplementation(async name => name === 'read_update_notice' ? answer('0.1.93') : undefined);
  const inside = vi.fn(async (): Promise<UpdateInsideResult> => 'started').mockResolvedValueOnce('signIn');
  const view = open(idle(), inside);
  await flushPromises();
  await view.get('[data-update-now]').trigger('click');
  await flushPromises();
  expect(view.emitted('signIn')).toHaveLength(1);
  expect(view.get('dialog').element.open).toBe(false);
  await view.setProps({ signedIn: true });
  await flushPromises();
  expect(view.get('dialog').element.open).toBe(true);
  expect(inside).toHaveBeenCalledTimes(2);
  expect(invoke).not.toHaveBeenCalledWith('open_desktop_download_page', {});
  view.unmount();
});
