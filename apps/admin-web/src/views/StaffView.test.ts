import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import StaffView from './StaffView.vue';

afterEach(() => vi.unstubAllGlobals());

it('adds a person from the user accounts with the chosen menus', async () => {
  const account = { userId: '11111111-1111-4111-8111-111111111111', displayName: '业务甲' };
  let items: object[] = [];
  const saved: unknown[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      saved.push([url, body]);
      items = [{ userId: account.userId, ...body, createdAt: '2026-12-22T00:00:00Z', lastLoginAt: null }];
    }
    return url.includes('/admin/staff') ? Response.json({ items }) : Response.json({ items: [account], total: 1 });
  });
  const wrapper = mount(StaffView);
  await flushPromises();
  expect(wrapper.text()).toContain('目前只有负责人能登录后台');
  await wrapper.get('[data-add-staff]').trigger('click');
  await wrapper.get('.picker form').trigger('submit');
  await flushPromises();
  await wrapper.findAll('button').find(button => button.text() === '选择')!.trigger('click');
  const save = () => wrapper.get('[data-staff-editor]').findAll('button').find(button => button.text() === '保存')!;
  expect(save().attributes('disabled')).toBeDefined();
  await wrapper.get('input[value=RULES]').setValue(true);
  await wrapper.get('[data-staff-editor]').trigger('submit');
  await flushPromises();
  expect(saved).toEqual([[`/api/v2/admin/staff/${account.userId}`, { displayName: '业务甲', roles: ['RULES'], active: true }]]);
  expect(wrapper.get('tbody').text()).toContain('测算规则与参数');
  wrapper.unmount();
});
