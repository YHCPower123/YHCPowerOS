import { flushPromises, mount } from '@vue/test-utils';
import { computed } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import standard from '../../../../../contracts/assistant-flow/v1/default.json';
import AssistantFlowPanel from './AssistantFlowPanel.vue';

afterEach(() => vi.unstubAllGlobals());

const template = { category: 'ASSISTANT_FLOW_PACK', countryCode: 'CN', presetKey: 'ASSISTANT_FLOWS', name: 'AI 办事流程',
  sourceRefs: [{ locator: '平台自己编写的办事流程' }], parameters: standard };
type Value = { countryCode: string; revision: number; status: string; draft: unknown; current: unknown; template: unknown };

function server(start: Partial<Value> = {}) {
  let value: Value = { countryCode: 'CN', revision: 0, status: 'MISSING', draft: null, current: null, template, ...start };
  const calls: { path: string; body: any }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.split('ASSISTANT_FLOWS')[1]!.split('?')[0]!, body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (!init?.method || init.method === 'GET') return Response.json(value);
    calls.push({ path, body });
    if (path === '/validate') return Response.json({ revision: value.revision, validationFingerprint: 'a'.repeat(64) });
    const revision = value.revision + 1;
    if (path === '') value = { ...value, revision, status: value.current ? value.status : 'DRAFT', template: null, draft: { releaseId: 'd1', version: 1, configuration: body.configuration } };
    if (path === '/publish') value = { ...value, revision, status: 'PUBLISHED', current: value.draft, draft: null };
    if (path === '/stop') value = { ...value, revision, status: 'STOPPED' };
    return Response.json(value);
  });
  return calls;
}
async function page(owner = true) {
  const wrapper = mount(AssistantFlowPanel, { global: { provide: { adminProfile: computed(() => ({ owner })) } } });
  await flushPromises();
  return wrapper;
}

it('changes words and leaves out a step, keeps what belongs to the program, and publishes after a second question', async () => {
  const calls = server(), wrapper = await page();
  expect(wrapper.get('[data-status]').text()).toContain('软件自带的流程');
  await wrapper.get('[data-begins]').setValue('算个项目\n算个项目，帮我测算');
  await wrapper.get('[data-step=proposal_make] [data-used]').setValue(false);
  expect(wrapper.emitted('guard')!.at(-1)).toEqual([true]);
  await wrapper.get('[data-save]').trigger('click');
  await flushPromises();
  const sent = calls[0]!.body;
  expect(sent.expectedRevision).toBe(0);
  expect(sent.configuration).toMatchObject({ category: 'ASSISTANT_FLOW_PACK', sourceRefs: template.sourceRefs });
  expect(sent.configuration.parameters.flows[0].begins).toEqual(['算个项目', '帮我测算']);
  expect(sent.configuration.parameters.flows[0].steps.map((step: { action: string }) => step.action))
    .toEqual(standard.flows[0]!.steps.map(step => step.action).filter(action => action !== 'proposal_make'));
  await wrapper.get('[data-publish]').trigger('click');
  expect(calls).toHaveLength(1);
  await wrapper.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(calls.slice(1).map(call => call.path)).toEqual(['/validate', '/publish']);
  expect(wrapper.get('[data-status]').text()).toBe('已发布');
  // The step left out can be taken back, in its own place.
  expect(wrapper.get<HTMLInputElement>('[data-step=proposal_make] [data-used]').element.checked).toBe(false);
  await wrapper.get('[data-stop]').trigger('click');
  await wrapper.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(calls.at(-1)).toEqual({ path: '/stop', body: { expectedRevision: 2, expectedReleaseId: 'd1' } });
  wrapper.unmount();
});

it('does not send a flow without a way to begin, and has no switch on the steps it cannot do without', async () => {
  const calls = server(), wrapper = await page();
  for (const step of ['calculation_fill', 'calculation_start', 'calculation_run'])
    expect(wrapper.find(`[data-step=${step}] [data-used]`).exists()).toBe(false);
  await wrapper.get('[data-begins]').setValue(' ');
  await wrapper.get('[data-save]').trigger('click');
  await flushPromises();
  expect(calls).toEqual([]);
  expect(wrapper.get('[role=alert]').text()).toContain('至少填写一种开始的说法');
  await wrapper.get('[data-enabled]').setValue(false);
  await wrapper.get('[data-save]').trigger('click');
  await flushPromises();
  expect(calls[0]!.body.configuration.parameters.flows[0]).toMatchObject({ enabled: false, begins: [] });
  wrapper.unmount();
});

it('leaves publishing to the owner', async () => {
  server({ status: 'DRAFT', revision: 1, draft: { releaseId: 'd1', version: 1, configuration: template } });
  const wrapper = await page(false);
  expect(wrapper.find('[data-publish]').exists()).toBe(false);
  expect(wrapper.text()).toContain('草稿等负责人发布');
  wrapper.unmount();
});
