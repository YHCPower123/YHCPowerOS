import type { SiteReading } from '../../application/assistant/powers';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { factoryId, saved, type Enterprise } from '../tools/campusDirectory';
import { readBook, type Book } from '../tools/deviceAccess';
import { readingText } from '../tools/energyDisplay';
import { activeReading } from '../tools/enterpriseSettings';
import type { PointState } from '../tools/mappedFeeds';
import { ownDevices, stateNames, type OpsDevice } from '../tools/operations';
import { columns } from '../tools/plantPark';
import { collecting, status, type Receiver, type Station } from '../tools/plantReceiver';

const control = <T>(op: string, arg: unknown) => invokeDesktopCommand<T>('energy_collector_control', { op, arg });
const iso = (seconds: number | null | undefined) => seconds ? new Date(seconds * 1000).toISOString() : null;
const book = (): Book['devices'] => { try { return readBook().devices; } catch { return []; } };
/**
 * The newest values of the devices that this computer reads itself. The feed is asked for by the number of the plan that
 * is in force, never with a plan of our own: that would be taken as a new setting. Undefined: it did not answer.
 */
async function pointFeed(): Promise<PointState | null | undefined> {
  try {
    const inForce = await control<{ plan: number; devices: PointState['devices'] } | null>('alarm_settings', null);
    if (!inForce || !inForce.plan || !inForce.devices.length) return null;
    const feed = await control<Omit<PointState, 'devices' | 'now'>>('point_feed', inForce.plan);
    return { ...feed, devices: inForce.devices, now: Math.floor(Date.now() / 1000) };
  } catch { return undefined; }
}
const tones: Partial<Record<OpsDevice['state'], 'GOOD' | 'WARN'>> = { run: 'GOOD', warn: 'WARN', offline: 'WARN', fault: 'WARN' };
export function plantReading(org: Enterprise, station: Station | undefined, receiver: Receiver | undefined, feed: PointState | null, now: number, owned: Book['devices'], unread?: true): SiteReading {
  const on = !!station && collecting(receiver, station), said = station && receiver ? on ? status(receiver, now, station) : '已停止' : '';
  const own = owned.filter(row => row.enterpriseId === org.id), latest = (device: string, point: string) => feed ? activeReading(feed, own, device, point) : undefined;
  const packet = station?.live ?? station?.last;
  const meters = (station?.labels ?? []).map((name, i) => {
    const row = packet?.rows[i];
    return { name, state: !packet ? '等待读数' : said === '接收中' ? '接收中' : '最后一次读数', ...(said === '接收中' ? { tone: 'GOOD' as const } : {}), at: iso(packet?.at),
      // The first four: what comes from the grid, what is made, and the battery. Nothing that this point does not have.
      values: row ? columns.slice(0, 4).flatMap((column, k) => Number.isFinite(row[k]) && (k === 0 || row[k] !== 0) ? [[column.name, `${readingText(row[k])} ${column.unit}`] as const] : []) : [] };
  });
  const devices = ownDevices(own, latest, now).map(row => {
    const points = own.find(item => item.id === row.id)!.points.filter(item => item.enabled).map(item => ({ item, last: latest(row.id, item.id) })), newest = Math.max(0, ...points.map(({ last }) => last?.at ?? 0));
    return { name: row.name, state: row.note ? `${stateNames[row.state]}：${row.note}` : stateNames[row.state], ...(tones[row.state] ? { tone: tones[row.state]! } : {}), at: iso(newest),
      values: points.flatMap(({ item, last }) => last && Number.isFinite(last.value) ? [[item.name, `${readingText(last.value)} ${item.unit}`.trim()] as const] : []) };
  });
  const all = [...meters, ...devices], reading = said === '接收中' || devices.some(row => row.values.length > 0);
  return { id: org.id, name: org.name, record: org.record ?? null, devices: all, good: reading && !devices.some(row => row.tone === 'WARN'), ...(unread ? { unread } : {}), state: unread && !reading ? '没有读到采集状态' : !all.length ? '未接设备' : reading ? '正在采集' : said || '等待读数' };
}
export async function localSites(): Promise<readonly SiteReading[]> {
  const rows = saved.value.companies.filter(row => !row.hidden && !row.sample);
  if (!rows.length) return [];
  const [receiver, feed] = await Promise.all([control<Receiver | null>('plant_status', { dashboard: true, readOnly: true }).catch(() => null), pointFeed()]), owned = book(), now = Date.now() / 1000;
  // A plant that reads its own points is known by the feed, one with a receiver by the receiver.
  return rows.map(org => { const unread = org.source ? !receiver : owned.some(row => row.enterpriseId === org.id) && feed === undefined;
    return plantReading(org, receiver?.sites?.find(site => factoryId(site) === org.source), receiver ?? undefined, feed ?? null, now, owned, unread || undefined); });
}
