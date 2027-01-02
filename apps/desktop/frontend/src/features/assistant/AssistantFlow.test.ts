import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { ownFlows, type FlowRun } from '../../application/assistant/flows';
import AssistantFlow from './AssistantFlow.vue';

const strip = (run: Partial<FlowRun>, more = {}) => mount(AssistantFlow, { props: { flow: ownFlows[0]!, run: { key: 'calculation_proposal', state: 'ON', at: 2, ...run }, busy: false, waiting: false, ...more } });
it('shows how far the flow is, what it waits for, and lets it stop and go on', async () => {
  const asks = strip({ skipped: [0, 1], missing: ['地点', '用电量'] });
  expect(asks.findAll('li').map(row => row.classes()[0])).toEqual(['skipped', 'skipped', 'now', 'later', 'later', 'later', 'later', 'later']);
  expect(asks.get('[role=status]').text()).toBe('还缺 2 项资料'); expect(asks.get('.as-flow-short').text()).toBe('第 3 步，共 8 步：补齐测算资料');
  await asks.get('button').trigger('click'); expect(asks.emitted('stop')).toHaveLength(1);
  const rests = strip({ state: 'STOPPED', note: '您停下了。' }); expect(rests.text()).toContain('您停下了'); await rests.get('button').trigger('click'); expect(rests.emitted('go')).toHaveLength(1);
  expect(strip({}, { waiting: true }).get('[role=status]').text()).toBe('等您确认'); expect(strip({}, { busy: true }).get('button').text()).toBe('停下'); expect(strip({}).get('button').text()).toBe('继续');
  const over = strip({ state: 'ENDED', at: 8 }); expect(over.find('button').exists()).toBe(false); expect(over.findAll('.done')).toHaveLength(8);
  // What another conversation goes on with was not done here.
  const moved = strip({ state: 'ENDED', at: 3, note: '已转到“一号厂房”的对话里继续' }); expect(moved.findAll('.done')).toHaveLength(4); expect(moved.findAll('.later')).toHaveLength(4); expect(moved.text()).not.toContain('全部完成');
});
