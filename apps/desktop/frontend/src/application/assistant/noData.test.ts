import { beforeEach, expect, it, vi } from 'vitest';
const { answers, companies } = vi.hoisted(() => ({ answers: {} as Record<string, () => unknown>, companies: [] as unknown[] }));
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: async (_command: string, { op }: { op: string }) => answers[op]!() }));
vi.mock('../../features/tools/campusDirectory', async original => ({ ...await original<object>(), factoryId: (site: { id: string }) => site.id, saved: { value: { companies } } }));
vi.mock('../../features/tools/deviceAccess', async original => ({ ...await original<object>(), readBook: () => ({ devices: [] }) }));
import { alarmReadings, localAlarms } from '../../features/assistant/localAlarms';
import { localSites } from '../../features/assistant/localDevices';
import { powersFor } from './assistant.testkit';
import { createRegistry } from './modules';
import type { Powers, SiteReading } from './powers';
import type { Ground } from './registry';
import { memoryStore } from './store';

/** Three answers that must never be mixed up: it could not be read, nothing is connected, and there is truly none. */
const ground = { client: 'DESKTOP', source: 'PC', project: null, conversation: 'main', said: [], files: [], tell() {}, signal: new AbortController().signal } as unknown as Ground;
const meter = { name: '进线总表', state: '接收中', at: null, values: [] }, site: SiteReading = { id: 's', name: '一号厂区', record: 'one', state: '正在采集', good: true, devices: [meter] };
const ask = async (id: string, more: Partial<Powers>, input = {}) => {
  try { const out = await createRegistry(powersFor(memoryStore(), more).powers).get(id)!.run!(input, ground); return JSON.stringify([out.data, out.cards]); } catch (reason) { return (reason as Error).message; }
};
beforeEach(() => { companies.length = 0; for (const key of Object.keys(answers)) delete answers[key]; });

it('tells alarms that were not read, no devices and no alarms apart', async () => {
  const unread = await ask('alarm_read', { alarms: async () => null, sites: async () => [site] });
  expect(unread).toContain('没有读到告警数据');
  for (const sites of [[], [{ ...site, devices: [] }]]) expect(await ask('alarm_read', { alarms: async () => [], sites: async () => sites })).toContain('还没有接入设备');
  const none = await ask('alarm_read', { alarms: async () => [], sites: async () => [site] });
  expect(none).toContain('没有还在持续的告警');
  // The collection does not say whether there are devices: that is no proof that there are none.
  expect(await ask('alarm_read', { alarms: async () => [], sites: async () => [{ ...site, devices: [], unread: true }] })).not.toContain('还没有接入设备');
});
it('tells devices that were not read from devices that are not there', async () => {
  expect(await ask('device_read', { sites: async () => [{ ...site, devices: [], unread: true }] })).toContain('没有读到设备数据');
  expect(await ask('device_read', { sites: async () => [{ ...site, devices: [] }] })).toContain('还没有接入设备');
  expect(await ask('device_read', { sites: async () => [] })).toContain('还没有接入设备');
});
it('reads null and a failure of the collection as not read', async () => {
  for (const answer of [() => null, () => ({}), () => { throw Error('offline'); }]) { answers.alarm_query = answer; expect(await alarmReadings(true)).toBeNull(); }
  answers.alarm_query = () => ({ events: [] }); expect(await alarmReadings(true)).toEqual([]);
  companies.push({ id: 's', name: '一号厂区', source: 'x', record: 'one' });
  answers.alarm_query = () => null; expect(await localAlarms()).toEqual([]);
  answers.plant_status = () => null; answers.alarm_settings = () => null;
  expect(await localSites()).toMatchObject([{ unread: true, good: false, state: '没有读到采集状态' }]);
  answers.plant_status = () => ({ sites: [] });
  const [known] = await localSites(); expect(known).toMatchObject({ state: '未接设备' }); expect(known).not.toHaveProperty('unread');
});
it('tells due dates that were not read from nothing due, and an empty list from a failure', async () => {
  const port = (all: object) => ({ records: () => (async () => ({ team: null, stages: [], projects: [], ...all })) as never });
  const { powers } = powersFor(memoryStore()), [project] = (await powers.records()!('GET')).projects;
  expect(await ask('project_list', port({ projects: [project] }), { dueOnly: true })).toContain('没有读到要办的事');
  expect(await ask('project_list', port({ projects: [project], dues: [] }), { dueOnly: true })).toContain('0 项');
  expect(await ask('project_list', port({ dues: [] }))).toContain('还没有项目');
  expect(await ask('project_read', port({ projects: [project] }), { project: project!.name })).toContain('没有读到');
});
