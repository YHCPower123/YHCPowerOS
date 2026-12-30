import type { MapLayer } from '../../../../../packages/ui-components/src/map/types';
import { invokeDesktopCommand } from '../infrastructure/desktopBridge';
import type { PaidTier } from './accountAccess';

/** What the website lets this person see. `files`: name and digest of every file that is open; nothing else can be read. */
export interface MapOverview { version: number; publishedAt?: string; view: 'TOTALS' | 'BACKBONE' | 'FULL'; need: PaidTier | null; example?: string; backboneKv?: number; private?: readonly string[];
  files: Readonly<Record<string, string>>; provinces: readonly Readonly<{ code: string; name: string; open: boolean }>[] }
export type Figure = readonly [value: number, asOf: string, source?: string];
export interface Totals { lines: Readonly<Record<string, number>>; stations: Readonly<Record<string, number>>; kinds: Readonly<Record<string, number>>; figures: Readonly<Record<string, Figure>> }
export interface Place { no: number; at: readonly [number, number]; kind: string; kv: number; name: string; region: string; exact: boolean }
export interface Company { id: string; name: string; category: string; products: string; region: string; serves: readonly string[]; website: string; phone: string; source: string }
export interface Detail { no: number; content: string; kind: string; name: string; place: string; exact: boolean; voltageKv: number | null; powerKw: number | null; energyKwh: number | null;
  status: string; startYear: number | null; source: string; sourceDate: string | null; reliability: string }
/** What only accounts with a grant get. `no`: the station on the map it belongs to. */
export interface PrivateEntry { topic: string; title: string; region: string; no: number | null; rows: readonly (readonly [string, string])[]; hours: readonly number[] | null; source: string; asOf: string }
export const privateTitles: Readonly<Record<string, string>> = { NODE_PRICE: '节点电价', SECTION: '断面', TRANSFORMER: '主变容量' };
type Features = MapLayer['data'];
export interface Province { lines: Features; places: readonly Place[]; figures: Readonly<Record<string, Readonly<Record<string, Figure>>>> }

export const kindTitles: Readonly<Record<string, string>> = { LINE: '输电线路', STATION: '变电站', COAL: '火电', GAS: '燃气发电', HYDRO: '水电', WIND: '风电', SOLAR: '集中式光伏', CI_SOLAR: '工商业分布式光伏',
  BIOMASS: '生物质发电', WASTE: '垃圾发电', OTHER: '其他发电', GRID_STORAGE: '集中式储能', CI_STORAGE: '工商业储能', CI_LOAD: '工商业用电户', CHARGER: '充电站', COMPANY: '产业链公司' };
export const kindColours: Readonly<Record<string, string>> = { STATION: '#1f6fc4', COAL: '#6d5a4e', GAS: '#a8741a', HYDRO: '#1597c9', WIND: '#149c8c', SOLAR: '#ee9a12', CI_SOLAR: '#d9b310', BIOMASS: '#5f9e45', WASTE: '#8b7bbd', OTHER: '#7f8c99',
  GRID_STORAGE: '#7d43cf', CI_STORAGE: '#a578e2', CI_LOAD: '#c43c73', CHARGER: '#e27aa6', COMPANY: '#24405c' };
export const categoryTitles: Readonly<Record<string, string>> = { MAKING: '设备制造', INVESTING: '开发和投资', BUILDING: '设计和施工', SERVICE: '运行服务' };
export const statusTitles: Readonly<Record<string, string>> = { RUNNING: '运行', BUILDING: '在建', PLANNED: '规划', STOPPED: '停运' };
export const reliabilityTitles: Readonly<Record<string, string>> = { CHECKED: '已核对', SOURCE: '来自公开资料，未逐条核对', ESTIMATE: '估计' };
export const figureTitles: Readonly<Record<string, readonly [title: string, unit: string, divide: number]>> = { PV_CI_KW: ['工商业分布式光伏', '万 kW', 1e4], PV_HOME_COUNT: ['户用光伏', '万户', 1e4], PV_HOME_KW: ['户用光伏装机', '万 kW', 1e4],
  WIND_DISTRIBUTED_KW: ['分散式风电', '万 kW', 1e4], STORAGE_HOME_KWH: ['户用储能', '万 kWh', 1e4], POPULATION: ['常住人口', '万人', 1e4], POWER_USE_KWH: ['全年用电量', '亿 kWh', 1e8], HOME_USE_KWH: ['居民用电量', '亿 kWh', 1e8], CHARGER_COUNT: ['充电桩', '万个', 1e4],
  NUCLEAR_KW: ['核电（在运）', '万 kW', 1e4], NUCLEAR_PLANNED_KW: ['核电（在建和已核准）', '万 kW', 1e4] };
