import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import ReferralRewardSettings from './ReferralRewardSettings.vue';

afterEach(() => vi.unstubAllGlobals());

it('uses an explicit null to disable credit and prevents invalid reward saves', async () => {
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
    Response.json(init?.method === 'POST' ? JSON.parse(String(init.body)) : { points: null }));
  vi.stubGlobal('fetch', fetcher);
  const wrapper = mount(ReferralRewardSettings);
  try {
    const details = wrapper.get('details');
    (details.element as HTMLDetailsElement).open = true;
    await details.trigger('toggle');
    await flushPromises();
    const input = wrapper.get('input');
    await input.setValue('2.5');
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await input.setValue('23');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(JSON.parse(String(fetcher.mock.lastCall?.[1]?.body))).toEqual({ points: 23 });
    await input.setValue('');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(JSON.parse(String(fetcher.mock.lastCall?.[1]?.body))).toEqual({ points: null });
    expect(wrapper.get('[role="status"]').text()).toContain('已停发');
  } finally {
    wrapper.unmount();
  }
});
