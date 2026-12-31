import { flushPromises, mount } from '@vue/test-utils';
import { ref, shallowRef } from 'vue';
import { beforeAll, expect, it, vi } from 'vitest';
import { loadRegions, type Bounds } from '../../../../../../packages/ui-components/src/map/regions';
import counties from '../../../../../../packages/ui-components/src/map/counties.json';
import { comesLate, projectRecordsKey, recordFault, regionNear, sizeText, type ProjectRecord, type ProjectRecords as Answer, type RecordsPort } from '../../application/projectRecords';
import ProjectRecords from './ProjectRecords.vue';
import ProjectLibrary from '../../components/ProjectLibrary.vue';

vi.mock('../../application/mapSource', async () => ({ mapSource: (await import('vue')).ref(null), readMapSource: async () => null }));
beforeAll(() => loadRegions());

const record = (more: Partial<ProjectRecord> = {}): ProjectRecord => ({ id: 'a', code: 'YP00000001', name: '一号厂房屋顶', kind: 'CI', place: '某某路 1 号', regionCode: '440305', longitude: 113.93, latitude: 22.53, pvKw: 800, windKw: 0, storageKwh: 0,
  shared: false, mine: true, canChange: true, stages: [{ stage: 'RUN', openedAt: '2026-12-30T04:00:00+00:00', late: false }], createdAt: '2026-12-30T04:00:00+00:00', ...more });
const answer = (projects: ProjectRecord[], team: Answer['team'] = null): Answer => ({ team, stages: ['PLAN', 'BUILD', 'RUN', 'ASSET'], projects });
const team = { id: 't', name: '示例队' };
async function page(projects: ProjectRecord[], inTeam: Answer['team'] = null, props = {}) {
  const port = vi.fn<RecordsPort>().mockResolvedValue(answer(projects, inTeam));
  const w = mount(ProjectRecords, { props, global: { provide: { [projectRecordsKey as symbol]: shallowRef(port) } } });
  await flushPromises();
  return { w, port };
}

