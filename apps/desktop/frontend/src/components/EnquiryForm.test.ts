import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { enquiryHost, phoneValid } from '../application/enquiry';
import type { ProductAccountStatus } from '../application/productAccount';
import EnquiryForm from './EnquiryForm.vue';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
afterEach(() => invoke.mockReset());

const user = { userId: 'u', loginName: '', displayName: '小源' };
function open(connected: boolean) {
  const account = ref<ProductAccountStatus>({ epoch: 4, connected, user: connected ? user : null }), signIn = vi.fn();
  return { signIn, form: mount(EnquiryForm, { props: { wants: 'CUSTOM' }, global: { provide: { [enquiryHost as symbol]: { account, signIn } } } }) };
}

it('shows nothing where there is no account to send from', () => {
  expect(mount(EnquiryForm).text()).toBe('');
});

it('asks for a sign-in first', async () => {
  const { form, signIn } = open(false);
  expect(form.find('form').exists()).toBe(false);
  await form.get('[data-enquiry-sign-in]').trigger('click');
  expect(form.emitted('leave')).toHaveLength(1);
  expect(signIn).toHaveBeenCalledOnce();
});

it('sends the number as it is dialled and tries again under the same key', async () => {
  const { form } = open(true);
  await form.get('[name=enquiry-name]').setValue(' 王工 ');
  await form.get('[name=enquiry-phone]').setValue('微信同号');
  await form.get('form').trigger('submit');
  expect(invoke).not.toHaveBeenCalled();
  expect(form.get('[role=alert]').text()).toContain('正确的电话');
  await form.get('[name=enquiry-phone]').setValue('138 0000-1234');
  invoke.mockRejectedValueOnce('ACCOUNT_NETWORK_FAILED').mockResolvedValueOnce({ received: true });
  await form.get('form').trigger('submit');
  await flushPromises();
  expect(form.get('[role=alert]').text()).toBe('没有提交成功，请检查网络后重试。');
  await form.get('form').trigger('submit');
  await flushPromises();
  expect(form.get('[data-enquiry-sent]').text()).toContain('已收到');
  const [first, second] = invoke.mock.calls;
  expect(second).toEqual(first);
  expect(first).toEqual(['submit_enquiry', { accountEpoch: 4, enquiry: { key: expect.stringMatching(/^[0-9a-f-]{36}$/), name: '王工', phone: '13800001234', wants: 'CUSTOM', region: '', detail: '' } }]);
});

it('knows a number that can be dialled', () => {
  expect(['+86 138-0000-1234', '(021) 5555 6666'].every(phoneValid)).toBe(true);
  expect(['', '123', '13800x'].some(phoneValid)).toBe(false);
});
