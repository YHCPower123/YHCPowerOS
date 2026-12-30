<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { below, country, loadRegions, pathTo, regionOf } from './regions';

/** 全国 / 省 / 市: go up by a click, down by a choice. `only` keeps it to the regions that have something. */
const props = withDefaults(defineProps<{ region: string; only?: readonly string[] | undefined }>(), { only: undefined });
const emit = defineEmits<{ go: [code: string] }>();
const ready = ref(false);
onMounted(() => void loadRegions().then(() => { ready.value = true; }));
const path = computed(() => ready.value ? pathTo(props.region) : [regionOf(country)!]);
const choices = computed(() => ready.value ? below(props.region).filter(row => row.bounds && (!props.only || props.only.includes(row.code))) : []);
</script>
<template>
  <nav class="region-path" aria-label="地区"><template v-for="(row, i) in path" :key="row.code"><i v-if="i">/</i><b v-if="i === path.length - 1" aria-current="true">{{ row.name }}</b><button v-else type="button" data-web-allow :data-region="row.code" @click="emit('go', row.code)">{{ row.name }}</button></template>
    <select v-if="choices.length" :key="region" data-web-allow data-region-below :aria-label="path.length === 1 ? '选择省' : '选择市'" value="" @change="emit('go', ($event.target as HTMLSelectElement).value)"><option value="" disabled>{{ path.length === 1 ? '选择省' : '选择市' }}</option><option v-for="row in choices" :key="row.code" :value="row.code">{{ row.name }}</option></select></nav>
</template>
<style scoped>
.region-path { display: flex; align-items: center; gap: 8px; font-size: 14px; white-space: nowrap; }
i { font-style: normal; color: #8aa0b5; }
b { font-weight: 600; }
button { border: 0; background: none; padding: 0; font: inherit; color: #0d64b8; cursor: pointer; }
select { font: inherit; font-size: 13px; color: #33465b; border: 1px solid #c9dbee; border-radius: 6px; background: #fff; padding: 3px 6px; margin-left: 4px; }
</style>
