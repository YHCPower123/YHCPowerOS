<script setup lang="ts">
import { computed, inject, onMounted, ref, shallowReactive, shallowRef } from 'vue';
import BaseMap from '../../../../../../packages/ui-components/src/map/BaseMap.vue';
import RegionPath from '../../../../../../packages/ui-components/src/map/RegionPath.vue';
import { below, country, isIn, loadRegions, pathTo, regionOf, seen } from '../../../../../../packages/ui-components/src/map/regions';
import type { MapLayer, MapMark, MapView, Picked } from '../../../../../../packages/ui-components/src/map/types';
import type { Point } from '../../../../../../packages/ui-components/src/map/coordinates';
import { categoryTitles, features, figureTitles, groups, kindColours, kindTitles, mapFault, openEnergyMap, reliabilityTitles, statusTitles, voltageColour, voltages,
  type Company, type Detail, type GroupKey, type MapOverview, type Place, type Province, type Totals } from '../../application/energyMap';
import { mapSource, readMapSource } from '../../application/mapSource';
import { membershipKey } from '../../application/membership';
import HelpTip from '../../components/HelpTip.vue';

/** 新能源地图. The country first; a province is only loaded when somebody goes there and may see it. */
const props = defineProps<{ epoch: number | null }>();
const emit = defineEmits<{ signIn: [] }>();
const askMembership = inject(membershipKey, null);
const map = openEnergyMap(props.epoch), near = 5.4, atOnce = 6;
const overview = shallowRef<MapOverview>(), totals = shallowRef<Record<string, Totals>>({}), backbone = shallowRef<Awaited<ReturnType<typeof map.backbone>>>(null), companies = shallowRef<readonly Company[]>([]);
const provinces = shallowReactive(new Map<string, Province>()), layersOf = new Map<string, MapLayer[]>();
const ready = ref(false), fault = ref(''), broken = ref(false), loading = ref(0), photo = ref(false);
const region = ref(country), viewed = ref(country), zoom = ref(3), stage = ref<{ back: () => void }>(), target = shallowRef<Point | null>(null);
const on = ref<Record<GroupKey, boolean>>({ grid: true, stations: true, plants: true, storage: true, loads: true, companies: true });

