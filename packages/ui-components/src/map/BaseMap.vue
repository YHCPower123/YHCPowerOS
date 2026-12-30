<script setup lang="ts" generic="M extends MapMark">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { GeoJSONSource, Map as Drawn, MapOptions } from 'maplibre-gl';
import type { Point } from './coordinates';
import { country, loadRegions, provincesIn, regionAt, regionOf, seen, type Bounds } from './regions';
import { pictureCame, pictureFailed, refusal, refusalText } from './refusal';
import type { MapLayer, MapLook, MapMark, MapSource, MapView, Picked } from './types';

/**
 * 天地图 as the base, with the layers and marks of the page above it. The pictures of the base map stay as they come,
 * and its approval number stands beside them: both are conditions for showing a map of China.
 * Without a source there is only a plain ground, no borders and no names: a border may only come from the approved map.
 * `region` or `fit` says what to look at; `inset` what panels cover at the top, right, bottom and left, in pixels.
 */
const props = withDefaults(defineProps<{ source: MapSource | null; look?: MapLook; region?: string; fit?: Bounds | Point | null; zoom?: number; layers?: readonly MapLayer[]; marks?: readonly M[]; size?: (mark: M) => readonly [width: number, height: number];
  inset?: readonly number[]; maxZoom?: number; label?: string }>(), { look: 'plan', region: country, fit: null, zoom: 15.5, layers: () => [], marks: () => [], size: () => [0, 0] as const, inset: () => [0, 0, 0, 0], maxZoom: 18, label: '地图' });
const emit = defineEmits<{ ready: []; failed: []; view: [view: MapView]; pick: [picked: Picked]; hover: [picked: Picked | null]; press: [at: Point] }>();

