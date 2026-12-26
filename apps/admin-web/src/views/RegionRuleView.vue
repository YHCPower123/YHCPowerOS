<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts } from '../lib/pageParts';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { fetchPublishedGeoOptions, type PublishedGeoOptions } from '../api/catalog';
import { readTouAreas, type RegionDataRule, type TouArea } from '../api/calculationRules';
import RegionFilter from '../components/filters/RegionFilter.vue';
import { openingProvince, rememberProvince } from '../lib/lastProvince';
import { useCalculationRule } from '../lib/calculationRuleDraft';

const emit = defineEmits<{ guard: [value: boolean] }>();
type Region = PublishedGeoOptions['regions'][number];
const copy = (value: RegionDataRule): RegionDataRule => ({ weatherBasis: 'GOVERNMENT_SEAT', seats: { ...value.seats } });
const rule = useCalculationRule('REGION_DATA', copy, value => ({ weatherBasis: 'GOVERNMENT_SEAT',
  seats: Object.fromEntries(Object.entries(value.seats).filter(([, county]) => county)) }), value => emit('guard', value));
const form = computed(() => rule.form as RegionDataRule | null);

const provinces = shallowRef<readonly Region[]>([]), areas = shallowRef<readonly TouArea[]>([]);
const province = ref(''), regions = shallowRef<readonly Region[]>([]), reading = ref(false), error = ref('');
const byArea = computed(() => {
  const groups = new Map<string, string[]>();
  for (const row of areas.value) groups.set(row.source, [...groups.get(row.source) ?? [], row.name]);
  return [...groups].map(([source, names]) => ({ source, names }));
});
/** The province itself first, then its cities; each with the counties it may choose. */
const rows = computed(() => {
  const chosen = provinces.value.find(row => row.regionCode === province.value);
  if (!chosen) return [];
  const below = (id: string) => regions.value.filter(row => row.parentRegionObjectId === id);
  const counties = (id: string) => below(id).filter(row => row.level === 'COUNTY' || row.level === 'DISTRICT');
  const cities = below(chosen.regionObjectId).filter(row => row.level === 'CITY');
  return [{ region: chosen, groups: [{ name: '', counties: counties(chosen.regionObjectId) }, ...cities.map(city => ({ name: city.displayName, counties: counties(city.regionObjectId) }))].filter(group => group.counties.length) },
    ...cities.map(city => ({ region: city, groups: [{ name: '', counties: counties(city.regionObjectId) }] })).filter(row => row.groups[0]!.counties.length)];
});
const { part, parts, openPart } = usePageParts(() => [
  { key: 'sources', title: '各类数据怎么取', icon: 'table', text: '每类数据按什么地区保存，没有本地数据时用哪里的' },
  { key: 'seats', title: '政府所在区县', icon: 'geo', text: '只选到省或市时，气候资源用哪个区县的数据', ...(rule.state?.draft ? { state: '有草稿待发布', todo: true } : {}) },
  { key: 'shared-tou', title: '共用省级分时时段', icon: 'clock', text: '哪些电价区域用全省的分时时段', ...(areas.value.length ? { state: `${areas.value.length} 个电价区域` } : {}) },
]);
let ticket = 0;
async function chooseProvince() {
  const current = ++ticket, chosen = provinces.value.find(row => row.regionCode === province.value);
  regions.value = []; error.value = '';
  if (!chosen) return;
  reading.value = true;
  try { const found = await fetchPublishedGeoOptions('CN', undefined, undefined, undefined, { provinceObjectId: chosen.regionObjectId }); if (current === ticket) regions.value = found.regions; }
  catch { if (current === ticket) error.value = '地区暂时无法读取，请重新选择。'; }
  finally { if (current === ticket) reading.value = false; }
}
function setSeat(code: string, event: Event) {
  const county = (event.target as HTMLSelectElement).value, seats = { ...form.value!.seats };
  if (county) seats[code] = county; else delete seats[code];
  form.value!.seats = seats;
}
onMounted(async () => {
  try {
    const [options, found] = await Promise.all([fetchPublishedGeoOptions('CN', undefined, undefined, undefined, { regionScope: 'PROVINCES' }), readTouAreas()]);
    provinces.value = options.regions.filter(row => row.level === 'PROVINCE'); areas.value = found;
    province.value = openingProvince(provinces.value)?.regionCode ?? ''; await chooseProvince();
  } catch { error.value = '地区暂时无法读取，请刷新页面。'; }
});
</script>

