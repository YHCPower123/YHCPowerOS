import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import ServiceAccountReplies from './ServiceAccountReplies.vue';

afterEach(() => vi.unstubAllGlobals());

it('shows and saves what the official account answers', async () => {
  const requests: { method: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push({ method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ revision: requests.length, welcome: '欢迎', answerEnabled: true, answer: '已收到' }));
  }));
  const view = mount(ServiceAccountReplies, { attachTo: document.body });
  if (!requests.length) await view.get('details').trigger('toggle');
  await flushPromises();
  await view.get('[name=answerReply]').setValue('稍后回复您');
  await view.get('input[type=checkbox]').setValue(false);
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(requests.at(-1)).toEqual({ method: 'PUT', body: { expectedRevision: 1, welcome: '欢迎', answerEnabled: false, answer: '稍后回复您' } });
  expect(view.text()).toContain('已保存');
});