async function start() {
  fault.value = '';
  try {
    await Promise.all([loadRegions(), readMapSource()]);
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
      layersOf.set(code, provinceLayers(code, found));
      provinces.set(code, found);
      // Provinces left long ago go, so that a long tour through the country stays quick.
      if (provinces.size > 10) { const oldest = [...provinces.keys()].find(other => other !== code && !inSight.includes(other)); if (oldest) { provinces.delete(oldest); layersOf.delete(oldest); } }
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
  target.value = null; region.value = viewed.value = code; chosen.value = null;
  const province = pathTo(code)[1]?.code;
  if (province) void load(province);
  if (same) stage.value?.back();
}

function provinceLayers(code: string, found: Province): MapLayer[] {
  const of = (kinds: readonly string[]) => features(found.places.filter(row => kinds.includes(row.kind)).map(row => ({ id: String(row.no), colour: row.kind === 'STATION' ? voltageColour(row.kv) : kindColours[row.kind]!, at: row.at })));
  return [{ id: `grid:${code}`, kind: 'line', data: found.lines, color: { of: 'colour' }, width: 1.8, minZoom: near },
    ...groups.slice(1, 5).map(({ key, kinds }): MapLayer => ({ id: `${key}:${code}`, kind: 'point', data: of(kinds), color: { of: 'colour' }, width: key === 'stations' ? 8 : 10, minZoom: key === 'stations' ? 6.4 : near }))]
    .filter(layer => layer.data.features.length) as MapLayer[];
}
/** The country keeps its backbone at every zoom where the province itself is not open. */
const layers = computed<MapLayer[]>(() => {
  const shown = (key: string) => !on.value[key.split(':')[0] as GroupKey], top = overview.value?.view === 'FULL' ? { maxZoom: near } : {};
  return [...backbone.value ? [{ id: 'grid:country', kind: 'line', data: backbone.value.lines, color: { of: 'colour' }, width: 1.6, ...top }, { id: 'stations:country', kind: 'point', data: backbone.value.stations, color: { of: 'colour' }, width: 4, ...top }] as MapLayer[] : [],
    ...[...provinces.keys()].flatMap(code => layersOf.get(code) ?? []), ...companyLayer.value ? [companyLayer.value] : []].map(layer => ({ ...layer, hidden: shown(layer.id) }));
});
/** A company is only known by its county; those of one city stand around its middle. */
const spotOf = (row: Company, i: number): Point => { const [x, y] = seen(row.region)?.center ?? [0, 0]; return i ? [x + .05 * Math.sqrt(i) * Math.cos(i * 2.4), y + .04 * Math.sqrt(i) * Math.sin(i * 2.4)] : [x, y]; };
const companyLayer = computed<MapLayer | null>(() => {
  const met = new Map<string, number>();
  if (!companies.value.length || !ready.value) return null;
  return { id: 'companies:all', kind: 'point', grouped: true, color: kindColours.COMPANY!, width: 10, data: features(companies.value.map(row => { const key = seen(row.region)?.code ?? '', n = met.get(key) ?? 0; met.set(key, n + 1); return { id: row.id, colour: '', at: spotOf(row, n) }; })) };
});

type Mark = MapMark & { name: string; value: string; code: string };
const spot = shallowRef<Point | null>(null);
const sum = (values: Readonly<Record<string, number>> | undefined, from = 0) => Object.entries(values ?? {}).reduce((n, [key, value]) => n + (Number(key) >= from || !from ? value : 0), 0);
/** Names of provinces while the base map is missing, and their totals for those who see nothing else. */
const marks = computed<Mark[]>(() => [...names.value, ...spot.value && chosen.value ? [{ id: 'spot', code: '', at: spot.value, name: '', value: '' }] : []]);
const names = computed<Mark[]>(() => !ready.value || zoom.value > 6.5 || mapSource.value && !broken.value && overview.value?.view !== 'TOTALS' ? [] : below(country).filter(row => row.center).map(row => ({ id: row.code, code: row.code, at: row.center!,
  name: row.name.replace(/(壮族|回族|维吾尔)?自治区|特别行政区|省|市/, ''), value: overview.value?.view === 'TOTALS' && totals.value[row.code] ? `${sum(totals.value[row.code]!.stations)} 座` : '' })));

type Chosen = { title: string; type: string; rows: [string, string][]; note?: string; link?: string };
const chosen = shallowRef<Chosen | null>(null);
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
    chosen.value = { title: row.name || `${kindTitles[row.kind]}（没有公开名称）`, type: kindTitles[row.kind] ?? '', rows: rows.filter((entry): entry is [string, string] => !!entry[1]), note: row.exact ? '位置为大致位置。' : '只知道所在地区，显示在地区中心。' };
  } catch (reason) { if (own === turn) chosen.value = { title: '没有读到详情', type: '', rows: [], note: mapFault(reason) }; }
}
function showCompany(row: Company) {
  turn++; spot.value = null;
  chosen.value = { title: row.name, type: categoryTitles[row.category] ?? '', rows: ([['地区', pathTo(row.region).slice(1).map(part => part.name).join('')], ['产品和服务', row.products], ['服务省份', row.serves.map(code => regionOf(code)?.name).join('、') || '全国'], ['电话', row.phone], ['来源', row.source]] as [string, string][]).filter(([, value]) => value),
    note: '地图上只显示到所在城市。', ...(row.website ? { link: row.website } : {}) };
}
function pick({ layer, id }: Picked) {
  if (layer === 'companies:all') { const row = companies.value.find(item => item.id === id); if (row) showCompany(row); }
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
  return [...areas, ...things, ...firms];
});
function choose(row: { act: () => void }) { words.value = ''; row.act(); }

