import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { Desk, mainId, type ModelPort, type StepReply } from '../../application/assistant/desk';
import { Memories } from '../../application/assistant/memory';
import { Registry, fact, type Action } from '../../application/assistant/registry';
import { memoryStore } from '../../application/assistant/store';
import AppShell from '../../components/AppShell.vue';
import AssistantCard from './AssistantCard.vue';
import AssistantMemory from './AssistantMemory.vue';
import AssistantPage from './AssistantPage.vue';
import ConversationList from './ConversationList.vue';
import { payback, splitFigure } from './figures';

const ran = vi.fn();
const common = { module: 'sample', output: { type: 'object' as const }, needs: null, cost: null, card: 'NOTICE' as const };
const actions: Action<any>[] = [
  { ...common, id: 'size_read', title: '查看容量', doing: '正在查看容量', when: '用户问容量', impact: 'READ', input: { type: 'object' }, where: ['DESKTOP', 'BROWSER'], covers: [],
    run: async () => ({ data: { 光伏容量: fact('光伏容量', '1,000 kW', '项目档案') }, cards: [{ type: 'PROJECT', title: '一号厂房', figures: [['光伏容量', '1,000 kW']] }] }) },
  { ...common, id: 'thing_make', title: '新建', doing: '正在新建', when: '用户要新建', impact: 'CONFIRM', input: { type: 'object' }, where: ['DESKTOP', 'BROWSER'], covers: [],
    review: async () => ({ title: '新建示例', button: '确认新建', changes: [{ label: '名称', to: '示例' }] }), run: async () => { ran(); return { data: {}, cards: [] }; } },
];
async function page(...replies: (Partial<StepReply> | Error)[]) {
  const store = memoryStore(), memories = new Memories(store);
  const model: ModelPort = { remember: async () => [], ask: async (_request, heard) => { const next = replies.shift()!; if (next instanceof Error) throw next; const reply = { text: '', calls: [], ...next }; heard(reply.text); return reply; } };
  const desk = new Desk({ store, registry: new Registry([{ module: 'sample', title: '示例', actions, notForAi: {} }]), model, client: 'BROWSER', memories, allowed: () => true, fault: () => '网络没有连上，请再试一次。', about: async () => ({}) });
  await desk.start();
  const wrapper = mount(AssistantPage, { props: { desk, calculations: [] } });
  const say = async (text: string) => { await wrapper.find('.as-composer textarea').setValue(text); await wrapper.find('.as-send').trigger('click'); await flushPromises(); await desk.settled(); await flushPromises(); };
  return { desk, memories, wrapper, say };
}
const call = (name: string) => ({ calls: [{ id: 'c', name, arguments: '{}' }] });