<template>
  <div class="rule-panel" data-region-rule>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <PagePart :active="part === 'sources'"><section class="card">
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>数据</th><th>按什么地区保存</th><th>用户所选地区没有数据时</th></tr></thead>
        <tbody>
          <tr><td>气候资源（辐射、风速、气温）</td><td>区县</td><td>选省或市时，用政府所在区县；区县没有时，用所在城市的政府所在区县</td></tr>
          <tr><td>光伏参考值和修正系数</td><td>省、市、区县</td><td>沿用上一级的修正系数，页面会标明沿用哪里</td></tr>
          <tr><td>分时时段</td><td>省级电网</td><td>全省共用一份，市和区县都用它</td></tr>
          <tr><td>代理购电价、实时电价</td><td>电价区域</td><td>按所在城市对应的电价区域；没有单独区域的用省级电网</td></tr>
          <tr><td>机制电价、储能收益参考</td><td>省，部分到市、区县</td><td>依次用所在城市、所在省的数据</td></tr>
          <tr><td>碳排放因子、参考价、碳价</td><td>省或全国</td><td>用所在省的数据；省里也没有时留空，不影响发电和收益测算</td></tr>
          <tr><td>居民阶梯电价</td><td>省，少数城市单列</td><td>用所在省的数据</td></tr>
        </tbody>
      </table></div>
    </section></PagePart>

    <PagePart :active="part === 'shared-tou'"><section class="card">
      <p v-for="row in byArea" :key="row.source"><b>{{ row.source }}</b>：{{ row.names.join('、') }}</p>
      <p v-if="!byArea.length && !error" class="muted">目前每个电价区域都有自己的分时时段。</p>
    </section></PagePart>

    <PagePart :active="part === 'seats'"><RuleStatus :rule="rule" />
    <template v-if="rule.state && form">
      <fieldset class="card" :disabled="rule.busy">
        <p>用户只选到省或市时，气候资源直接用政府所在区县的数据。</p>
        <RegionFilter depth="province" all-label="请选择" :provinces="provinces.map(row => ({ value: row.regionCode, label: row.displayName }))" :province="province" @province="province = $event; rememberProvince($event); chooseProvince()" />
          <p v-if="error" class="notice error" role="alert">{{ error }}</p>
          <p v-if="reading" role="status">正在读取地区…</p>
          <div v-if="rows.length && !reading" class="table-scroll" tabindex="0"><table>
            <thead><tr><th>地区</th><th>政府所在区县</th></tr></thead>
            <tbody><tr v-for="row in rows" :key="row.region.regionCode"><td>{{ row.region.displayName }}</td>
              <td><select :value="form.seats[row.region.regionCode] ?? ''" :data-seat="row.region.regionCode" :aria-label="`${row.region.displayName}政府所在区县`" @change="setSeat(row.region.regionCode, $event)">
                <option value="">没有指定，用省政府所在区县</option>
                <template v-for="group in row.groups" :key="group.name"><optgroup v-if="group.name" :label="group.name"><option v-for="county in group.counties" :key="county.regionCode" :value="county.regionCode">{{ county.displayName }}</option></optgroup>
                  <option v-for="county in group.name ? [] : group.counties" :key="county.regionCode" :value="county.regionCode">{{ county.displayName }}</option></template>
              </select></td></tr></tbody>
          </table></div>
      </fieldset>
      <RuleActions :rule="rule" />
    </template></PagePart>
  </div>
</template>

<style scoped>
fieldset { border: 1px solid var(--yhc-line); }
table select { min-width: 14rem; }
</style>