/** Nuclear power has no place on the map. Its size stands in the sidebar, by region. */
export const nuclear = ['NUCLEAR_KW', 'NUCLEAR_PLANNED_KW'] as const;
/** The switches of the page, each with the kinds behind it. */
export const groups = [
  { key: 'grid', title: '输电线路', kinds: ['LINE'] }, { key: 'stations', title: '变电站', kinds: ['STATION'] },
  { key: 'plants', title: '电站', kinds: ['COAL', 'GAS', 'HYDRO', 'WIND', 'SOLAR', 'CI_SOLAR', 'BIOMASS', 'WASTE', 'OTHER'] },
  { key: 'storage', title: '储能', kinds: ['GRID_STORAGE', 'CI_STORAGE'] }, { key: 'loads', title: '用电和充电', kinds: ['CI_LOAD', 'CHARGER'] }, { key: 'companies', title: '产业链公司', kinds: ['COMPANY'] },
] as const;
export type GroupKey = (typeof groups)[number]['key'];
/** One switch: a kind, or a step of voltage of lines and stations. */
export const partOf = (kind: string, kv: number) => kind === 'LINE' || kind === 'STATION' ? `${kind}:${voltageColour(kv)}` : kind;
export const voltages = [[1000, '#b3123c', '800 kV 及以上'], [500, '#e0482f', '500 至 750 kV'], [330, '#e08a1e', '330 kV'], [220, '#3178c6', '220 kV'], [0, '#5c9a6b', '110 kV 及以下']] as const;
export const voltageColour = (kv: number) => (kv >= 800 ? voltages[0] : voltages.find(([from]) => kv >= from && from < 1000)!)[1];

/** Lines come as a first point and then steps, in thousandths of a degree. */
export function track(steps: readonly number[]): [number, number][] {
  const points: [number, number][] = [];
  let x = 0, y = 0;
  for (let i = 0; i + 1 < steps.length; i += 2) { x += steps[i]!; y += steps[i + 1]!; points.push([x / 1000, y / 1000]); }
  return points;
}
export const features = (rows: readonly { id: string; colour: string; at?: readonly [number, number]; line?: readonly (readonly [number, number])[] }[]): Features => ({ type: 'FeatureCollection',
  features: rows.map(({ id, colour, at, line }) => ({ type: 'Feature', properties: { id, colour }, geometry: at ? { type: 'Point', coordinates: at } : { type: 'LineString', coordinates: line } })) });
type LinesFile = { lines: readonly (readonly number[])[] };
type PlacesFile = { places: readonly (readonly [number, number, number, string, number, string, string, 0 | 1])[]; figures: Province['figures'] };
export const readProvince = (lines: LinesFile | null, places: PlacesFile | null): Province => ({
  lines: features((lines?.lines ?? []).map(([no, kv, ...steps]) => ({ id: String(no), colour: voltageColour(kv!), line: track(steps) }))),
  places: (places?.places ?? []).map(([no, x, y, kind, kv, name, region, exact]) => ({ no, at: [x / 1000, y / 1000], kind, kv, name, region, exact: exact === 1 })), figures: places?.figures ?? {} });

/** One person's look at the map. Files are asked for when they are needed and kept while the page is open. */
export function openEnergyMap(epoch: number | null, invoke: typeof invokeDesktopCommand = invokeDesktopCommand) {
  const read = <T>(tail: string) => invoke<T>('read_energy_map', { ...(epoch === null ? {} : { accountEpoch: epoch }), tail });
  const kept = new Map<string, Promise<unknown>>();
  let overview: MapOverview | undefined;
  const has = (name: string) => !!overview && Object.hasOwn(overview.files, name);
  function file<T>(name: string): Promise<T | null> {
    if (!has(name)) return Promise.resolve(null);
    const known = kept.get(name) as Promise<T> | undefined;
    if (known) return known;
    const asked = read<T>(`/files/${name}`);
    kept.set(name, asked);
    asked.catch(() => kept.delete(name));
    return asked;
  }
  return {
    async overview() { return overview = await read<MapOverview>(''); },
    has,
    totals: async () => (await file<{ provinces: Record<string, Totals> }>('totals'))?.provinces ?? {},
    async backbone() {
      const found = await file<{ lines: readonly (readonly number[])[]; stations: readonly (readonly [number, number, number])[] }>('backbone');
      return found && { lines: features(found.lines.map(([kv, ...steps], i) => ({ id: `b${i}-${kv}`, colour: voltageColour(kv!), line: track(steps) }))),
        stations: features(found.stations.map(([x, y, kv], i) => ({ id: `b${i}-${kv}`, colour: voltageColour(kv), at: [x / 1000, y / 1000] }))) };
    },
    companies: async () => ((await file<{ companies: readonly (readonly [string, string, string, string, string[], string, string, string])[] }>('companies'))?.companies ?? [])
      .map(([name, category, products, region, serves, website, phone, source], i): Company => ({ id: `c${i}`, name, category, products, region, serves, website, phone, source })),
    async province(code: string) {
      const [lines, places] = await Promise.all([file<LinesFile>(`lines-${code}`), file<PlacesFile>(`places-${code}`)]);
      return lines || places ? readProvince(lines, places) : null;
    },
    confidential: async (code: string) => overview?.private?.length ? (await read<{ items: readonly PrivateEntry[] }>(`/private/${code}`)).items : [],
    detail: (no: number) => read<Detail>(`/items/${no}`),
  };
}
export function mapFault(reason: unknown): string {
  const code = reason instanceof Error ? reason.message : String(reason);
  if (code.includes('LIMIT_REACHED')) return '今天查看的内容已经很多了，请明天再继续。';
  if (code.includes('NOT_OPEN') || code.includes('ACCESS_REQUIRED')) return '您的账号还不能查看这部分内容。';
  if (code.includes('SESSION_REQUIRED')) return '登录后才能查看详情。';
  return '暂时没有读到地图内容，请检查网络后重试。';
}
