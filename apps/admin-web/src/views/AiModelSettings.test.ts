import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import AiModelSettings from './AiModelSettings.vue';

afterEach(() => vi.unstubAllGlobals());

it('keeps the existing API key when a setting is saved with both password fields blank', async () => {
  const saved = {
    revision: 3, chatEnabled: false, knowledgeEnabled: false, billEnabled: false, chatProvider: 'deepseek',
    deepseek: { model: 'deepseek-flash', keyConfigured: true },
    qwen: { model: 'qwen3.8-flash', keyConfigured: false, workspace: '' },
  };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({ ...saved, revision: 4, chatEnabled: true }));
  vi.stubGlobal('fetch', fetch);
  const wrapper = mount(AiModelSettings);
  wrapper.get<HTMLDetailsElement>('details').element.open = true;
  await wrapper.get('details').trigger('toggle');
  await flushPromises();
  expect(wrapper.findAll<HTMLInputElement>('input[type=password]').map(input => input.element.value)).toEqual(['', '']);
  await wrapper.findAll('input[type=checkbox]').find(field => field.element.parentElement?.textContent?.includes('启用工作台对话'))!.setValue(true);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  const request = JSON.parse(fetch.mock.calls[1]![1].body);
  expect(request).toMatchObject({ expectedRevision: 3, chatEnabled: true });
  expect(request.deepseek).not.toHaveProperty('apiKey');
  expect(request.qwen).not.toHaveProperty('apiKey');
  expect(wrapper.get('[role=status]').text()).toContain('已保存');
  wrapper.unmount();
});
