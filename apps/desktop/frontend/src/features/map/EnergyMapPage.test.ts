import { flushPromises, mount } from '@vue/test-utils';
import { shallowRef } from 'vue';
import { expect, it, vi } from 'vitest';
import type { MapLayer } from '../../../../../../packages/ui-components/src/map/types';
import { projectRecordsKey, type RecordsPort } from '../../application/projectRecords';
import { hallPortKey, openHallKey } from '../../application/projectHall';
import EnergyMapPage from './EnergyMapPage.vue';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
vi.mock('../../application/mapSource', async () => ({ mapSource: (await import('vue')).ref(null), readMapSource: async () => null }));
vi.mock('../../../../../../packages/ui-components/src/map/BaseMap.vue', () => ({ default: { name: 'BaseMap', props: ['layers', 'marks', 'fit'], emits: ['press', 'pick', 'view'], template: '<div data-map />' } }));

const project = (id: string, more = {}) => ({ id, code: `YP${id}`, name: `项目${id}`, kind: 'CI', place: '某某路', regionCode: '440305', longitude: 113.93, latitude: 22.53, pvKw: 800, windKw: 0, storageKwh: 0, shared: false, mine: true, canChange: true,
  stages: [{ stage: 'RUN', openedAt: '2026-12-30T04:00:00Z', late: false }], createdAt: '2026-12-30T04:00:00Z', ...more });
async function page(port: RecordsPort | null) {
  invoke.mockResolvedValue({ version: 1, view: 'BACKBONE', need: null, files: {}, provinces: [] });
  const w = mount(EnergyMapPage, { props: { epoch: port ? 1 : null }, global: { provide: { [projectRecordsKey as symbol]: shallowRef(port) } } });
  await vi.waitFor(() => { if (!w.find('[data-map]').exists()) throw Error('not yet'); });
  await flushPromises();
  return { w, map: w.getComponent({ name: 'BaseMap' }), own: () => (w.getComponent({ name: 'BaseMap' }).props('layers') as MapLayer[]).find(layer => layer.id === 'records:own') };
}

it('shows the projects that have a place, opens one and hides them all', async () => {
  const { w, map, own } = await page(async () => ({ team: null, stages: [], projects: [project('1'), project('2', { longitude: null, latitude: null })] }) as never);
  expect(own()!.data.features.map(row => row.properties.id)).toEqual(['1']);
  map.vm.$emit('pick', { layer: 'records:own', id: '1', at: [113.93, 22.53] });
  await flushPromises();
  expect(w.get('[data-chosen]').text()).toContain('光伏 800 kW');
  await w.get('[data-list=RECORD]').trigger('click');
  expect(w.get('[data-items]').text()).toContain('项目1');
  await w.get('[data-group=records] .kind input').setValue(false);
  expect(own()!.hidden).toBe(true);
});
it('offers to build on an empty spot, after closing what was open', async () => {
  const { w, map } = await page(async () => ({ team: null, stages: [], projects: [project('1')] }) as never);
  map.vm.$emit('pick', { layer: 'records:own', id: '1', at: [113.93, 22.53] });
  await flushPromises();
  map.vm.$emit('press', [113.93, 22.53]);
  await flushPromises();
  expect(w.find('[data-chosen]').exists()).toBe(false);
  map.vm.$emit('press', [117, 36.65]);
  await flushPromises();
  await w.get('[data-build-here]').trigger('click');
  const [place] = w.emitted('build')![0] as [{ code: string; at: number[] }];
  expect(place.code.slice(0, 4)).toBe('3701');
  expect(place.at).toEqual([117, 36.65]);
  // Far out at sea there is no region to build in.
  map.vm.$emit('press', [150, 10]);
  await flushPromises();
  expect(w.find('[data-chosen]').exists()).toBe(false);
});
it('asks a visitor to sign in first and shows no layer', async () => {
  const { w, map, own } = await page(null);
  expect(own()).toBeUndefined();
  expect(w.find('[data-group=records]').exists()).toBe(false);
  map.vm.$emit('press', [117, 36.65]);
  await flushPromises();
  await w.get('[data-build-here]').trigger('click');
  expect(w.emitted('build')).toBeUndefined();
  expect(w.emitted('signIn')).toHaveLength(1);
});

it('shows a masked listing of the hall in its district only, and a known one where it is', async () => {
  const open = vi.fn(), row = { kind: 'CI', size: '1 MW', state: 'LISTED', sought: 'EPC', sample: false, regionCode: '320506', region: '江苏省苏州市吴中区' };
  const points = [{ ...row, id: 'm1', title: '苏州市吴中区 工商业光伏 1 MW', clear: false }, { ...row, id: 'm2', title: '苏州市吴中区 储能 2 MWh', clear: false }, { ...row, id: 'c1', title: '示例车间', clear: true, longitude: 120.61, latitude: 31.21 }];
  invoke.mockResolvedValue({ version: 1, view: 'BACKBONE', need: null, files: {}, provinces: [] });
  const w = mount(EnergyMapPage, { props: { epoch: 1 }, global: { provide: { [hallPortKey as symbol]: shallowRef({ epoch: 1, points: async () => ({ points }) }), [openHallKey as symbol]: open } } });
  await vi.waitFor(() => { if (!w.find('[data-map]').exists()) throw Error('not yet'); }); await flushPromises();
  const layer = () => (w.getComponent({ name: 'BaseMap' }).props('layers') as MapLayer[]).find(item => item.id === 'hall:all')!;
  const at = Object.fromEntries(layer().data.features.map(item => [item.properties.id, item.geometry.coordinates as [number, number]]));
  expect(at.c1).toEqual([120.61, 31.21]);
  expect(at.m1).not.toEqual(at.m2);
  w.getComponent({ name: 'BaseMap' }).vm.$emit('pick', { layer: 'hall:all', id: 'm1', at: at.m1 }); await flushPromises();
  expect(w.get('[data-chosen]').text()).toContain('不是项目的真实位置');
  await w.get('[data-open-hall]').trigger('click');
  expect(open).toHaveBeenCalledWith({ listing: 'm1' });
  await w.get('[data-group=hall] .kind input').setValue(false);
  expect(layer().hidden).toBe(true);
});