/** The figures beside the map: the country, or the province or city in sight. */
const here = computed(() => regionOf(viewed.value) ?? regionOf(country)!), provinceCode = computed(() => ready.value ? pathTo(viewed.value)[1]?.code ?? '' : '');
const locked = computed(() => !!provinceCode.value && !opened.value.has(provinceCode.value) && !!overview.value?.need);
const inCity = computed(() => here.value.level === 'city' && provinces.has(provinceCode.value));
const counts = computed(() => {
  const all = provinceCode.value ? [totals.value[provinceCode.value]] : Object.values(totals.value), kinds: Record<string, number> = {}, stations: Record<string, number> = {}, lines: Record<string, number> = {};
  if (inCity.value) for (const row of provinces.get(provinceCode.value)!.places) { if (!isIn(row.region, viewed.value)) continue; if (row.kind === 'STATION') stations[row.kv] = (stations[row.kv] ?? 0) + 1; else kinds[row.kind] = (kinds[row.kind] ?? 0) + 1; }
  else for (const row of all) for (const [from, to] of [[row?.kinds, kinds], [row?.stations, stations], [row?.lines, lines]] as const) for (const [key, n] of Object.entries(from ?? {})) to[key] = (to[key] ?? 0) + n;
  if (inCity.value) { const firms = companies.value.filter(row => isIn(row.region, viewed.value)).length; if (firms) kinds.COMPANY = firms; }
  return { kinds, stations, lines };
});
/** The steps of voltage, as they are coloured on the map. */
const unplaced = computed(() => inCity.value ? provinces.get(provinceCode.value)!.places.filter(row => row.region === provinceCode.value).length : 0);
const byVoltage = (values: Record<string, number>) => { const steps = new Map<string, number>(); for (const [kv, n] of Object.entries(values)) { const colour = voltageColour(Number(kv)); steps.set(colour, (steps.get(colour) ?? 0) + n); }
  return voltages.filter(([, colour]) => steps.has(colour)).map(([, colour, title]) => ({ colour, title, n: steps.get(colour)! })); };
const figures = computed(() => {
  const own = inCity.value ? provinces.get(provinceCode.value)!.figures[viewed.value] : provinceCode.value ? totals.value[provinceCode.value]?.figures : undefined;
  const rows = Object.entries(own ?? {}).flatMap(([key, [value, date]]) => { const known = figureTitles[key]; return known ? [{ title: known[0], value: `${(value / known[2]).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${known[1]}`, date }] : []; });
  const use = own?.HOME_USE_KWH, people = own?.POPULATION;
  return use && people?.[0] ? [...rows, { title: '人均居民用电', value: `${Math.round(use[0] / people[0]).toLocaleString('zh-CN')} kWh`, date: use[1] }] : rows;
});
const present = computed(() => groups.filter(group => group.key === 'grid' ? sum(counts.value.lines) || backbone.value : group.key === 'stations' ? sum(counts.value.stations) || backbone.value : group.kinds.some(kind => Object.values(totals.value).some(row => row.kinds[kind]))));
function more() {
  if (overview.value?.need === 'REGISTERED') emit('signIn');
  else askMembership?.({ feature: '各省详细电网和电站', team: overview.value?.need === 'TEAM_OEM' });
}
const example = computed(() => regionOf(overview.value?.example)?.name);
</script>

