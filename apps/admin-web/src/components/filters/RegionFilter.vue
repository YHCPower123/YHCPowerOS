<script setup lang="ts">
/** The one region filter of the data pages. Each page adds the rows of its own data below it. */
import FilterRow, { type FilterOption } from './FilterRow.vue';

withDefaults(defineProps<{
  countries?: readonly Readonly<{ countryCode: string; displayName: string }>[]; country?: string; countryDisabled?: boolean;
  provinces: readonly FilterOption[]; province: string;
  cities?: readonly FilterOption[]; city?: string; cityPlaceholder?: string;
  counties?: readonly FilterOption[]; county?: string;
  /** The most detailed level that this data has. */
  depth?: 'province' | 'city' | 'county';
  allLabel?: string; provinceRow?: boolean; disabled?: boolean; error?: string;
}>(), { countries: () => [], country: 'CN', cities: () => [], city: '', cityPlaceholder: '待选择', counties: () => [], county: '',
  depth: 'county', allLabel: '全国', provinceRow: true, error: '' });
const emit = defineEmits<{ country: [value: string]; province: [value: string]; city: [value: string]; county: [value: string] }>();
const chosen = (event: Event) => (event.target as HTMLSelectElement).value;
</script>

<template>
  <section class="filter-card" data-region-filter aria-label="筛选">
    <div v-if="countries.length || depth !== 'province' || error" class="region-line">
      <label v-if="countries.length">国家<select :value="country" data-country-select :disabled="disabled || countryDisabled" @change="emit('country', chosen($event))">
        <option v-for="item in countries" :key="item.countryCode" :value="item.countryCode">{{ item.displayName }}</option></select></label>
      <fieldset v-if="countries.length || depth !== 'province'" data-region-cascade :disabled="disabled">
        <legend>查看地区</legend>
        <label>省份<select :value="province" @change="emit('province', chosen($event))"><option value="">{{ allLabel }}</option>
          <option v-for="item in provinces" :key="item.value" :value="item.value">{{ item.label }}</option></select></label>
        <label v-if="depth !== 'province'">城市<select :value="city" :disabled="!province" @change="emit('city', chosen($event))"><option value="">{{ cityPlaceholder }}</option>
          <option v-for="item in cities" :key="item.value" :value="item.value">{{ item.label }}</option></select></label>
        <label v-if="depth === 'county'">区县<select :value="county" :disabled="!city && !counties.length" @change="emit('county', chosen($event))"><option value="">待选择</option>
          <option v-for="item in counties" :key="item.value" :value="item.value">{{ item.label }}</option></select></label>
      </fieldset>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <FilterRow v-if="provinceRow" label="省份" :options="[{ value: '', label: allLabel }, ...provinces]" :model-value="province" :disabled="disabled" @update:model-value="emit('province', $event)" />
    <slot />
  </section>
</template>

<style scoped>
.region-line { display: flex; flex-wrap: wrap; gap: .6rem; align-items: end; padding: var(--yhc-density-panel-padding); border-bottom: 1px solid var(--yhc-line); }
.region-line > label { flex: 0 1 8rem; }
fieldset { display: grid; flex: 1 1 24rem; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: .6rem; min-width: 0; margin: 0; padding: 0; border: 0; }
legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
label { display: grid; gap: .35rem; min-width: 0; color: #354b64; font-size: .78rem; font-weight: 700; }
select { box-sizing: border-box; width: 100%; min-width: 0; min-height: var(--yhc-control-height); padding: .35rem .55rem; color: var(--yhc-text); font-size: var(--yhc-density-body-font); background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
p { flex-basis: 100%; margin: 0; color: var(--yhc-danger); }
</style>
