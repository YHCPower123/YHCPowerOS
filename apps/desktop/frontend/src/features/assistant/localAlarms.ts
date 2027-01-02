import type { ProjectEvent } from '../../application/assistant/desk';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { evidence, levelName, names, state, type Page } from '../tools/alarmReport';
import { saved } from '../tools/campusDirectory';

/**
 * The alarms of the collection on this computer. An alarm does not name its site, so it is only told in a project
 * when this computer has exactly one site with data and that site belongs to a project.
 */
export async function localAlarms(): Promise<readonly (Omit<ProjectEvent, 'project' | 'title'> & { record: string })[]> {
  const sites = saved.value.companies.filter(row => row.source && !row.hidden && !row.sample), record = sites.length === 1 ? sites[0]!.record : undefined;
  if (!record) return [];
  const page = await invokeDesktopCommand<Page>('energy_collector_control', { op: 'alarm_query', arg: { open: true, history: false, snapshot: false, offset: 0, kind: '', level: -1, stage: '', search: '', start: 0, end: null } }).catch(() => null);
  return (page?.events ?? []).filter(row => row.ended === null).slice(0, 20).map(row => ({
    record, key: `alarm:${row.id}`, at: new Date(row.started * 1000).toISOString(),
    card: { type: 'ALARM', title: `${row.detail.deviceName || '后台采集'}：${names[row.kind] ?? '告警'}`, status: levelName(row), tone: 'WARN', rows: [['情况', evidence(row)], ...(row.detail.pointName ? [['点位', row.detail.pointName] as const] : []), ['状态', state(row)]],
      source: '本机采集', open: { to: 'SCREEN', screen: 'iot-operations' }, openLabel: '到能碳管理处理' },
  }));
}
