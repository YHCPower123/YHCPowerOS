<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { energyMapApi, type MapContent, type MapItem, type MapNames } from '../api/energyMap';
import MapFigures from '../components/map/MapFigures.vue';
import MapItemDrawer from '../components/map/MapItemDrawer.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import RegionFilter from '../components/filters/RegionFilter.vue';
import ListPager from '../components/ListPager.vue';
import { useMapPlace } from '../lib/mapPlace';

/** One kind of content of the map, thing by thing, and the totals of regions that belong to it. */
const props = withDefaults(defineProps<{ contents: readonly MapContent[]; figures?: readonly string[] }>(), { figures: () => [] });
const names = shallowRef<MapNames>(), content = ref<MapContent>(props.contents[0]!), kind = ref(''), voltage = ref(''), state = ref(''), search = ref(''), page = ref(0);
const rows = shallowRef<readonly MapItem[]>(), total = ref(0), busy = ref(false), error = ref(''), opened = ref<number | null | undefined>(undefined), totals = ref(false);
const place = useMapPlace(() => query());
const { province, city, county, provinces, cities, counties } = place;
const all = { value: '', label: '全部' }, options = (titles: Readonly<Record<string, string>>) => [all, ...Object.entries(titles).map(([value, label]) => ({ value, label }))];
const kinds = computed(() => names.value ? options(names.value.kinds[content.value]) : []);
const grid = computed(() => content.value === 'STATION' || content.value === 'LINE');
const voltages = [all, ...[1000, 800, 750, 660, 500, 400, 330, 220, 110, 66, 35].map(kv => ({ value: String(kv), label: `${kv} kV` }))];
const states = [all, { value: 'CHANGED', label: '还没发布的修改' }, { value: 'ROUGH', label: '位置不准' }, { value: 'HIDDEN', label: '不在地图上显示' }];
let turn = 0, asked = '';
async function load() {
  const own = ++turn;
  busy.value = true; error.value = '';
  try {
    names.value ??= await energyMapApi.names();
    const found = await energyMapApi.items({ content: content.value, kind: kind.value, region: place.code.value, voltageKv: voltage.value, search: asked, state: state.value, page: page.value + 1 });
    if (own === turn) { rows.value = found.items; total.value = found.total; }
  } catch (reason) { if (own === turn) error.value = reason instanceof Error ? reason.message : '暂时不能读取，请稍后重试。'; }
  finally { if (own === turn) busy.value = false; }
}
function query() { page.value = 0; asked = search.value.trim(); void load(); }
function pick(what: 'content' | 'kind' | 'voltage' | 'state', value: string) {
  if (what === 'content') { content.value = value as MapContent; kind.value = ''; }
  else ({ kind, voltage, state })[what].value = value;
  query();
}
function closed(changed: boolean) { opened.value = undefined; if (changed) void load(); }
const size = (row: MapItem) => [row.voltageKv && `${row.voltageKv} kV`, row.powerKw !== null && `${(row.powerKw / 1000).toLocaleString('zh-CN')} MW`, row.energyKwh !== null && `${(row.energyKwh / 1000).toLocaleString('zh-CN')} MWh`].filter(Boolean).join('，') || '—';
onMounted(load);
</script>

<template>
  <div class="rule-panel" data-map-items>
    <div v-if="figures.length" class="page-tabs" role="group" aria-label="查看方式">
      <button type="button" :aria-pressed="!totals" @click="totals = false">逐个查看</button><button type="button" data-totals :aria-pressed="totals" @click="totals = true">地区合计</button></div>
    <MapFigures v-if="totals && names" :figures="figures" :names="names" />
    <template v-if="!totals">
      <RegionFilter :provinces="provinces" :province="province" :cities="cities" :city="city" city-placeholder="全省" :counties="counties" :county="county" @province="place.pickProvince" @city="place.pickCity" @county="place.pickCounty">
        <FilterRow v-if="contents.length > 1 && names" label="内容" :options="contents.map(value => ({ value, label: names!.contents[value]! }))" :model-value="content" @update:model-value="pick('content', $event)" />
        <FilterRow v-if="kinds.length > 2" label="类型" :options="kinds" :model-value="kind" @update:model-value="pick('kind', $event)" />
        <FilterRow v-if="grid" label="电压等级" :options="voltages" :model-value="voltage" @update:model-value="pick('voltage', $event)" />
        <FilterRow label="情况" :options="states" :model-value="state" @update:model-value="pick('state', $event)" />
        <form class="filter-row" @submit.prevent="query"><strong>查找</strong><div class="search"><input v-model="search" name="map-search" type="search" maxlength="80" aria-label="名称或来源" placeholder="名称或来源"><button class="primary">查询</button></div></form>
      </RegionFilter>
      <section class="card">
        <div class="toolbar-line"><h3>{{ names?.contents[content] ?? '列表' }}</h3><button v-if="names && content !== 'LINE'" type="button" class="primary" data-add @click="opened = null">添加{{ names.contents[content] }}</button>
          <button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></div>
        <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load">重试</button></p>
        <div v-if="rows?.length && names" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
          <thead><tr><th>名称</th><th>地区</th><th>{{ grid ? '电压等级' : '规模' }}</th><th>状态</th><th>来源</th><th>用户能看到</th><th>操作</th></tr></thead>
          <tbody><tr v-for="row in rows" :key="row.no" :data-item="row.no">
            <td class="name"><strong :class="{ muted: !row.name }">{{ row.name || '没有名称' }}</strong><small v-if="!grid">{{ names.kinds[row.content][row.kind] }}</small></td>
            <td>{{ row.place }}<small v-if="!row.exact">位置不准，显示在地区中心</small></td><td>{{ size(row) }}</td><td>{{ names.statuses[row.status] }}</td>
            <td class="name">{{ row.source }}<small>{{ [row.sourceDate, names.reliabilities[row.reliability]].filter(Boolean).join('，') }}</small></td><td>{{ row.shown ? '是' : '否' }}</td>
            <td><button type="button" aria-haspopup="dialog" :aria-label="`查看${row.name}`" @click="opened = row.no">查看</button></td></tr></tbody>
        </table></div>
        <p v-else-if="busy" class="muted" role="status">正在读取…</p>
        <p v-else-if="rows" class="muted">{{ content === 'LOAD' || content === 'STORAGE' ? '还没有内容。可以逐个添加，或在“数据更新和展示范围”里用表格导入。' : '没有符合条件的内容。' }}</p>
        <ListPager v-if="total" :model-value="page" :total="total" :disabled="busy" @update:model-value="page = $event; load()" />
      </section>
      <MapItemDrawer v-if="opened !== undefined && names" :key="opened ?? 0" :no="opened" :content="content" :names="names" @closed="closed" />
    </template>
  </div>
</template>

<style scoped>
.search { display: flex; flex-wrap: wrap; gap: .5rem; padding-block: .25rem; }
.search input { width: 17rem; }
.table-scroll table { min-width: 56rem; }
.name { max-width: 18rem; overflow-wrap: anywhere; }
[aria-busy=true] tbody { opacity: .55; }
</style>
