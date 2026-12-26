import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import MeasureRulePanel from './MeasureRulePanel.vue';

afterEach(() => vi.unstubAllGlobals());

it('shows the storage spread as a percentage and saves the exact ratio', async () => {
  let storage = { revision: 1, defaultRatio: '0.6' };
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      expect(body).toEqual({ expectedRevision: 1, defaultRatio: '0.7123' });
      storage = { revision: 2, defaultRatio: body.defaultRatio };
    }
    return Response.json(storage);
  });
  const wrapper = mount(MeasureRulePanel);
  await flushPromises();
  await wrapper.get('[data-part=storage-spread]').trigger('click');
  const input = wrapper.get<HTMLInputElement>('[name="storageDefaultPercent"]');
  expect(input.element.value).toBe('60');
  await input.setValue('71.23');
  expect(wrapper.emitted('guard')!.at(-1)).toEqual([true]);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(storage).toEqual({ revision: 2, defaultRatio: '0.7123' });
  expect(wrapper.emitted('guard')!.at(-1)).toEqual([false]);
  wrapper.unmount();
});
