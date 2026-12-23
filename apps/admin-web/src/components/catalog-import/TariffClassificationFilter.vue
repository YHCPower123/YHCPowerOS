<script setup lang="ts">
import { computed } from "vue";
import { catalogYears } from "../../lib/catalogYears";

import type { CatalogRegion, CatalogRegionGroup } from "../../api/catalogImport";
import type { LinkedPriceAreaCity } from "../../api/catalog";
import { normalizeTariffDimension } from "../../lib/publishedTariffProjection";

type FilterKey = "year" | "month" | "city" | "grid" | "userCategory" | "userType" | "billingMode" | "voltage" | "capacityBand";
type RegionSelection = Readonly<{ kind: "province" | "city" | "grid"; provinceCode: string; value: string; cityNames?: readonly string[] }>;

const props = defineProps<{
  provinces: readonly CatalogRegion[];
  regionGroups: readonly CatalogRegionGroup[];
  selectedRegionCode: string | undefined;
  selectedProvinceCode: string | null | undefined;
  filteringRegions?: boolean;
  disabled?: boolean;
  normalizeDimensions?: boolean;
  simplifiedV22?: boolean;
  includeResidential?: boolean;
  residentialSelected?: boolean;
  gridZoneIsInformational?: boolean;
  rows: readonly Record<string, unknown>[];
  actualPriceAreas?: readonly Readonly<{ objectId: string; label: string; cityNames: readonly string[]; cities?:readonly LinkedPriceAreaCity[] }>[];
  showActualPriceAreaRow?:boolean;
  actualPriceAreaStatus?:string;
  selectedPriceAreaId?: string | null;
  selectedAdministrativeCityName?: string | null;
  selectedAdministrativeCityId?:string|null;
  values: Readonly<Record<FilterKey, string>>;
}>();
const emit = defineEmits<{
  change: [key: FilterKey, value: string];
  selectRegion: [selection: RegionSelection];
  selectPriceArea: [objectId: string];
  selectLinkedCity: [city: string | LinkedPriceAreaCity];
}>();

function unique(key: string) {
  if (props.includeResidential && key === "userCategory") return ["居民用电", "工商业用电", "大工业用电"];
  const normalize = props.normalizeDimensions && ["userCategory", "userType", "billingMode", "voltageLevel", "capacityBand"].includes(key);
  if (props.simplifiedV22 && key === "userCategory") {
    const found = new Set(props.rows.map(row => String(row.userCategory ?? "")));
    return ["工商业用电", "大工业用电"].filter(value => found.has(value));
  }
  return [...new Set(props.rows.map(row => normalize ? normalizeTariffDimension(row[key]) : String(row[key] ?? "")).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "zh-CN"));
}

function businessAreaLabel(value: string) {
  const separatorIndex = value.indexOf(":");
  return separatorIndex >= 0 ? value.slice(separatorIndex + 1) : value;
}

const areaOptions = computed(() => {
  const groups = new Map<string, CatalogRegionGroup>();
  for (const group of props.regionGroups) for (const name of [group.displayName, ...group.aliases]) groups.set(name, group);
  const result = new Map<string, { kind: "city" | "grid"; value: string; label: string; cityNames?: readonly string[] }>();
  for (const value of unique("city")) {
    const sourceLabel = businessAreaLabel(value);
    const group = groups.get(sourceLabel);
    const label = group?.displayName ?? sourceLabel;
    result.set(label, { kind: "city", value, label, ...(group ? { cityNames: group.cityNames } : {}) });
  }
  for (const value of props.gridZoneIsInformational ? [] : unique("gridZone")) {
    const sourceLabel = businessAreaLabel(value);
    const group = groups.get(sourceLabel);
    const label = group?.displayName ?? sourceLabel;
    if (!result.has(label)) result.set(label, { kind: "grid", value, label, ...(group ? { cityNames: group.cityNames } : {}) });
  }
  return [...result.values()].sort((left, right) => left.label.localeCompare(right.label, "zh-CN"));
});
const selectedArea = computed(() => areaOptions.value.find(option => option.kind === "city" ? props.values.city === option.value : props.values.grid === option.value));
const selectedActualPriceArea = computed(() => props.actualPriceAreas?.find(option => option.objectId === props.selectedPriceAreaId));

function selectArea(option: { kind: "city" | "grid"; value: string; cityNames?: readonly string[] }) {
  emit("selectRegion", {
    kind: option.kind,
    provinceCode: props.selectedProvinceCode || "",
    value: option.value,
    ...(option.cityNames ? { cityNames: option.cityNames } : {}),
  });
}

// Query years and filter controls are UI structure. Catalog storage supplies only
// the matching business rows; it does not create the filter or empty table shape.
const years = catalogYears();
const months = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"));
const optionLabel = (key: FilterKey, value: string) => key === "month" ? `${Number(value)}月` : key === "billingMode" ? ({ CAPACITY_OR_DEMAND: "容量/需量计价", ENERGY_ONLY: "仅电度计价" }[value] ?? value) : value;
const groups = computed(() => [
  { key: "year" as const, label: "查询年度", options: years },
  { key: "month" as const, label: "查询月份", options: months },
  { key: "userCategory" as const, label: "用电分类", options: unique("userCategory") },
  ...(props.residentialSelected ? [] : [
  { key: "userType" as const, label: props.simplifiedV22 ? "代理购电类型" : "用户类型", options: unique("userType") },
  { key: "billingMode" as const, label: "计价方式", options: unique("billingMode") },
  { key: "voltage" as const, label: "电压等级", options: unique("voltageLevel") },
  ...(props.simplifiedV22 ? [] : [{ key: "capacityBand" as const, label: "容量档位", options: unique("capacityBand") }]),
  ]),
// A dimension that this data does not have is left out.
].filter(group => group.options.length || props.values[group.key]));
</script>

