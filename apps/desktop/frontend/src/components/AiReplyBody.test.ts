import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import AiReplyBody from './AiReplyBody.vue';

it('lays out an already saved inline answer without changing the text input', () => {
  const text = '通用解答：项目可按以下步骤： 1）明确边界条件：了解当地电价； 2）确定规模：功率为 125 kW； 3）设备选型：可选 261 kWh。注意：初测条件仍需核对。';
  const wrapper = mount(AiReplyBody, {props:{text}});
  expect(wrapper.findAll('ol li').map(item=>item.text())).toEqual([
    '明确边界条件：了解当地电价；', '确定规模：功率为 125 kW；', '设备选型：可选 261 kWh。',
  ]);
  expect(wrapper.findAll('li strong').map(item=>item.text())).toEqual(['明确边界条件：','确定规模：','设备选型：']);
  expect(wrapper.findAll('p').map(item=>item.text())).toEqual(['通用解答：项目可按以下步骤：','注意：初测条件仍需核对。']);
  expect(wrapper.props('text')).toBe(text);
});
it('renders headings, paragraphs, bullets and explicit emphasis while leaving HTML as text', () => {
  const wrapper = mount(AiReplyBody, {props:{text:'### 测算结果\r\n\r\n- 年用电量：**100 万 kWh**\n- IRR：4.25%\n\n<img src=x onerror=alert(1)>'}});
  expect(wrapper.find('.ai-reply-title').text()).toBe('测算结果');
  expect(wrapper.findAll('ul li')).toHaveLength(2);
  expect(wrapper.findAll('strong').map(item=>item.text())).toContain('100 万 kWh');
  expect(wrapper.find('img').exists()).toBe(false);
  expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
});
it('keeps short answers compact and does not split dates, decimals or ambiguous numbering', () => {
  const text = '2026.12.06 电价为 0.42 元/kWh；面积约 1,000.50 m²（年末，附件 2）';
  const wrapper = mount(AiReplyBody, {props:{text}});
  expect(wrapper.findAll('p').map(p=>p.text())).toEqual([text]);
  expect(wrapper.find('ol').exists()).toBe(false);
});
it('renders a comparison table and keeps text with a lone bar as text', () => {
  const text = '两档方案对比：\n| 项目 | 方案 A | 方案 B |\n| --- | ---: | --- |\n| 光伏装机 | **500 kW** | 800 kW |\n| 回收期 | 5.2 年 |\n\n建议选 A。\n甲|乙 不是表格';
  const wrapper = mount(AiReplyBody, {props:{text}});
  expect(wrapper.findAll('th').map(cell=>cell.text())).toEqual(['项目','方案 A','方案 B']);
  expect(wrapper.findAll('tbody tr').map(row=>row.findAll('td').map(cell=>cell.text()))).toEqual([['光伏装机','500 kW','800 kW'],['回收期','5.2 年','']]);
  expect(wrapper.findAll('p').map(p=>p.text())).toEqual(['两档方案对比：','建议选 A。','甲|乙 不是表格']);
});