it('lays out an answer with the conclusion first and marks a number without a source', async () => {
  const { wrapper, say } = await page(call('size_read'), { text: '装机 {{a1}}。\n\n## 说明\n- 每年约 777 万 kWh' });
  await say('容量多少？');
  expect(wrapper.find('.as-lead').text()).toContain('1,000 kW');
  expect(wrapper.text()).toContain('标黄的数字没有找到来源');
  expect(wrapper.find('.as-fold').text()).toContain('1 步');
});
it('numbers the sources and keeps the results on the board when that look is chosen', async () => {
  const { wrapper, say } = await page(call('size_read'), { text: '装机 {{a1}}。\n\n关键数字：{{a1}}' });
  await say('容量多少？');
  expect(wrapper.find('.as-sources').text()).toContain('项目档案');
  expect(wrapper.find('.as-lead .as-figure button').text()).toBe('1');
  // 项目看板 until the person chooses the other one.
  expect(wrapper.find('.as-board').text()).toContain('一号厂房');
  expect(wrapper.find('.as-shown').text()).toContain('正在右侧显示');
  await wrapper.find('select[aria-label=版面]').setValue('SHEET');
  expect(wrapper.find('.as-board').exists()).toBe(false);
  // The figure stands large in the result already.
  expect(wrapper.findAll('.as-meter')).toHaveLength(1);
  expect((await page()).wrapper.find('.as-page').attributes('data-look')).toBe('SHEET');
  localStorage.clear();
});
it('takes no bill from an account that cannot have one read', async () => {
  const { wrapper } = await page(); await wrapper.setProps({ noBills: true });
  expect(wrapper.find('.as-add').exists()).toBe(false);
});
it('sets a bill as a strip of months with only the periods it has', () => {
  const wrapper = mount(AssistantCard, { props: { card: { type: 'BILL', title: '电表尾号 1234', figures: [['合计用电量', '3,000 kWh']], bands: [{ label: '2026-11', total: '1000', parts: [null, '400', '300', '300', null] }, { label: '2026-12', total: '2000', parts: [] }] } } });
  expect(wrapper.findAll('thead .num').map(cell => cell.text())).toEqual(['峰', '平', '谷', '合计（kWh）']);
  expect(wrapper.findAll('tbody tr')[1]!.text()).toContain('—');
  expect(wrapper.find('.as-sum').text()).toContain('3,000');
});
it('splits a figure from its unit and finds the payback time', () => {
  expect(splitFigure('还有 18 天')).toEqual(['还有', '18', '天']); expect(splitFigure('2027-01-20')[1]).toBe(''); expect(splitFigure('412.50 万元')).toEqual(['', '412.50', '万元']);
  expect(payback([['静态回收期', '7.3 年']])?.years).toBe(7.3); expect(payback([['静态回收期', '未计算']])).toBeNull();
});
it('runs a change only after the click, and once', async () => {
  ran.mockClear();
  const { wrapper, say } = await page(call('thing_make'));
  await say('新建一个');
  expect(ran).not.toHaveBeenCalled();
  expect(wrapper.find('.as-confirm').text()).toContain('新建示例');
  const button = wrapper.find('.as-confirm .primary');
  await button.trigger('click'); await button.trigger('click'); await flushPromises();
  expect(ran).toHaveBeenCalledTimes(1);
  expect(wrapper.find('.as-confirm .primary').exists()).toBe(false);
});
it('says a failure in plain words and can ask again', async () => {
  const { wrapper, say } = await page(Error('AI_NETWORK_FAILED'), { text: '现在好了。' });
  await say('你好');
  expect(wrapper.text()).toContain('网络没有连上');
  await wrapper.findAll('button').find(item => item.text() === '再试一次')!.trigger('click'); await flushPromises();
  expect(wrapper.text()).toContain('现在好了。');
  expect(wrapper.text()).not.toContain('网络没有连上');
});
it('lists the main conversation first, then the projects, with what is unread', async () => {
  const at = '2027-01-02T04:00:00.000Z', base = { createdAt: at, updatedAt: at, looked: 0, last: '' };
  const wrapper = mount(ConversationList, { props: { open: mainId, conversations: [{ ...base, id: 'p:1', title: '一号厂房', project: '1', unread: 2 }, { ...base, id: mainId, title: '主对话', project: null, unread: 0 }] } });
  expect(wrapper.text().indexOf('主对话')).toBeLessThan(wrapper.text().indexOf('一号厂房'));
  await wrapper.find('.as-list-rows button').trigger('click');
  expect(wrapper.emitted('open')).toEqual([['p:1']]);
});
it('shows, removes and switches off what is remembered', async () => {
  const memories = new Memories(memoryStore());
  await memories.load();
  await memories.add({ layer: 'USER', project: null, text: '方案先写收益', how: 'SAID', from: { conversation: mainId, title: '主对话' } });
  const wrapper = mount(AssistantMemory, { props: { memories, revision: 0, projectName: () => '' } });
  expect(wrapper.text()).toContain('方案先写收益');
  await wrapper.findAll('button').find(item => item.text() === '删除')!.trigger('click'); await flushPromises(); await wrapper.setProps({ revision: 1 });
  expect(wrapper.text()).not.toContain('方案先写收益');
  await wrapper.find('input[type=checkbox]').setValue(false); await flushPromises();
  expect(memories.off).toBe(true);
});
it('puts the conversations at the side only when the new chat is on', () => {
  const side = (assistant: boolean) => mount(AppShell, { props: { screen: 'start', mode: 'ai', assistant }, slots: { 'assistant-navigation': '<i data-new></i>' } });
  expect(side(true).find('.approved-context-sidebar h2').text()).toBe('对话');
  expect(side(false).find('.approved-context-sidebar h2').text()).not.toBe('对话');
});