<template>
  <section class="tariff-classification" data-tariff-classification-filter data-density="compact" aria-label="代理购电价全规格分类筛选">
    <div class="filter-row filter-row--regions" data-province-region-row>
      <strong>省份<span v-if="filteringRegions">（{{ provinces.length }}）</span></strong>
      <div class="chip-list">
        <button
          type="button"
          data-region-chip=""
          :disabled="disabled"
          :aria-pressed="!selectedProvinceCode"
          @click="emit('selectRegion', { kind: 'province', provinceCode: '', value: '' })"
        >全国</button>
        <button
          v-for="province in provinces"
          :key="province.regionCode"
          type="button"
          :data-region-chip="province.regionCode"
          :disabled="disabled"
          :aria-pressed="selectedProvinceCode === province.regionCode"
          @click="emit('selectRegion', { kind: 'province', provinceCode: province.regionCode, value: province.displayName })"
        >{{ province.displayName }}</button>
      </div>
    </div>

    <div v-if="showActualPriceAreaRow || actualPriceAreas?.length" class="filter-row filter-row--business-regions" data-actual-price-area-row>
      <strong>实际电价区域</strong>
      <div class="chip-list">
        <span v-if="!actualPriceAreas?.length" role="status">{{ actualPriceAreaStatus }}</span>
        <button v-for="area in actualPriceAreas" :key="area.objectId" type="button" :data-actual-price-area="area.objectId" :disabled="disabled" :aria-pressed="selectedPriceAreaId === area.objectId" @click="emit('selectPriceArea', area.objectId)">{{ area.label }}</button>
      </div>
      <div v-if="selectedActualPriceArea?.cities?.length" class="linked-city-scope" data-actual-price-area-cities><strong>关联城市（{{ selectedActualPriceArea.cities.length }}）</strong><button v-for="city in selectedActualPriceArea.cities" :key="city.objectId" type="button" :data-actual-price-area-city="city.objectId" :disabled="disabled" :aria-pressed="selectedAdministrativeCityId === city.objectId" @click="emit('selectLinkedCity', city)">{{ city.label }}</button></div>
      <div v-else-if="!selectedActualPriceArea?.cities && selectedActualPriceArea?.cityNames.length" class="linked-city-scope" data-actual-price-area-cities><strong>关联城市（{{ selectedActualPriceArea.cityNames.length }}）</strong><button v-for="name in selectedActualPriceArea.cityNames" :key="name" type="button" :data-actual-price-area-city="name" :disabled="disabled" :aria-pressed="selectedAdministrativeCityName === name" @click="emit('selectLinkedCity', name)">{{ name }}</button></div>
    </div>

    <div v-if="areaOptions.length" class="filter-row filter-row--business-regions" data-business-region-row>
      <strong>区域选择</strong>
      <div class="chip-list">
        <button
          v-for="option in areaOptions"
          :key="`${option.kind}-${option.value}`"
          type="button"
          :data-business-area="option.value"
          :disabled="disabled"
          :aria-pressed="option.kind === 'city' ? values.city === option.value : values.grid === option.value"
          @click="selectArea(option)"
        >{{ option.label }}</button>
      </div>
      <div v-if="selectedArea?.cityNames?.length" class="linked-city-scope" data-linked-city-scope>
        <strong>关联城市（{{ selectedArea.cityNames.length }}）</strong>
        <span v-for="name in selectedArea.cityNames" :key="name">{{ name }}</span>
      </div>
    </div>

    <div v-for="group in groups" :key="group.key" class="filter-row">
      <strong>{{ group.label }}</strong>
      <div class="chip-list">
        <button v-if="group.key !== 'year'" type="button" :disabled="disabled" :aria-pressed="!values[group.key]" @click="emit('change', group.key, '')">全部</button>
        <button
          v-for="option in group.options"
          :key="option"
          type="button"
          :disabled="disabled"
          :aria-pressed="values[group.key] === option"
          @click="emit('change', group.key, option)"
        >{{ optionLabel(group.key, option) }}</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.tariff-classification{display:grid}.filter-row--business-regions{align-items:start}.linked-city-scope{grid-column:2;display:flex;gap:.35rem;align-items:center;flex-wrap:wrap;padding-top:.15rem;color:#526d80}.linked-city-scope strong{font-size:var(--yhc-density-caption-font)}.linked-city-scope span,.linked-city-scope button{padding:.2rem .45rem;white-space:nowrap;background:var(--yhc-selected-soft);border:1px solid #c7dfeb;border-radius:999px;font-size:var(--yhc-density-caption-font)}.linked-city-scope button{color:#225779;cursor:pointer}.linked-city-scope button:hover{border-color:#91b9da;background:#dceefa}.linked-city-scope button:focus-visible{outline:2px solid var(--yhc-blue-700);outline-offset:2px}.linked-city-scope button[aria-pressed="true"]{color:#fff;background:var(--yhc-blue-700);border-color:var(--yhc-blue-700)}.linked-city-scope button:disabled{cursor:not-allowed;opacity:.5}@media(max-width:46rem){.linked-city-scope{grid-column:1}}
</style>