/** Where the words of a mark have room: beside it, or nowhere until the pointer is on it. `size` gives what they need. */
type Side = 'right' | 'left' | 'none';
const box = ref<HTMLElement>(), map = shallowRef<Drawn>(), spots = shallowRef<Record<string, { x: number; y: number; side: Side }>>({}), waiting = ref(!!props.source);
let gone = false, watcher: ResizeObserver | undefined, seenTile = false, refused = 0;
const servers = ['0', '1', '2', '3', '4', '5', '6', '7'];
const tiles = (name: string) => servers.map(n => `https://t${n}.tianditu.gov.cn/${name}_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${name}&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${props.source!.key}`);
function style(): Exclude<MapOptions['style'], string | undefined> {
  const names = { plan: ['vec', 'cva'], photo: ['img', 'cia'] };
  if (!props.source) return { version: 8, sources: {}, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#eef3f7' } }] };
  const all = [...names.plan, ...names.photo], on = names[props.look];
  return { version: 8,
    sources: Object.fromEntries(all.map(name => [name, { type: 'raster', tiles: tiles(name), tileSize: 256, minzoom: 1, maxzoom: 18 }])),
    layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#eef3f7' } }, ...all.map(name => ({ id: name, type: 'raster' as const, source: name, layout: { visibility: on.includes(name) ? 'visible' as const : 'none' as const } }))] };
}
const kinds = { point: 'circle', line: 'line', area: 'fill' } as const;
const drawn = new Map<string, { layer: MapLayer; parts: string[] }>();
const colour = (layer: MapLayer) => typeof layer.color === 'string' ? layer.color : ['get', layer.color.of];
async function draw(layer: MapLayer) {
  const to = map.value!, source = 'own-' + layer.id, id = source + '-a', old = drawn.get(layer.id);
  if (old && (['kind', 'width', 'dashed', 'icon', 'minZoom', 'maxZoom', 'grouped'] as const).every(k => old.layer[k] === layer[k]) && JSON.stringify(old.layer.color) === JSON.stringify(layer.color)) {
    if (old.layer.data !== layer.data) (to.getSource(source) as GeoJSONSource).setData(layer.data as never);
    if (old.layer.hidden !== layer.hidden) for (const part of old.parts) to.setLayoutProperty(part, 'visibility', layer.hidden ? 'none' : 'visible');
    old.layer = layer;
    return;
  }
  erase(layer.id);
  const parts: string[] = [], common = { source, ...(layer.minZoom == null ? {} : { minzoom: layer.minZoom }), ...(layer.maxZoom == null ? {} : { maxzoom: layer.maxZoom }), layout: { visibility: layer.hidden ? 'none' : 'visible' } as Record<string, unknown> };
  drawn.set(layer.id, { layer, parts });
  to.addSource(source, { type: 'geojson', data: layer.data as never, ...(layer.kind === 'point' && layer.grouped ? { cluster: true, clusterRadius: 44, clusterMaxZoom: 11 } : {}) });
  // Areas below lines below points, whatever the order in which provinces arrive.
  const rank = { area: 0, line: 1, point: 2 }, over = [...drawn.values()].filter(row => rank[row.layer.kind] > rank[layer.kind]).flatMap(row => row.parts);
  const put = (spec: Record<string, unknown>) => { to.addLayer(spec as never, to.getLayersOrder().find(name => over.includes(name))); parts.push(spec.id as string); };
  const single = layer.grouped ? { filter: ['!', ['has', 'point_count']] } : {};
  if (layer.kind === 'point' && layer.icon) {
    if (!to.hasImage(layer.icon)) {
      const picture = await to.loadImage(layer.icon);
      if (gone || drawn.get(layer.id)?.parts !== parts) return;
      if (!to.hasImage(layer.icon)) to.addImage(layer.icon, picture.data);
    }
    put({ id, type: 'symbol', ...common, ...single, layout: { ...common.layout, 'icon-image': layer.icon, 'icon-allow-overlap': true } });
  } else {
    const paint = layer.kind === 'point' ? { 'circle-color': colour(layer), 'circle-radius': (layer.width ?? 10) / 2, 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 }
      : layer.kind === 'line' ? { 'line-color': colour(layer), 'line-width': layer.width ?? 2, ...(layer.dashed ? { 'line-dasharray': [3, 2] } : {}) } : { 'fill-color': colour(layer), 'fill-opacity': .25 };
    put({ id, type: kinds[layer.kind], ...common, ...single, paint });
  }
  // Nobody has to hit a thin line exactly.
  if (layer.kind === 'line') put({ id: source + '-touch', type: 'line', ...common, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 14 } });
  if (layer.grouped) {
    put({ id: source + '-group', type: 'circle', ...common, filter: ['has', 'point_count'], paint: { 'circle-color': typeof layer.color === 'string' ? layer.color : '#0d64b8', 'circle-opacity': .85, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2, 'circle-radius': ['step', ['get', 'point_count'], 11, 10, 15, 100, 20, 1000, 27] } });
    put({ id: source + '-count', type: 'symbol', ...common, filter: ['has', 'point_count'], layout: { ...common.layout, 'icon-image': ['concat', 'count-', ['get', 'point_count_abbreviated']], 'icon-allow-overlap': true } });
  }
}
function erase(id: string) {
  const old = drawn.get(id), to = map.value!;
  if (!old) return;
  for (const part of old.parts) if (to.getLayer(part)) to.removeLayer(part);
  if (to.getSource('own-' + id)) to.removeSource('own-' + id);
  drawn.delete(id);
}
function redraw() {
  if (!map.value) return;
  const wanted = new Set(props.layers.map(layer => layer.id));
  for (const id of [...drawn.keys()]) if (!wanted.has(id)) erase(id);
  for (const layer of props.layers) void draw(layer);
}
/** The number of a group as a small picture: writing on the map would need font files from a server. */
function writeCount(id: string) {
  const to = map.value!, text = /^count-(.+)$/.exec(id)?.[1], pen = text && document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!pen || to.hasImage(id)) return;
  const font = '600 24px sans-serif';
  pen.font = font;
  const width = pen.canvas.width = Math.ceil(pen.measureText(text).width) + 4;
  pen.canvas.height = 30;
  Object.assign(pen, { font, fillStyle: '#fff', textAlign: 'center', textBaseline: 'middle' });
  pen.fillText(text, width / 2, 16);
  to.addImage(id, pen.getImageData(0, 0, width, 30), { pixelRatio: 2 });
}
/** The feature of a page's layer under the pointer, nearest to the top. */
function under(point: { x: number; y: number }) {
  const parts = [...drawn.values()].flatMap(row => row.parts);
  const hit = parts.length ? map.value!.queryRenderedFeatures([point.x, point.y], { layers: parts })[0] : undefined;
  return hit && { hit, layer: hit.source.slice(4) };
}
function place() {
  const from = map.value;
  if (!from) return;
  const found = props.marks.map(mark => ({ mark, ...from.project([mark.at[0], mark.at[1]]) })), taken = found.map(({ x, y }) => [x - 17, y - 36, x + 17, y + 4]);
  const { clientWidth, clientHeight } = from.getContainer(), [, right = 0, bottom = 0, left = 0] = props.inset;
  // The buttons and the approval number stay readable too.
  taken.push([clientWidth - right - 160, clientHeight - bottom - 200, clientWidth - right, clientHeight - bottom]);
  spots.value = Object.fromEntries(found.map(({ mark, x, y }, own) => {
    const [w, h] = props.size(mark), room = (at: number) => at >= left && at + w <= clientWidth - right && !taken.some(([a, b, c, d], i) => i !== own && at < c! && at + w > a! && y - 18 - h / 2 < d! && y - 18 + h / 2 > b!);
    const side: Side = room(x + 22) ? 'right' : room(x - 22 - w) ? 'left' : 'none', at = side === 'left' ? x - 22 - w : x + 22;
    if (side !== 'none') taken.push([at, y - 18 - h / 2, at + w, y - 18 + h / 2]);
    return [mark.id, { x, y, side }];
  }));
}
function report(event?: object) {
  const from = map.value!, b = from.getBounds(), [top = 0, right = 0, bottom = 0, left = 0] = props.inset, { clientWidth: w, clientHeight: h } = from.getContainer();
  const nw = from.unproject([left, top]), se = from.unproject([w - right, h - bottom]);
  const bounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] as const;
  emit('view', { region: regionAt([nw.lng, se.lat, se.lng, nw.lat]), provinces: provincesIn(bounds), bounds, zoom: from.getZoom(), byHand: !!event && !('own' in event) });
}
const step = (by: 1 | -1) => map.value?.easeTo({ zoom: map.value.getZoom() + by, duration: 300 });
function look(quick = false) {
  const to = map.value, own = { own: true }, [top = 0, right = 0, bottom = 0, left = 0] = props.inset;
  if (!to) return;
  const padding = { top, right, bottom, left }, duration = quick || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900;
  const fit = props.fit, target = fit ?? seen(props.region)?.bounds ?? regionOf(country)!.bounds!;
  if (target.length === 2) to.easeTo({ center: [target[0], target[1]], zoom: Math.min(props.zoom, props.maxZoom), padding, duration }, own);
  else {
    // The padding goes along with this one movement; kept, it would be added once more next time.
    to.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }, own);
    to.fitBounds([target[0], target[1], target[2], target[3]] as [number, number, number, number], { padding: Object.fromEntries(Object.entries(padding).map(([k, v]) => [k, v + 12])) as never, maxZoom: Math.min(14, props.maxZoom), duration }, own);
  }
}
onMounted(async () => {
  try {
    const [gl, { default: worker }] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'), import('maplibre-gl/dist/maplibre-gl.css'), loadRegions()]);
    if (gone || !box.value) return;
    gl.setWorkerUrl(worker);
    const to = new gl.Map({ container: box.value, style: style(), attributionControl: false, minZoom: 2, maxZoom: props.maxZoom, dragRotate: false, pitchWithRotate: false, renderWorldCopies: false, center: [104, 35.8], zoom: 3,
      locale: { 'Map.Title': props.label } });
    to.touchZoomRotate.disableRotation();
    map.value = to;
    to.on('error', event => {
      if (!(event as { sourceId?: string }).sourceId?.startsWith('own-')) void pictureFailed(event.error as { status?: number; body?: Blob });
      // Single gaps are normal; when nothing arrives at all, the page shows something else.
      if (seenTile || !(event as { sourceId?: string }).sourceId || ++refused < 6) return;
      if (!gone) emit('failed');
    });
    to.on('sourcedata', event => { if ((event as { tile?: { state?: string } }).tile?.state === 'loaded' && !event.sourceId?.startsWith('own-')) { seenTile = true; waiting.value = false; pictureCame(); } });
    to.on('render', place);
    to.setMissingStyleImageResolver(async id => writeCount(id));
    to.on('moveend', report);
    to.on('load', () => { redraw(); emit('ready'); });
    to.on('click', async event => {
      const found = under(event.point);
      if (!found) { emit('press', [event.lngLat.lng, event.lngLat.lat]); return; }
      const { hit, layer } = found, cluster = hit.properties.cluster_id;
      if (cluster == null) { emit('pick', { layer, id: String(hit.properties.id), at: [event.lngLat.lng, event.lngLat.lat] }); return; }
      const zoom = await (to.getSource(hit.source) as GeoJSONSource).getClusterExpansionZoom(cluster);
      if (!gone) to.easeTo({ center: (hit.geometry as { coordinates: [number, number] }).coordinates, zoom });
    });
    let last = '';
    to.on('mousemove', event => {
      const found = under(event.point), id = found?.hit.properties.id as string | undefined;
      to.getCanvas().style.cursor = found ? 'pointer' : '';
      const now = found && id != null ? found.layer + '\n' + id : '';
      if (now === last) return;
      last = now;
      emit('hover', now ? { layer: found!.layer, id: String(id), at: [event.lngLat.lng, event.lngLat.lat] } : null);
    });
    watcher = new ResizeObserver(() => { to.resize({ own: true }); look(true); });
    watcher.observe(box.value);
    look(true); report();
  } catch { if (!gone) emit('failed'); }  // No WebGL on this computer, or the program files are incomplete.
});
onBeforeUnmount(() => { gone = true; watcher?.disconnect(); map.value?.remove(); });
watch(() => props.layers, () => { if (map.value?.isStyleLoaded()) redraw(); else map.value?.once('idle', redraw); });
watch(() => props.marks, place);
watch(() => props.look, () => { for (const [name, on] of [['vec', 'plan'], ['cva', 'plan'], ['img', 'photo'], ['cia', 'photo']] as const) if (map.value?.getLayer(name)) map.value.setLayoutProperty(name, 'visibility', props.look === on ? 'visible' : 'none'); });
watch(() => props.maxZoom, value => map.value?.setMaxZoom(value));
watch([() => props.region, () => props.fit?.join(), () => props.zoom, () => props.inset.join()], () => look());
defineExpose({ back: () => look() });
</script>

