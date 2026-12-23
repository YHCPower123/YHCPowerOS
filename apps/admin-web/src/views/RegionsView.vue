<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { fetchPublishedGeoOptions, type PriceAreaNavigation, type PublishedGeoOptions } from '../api/catalog';
import { fetchWeatherNavigation } from '../api/weatherResource';
import RegionFilter from '../components/filters/RegionFilter.vue';
import { openingProvince, rememberProvince } from '../lib/lastProvince';

type Region = PublishedGeoOptions['regions'][number];
const countries = shallowRef<PublishedGeoOptions['countries']>([]);
const month = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
const country = ref('CN'), city = ref(''), county = ref(''), selected = ref<Region | null>(null), opened = ref('');
const provinces = shallowRef<readonly Region[]>([]), regions = shallowRef<readonly Region[]>([]), navigation = shallowRef<PriceAreaNavigation | null>(null);
const busy = ref(false), error = ref('');
let ticket = 0;
const below = (id: string) => regions.value.filter(row => row.parentRegionObjectId === id);
const cities = computed(() => selected.value ? below(selected.value.regionObjectId) : []);
const counties = computed(() => city.value ? below(city.value) : []);
const shownCities = computed(() => city.value ? cities.value.filter(row => row.regionObjectId === city.value) : cities.value);
const shownCounties = (id: string) => below(id).filter(row => !county.value || row.regionObjectId === county.value);
const options = (rows: readonly Region[]) => rows.map(row => ({ value: row.regionObjectId, label: row.displayName }));
/** Usually one price area per city; a city split between grids lists each of them. */
const areaNames = computed(() => {
  const names = new Map<string, string[]>();
  for (const area of navigation.value?.priceAreas ?? []) for (const city of area.cities) names.set(city.objectId, [...names.get(city.objectId) ?? [], area.label]);
  return names;
});
async function read<T>(work: (current: () => boolean) => Promise<T>) {
  const own = ++ticket;
  busy.value = true; error.value = '';
  try { await work(() => own === ticket); } catch { if (own === ticket) error.value = '地区暂时无法读取，请重试。'; }
  finally { if (own === ticket) busy.value = false; }
}
const loadCountry = () => read(async current => {
  selected.value = null; city.value = county.value = ''; provinces.value = regions.value = [];
  const found = await fetchPublishedGeoOptions(country.value, month, undefined, undefined, { regionScope: 'PROVINCES' });
  if (!current()) return;
  countries.value = found.countries;
  provinces.value = found.regions.filter(row => row.level === 'PROVINCE');
  const first = country.value === 'CN' ? openingProvince(provinces.value) : undefined;
  if (first) void choose(first);
});
const choose = (row: Region) => read(async current => {
  selected.value = row; city.value = county.value = ''; opened.value = ''; regions.value = []; navigation.value = null;
  const [found, areas] = await Promise.all([fetchPublishedGeoOptions(country.value, month, undefined, undefined, { provinceObjectId: row.regionObjectId }),
    fetchWeatherNavigation(country.value, month, row.regionObjectId).catch(() => null)]);
  if (current()) { regions.value = found.regions; navigation.value = areas?.navigation ?? null; }
});
function chooseId(id: string) {
  const row = provinces.value.find(item => item.regionObjectId === id);
  if (!row) { ++ticket; busy.value = false; selected.value = null; city.value = county.value = ''; return; }
  if (country.value === 'CN') rememberProvince(row.regionCode);
  void choose(row);
}
function chooseCity(id: string) { city.value = id; county.value = ''; opened.value = id; }
onMounted(loadCountry);
</script>

<template>
  <div class="rule-panel" data-regions>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="selected ? choose(selected) : loadCountry()">重新读取</button></p>
    <RegionFilter :countries="countries" :country="country" :provinces="options(provinces)" :province="selected?.regionObjectId ?? ''" :cities="options(cities)" :city="city" :counties="options(counties)" :county="county" all-label="请选择" :province-row="true"
      @country="country = $event; loadCountry()" @province="chooseId" @city="chooseCity" @county="county = $event" />
      <section class="card">
        <p v-if="busy" role="status">正在读取…</p>
        <p v-else-if="!selected" class="muted">请选择省份。</p>
        <template v-else>
          <h3>{{ selected.displayName }}</h3>
          <p v-if="navigation?.priceAreas.length"><b>电价区域：</b>{{ navigation.priceAreas.map(area => area.label).join('、') }}</p>
          <p v-else class="muted">本月还没有对应的电价区域。</p>
          <div class="table-scroll" tabindex="0"><table>
            <thead><tr><th>城市</th><th>使用的电价区域</th><th>区县</th></tr></thead>
            <tbody><tr v-for="row in shownCities" :key="row.regionObjectId"><td>{{ row.displayName }}</td><td>{{ areaNames.get(row.regionObjectId)?.join('、') ?? '—' }}</td>
              <td><template v-if="below(row.regionObjectId).length"><button type="button" class="quiet" :aria-expanded="opened === row.regionObjectId" @click="opened = opened === row.regionObjectId ? '' : row.regionObjectId">{{ below(row.regionObjectId).length }} 个</button>
                <p v-if="opened === row.regionObjectId">{{ shownCounties(row.regionObjectId).map(item => item.displayName).join('、') }}</p></template><span v-else>—</span></td></tr></tbody>
          </table></div>
        </template>
      </section>
  </div>
</template>