<template>
  <section class="energy-map" data-energy-map data-web-allow>
    <p v-if="fault && !ready" class="empty" role="alert">{{ fault }} <button type="button" @click="start">重试</button></p>
    <p v-else-if="!ready" class="empty" role="status">正在打开新能源地图…</p>
    <p v-else-if="!overview!.version" class="empty" role="status">地图内容还没有发布。</p>
    <template v-else>
      <div class="picture">
        <BaseMap :key="mapSource && !broken ? 'map' : 'plain'" ref="stage" :source="broken ? null : mapSource" :look="photo ? 'photo' : 'plan'" :region="region" :fit="target" :zoom="12" :layers="layers" :marks="marks" :max-zoom="13" :inset="[56, 0, 0, 0]" label="新能源地图" @view="moved" @pick="pick" @press="chosen = null" @failed="broken = true">
          <template #mark="{ mark }"><i v-if="!mark.code" class="spot" /><button v-else type="button" class="name" :class="{ plain: !mark.value }" @click="go(mark.code)">{{ mark.name }}<b v-if="mark.value">{{ mark.value }}</b></button></template>
          <template #legend>
            <button v-if="mapSource && !broken" type="button" class="look" @click="photo = !photo">{{ photo ? '看地图' : '看卫星影像' }}</button>
          </template>
        </BaseMap>
        <div class="bar"><RegionPath :region="viewed" @go="go" />
          <div class="find"><input v-model="words" type="search" maxlength="40" aria-label="查找地区、电站或公司" placeholder="查找地区、电站或公司">
            <ul v-if="found.length"><li v-for="row in found" :key="row.key"><button type="button" @click="choose(row)">{{ row.title }}<small>{{ row.type }}</small></button></li></ul>
            <p v-else-if="words.trim().length > 1">没有找到。先选择一个省，再查找省内的电站。</p></div></div>
        <p v-if="loading || fault" class="busy" role="status">{{ loading ? '正在加载这个省…' : fault }}</p>
      </div>
      <aside aria-label="地图内容">
        <h2>{{ here.name }}<HelpTip label="数据说明">位置为大致位置，只供了解情况和初步选址参考，不能用于施工和接入设计。接入条件以电网企业的批复为准。线路走向来自 OpenStreetMap 贡献者（ODbL 许可），站点和电站主要来自公开的全国输电网数据集，部分资料不完整。{{ mapSource ? '' : '底图正在申请，现在只显示各省名称和电网。' }}</HelpTip></h2>
        <div v-if="chosen" class="chosen" data-chosen><header><strong>{{ chosen.title }}</strong><button type="button" aria-label="关闭详情" @click="chosen = null">×</button></header><small v-if="chosen.type">{{ chosen.type }}</small>
          <dl v-if="chosen.rows.length"><div v-for="[key, value] in chosen.rows" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div></dl>
          <p v-if="chosen.link"><a :href="chosen.link" target="_blank" rel="noopener noreferrer">打开官网</a></p><p v-if="chosen.note" class="soft">{{ chosen.note }}</p></div>
        <div v-if="locked" class="locked" data-locked><p v-if="overview!.need === 'REGISTERED'">登录后可以查看全国主干电网{{ example ? `和${example}的完整示例` : '' }}。</p>
          <p v-else>{{ here.name }}的 220 kV 电网、电站和储能，开通 OEM 后可以查看。<template v-if="opened.size && example">可以先看<button type="button" class="word" @click="go(overview!.example!)">{{ example }}</button>的完整示例。</template></p>
          <button type="button" class="primary" @click="more">{{ overview!.need === 'REGISTERED' ? '微信登录' : '查看开通方式' }}</button></div>
        <section v-for="group in present" :key="group.key" :data-group="group.key"><label><input v-if="overview!.view !== 'TOTALS'" v-model="on[group.key]" type="checkbox">{{ group.title }}</label>
          <ul v-if="group.key === 'grid'"><li v-for="{ colour, title, n } in byVoltage(counts.lines)" :key="title"><span><i class="line" :style="{ background: colour }" />{{ title }}</span><b>{{ n.toLocaleString('zh-CN') }} 条</b></li></ul>
          <ul v-else-if="group.key === 'stations'"><li v-for="{ colour, title, n } in byVoltage(counts.stations)" :key="title"><span><i :style="{ background: colour }" />{{ title }}</span><b>{{ n.toLocaleString('zh-CN') }} 座</b></li></ul>
          <ul v-else><li v-for="kind in group.kinds.filter(key => counts.kinds[key])" :key="kind"><span><i :style="{ background: kindColours[kind] }" />{{ kindTitles[kind] }}</span><b>{{ counts.kinds[kind]!.toLocaleString('zh-CN') }} {{ kind === 'COMPANY' ? '家' : '个' }}</b></li></ul></section>
        <p v-if="unplaced" class="soft" data-unplaced>全省还有 {{ unplaced.toLocaleString('zh-CN') }} 处内容只标明了所在省，没有计入本市。</p>
        <section v-if="figures.length" data-figures><strong>地区合计</strong><ul><li v-for="row in figures" :key="row.title" :title="`资料日期 ${row.date}`"><span>{{ row.title }}</span><b>{{ row.value }}</b></li></ul></section>
      </aside>
    </template>
  </section>
</template>