<template>
  <div class="base-map" :data-look="look">
    <div ref="box" class="canvas" />
    <p v-if="waiting" class="wait" role="status">正在打开地图…</p>
    <template v-for="mark in marks" :key="mark.id"><div v-if="spots[mark.id]" class="mark" :style="{ transform: `translate(${spots[mark.id]!.x}px,${spots[mark.id]!.y}px)` }"><slot name="mark" :mark="mark" :side="spots[mark.id]!.side" /></div></template>
    <slot />
    <p v-if="refusal" class="refused" role="status" data-map-refused :style="{ left: (inset[3] ?? 0) + 8 + 'px', right: (inset[1] ?? 0) + 200 + 'px', bottom: (inset[2] ?? 0) + 8 + 'px' }"><span>{{ refusalText(refusal.sure) }}</span></p>
    <div class="tools" :style="{ right: inset[1] + 'px', bottom: inset[2] + 'px' }"><slot name="legend" />
      <div class="zoom" role="group" aria-label="缩放"><button type="button" data-web-allow aria-label="放大" title="放大" @click="step(1)">＋</button><button type="button" data-web-allow aria-label="缩小" title="缩小" @click="step(-1)">－</button><button type="button" data-web-allow aria-label="回到原来的范围" title="回到原来的范围" @click="look()">⌂</button></div>
      <small v-if="source">天地图　审图号：{{ source.approval }}</small></div>
  </div>
