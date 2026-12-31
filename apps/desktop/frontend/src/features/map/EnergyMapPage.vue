<script setup lang="ts">
import { computed, inject, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue';
import BaseMap from '../../../../../../packages/ui-components/src/map/BaseMap.vue';
import RegionPath from '../../../../../../packages/ui-components/src/map/RegionPath.vue';
import { below, country, isIn, loadRegions, pathTo, regionOf, seen, type Bounds } from '../../../../../../packages/ui-components/src/map/regions';
import type { MapLayer, MapMark, MapView, Picked } from '../../../../../../packages/ui-components/src/map/types';
import type { Point } from '../../../../../../packages/ui-components/src/map/coordinates';
import { categoryTitles, features, figureTitles, groups, kindColours, kindTitles, mapFault, nuclear, openEnergyMap, partOf, privateTitles, reliabilityTitles, statusTitles, voltageColour, voltages,
  type Company, type Detail, type MapOverview, type Place, type PrivateEntry, type Province, type Totals } from '../../application/energyMap';
import { mapSource, readMapSource } from '../../application/mapSource';
import { pointOf, projectRecordsKey, regionNear, sizeText, stageTitles, type ProjectRecord } from '../../application/projectRecords';
import { hallPortKey, hallStates, openHallKey, soughtNames, type HallPoint } from '../../application/projectHall';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import type { Place as Spot } from '../tools/projectPlaces';
import { membershipKey } from '../../application/membership';
import { parkNavigationHost } from '../tools/parkNavigation';
import EnergyMapMenu, { type MenuFigure, type MenuGroup, type MenuItem } from './EnergyMapMenu.vue';

/** 电力地图. The country first; a province is only loaded when somebody goes there and may see it. */
const props = defineProps<{ epoch: number | null }>();
const emit = defineEmits<{ signIn: []; build: [place: Spot] }>();
const askMembership = inject(membershipKey, null);
const map = openEnergyMap(props.epoch), near = 5.4, atOnce = 6;
const overview = shallowRef<MapOverview>(), totals = shallowRef<Record<string, Totals>>({}), backbone = shallowRef<Awaited<ReturnType<typeof map.backbone>>>(null), companies = shallowRef<readonly Company[]>([]);
const provinces = shallowReactive(new Map<string, Province>());
const host = inject(parkNavigationHost, null), hosted = !!host;
const ready = ref(false), fault = ref(''), broken = ref(false), loading = ref(0), photo = ref(false);
const region = ref(country), viewed = ref(country), zoom = ref(3), stage = ref<{ back: () => void }>(), target = shallowRef<Point | Bounds | null>(null);
/** What the sidebar leaves out: kinds and steps of voltage, and with `only` everything outside the region. */
const off = shallowRef<ReadonlySet<string>>(new Set()), only = ref(false);
let counties: Record<string, Bounds> = {};

async function start() {
  fault.value = '';
  try {
    const [, , boxes] = await Promise.all([loadRegions(), readMapSource(), import('../../../../../../packages/ui-components/src/map/counties.json')]);
    counties = boxes.default as unknown as Record<string, Bounds>;
    overview.value = await map.overview();
    [totals.value, backbone.value, companies.value] = await Promise.all([map.totals(), map.backbone(), map.companies()]);
    ready.value = true;
  } catch (reason) { fault.value = mapFault(reason); }
}
onMounted(start);
const opened = computed(() => new Set(overview.value?.provinces.filter(row => row.open).map(row => row.code)));
async function load(code: string) {
  if (provinces.has(code) || !opened.value.has(code)) return;
  loading.value++;
  try {
    const found = await map.province(code);
    if (found) {
      provinces.set(code, found);
      // Provinces left long ago go, so that a long tour through the country stays quick.
      if (provinces.size > 10) { const oldest = [...provinces.keys()].find(other => other !== code && !inSight.includes(other)); if (oldest) { provinces.delete(oldest); for (const id of [...made.keys()]) if (id.endsWith(oldest)) made.delete(id); } }
    }
  } catch (reason) { fault.value = mapFault(reason); } finally { loading.value--; }
}
let inSight: string[] = [];
function moved(view: MapView) {
  zoom.value = view.zoom;
  if (view.byHand) viewed.value = view.region.code;
  const middle = [(view.bounds[0] + view.bounds[2]) / 2, (view.bounds[1] + view.bounds[3]) / 2] as const;
  const far = (code: string) => { const [x, y] = regionOf(code)!.center!; return (x - middle[0]) ** 2 + (y - middle[1]) ** 2; };
  inSight = view.zoom < near ? [] : view.provinces.filter(code => opened.value.has(code)).sort((a, b) => far(a) - far(b)).slice(0, atOnce);
  for (const code of inSight) void load(code);
}
function go(code: string) {
  const same = region.value === code && !target.value;
  target.value = regionOf(code)?.level === 'county' ? counties[code] ?? null : null; region.value = viewed.value = code; chosen.value = null;
  const province = pathTo(code)[1]?.code;
  if (province) void load(province);
  if (same) stage.value?.back();
}

/** New data only when the answer changed: the map draws a layer again for every new object. */
const made = new Map<string, { sign: string; from: unknown; data: MapLayer['data'] }>();
function kept(id: string, from: unknown, sign: string, make: () => MapLayer['data']) {
  const old = made.get(id);
  if (old && old.sign === sign && old.from === from) return old.data;
  const data = make();
  made.set(id, { sign, from, data });
  return data;
}
const lit = (kind: string) => (feature: MapLayer['data']['features'][number]) => !off.value.has(`${kind}:${feature.properties.colour}`);
/** Lines carry no region: inside a city those are kept that touch its extent. */
function touches(feature: MapLayer['data']['features'][number], box: Bounds) {
  return (feature.geometry.coordinates as Point[]).some(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
}
/** The country keeps its backbone at every zoom where the province itself is not open. */
const layers = computed<MapLayer[]>(() => {
  const own = only.value && viewed.value !== country ? viewed.value : '', province = own && pathTo(own)[1]!.code, sign = [...off.value].sort().join() + '|' + own;
  const box = own && own !== province ? counties[own] ?? seen(own)?.bounds : undefined, top = overview.value?.view === 'FULL' ? { maxZoom: near } : {}, all: MapLayer[] = [];
  const put = (id: string, kind: 'line' | 'point', from: unknown, width: number, make: () => MapLayer['data'], more: Partial<MapLayer> = {}) => all.push({ id, kind, data: kept(id, from, sign, make), color: { of: 'colour' }, width, ...more } as MapLayer);
  const some = (data: MapLayer['data'], keep: (feature: MapLayer['data']['features'][number]) => boolean): MapLayer['data'] => ({ ...data, features: data.features.filter(keep) });
  if (backbone.value) {
    const { lines, stations } = backbone.value;
    put('grid:country', 'line', lines, 1.6, () => some(lines, lit('LINE')), top);
    put('stations:country', 'point', stations, 4, () => some(stations, lit('STATION')), top);
  }
  for (const [code, found] of provinces) {
    if (province && province !== code) continue;
    put(`grid:${code}`, 'line', found, 1.8, () => some(found.lines, feature => lit('LINE')(feature) && (!box || touches(feature, box))), { minZoom: near });
    for (const { key, kinds } of groups.slice(1, 5)) put(`${key}:${code}`, 'point', found, key === 'stations' ? 8 : 10, () => features(found.places.filter(row => (kinds as readonly string[]).includes(row.kind) && !off.value.has(partOf(row.kind, row.kv)) && (!own || isIn(row.region, own)))
      .map(row => ({ id: String(row.no), colour: row.kind === 'STATION' ? voltageColour(row.kv) : kindColours[row.kind]!, at: row.at }))), { minZoom: key === 'stations' ? 6.4 : near });
  }
  if (recordLayer.value) all.push({ ...recordLayer.value, hidden: off.value.has('RECORD') });
  if (hallLayer.value) all.push({ ...hallLayer.value, hidden: off.value.has('HALL') });
  if (companyLayer.value) all.push({ ...companyLayer.value, hidden: off.value.has('COMPANY') });
  return all;
});
/** A company is only known by its county; those of one city stand around its middle. */
const spotOf = (row: Company, i: number): Point => { const [x, y] = seen(row.region)?.center ?? [0, 0]; return i ? [x + .05 * Math.sqrt(i) * Math.cos(i * 2.4), y + .04 * Math.sqrt(i) * Math.sin(i * 2.4)] : [x, y]; };
const companyLayer = computed<MapLayer | null>(() => {
  const met = new Map<string, number>();
  if (!companies.value.length || !ready.value) return null;
  return { id: 'companies:all', kind: 'point', grouped: true, color: kindColours.COMPANY!, width: 10, data: features(companies.value.map(row => { const key = seen(row.region)?.code ?? '', n = met.get(key) ?? 0; met.set(key, n + 1); return { id: row.id, colour: '', at: spotOf(row, n) }; })) };
});

/** 项目档案 with a place, of this person and the team. The map stays usable when they cannot be read. */
const recordsPort = inject(projectRecordsKey, null), records = shallowRef<readonly ProjectRecord[]>([]), recordFault = ref(false), recordColour = '#d6336c';
watch(() => recordsPort?.value ?? null, async (read, _, cleanup) => {
  let current = true;
  cleanup(() => { current = false; });
  records.value = []; recordFault.value = false;
  if (!read) return;
  try { const { projects } = await read('GET'); if (current) records.value = projects.filter(row => pointOf(row)); } catch { if (current) recordFault.value = true; }
}, { immediate: true });
const recordsIn = (code: string) => code === country ? records.value : records.value.filter(row => isIn(row.regionCode ?? undefined, code));
const recordLayer = computed<MapLayer | null>(() => {
  const rows = ready.value ? recordsIn(only.value ? viewed.value : country) : [];
  return rows.length ? { id: 'records:own', kind: 'point', grouped: true, color: recordColour, width: 14, data: features(rows.map(row => ({ id: row.id, colour: '', at: pointOf(row)! }))) } : null;
});

/** 大厅项目, for accounts that were let in. The server gives a place only for what they may see; a masked one stands in the middle of its district. */
const hallPort = inject(hallPortKey, null), openHall = inject(openHallKey, null), hallPoints = shallowRef<readonly HallPoint[]>([]), hallColour = '#7a3fc2';
watch(() => hallPort?.value ?? null, async (port, _, cleanup) => {
  let current = true;
  cleanup(() => { current = false; });
  hallPoints.value = [];
  if (port) try { const { points } = await port.points(); if (current) hallPoints.value = points; } catch { /* No access, or no answer: the map stays as it is. */ }
}, { immediate: true });
const hallAt = computed(() => {
  const met = new Map<string, number>(), at = new Map<string, Point>();
  if (ready.value) for (const row of hallPoints.value) {
    if (row.clear && row.longitude != null && row.latitude != null) { at.set(row.id, [row.longitude, row.latitude]); continue; }
    const box = counties[row.regionCode] ?? seen(row.regionCode)?.bounds, n = met.get(row.regionCode) ?? 0;
    if (!box) continue;
    met.set(row.regionCode, n + 1);
    // Several in one district stand around its middle, so that each can be chosen.
    const far = Math.min(.02, (box[2] - box[0]) / 12) * Math.sqrt(n);
    at.set(row.id, [(box[0] + box[2]) / 2 + far * Math.cos(n * 2.4), (box[1] + box[3]) / 2 + far * .8 * Math.sin(n * 2.4)]);
  }
  return at;
});
const hallIn = (code: string) => hallPoints.value.filter(row => hallAt.value.has(row.id) && (code === country || isIn(row.regionCode, code)));
const hallLayer = computed<MapLayer | null>(() => {
  const rows = hallIn(only.value ? viewed.value : country);
  return rows.length ? { id: 'hall:all', kind: 'point', grouped: true, color: hallColour, width: 14, data: features(rows.map(row => ({ id: row.id, colour: '', at: hallAt.value.get(row.id)! }))) } : null;
});
const hallGroup = computed<MenuGroup>(() => ({ key: 'hall', title: '大厅项目', unit: '个', own: true, rows: [{ key: 'HALL', title: '项目大厅里的项目', colour: hallColour, n: hallIn(viewed.value).length, line: false }] }));
function showHall(row: HallPoint) {
  turn++; spot.value = hallAt.value.get(row.id) ?? null;
  chosen.value = { title: row.title, type: row.sample ? '大厅项目，示例' : '大厅项目', rows: [['地区', row.region], ['类型', kindNames[row.kind]], ['容量', row.size], ['寻求', soughtNames[row.sought]], ['状态', hallStates[row.state]]], hall: row.id,
    ...(row.clear ? {} : { note: '只显示到所在区县，不是项目的真实位置。' }) };
}
function showRecord(row: ProjectRecord) {
  turn++; spot.value = pointOf(row) ?? null;
  chosen.value = { title: row.name, type: '项目档案', rows: ([['编号', row.code], ['类型', kindNames[row.kind]], ['地址', row.place], ['容量', sizeText(row)], ['阶段', stageTitles.filter(item => row.stages.some(own => own.stage === item.key)).map(item => item.title).join('、')]] as [string, string][]).filter(([, value]) => value),
    ...(row.mine ? {} : { note: '团队同事共享的项目。' }) };
}
/** An empty spot: first it closes what is open, then it offers to build there. */
function press(at: Point) {
  if (chosen.value && !chosen.value.build) { chosen.value = null; return; }
  const code = regionNear(at, counties);
  turn++; spot.value = at;
  chosen.value = code ? { title: '选中的位置', type: '', rows: [['地区', pathTo(code).slice(1).map(part => part.name).join('')]], build: { code, at: [at[0], at[1]] }, note: '地区按位置推算，靠近边界时可能不对，建项目时请核对。' } : null;
}
function build(place: Spot) { if (recordsPort?.value) emit('build', place); else emit('signIn'); }

type Mark = MapMark & { name: string; value: string; code: string };
const spot = shallowRef<Point | null>(null);
const sum = (values: Readonly<Record<string, number>> | undefined, from = 0) => Object.entries(values ?? {}).reduce((n, [key, value]) => n + (Number(key) >= from || !from ? value : 0), 0);
/** Names of provinces while the base map is missing, and their totals for those who see nothing else. */
const marks = computed<Mark[]>(() => [...names.value, ...spot.value && chosen.value ? [{ id: 'spot', code: '', at: spot.value, name: '', value: '' }] : []]);
const names = computed<Mark[]>(() => !ready.value || zoom.value > 6.5 || mapSource.value && !broken.value && overview.value?.view !== 'TOTALS' ? [] : below(country).filter(row => row.center).map(row => ({ id: row.code, code: row.code, at: row.center!,
  name: row.name.replace(/(壮族|回族|维吾尔)?自治区|特别行政区|省|市/, ''), value: overview.value?.view === 'TOTALS' && totals.value[row.code] ? `${sum(totals.value[row.code]!.stations)} 座` : '' })));

type Chosen = { title: string; type: string; rows: [string, string][]; note?: string; link?: string; secret?: readonly PrivateEntry[]; build?: Spot; hall?: string };
const chosen = shallowRef<Chosen | null>(null);
/** Only accounts with a grant have any of this; it is read when a province is opened and never kept. */
const secrets = shallowRef<{ code: string; entries: readonly PrivateEntry[] }>({ code: '', entries: [] }), secretFault = ref(false);
async function readSecrets(code: string) {
  secrets.value = { code, entries: [] }; secretFault.value = false;
  if (!code || !overview.value?.private?.length) return;
  try { const entries = await map.confidential(code); if (secrets.value.code === code) secrets.value = { code, entries }; } catch { if (secrets.value.code === code) secretFault.value = true; }
}
const secretGroups = computed(() => (overview.value?.private ?? []).map(topic => ({ key: topic, title: privateTitles[topic] ?? topic,
  rows: secrets.value.entries.flatMap((row, i) => row.topic === topic && (!inCity.value || isIn(row.region, viewed.value)) ? [{ id: String(i), title: row.title, note: regionOf(row.region)?.name ?? '' }] : []) })));
function showSecret(id: string) {
  const row = secrets.value.entries[Number(id)];
  if (!row) return;
  const place = row.no === null ? undefined : provinces.get(provinceCode.value)?.places.find(item => item.no === row.no);
  if (place) { target.value = place.at as Point; void open(place.no); }
  else { turn++; spot.value = null; chosen.value = { title: row.title, type: '', rows: [], secret: [row] }; }
}
let turn = 0;
const size = (value: number, unit: string) => value >= 1000 ? `${(value / 1000).toLocaleString('zh-CN')} M${unit}` : `${value.toLocaleString('zh-CN')} k${unit}`;
async function open(no: number) {
  const own = ++turn;
  spot.value = [...provinces.values()].flatMap(row => row.places).find(row => row.no === no)?.at ?? null;
  chosen.value = { title: '正在读取…', type: '', rows: [] };
  try {
    const row: Detail = await map.detail(no);
    if (own !== turn) return;
    const rows: [string, string | null][] = [['地区', row.place], ['电压等级', row.voltageKv && `${row.voltageKv} kV`], ['功率', row.powerKw !== null ? size(row.powerKw, 'W') : null], ['容量', row.energyKwh !== null ? size(row.energyKwh, 'Wh') : null],
      ['状态', statusTitles[row.status] ?? null], ['投运年份', row.startYear ? String(row.startYear) : null], ['资料', reliabilityTitles[row.reliability] ?? null], ['来源', [row.source, row.sourceDate].filter(Boolean).join('，')]].map(([key, value]) => [key as string, value ? String(value) : null]);
    chosen.value = { title: row.name || `${kindTitles[row.kind]}（没有公开名称）`, type: kindTitles[row.kind] ?? '', rows: rows.filter((entry): entry is [string, string] => !!entry[1]), note: row.exact ? '位置为大致位置。' : '只知道所在地区，显示在地区中心。', secret: secrets.value.entries.filter(item => item.no === no) };
  } catch (reason) { if (own === turn) chosen.value = { title: '没有读到详情', type: '', rows: [], note: mapFault(reason) }; }
}
function showCompany(row: Company) {
  turn++; spot.value = null;
  chosen.value = { title: row.name, type: categoryTitles[row.category] ?? '', rows: ([['地区', pathTo(row.region).slice(1).map(part => part.name).join('')], ['产品和服务', row.products], ['服务省份', row.serves.map(code => regionOf(code)?.name).join('、') || '全国'], ['电话', row.phone], ['来源', row.source]] as [string, string][]).filter(([, value]) => value),
    note: '地图上只显示到所在城市。', ...(row.website ? { link: row.website } : {}) };
}
function pick({ layer, id }: Picked) {
  if (layer === 'records:own') { const row = records.value.find(item => item.id === id); if (row) showRecord(row); }
  else if (layer === 'hall:all') { const row = hallPoints.value.find(item => item.id === id); if (row) showHall(row); }
  else if (layer === 'companies:all') { const row = companies.value.find(item => item.id === id); if (row) showCompany(row); }
  else if (id.startsWith('b')) { turn++; spot.value = null; chosen.value = { title: `${id.split('-')[1]} kV ${layer.startsWith('grid') ? '主干线路' : '变电站'}`, type: '主干电网', rows: [], note: overview.value?.view === 'FULL' ? '放大后可以查看名称和详情。' : '主干电网不显示名称。' }; }
  else void open(Number(id));
}

const words = ref('');
/** Only what is loaded already: asking the website for every letter would cost more than it gives. */
const found = computed(() => {
  const text = words.value.trim();
  if (text.length < 2) return [];
  const areas = ready.value ? below(country).flatMap(row => [row, ...below(row.code)]).filter(row => row.bounds && row.name.includes(text)).slice(0, 4).map(row => ({ key: row.code, title: row.name, type: '地区', act: () => go(row.code) })) : [];
  const things = [...provinces.values()].flatMap(row => row.places).filter(row => row.name.includes(text)).slice(0, 8).map((row: Place) => ({ key: String(row.no), title: row.name, type: kindTitles[row.kind]!, act: () => { target.value = row.at as Point; void open(row.no); } }));
  const firms = companies.value.filter(row => row.name.includes(text) || row.products.includes(text)).slice(0, 5).map(row => ({ key: row.id, title: row.name, type: '产业链公司', act: () => { target.value = null; go(pathTo(row.region).filter(part => part.bounds).at(-1)!.code); showCompany(row); } }));
  const own = records.value.filter(row => row.name.includes(text) || row.code.includes(text.toUpperCase())).slice(0, 5).map(row => ({ key: row.id, title: row.name, type: '项目档案', act: () => show(row.id) }));
  const offers = hallPoints.value.filter(row => row.title.includes(text)).slice(0, 5).map(row => ({ key: row.id, title: row.title, type: '大厅项目', act: () => show(row.id) }));
  return [...own, ...offers, ...areas, ...things, ...firms];
});

/** The figures beside the map: the country, or the province or city in sight. */
const here = computed(() => regionOf(viewed.value) ?? regionOf(country)!), provinceCode = computed(() => ready.value ? pathTo(viewed.value)[1]?.code ?? '' : '');
const locked = computed(() => !!provinceCode.value && !opened.value.has(provinceCode.value) && !!overview.value?.need);
const inCity = computed(() => (here.value.level === 'city' || here.value.level === 'county') && provinces.has(provinceCode.value));
const counts = computed(() => {
  const all = provinceCode.value ? [totals.value[provinceCode.value]] : Object.values(totals.value), kinds: Record<string, number> = {}, stations: Record<string, number> = {}, lines: Record<string, number> = {};
  if (inCity.value) for (const row of provinces.get(provinceCode.value)!.places) { if (!isIn(row.region, viewed.value)) continue; if (row.kind === 'STATION') stations[row.kv] = (stations[row.kv] ?? 0) + 1; else kinds[row.kind] = (kinds[row.kind] ?? 0) + 1; }
  else for (const row of all) for (const [from, to] of [[row?.kinds, kinds], [row?.stations, stations], [row?.lines, lines]] as const) for (const [key, n] of Object.entries(from ?? {})) to[key] = (to[key] ?? 0) + n;
  if (inCity.value) { const firms = companies.value.filter(row => isIn(row.region, viewed.value)).length; if (firms) kinds.COMPANY = firms; }
  return { kinds, stations, lines };
});
/** The steps of voltage, as they are coloured on the map. */
const unplaced = computed(() => inCity.value ? provinces.get(provinceCode.value)!.places.filter(row => row.region === provinceCode.value).length : 0);
const menu = computed<MenuGroup[]>(() => [...recordsPort?.value ? [recordGroup.value] : [], ...hallPoints.value.length ? [hallGroup.value] : [], ...groups.flatMap((group): MenuGroup[] => {
  const { kinds, stations, lines } = counts.value, isGrid = group.key === 'grid' || group.key === 'stations', unit = group.key === 'grid' ? '条' : group.key === 'stations' ? '座' : group.key === 'companies' ? '家' : '个';
  // A city still has its lines, only nobody counted them; then the steps of the whole province stand without a number.
  const byStep = new Map<string, number>(), from = group.key === 'grid' && inCity.value ? totals.value[provinceCode.value]?.lines ?? {} : group.key === 'grid' ? lines : stations;
  if (isGrid) for (const [kv, n] of Object.entries(from)) { const colour = voltageColour(Number(kv)); byStep.set(colour, (byStep.get(colour) ?? 0) + n); }
  const rows = isGrid ? voltages.filter(([, colour]) => byStep.has(colour)).map(([, colour, title]) => ({ key: `${group.kinds[0]}:${colour}`, title, colour, n: group.key === 'grid' && inCity.value ? null : byStep.get(colour)!, line: group.key === 'grid' }))
    : group.kinds.filter(kind => kinds[kind]).map(kind => ({ key: kind as string, title: kindTitles[kind]!, colour: kindColours[kind]!, n: kinds[kind]!, line: false }));
  return [{ key: group.key, title: group.title, unit, rows }];
})]);
const recordGroup = computed<MenuGroup>(() => { const n = recordsIn(viewed.value).length; return { key: 'records', title: recordFault.value ? '项目档案（没有读到）' : '项目档案', unit: '个', own: true, rows: n ? [{ key: 'RECORD', title: '有位置的项目', colour: recordColour, n, line: false }] : [] }; });
/** The regions below, with how much is known in each. */
const regionsBelow = computed(() => {
  if (!ready.value) return [];
  const level = here.value.level === 'county' ? here.value.parent : here.value.code, count = new Map<string, number>(), found = provinces.get(provinceCode.value);
  if (level === country) for (const [code, row] of Object.entries(totals.value)) count.set(code, sum(row.stations) + sum(row.kinds));
  else if (found) for (const row of found.places) { const part = pathTo(row.region).find(step => step.parent === level); if (part) count.set(part.code, (count.get(part.code) ?? 0) + 1); }
  return below(level).filter(row => row.level === 'county' ? count.has(row.code) || counties[row.code] : row.bounds).map(row => ({ code: row.code, name: row.name, n: count.get(row.code) ?? 0, tag: overview.value?.view === 'BACKBONE' && opened.value.has(row.code) ? '示例' : '' }));
});
/** What one line of the menu stands for, one by one. Lines have no names, and a country has too many of everything. */
function itemsOf(key: string): MenuItem[] | null {
  if (key === 'RECORD') return recordsIn(viewed.value).map(row => ({ id: row.id, title: row.name, note: regionOf(row.regionCode ?? undefined)?.name ?? '' }));
  if (key === 'HALL') return hallIn(viewed.value).map(row => ({ id: row.id, title: row.title, note: row.sample ? '示例' : hallStates[row.state] }));
  if (key === 'COMPANY') return companies.value.filter(row => isIn(row.region, viewed.value)).map(row => ({ id: row.id, title: row.name, note: seen(row.region)?.name ?? '' }));
  const found = provinces.get(provinceCode.value);
  if (key.startsWith('LINE') || !found) return null;
  return found.places.filter(row => partOf(row.kind, row.kv) === key && isIn(row.region, viewed.value)).sort((a, b) => Number(!a.name) - Number(!b.name))
    .map(row => ({ id: String(row.no), title: row.name || '没有公开名称', note: row.region === provinceCode.value ? '' : regionOf(row.region)?.name ?? '' }));
}
function show(id: string) {
  const own = records.value.find(row => row.id === id);
  if (own) { target.value = pointOf(own)!; showRecord(own); return; }
  const offer = hallPoints.value.find(row => row.id === id);
  if (offer) { target.value = hallAt.value.get(id) ?? null; showHall(offer); return; }
  const firm = companies.value.find(row => row.id === id), place = firm ? undefined : provinces.get(provinceCode.value)?.places.find(row => String(row.no) === id);
  if (firm) { target.value = seen(firm.region)?.bounds ?? null; showCompany(firm); }
  else if (place) { target.value = place.at as Point; void open(place.no); }
}
function toggle(keys: readonly string[], shown: boolean) { const next = new Set(off.value); for (const key of keys) if (shown) next.delete(key); else next.add(key); off.value = next; }
const isNuclear = (key: string) => (nuclear as readonly string[]).includes(key);
const told = (key: string, value: number) => { const [, unit, divide] = figureTitles[key]!; return `${(value / divide).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${unit}`; };
const figures = computed(() => {
  const inside = provinces.get(provinceCode.value)?.figures ?? {}, own = inCity.value ? inside[viewed.value] : provinceCode.value ? totals.value[provinceCode.value]?.figures : undefined;
  const rows: MenuFigure[] = Object.entries(own ?? {}).filter(([key]) => figureTitles[key] && !isNuclear(key)).map(([key, [value, date, source]]) => ({ title: figureTitles[key]![0], value: told(key, value), date, source: source ?? '', parts: [] }));
  const use = own?.HOME_USE_KWH, people = own?.POPULATION;
  if (use && people?.[0]) rows.push({ title: '人均居民用电', value: `${Math.round(use[0] / people[0]).toLocaleString('zh-CN')} kWh`, date: use[1], source: '', parts: [] });
  // Where nuclear power stands is told in words: the provinces of the country, the counties of a province or city.
  for (const key of nuclear) {
    const whole = own?.[key], level = here.value.level, from = level === 'country' ? Object.entries(totals.value).map(([code, row]) => [code, row.figures] as const) : level === 'county' ? [] : Object.entries(inside).filter(([code]) => code !== viewed.value && isIn(code, viewed.value));
    const parts = from.flatMap(([code, row]) => row[key] ? [{ code, name: regionOf(code)?.name ?? '', n: row[key]![0], figure: row[key]! }] : []);
    // A city and its county may both have a number: the smaller region says more, and nothing is counted twice.
    const finest = parts.filter(row => !parts.some(other => other !== row && isIn(other.code, row.code))).sort((a, b) => b.n - a.n), first = whole ?? finest[0]?.figure;
    if (!first) continue;
    rows.push({ title: figureTitles[key]![0], value: told(key, whole?.[0] ?? finest.reduce((sum, row) => sum + row.n, 0)), date: first[1], source: first[2] ?? '', parts: finest.map(row => ({ code: row.code, name: row.name, value: told(key, row.n) })) });
  }
  return rows;
});
function more() {
  if (overview.value?.need === 'REGISTERED') emit('signIn');
  else askMembership?.({ feature: '各省详细电网和电站', team: overview.value?.need === 'TEAM_OEM' });
}
watch([provinceCode, overview], ([code]) => void readSecrets(code), { immediate: true });
const example = computed(() => regionOf(overview.value?.example)?.name);
</script>

<template>
  <section class="energy-map" data-energy-map data-web-allow>
    <p v-if="fault && !ready" class="empty" role="alert">{{ fault }} <button type="button" @click="start">重试</button></p>
    <p v-else-if="!ready" class="empty" role="status">正在打开电力地图…</p>
    <p v-else-if="!overview!.version" class="empty" role="status">地图内容还没有发布。</p>
    <template v-else>
      <div class="picture">
        <BaseMap :key="mapSource && !broken ? 'map' : 'plain'" ref="stage" :source="broken ? null : mapSource" :look="photo ? 'photo' : 'plan'" :region="region" :fit="target" :zoom="12" :layers="layers" :marks="marks" :max-zoom="13" :inset="[48, 0, 0, 0]" label="电力地图" @view="moved" @pick="pick" @press="press" @failed="broken = true">
          <template #mark="{ mark }"><i v-if="!mark.code" class="spot" /><button v-else type="button" class="name" :class="{ plain: !mark.value }" @click="go(mark.code)">{{ mark.name }}<b v-if="mark.value">{{ mark.value }}</b></button></template>
          <template #legend><button v-if="mapSource && !broken" type="button" class="look" @click="photo = !photo">{{ photo ? '看地图' : '看卫星影像' }}</button></template>
        </BaseMap>
        <div class="bar"><RegionPath :region="viewed" @go="go" /></div>
        <div v-if="chosen" class="chosen" data-chosen><header><strong>{{ chosen.title }}</strong><button type="button" aria-label="关闭详情" @click="chosen = null">×</button></header><small v-if="chosen.type">{{ chosen.type }}</small>
          <dl v-if="chosen.rows.length"><div v-for="[key, value] in chosen.rows" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div></dl>
          <section v-for="(row, i) in chosen.secret" :key="i" class="secret" data-secret><h4>{{ privateTitles[row.topic] }}<em>内部资料，请勿外传</em></h4>
            <dl><div v-for="[key, value] in row.rows" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div></dl>
            <template v-if="row.hours"><div class="hours" role="img" aria-label="24 小时平均电价"><i v-for="(value, hour) in row.hours" :key="hour" :style="{ height: `${Math.max(2, Math.max(0, value) / Math.max(1, ...row.hours) * 100)}%` }" :title="`${hour} 时 ${value} 元/MWh`" /></div><p class="soft scale"><span>0 时</span><span>12 时</span><span>23 时</span></p></template>
            <p class="soft">{{ [row.source, row.asOf].filter(Boolean).join('，') }}</p></section>
          <p v-if="chosen.link"><a :href="chosen.link" target="_blank" rel="noopener noreferrer">打开官网</a></p><p v-if="chosen.note" class="soft">{{ chosen.note }}</p><button v-if="chosen.hall && openHall" type="button" class="primary build" data-open-hall @click="openHall({ listing: chosen.hall })">在项目大厅里查看</button><button v-if="chosen.build" type="button" class="primary build" data-build-here @click="build(chosen.build)">在这里建项目</button></div>
        <p v-if="loading || fault" class="busy" role="status">{{ loading ? '正在加载这个省…' : fault }}</p>
      </div>
      <Teleport v-if="host || !hosted" :to="host ?? undefined" :disabled="!hosted"><EnergyMapMenu v-model:words="words" v-model:only="only" :here="here" :up="regionOf(here.parent)" :below="regionsBelow" :groups="menu" :off="off" :figures="figures" :unplaced="unplaced" :found="found" :secrets="secretGroups" :secret-fault="secretFault" @secret="showSecret" :items-of="itemsOf"
        :can-hide="overview!.view !== 'TOTALS'" :detailed="provinces.has(provinceCode)" :loading="!!loading" :no-base="!mapSource" @go="go" @toggle="toggle" @show="show">
        <div v-if="locked" class="locked" data-locked><p v-if="overview!.need === 'REGISTERED'">登录后可以查看全国主干电网{{ example ? `和${example}的完整示例` : '' }}。</p>
          <p v-else>{{ regionOf(provinceCode)?.name }}的 220 kV 电网、电站和储能，开通 OEM 后可以查看。<template v-if="opened.size && example">可以先看<button type="button" class="word" @click="go(overview!.example!)">{{ example }}</button>的完整示例。</template></p>
          <button type="button" class="primary" @click="more">{{ overview!.need === 'REGISTERED' ? '微信登录' : '查看开通方式' }}</button></div>
      </EnergyMapMenu></Teleport>
    </template>
  </section>
</template>

<style scoped>
.energy-map { display: grid; height: calc(100dvh - 8.5rem); min-height: 30rem; overflow: hidden; color: #16263a; background: #fff; border: 1px solid #dbe5ee; border-radius: 12px; }
.empty { place-self: center; color: #566f86; }
.picture { position: relative; min-width: 0; }
button { font: inherit; cursor: pointer; }
.bar { position: absolute; z-index: 4; left: 12px; right: 12px; top: 12px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; pointer-events: none; }
.bar > * { pointer-events: auto; padding: 5px 12px; background: #fffffff5; border-radius: 8px; box-shadow: 0 3px 12px #1b365d1f; }
small { flex: none; font-size: 12px; color: #6b8196; }
.busy { position: absolute; z-index: 3; left: 50%; bottom: 12px; translate: -50%; margin: 0; padding: 4px 12px; font-size: 13px; background: #fffffff2; border-radius: 8px; }
.spot { position: absolute; width: 26px; height: 26px; translate: -50% -50%; pointer-events: none; border: 3px solid #0d64b8; border-radius: 50%; box-shadow: 0 0 0 2px #fff, inset 0 0 0 2px #fff; }
.name { position: absolute; translate: -50% -50%; padding: 1px 5px; font-size: 12px; line-height: 1.3; white-space: nowrap; color: #16263a; background: #fffffff0; border: 1px solid #c9dbee; border-radius: 6px; }
.name.plain { padding: 0; color: #5a7289; background: none; border: 0; text-shadow: 0 0 3px #fff, 0 0 3px #fff; }
.name:hover { z-index: 1; }
.name b { display: block; font-size: 12px; font-weight: 500; }
.name:hover { color: #0d64b8; }
.look { padding: 4px 12px; font-size: 13px; color: #0d64b8; background: #fffffff2; border: 1px solid #c9dbee; border-radius: 8px; }
.chosen { position: absolute; z-index: 4; right: 12px; top: 12px; width: 18rem; max-width: calc(100% - 24px); max-height: calc(100% - 24px); overflow: auto; padding: 12px 14px; font-size: 13px; background: #fff; border-radius: 10px; box-shadow: 0 6px 20px #1b365d2e; }
.locked { margin: 0 0 10px; padding: 10px 12px; font-size: 13px; background: #fff7e6; border-radius: 10px; }
.chosen header { display: flex; gap: 8px; justify-content: space-between; font-size: 15px; overflow-wrap: anywhere; }
.chosen header button { height: 24px; padding: 0 6px; background: none; border: 0; }
.chosen dl { margin: 6px 0 0; }
.chosen dl div { display: grid; grid-template-columns: 5rem minmax(0, 1fr); gap: 6px; padding: 2px 0; }
dt { color: #6b8196; }
dd { margin: 0; overflow-wrap: anywhere; }
.chosen p, .locked p { margin: 6px 0 0; overflow-wrap: anywhere; }
.soft { font-size: 13px; color: #6b8196; }
.locked p { margin: 0 0 8px; }
.word { padding: 0 2px; color: #0d64b8; background: none; border: 0; }
.build { margin-top: 10px; }
.primary { padding: 6px 14px; color: #fff; background: #0d64b8; border: 0; border-radius: 8px; }
.secret { margin-top: 10px; padding-top: 8px; border-top: 1px solid #dbe5ee; } .secret h4 { margin: 0 0 4px; font-size: 13px; font-weight: 600; } .secret em { margin-left: 8px; font-size: 12px; font-style: normal; color: #a3560b; }
.hours { display: flex; gap: 2px; align-items: flex-end; height: 56px; margin-top: 6px; } .hours i { flex: 1; background: #0d64b8; border-radius: 2px 2px 0 0; } .scale { display: flex; justify-content: space-between; margin: 2px 0 4px; }
</style>
