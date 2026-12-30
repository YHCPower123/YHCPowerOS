import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import EnergyMapMenu from './EnergyMapMenu.vue';

const city = { code: '370100', name: '济南市', level: 'city', parent: '370000' } as const, province = { code: '370000', name: '山东省', level: 'province', parent: '000000' } as const;
const menu = (more = {}) => mount(EnergyMapMenu, { props: { here: city, up: province, below: [{ code: '370102', name: '历下区', n: 3, tag: '' }], off: new Set(['WIND']), figures: [], unplaced: 2, found: [],
  groups: [{ key: 'grid', title: '输电线路', unit: '条', rows: [{ key: 'LINE:a', title: '220 kV', colour: 'red', n: null, line: true }] },
    { key: 'plants', title: '电站', unit: '个', rows: [{ key: 'WIND', title: '风电', colour: 'blue', n: 2, line: false }, { key: 'SOLAR', title: '集中式光伏', colour: 'gold', n: 1, line: false }] }, { key: 'loads', title: '用电和充电', unit: '个', rows: [] }],
  itemsOf: vi.fn(() => [{ id: '9', title: '示例风电场', note: '历下区' }]), canHide: true, detailed: true, loading: false, noBase: false, words: '', only: false, ...more } });

it('leads down to the counties and back to the province', async () => {
  const w = menu();
  await w.get('[data-up]').trigger('click');
  await w.get('[data-region="370102"]').trigger('click');
  expect(w.emitted('go')).toEqual([['370000'], ['370102']]);
  expect(w.text()).toContain('选择区县');
});
it('filters by kind or by group and opens single stations', async () => {
  const w = menu();
  expect((w.get('[data-group="plants"] .kind input').element as HTMLInputElement).checked).toBe(false);
  await w.get('[data-group="plants"] .title input').setValue(false);
  await w.get('[data-group="plants"] .kind input').setValue(true);
  expect(w.emitted('toggle')).toEqual([[['WIND', 'SOLAR'], false], [['WIND'], true]]);
  await w.get('[data-list="WIND"]').trigger('click');
  await w.get('[data-items] button').trigger('click');
  expect(w.emitted('show')).toEqual([['9']]);
  expect(w.get('[data-group="loads"]').text()).toContain('暂无');
});
it('offers no single stations where the province is not open, and no switches where only totals are shown', () => {
  const w = menu({ detailed: false, canHide: false });
  expect(w.find('button[data-list]').exists()).toBe(false);
  expect(w.find('input[type=checkbox]').exists()).toBe(false);
});
it('tells in words where nuclear power stands, with its source', async () => {
  const w = menu({ figures: [{ title: '核电（在运）', value: '670 万 kW', date: '2025-12-31', source: '国家能源局', parts: [{ code: '330424', name: '海盐县', value: '670 万 kW' }] }] });
  expect(w.get('[data-figures]').text()).toContain('国家能源局，2025-12-31');
  await w.get('[data-figure-part="330424"]').trigger('click');
  expect(w.emitted('go')).toEqual([['330424']]);
});
it('says nothing of private data without a grant, and opens it with one', async () => {
  expect(menu().text()).not.toContain('内部资料');
  const w = menu({ secrets: [{ key: 'NODE_PRICE', title: '节点电价', rows: [{ id: '0', title: '示例变', note: '历下区' }] }] });
  await w.get('[data-secrets] .head').trigger('click');
  await w.get('[data-secret-group="NODE_PRICE"]').trigger('click');
  await w.get('[data-secret-row]').trigger('click');
  expect(w.emitted('secret')).toEqual([['0']]);
});