<style scoped>
.energy-map { display: grid; grid-template-columns: minmax(0, 1fr) 19rem; height: calc(100dvh - 8.5rem); min-height: 30rem; overflow: hidden; color: #16263a; background: #fff; border: 1px solid #dbe5ee; border-radius: 12px; }
.empty { grid-column: 1 / -1; place-self: center; color: #566f86; }
.picture { position: relative; min-width: 0; }
button { font: inherit; cursor: pointer; }
.bar { position: absolute; z-index: 4; left: 12px; right: 12px; top: 12px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; pointer-events: none; }
.bar > * { pointer-events: auto; padding: 5px 12px; background: #fffffff5; border-radius: 8px; box-shadow: 0 3px 12px #1b365d1f; }
.find { position: relative; padding: 4px 8px; }
.find input { width: 15rem; padding: 3px 6px; font: inherit; font-size: 14px; border: 0; outline-offset: 2px; }
.find ul, .find p { position: absolute; right: 0; top: calc(100% + 6px); width: 20rem; max-height: 22rem; margin: 0; padding: 6px; overflow: auto; list-style: none; background: #fff; border-radius: 8px; box-shadow: 0 6px 20px #1b365d2e; }
.find p { padding: 10px 14px; font-size: 13px; color: #566f86; }
.find li button { display: flex; gap: 8px; justify-content: space-between; width: 100%; padding: 7px 8px; font-size: 14px; text-align: left; background: none; border: 0; border-radius: 6px; }
.find li button:hover { background: #e8f2fc; }
small { flex: none; font-size: 12px; color: #6b8196; }
.busy { position: absolute; z-index: 3; left: 12px; bottom: 12px; margin: 0; padding: 4px 12px; font-size: 13px; background: #fffffff2; border-radius: 8px; }
.spot { position: absolute; width: 26px; height: 26px; translate: -50% -50%; pointer-events: none; border: 3px solid #0d64b8; border-radius: 50%; box-shadow: 0 0 0 2px #fff, inset 0 0 0 2px #fff; }
.name { position: absolute; translate: -50% -50%; padding: 1px 5px; font-size: 12px; line-height: 1.3; white-space: nowrap; color: #16263a; background: #fffffff0; border: 1px solid #c9dbee; border-radius: 6px; }
.name.plain { padding: 0; color: #5a7289; background: none; border: 0; text-shadow: 0 0 3px #fff, 0 0 3px #fff; }
.name:hover { z-index: 1; }
.name b { display: block; font-size: 12px; font-weight: 500; }
.name:hover { color: #0d64b8; }
.look { padding: 4px 12px; font-size: 13px; color: #0d64b8; background: #fffffff2; border: 1px solid #c9dbee; border-radius: 8px; }
aside { padding: 14px 16px; overflow: auto; border-left: 1px solid #dbe5ee; }
h2 { display: flex; gap: 6px; align-items: center; margin: 0 0 10px; font-size: 18px; }
aside section { padding: 8px 0; border-top: 1px solid #e6edf4; }
aside label { display: flex; gap: 8px; align-items: center; font-size: 14px; font-weight: 600; cursor: pointer; }
aside section > strong { font-size: 14px; }
aside ul { margin: 4px 0 0; padding: 0; font-size: 13px; list-style: none; }
aside section li { display: flex; gap: 8px; justify-content: space-between; padding: 2px 0 2px 22px; }
aside section li i { display: inline-block; width: 9px; height: 9px; margin-right: 6px; border-radius: 50%; }
aside section li i.line { width: 16px; height: 3px; vertical-align: middle; border-radius: 2px; }
aside b { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.chosen, .locked { margin: 0 0 12px; padding: 10px 12px; font-size: 13px; background: #f3f8fd; border-radius: 8px; }
.chosen header { display: flex; gap: 8px; justify-content: space-between; font-size: 15px; overflow-wrap: anywhere; }
.chosen header button { height: 24px; padding: 0 6px; background: none; border: 0; }
.chosen dl { margin: 6px 0 0; }
.chosen dl div { display: grid; grid-template-columns: 5rem minmax(0, 1fr); gap: 6px; padding: 2px 0; }
dt { color: #6b8196; }
dd { margin: 0; overflow-wrap: anywhere; }
.chosen p, .locked p { margin: 6px 0 0; }
.soft { font-size: 13px; color: #6b8196; }
.locked p { margin: 0 0 8px; }
.word { padding: 0 2px; color: #0d64b8; background: none; border: 0; }
.primary { padding: 6px 14px; color: #fff; background: #0d64b8; border: 0; border-radius: 8px; }
@media (max-width: 60rem) { .energy-map { grid-template-columns: 1fr; grid-template-rows: minmax(22rem, 3fr) minmax(12rem, 2fr); height: auto; }.picture { min-height: 22rem; }aside { border-left: 0; border-top: 1px solid #dbe5ee; } }
</style>