it('shows each project as a card with its four stages', async () => {
  const { w } = await page([record({ shared: true, stages: [{ stage: 'PLAN', openedAt: '2026-12-31T04:00:00+00:00', late: true }, ...record().stages] }), record({ id: 'b', name: '同事的站', mine: false, canChange: false, shared: true })], team);
  const card = w.get('[data-record="a"]');
  expect(card.text()).toContain('YP00000001');
  expect(card.text()).toContain('光伏 800 kW');
  expect(card.find('[data-record-shared]').exists()).toBe(true);
  expect(card.get('[data-stage="PLAN"]').text()).toContain('后补');
  expect(card.get('[data-stage="RUN"]').text()).not.toContain('后补');
  expect(card.find('[data-stage="BUILD"] button').exists()).toBe(true);
  const other = w.get('[data-record="b"]');
  expect(other.find('button').exists()).toBe(false);
  expect(other.get('[data-stage="BUILD"]').text()).toContain('未开通');
});
it('begins a project at any stage, with its size, and asks for what is missing', async () => {
  const { w, port } = await page([]);
  expect(w.find('[data-record-empty]').exists()).toBe(true);
  await w.get('[data-record-new]').trigger('click');
  expect(w.find('[data-record-share]').exists()).toBe(false);
  await w.get('form').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('项目名称');
  await w.get('[data-record-name]').setValue('  二号站 ');
  await w.get('form').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('哪个阶段');
  await w.get('input[value=RUN]').setValue(true);
  await w.get('[data-record-size=storageKwh]').setValue('-1');
  await w.get('form').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('容量');
  expect(port).toHaveBeenCalledTimes(1);
  await w.get('[data-record-size=storageKwh]').setValue('215.5');
  port.mockResolvedValueOnce(answer([record({ name: '二号站' })]));
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(port).toHaveBeenLastCalledWith('POST', '', { name: '二号站', kind: 'CI', place: '', regionCode: null, longitude: null, latitude: null, pvKw: 0, windKw: 0, storageKwh: 215.5, shared: false, stage: 'RUN' });
  expect(w.find('form').exists()).toBe(false);
  expect(w.text()).toContain('项目档案已建立');
});
it('opens an earlier stage only after asking, and says that it is added afterwards', async () => {
  const { w, port } = await page([record()]);
  await w.get('[data-stage="PLAN"] button').trigger('click');
  expect(port).toHaveBeenCalledTimes(1);
  expect(w.get('[data-record-asking]').text()).toContain('后补');
  await w.get('[data-record-sure]').trigger('click');
  expect(port).toHaveBeenLastCalledWith('POST', '/a/stages', { stage: 'PLAN' });
  await flushPromises();
  await w.get('[data-stage="ASSET"] button').trigger('click');
  expect(w.get('[data-record-asking]').text()).not.toContain('后补');
});
it('changes and shares a project without touching its place, also a place without a region', async () => {
  const { w, port } = await page([record(), record({ id: 'b', regionCode: null }), record({ id: 'c', mine: false, shared: true })], team);
  await w.get('[data-record="a"] [data-record-edit]').trigger('click');
  await flushPromises();
  await w.get('[data-record-share]').setValue(true);
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(port).toHaveBeenLastCalledWith('PUT', '/a', expect.objectContaining({ regionCode: '440305', longitude: 113.93, latitude: 22.53, pvKw: 800, shared: true }));
  expect(port.mock.lastCall![2]).not.toHaveProperty('stage');
  await w.get('[data-record="b"] [data-record-edit]').trigger('click');
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(port).toHaveBeenLastCalledWith('PUT', '/b', expect.objectContaining({ regionCode: null, longitude: 113.93, latitude: 22.53 }));
  // Taking a colleague's project out of the team is not offered to whoever manages the team.
  await w.get('[data-record="c"] [data-record-edit]').trigger('click');
  expect(w.find('[data-record-share]').exists()).toBe(false);
});
it('keeps what was typed when the website refuses, and says why', async () => {
  const { w, port } = await page([record()], team);
  await w.get('[data-record="a"] [data-record-edit]').trigger('click');
  await w.get('[data-record-name]').setValue('新名字');
  port.mockRejectedValueOnce('PROJECT_NO_TEAM');
  await w.get('form').trigger('submit');
  await flushPromises();
  expect(w.get('[role=alert]').text()).toContain('不在团队里');
  expect((w.get('[data-record-name]').element as HTMLInputElement).value).toBe('新名字');
});
it('begins where somebody pressed on the map and asks to check the region', async () => {
  const { w, port } = await page([], null, { start: { code: '440305', at: [113.93, 22.53] } });
  await flushPromises();
  expect(w.emitted('started')).toHaveLength(1);
  expect(w.get('[data-record-check]').text()).toContain('请核对');
  expect((w.get('[data-place-step="2"]').element as HTMLSelectElement).value).toBe('440305');
  await w.get('[data-record-name]').setValue('地图上的项目');
  await w.get('input[value=PLAN]').setValue(true);
  await w.get('form').trigger('submit');
  expect(port).toHaveBeenLastCalledWith('POST', '', expect.objectContaining({ regionCode: '440305', longitude: 113.93, latitude: 22.53, stage: 'PLAN' }));
});
it('forgets everything when another account signs in, and offers signing in without one', async () => {
  const port = shallowRef<RecordsPort | null>(async () => answer([record()]));
  const w = mount(ProjectRecords, { global: { provide: { [projectRecordsKey as symbol]: port } } });
  await flushPromises();
  expect(w.find('[data-record="a"]').exists()).toBe(true);
  port.value = null;
  await flushPromises();
  expect(w.find('[data-record="a"]').exists()).toBe(false);
  await w.get('[data-record-sign-in]').trigger('click');
  expect(w.emitted('signIn')).toHaveLength(1);
});
it('stands beside the calculations in 项目库, which stay the first view', async () => {
  const port = ref<RecordsPort>(async () => answer([]));
  const w = mount(ProjectLibrary, { attachTo: document.body, global: { provide: { [projectRecordsKey as symbol]: port } } });
  try {
    expect(w.find('[data-project-records]').exists()).toBe(false);
    expect(w.get('.project-dashboard').isVisible()).toBe(true);
    await w.get('[data-library-view=records]').trigger('click');
    expect(w.find('[data-project-records]').exists()).toBe(true);
    expect(w.get('.project-dashboard').isVisible()).toBe(false);
    await w.setProps({ filter: 'PV' });
    expect(w.get('.project-dashboard').isVisible()).toBe(true);
    await w.setProps({ recordPlace: { code: '440305' } });
    await flushPromises();
    expect(w.find('[data-record-form]').exists()).toBe(true);
    expect(w.emitted('record-started')).toHaveLength(1);
  } finally { w.unmount(); }
});
it('knows late stages, sizes, reasons and the region around a point', () => {
  expect(comesLate('BUILD', record().stages)).toBe(true);
  expect(comesLate('ASSET', record().stages)).toBe(false);
  expect(sizeText({ pvKw: 1200, windKw: 0, storageKwh: 215.5 })).toBe('光伏 1,200 kW，储能 215.5 kWh');
  expect(recordFault(new Error('PROJECT_TOO_MANY'))).toContain('500');
  expect(recordFault('x')).toContain('再试');
  const boxes = counties as unknown as Record<string, Bounds>;
  expect(regionNear([116.4, 39.915], boxes)?.slice(0, 2)).toBe('11');
  expect(regionNear([117.0, 36.65], boxes)?.slice(0, 4)).toBe('3701');
  expect(regionNear([150, 10], boxes)).toBeUndefined();
});
