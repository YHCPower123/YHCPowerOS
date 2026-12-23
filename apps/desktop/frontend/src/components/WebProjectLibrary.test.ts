// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
const save = vi.hoisted(() => vi.fn());
vi.mock('../infrastructure/webBridge', async actual => ({ ...await actual<object>(), saveWebProject: save }));
import WebProjectLibrary from './WebProjectLibrary.vue';

const state = { used: 1, limit: 10, temporaryRelayEnabled: true, serverTime: '2026-12-22T00:00:00Z',
  temporaryProjects: [{ projectId: 'p1', status: 'ACTIVE', expiresAt: '2026-12-24T00:00:00Z' }] };
const open = (props = {}) => mount(WebProjectLibrary, { props: { state: state as never, incomplete: false, loadState: 'ready' as never, loginRequired: false,
  projects: [{ projectId: 'p1', name: '园区', revision: 'r', attachments: [] }], ...props } });

it('states the temporary storage rule and when each project is cleared', () => {
  const text = open().text();
  expect(text).toContain('临时保存 15 天');
  expect(text).toContain('约 2 天后清除');
});

it('retries a failed save under the same project id', async () => {
  save.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({ projectId: 'x' });
  const view = open();
  await view.get('[data-web-new-project]').trigger('click');
  await view.get('form input[maxlength]').setValue(' 新项目 ');
  await view.get('form').trigger('submit'); await flushPromises();
  expect(view.text()).toContain('保存失败，内容已保留');
  await view.get('form').trigger('submit'); await flushPromises();
  expect(save.mock.calls[1]![0].projectId).toBe(save.mock.calls[0]![0].projectId);
  expect(save.mock.calls[1]![0]).toMatchObject({ name: '新项目', temporaryTransfer: true });
  expect(view.emitted('refresh')).toHaveLength(1);
});

it('asks a guest to sign in instead of creating', async () => {
  const view = open({ loginRequired: true });
  await view.get('[data-web-new-project]').trigger('click');
  expect(view.emitted('login')).toHaveLength(1);
});
