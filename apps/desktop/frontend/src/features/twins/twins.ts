import { kilowatts, sumKinds, sumLabel, twinSite, twinSites, type Twin, type TwinCount, type TwinFlows, type TwinFocus, type TwinKind, type TwinLabel, type TwinSite, type TwinState } from '../../../../../../packages/ui-components/src/model3d/twins';
import { models3d } from '../../infrastructure/models3dBridge';
import { typeOfKind } from '../tools/operations';

/** A device as the twin needs it; the devices of the operations pages fit. `power`: kilowatts, storage positive while it discharges. */
export interface TwinDevice { id: string; type: string; name: string; state?: TwinState; power?: number | null }
export interface TwinCompany { id: string; name: string; power: number | null }

/** The twin that is shown for a project or a park, the user's own before the platform's. */
export const twinOf = (project: string): Twin | null => models3d.twinOf(project);
export const hasTwin = (project: string) => !!twinOf(project);

const kindOf: Record<string, 'pv' | 'storage' | 'charger' | undefined> = { PV: 'pv', STORAGE: 'storage', CHARGER: 'charger' };
export const placedKinds = ['pv', 'storage', 'charger'] as const;
export const placesOf = (site: TwinSite, kind: string): number => (twinSite(site)?.most as Record<string, number> | undefined)?.[kind] ?? 0;
export const devicesOf = <D extends TwinDevice>(devices: readonly D[], kind: string) => devices.filter(device => kindOf[device.type] === kind);

/** Which place each device of one kind has: the chosen ones first, the others fill what is free. One without a place is missing here. */
export function placesFor(devices: readonly { id: string }[], units: Record<string, number> | undefined, most: number): Map<string, number> {
  const places = new Map<string, number>(), used = new Set<number>();
  for (const { id } of devices) {
    const at = units?.[id];
    if (at != null && at < most && !used.has(at)) { places.set(id, at); used.add(at); }
  }
  let next = 0;
  for (const { id } of devices) {
    if (places.has(id)) continue;
    while (used.has(next)) next++;
    if (next >= most) break;
    places.set(id, next); used.add(next);
  }
  return places;
}
/** Moves a device to a place; the one that stood there takes the old place. Every device keeps a place of its own. */
export function movedTo(devices: readonly { id: string }[], units: Record<string, number>, most: number, id: string, place: number): Record<string, number> {
  const places = placesFor(devices, units, most), before = places.get(id);
  const other = [...places].find(([key, at]) => key !== id && at === place)?.[0];
  places.set(id, place);
  if (other) before == null ? places.delete(other) : places.set(other, before);
  return { ...units, ...Object.fromEntries(places) };
}

/** What the picture shows: the sums of the whole site, or, with a focus, the single devices of that kind. */
export function twinView(twin: Pick<Twin, 'site' | 'units'>, input: { devices: readonly TwinDevice[]; companies?: readonly TwinCompany[]; flows?: TwinFlows; focus?: TwinFocus }) {
  const { site, units } = twin, flows: TwinFlows = { ...input.flows }, count: TwinCount = {};
  for (const kind of placedKinds) {
    const most = placesOf(site, kind), have = devicesOf(input.devices, kind).length;
    if (most && have) count[kind] = Math.min(have, most);
  }
  const focus: TwinFocus = input.focus && placesOf(site, input.focus) && devicesOf(input.devices, input.focus).length ? input.focus : '';
  const companies = (input.companies ?? []).slice(0, placesOf(site, 'company'));
  companies.forEach((company, index) => { flows[`c${index}` as 'c0'] = company.power; });
  if (focus) {
    const devices = devicesOf(input.devices, focus), places = placesFor(devices, units, placesOf(site, focus));
    const labels = devices.flatMap((device): TwinLabel[] => places.has(device.id) ? [{ id: device.id, kind: focus, index: places.get(device.id)!, title: device.name, value: valueOf(device, focus), state: device.state ?? 'waiting' }] : []);
    return { labels, flows, count, focus };
  }
  const labels: TwinLabel[] = companies.map((company, index) => ({ id: company.id, kind: 'company', index, title: company.name, value: kilowatts(company.power), state: company.power == null ? 'waiting' : 'run' }));
  // A kind the project does not have gets no label, instead of a reading that never comes.
  for (const kind of sumKinds(site)) if (kind in flows) labels.push(sumLabel(kind, flows[kind]));
  return { labels, flows, count, focus };
}
const silent: Partial<Record<TwinState, string>> = { offline: '离线', fault: '故障', waiting: '等待读数', unset: '未填地址' };
function valueOf({ power, state }: TwinDevice, kind: TwinKind) {
  if (power == null) return silent[state ?? 'waiting'] ?? '等待读数';
  const way = kind === 'storage' && Math.abs(power) >= .05 ? power > 0 ? '放电 ' : '充电 ' : '';
  return way + kilowatts(power);
}

/** The devices that the user connected, by project. */
export function devicesByProject(devices: readonly { id: string; name: string; kind: number; enterpriseId?: string }[]): Record<string, TwinDevice[]> {
  const all: Record<string, TwinDevice[]> = {};
  for (const { id, name, kind, enterpriseId } of devices) {
    const type = typeOfKind(kind);
    if (enterpriseId && type) (all[enterpriseId] ??= []).push({ id, name, type });
  }
  return all;
}
/** The site that fits what a project has. */
export function suggestedSite(park: boolean, devices: readonly TwinDevice[]): TwinSite {
  if (park) return 'park';
  const kinds = placedKinds.filter(kind => devicesOf(devices, kind).length);
  return kinds.length === 1 && !devices.some(device => device.type === 'METER') ? kinds[0]! : 'factory';
}
export const sitesFor = (park: boolean) => twinSites.filter(site => (site.id === 'park') === park);
