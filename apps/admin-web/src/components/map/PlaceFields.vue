<script setup lang="ts">
import { watch } from 'vue';
import { useMapPlace } from '../../lib/mapPlace';

/** Province, city and county of one entry. */
const model = defineModel<string>({ required: true });
const place = useMapPlace(() => { model.value = place.code.value; });
watch(model, value => { if (value !== place.code.value) void place.set(value); }, { immediate: true });
const chosen = (event: Event) => (event.target as HTMLSelectElement).value;
const { province, city, county, provinces, cities, counties } = place;
</script>

<template>
  <label>省份<select name="province" :value="province" required @change="place.pickProvince(chosen($event))"><option value="" disabled>请选择</option><option v-for="row in provinces" :key="row.value" :value="row.value">{{ row.label }}</option></select></label>
  <label>城市<select name="city" :value="city" :disabled="!cities.length" @change="place.pickCity(chosen($event))"><option value="">不确定</option><option v-for="row in cities" :key="row.value" :value="row.value">{{ row.label }}</option></select></label>
  <label>区县<select name="county" :value="county" :disabled="!counties.length" @change="place.pickCounty(chosen($event))"><option value="">不确定</option><option v-for="row in counties" :key="row.value" :value="row.value">{{ row.label }}</option></select></label>
</template>
