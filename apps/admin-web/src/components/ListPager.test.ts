// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import ListPager from './ListPager.vue';

it('turns pages inside the list and hides the buttons when one page is enough', async () => {
  const view = mount(ListPager, { props: { modelValue: 0, total: 41 } });
  expect(view.text()).toContain('共 41 条'); expect(view.text()).toContain('1 / 3');
  expect(view.get<HTMLButtonElement>('[data-page-previous]').element.disabled).toBe(true);
  await view.get('[data-page-next]').trigger('click');
  expect(view.emitted('update:modelValue')).toEqual([[1]]);
  await view.setProps({ modelValue: 2 });
  expect(view.get<HTMLButtonElement>('[data-page-next]').element.disabled).toBe(true);
  await view.setProps({ modelValue: 0, total: 20 });
  expect(view.find('button').exists()).toBe(false);
});