</template>
<style scoped>
.base-map, .canvas { position: absolute; inset: 0; }
.base-map { overflow: hidden; background: #eef3f7; color: #16263a; }
.wait { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #566f86; pointer-events: none; }
.mark { position: absolute; left: 0; top: 0; width: 0; height: 0; }
.mark:hover, .mark:focus-within { z-index: 3; }
.tools { position: absolute; z-index: 2; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; padding: 0 4px 6px; pointer-events: none; }
.refused { position: absolute; z-index: 2; margin: 0; pointer-events: none; }
.refused span { display: inline-block; border: 1px solid #ecd9a8; border-radius: 8px; background: #fff8e6; color: #6b4a00; padding: 6px 12px; font-size: 13px; }
.tools > * { pointer-events: auto; }
.zoom { display: grid; border: 1px solid #c9dbee; border-radius: 8px; background: #fffffff2; overflow: hidden; }
.zoom button { width: 32px; height: 30px; border: 0; background: none; font: inherit; font-size: 16px; line-height: 1; color: #33465b; cursor: pointer; }
.zoom button:hover { background: #e8f2fc; }
.zoom button + button { border-top: 1px solid #dbe5ee; }
small { background: #ffffffd9; border-radius: 4px; padding: 1px 8px; font-size: 12px; color: #33465b; }
</style>
