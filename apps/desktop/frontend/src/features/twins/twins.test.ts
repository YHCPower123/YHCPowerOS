// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { sampleProjects, samplePark, shippedTwins, twinFor } from '../../../../../../packages/ui-components/src/model3d/twins';
import { models3d } from '../../infrastructure/models3dBridge';
import { emptyBook, sampleKeys, saved } from '../tools/campusDirectory';
import TwinManager from './TwinManager.vue';
import { devicesByProject, movedTo, placesFor, suggestedSite, twinView } from './twins';

const pv = (n: number, power: number | null = 10) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, type: 'PV', name: `${i + 1} 号`, state: 'run' as const, power }));
beforeEach(() => { saved.value = emptyBook(); models3d.ownTwins.value = []; });

it('names the same example projects as energy management', () => {
  expect(sampleProjects.map(project => project.id)).toEqual([samplePark, ...sampleKeys.map(key => `sample:${key}`)]);
});
it("shows the user's own twin before the published one, and never a hidden one", () => {
  const factory = sampleProjects[1]!.id, own = [{ id: 'own', name: '我的', site: 'pv' as const, projects: [factory] }];
  expect(twinFor(factory, own, undefined)?.id).toBe('own');
  expect(twinFor(factory, [], undefined)?.id).toBe('example-factory');
  expect(twinFor(factory, [], shippedTwins.map(twin => ({ ...twin, hidden: true })))).toBeNull();
});
it('keeps chosen places, fills the free ones and swaps two devices', () => {
  const devices = pv(3);
  expect([...placesFor(devices, { d2: 0 }, 3)]).toEqual([['d2', 0], ['d0', 1], ['d1', 2]]);
  expect(placesFor(devices, {}, 2).has('d2')).toBe(false);
  expect(movedTo(devices, {}, 3, 'd0', 2)).toEqual({ d0: 2, d1: 1, d2: 0 });
  expect(placesFor(devices, movedTo(devices, {}, 2, 'd2', 0), 2).get('d2')).toBe(0);
});
it('shows sums for the whole site and single devices in a focus', () => {
  const devices = [...pv(12), { id: 's', type: 'STORAGE', name: '储能柜', state: 'run' as const, power: -30 }];
  const all = twinView({ site: 'factory' }, { devices, flows: { load: 100, pv: 120, grid: -20 } });
  expect(all.labels.map(label => `${label.title} ${label.value}`)).toEqual(['工厂用电 100 kW', '光伏发电 120 kW', '电网上网 20 kW']);
  expect(all.count).toEqual({ pv: 8, storage: 1 });
  expect(twinView({ site: 'factory' }, { devices, focus: 'pv' }).labels).toHaveLength(8);
  expect(twinView({ site: 'factory' }, { devices, focus: 'storage' }).labels[0]).toMatchObject({ id: 's', index: 0, value: '充电 30 kW' });
  // A site without chargers shows its sums instead of an empty picture.
  expect(twinView({ site: 'pv' }, { devices, focus: 'storage' }).focus).toBe('');
  expect(twinView({ site: 'park' }, { devices: [], companies: [{ id: 'a', name: '甲', power: null }] })).toMatchObject({ labels: [{ id: 'a', value: '等待读数' }], flows: { c0: null } });
});
it('suggests a site from the devices', () => {
  expect(suggestedSite(true, [])).toBe('park'); expect(suggestedSite(false, pv(2))).toBe('pv');
  expect(suggestedSite(false, [...pv(1), { id: 'm', type: 'METER', name: '电表' }])).toBe('factory');
  expect(devicesByProject([{ id: 'x', name: '逆变器', kind: 2, enterpriseId: 'p' }])).toEqual({ p: [{ id: 'x', name: '逆变器', type: 'PV' }] });
});
it('lets users make, change and remove the twin of an own project, and only look at the examples', async () => {
  saved.value = { ...emptyBook(), companies: [{ id: 'p', name: '一厂', source: '' }] };
  const change = vi.spyOn(models3d, 'changeOwnTwin').mockImplementation(async (id, input) => { models3d.ownTwins.value = input ? [{ id, ...input }] : []; });
  const view = mount(TwinManager, { props: { devices: { p: pv(2) } }, global: { stubs: { TwinPicture: true } } });
  expect(view.get('[data-twin-project=p]').text()).toContain('还没有孪生图');
  await view.get(`[data-twin-project="${samplePark}"]`).trigger('click');
  expect(view.find('form').exists()).toBe(false);
  await view.get('[data-twin-back]').trigger('click');
  await view.get('[data-twin-project=p]').trigger('click');
  await view.get('input[value=factory]').setValue(true);
  await view.get('[data-twin-device=d0]').setValue('1');
  expect((view.get('[data-twin-device=d1]').element as HTMLSelectElement).value).toBe('0');
  await view.get('form').trigger('submit'); await flushPromises();
  expect(change).toHaveBeenLastCalledWith(expect.any(String), { name: '一厂', site: 'factory', projects: ['p'], units: { d0: 1, d1: 0 } });
  expect(view.get('[role=status]').text()).toContain('已保存');
  change.mockRejectedValueOnce(new Error('offline'));
  await view.get('[data-twin-name]').setValue('新名字'); await view.get('form').trigger('submit'); await flushPromises();
  expect(view.get('[role=alert]').text()).toContain('没有保存成功');
  expect((view.get('[data-twin-name]').element as HTMLInputElement).value).toBe('新名字');
  await view.get('[data-twin-remove]').trigger('click'); await view.get('[data-twin-remove-sure]').trigger('click'); await flushPromises();
  expect(models3d.ownTwins.value).toEqual([]);
});
