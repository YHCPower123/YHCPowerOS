import type { ProjectEvent } from '../../application/assistant/desk';
import type { AlarmReading } from '../../application/assistant/powers';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { evidence, levelName, names, phases, state, type Entry, type Page } from '../tools/alarmReport';
import { saved } from '../tools/campusDirectory';

const query = (open: boolean) => invokeDesktopCommand<Page>('energy_collector_control', { op: 'alarm_query', arg: { open: true, history: !open, snapshot: false, offset: 0, kind: '', level: -1, stage: '', search: '', start: 0, end: null } });
const title = (row: Entry) => `${row.detail.deviceName || '后台采集'}：${names[row.kind] ?? '告警'}`, iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const reading = (row: Entry): AlarmReading => ({ id: row.id, title: title(row), level: levelName(row) ?? '未分级', text: evidence(row), point: row.detail.pointName, state: state(row), stage: phases[row.stage], started: iso(row.started), ended: row.ended === null ? null : iso(row.ended) });
export async function alarmReadings(open: boolean): Promise<readonly AlarmReading[] | null> {
  const page = await query(open).catch(() => null);
  return Array.isArray(page?.events) ? page.events.filter(row => !open || row.ended === null).slice(0, 50).map(reading) : null;
}
/**
 * The alarms of the collection on this computer. An alarm does not name its site, so it is only told in a project
 * when this computer has exactly one site with data and that site belongs to a project.
 */
export async function localAlarms(): Promise<readonly (Omit<ProjectEvent, 'project' | 'title'> & { record: string })[]> {
  const sites = saved.value.companies.filter(row => row.source && !row.hidden && !row.sample), record = sites.length === 1 ? sites[0]!.record : undefined;
  if (!record) return [];
  return (await alarmReadings(true) ?? []).slice(0, 20).map(row => ({
    record, key: `alarm:${row.id}`, at: row.started,
    card: { type: 'ALARM', title: row.title, status: row.level, tone: 'WARN', rows: [['情况', row.text], ...(row.point ? [['点位', row.point] as const] : []), ['状态', row.state]],
      source: '本机采集', open: { to: 'SCREEN', screen: 'iot-operations' }, openLabel: '到能碳管理处理' },
  }));
}
