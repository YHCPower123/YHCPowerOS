<script setup lang="ts">
import { computed, ref } from 'vue';

const props = defineProps<{ title: string; days: readonly Readonly<{ day: string; value: number }>[]; format: (value: number) => string; empty: string }>();
const width = 600, height = 150, left = 8, top = 12, base = 126;
const hover = ref<number | null>(null);
const highest = computed(() => Math.max(0, ...props.days.map(row => row.value)));
const slot = computed(() => (width - left * 2) / Math.max(1, props.days.length));
const label = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8))}日`;
const bars = computed(() => props.days.map((row, index) => {
  const size = highest.value ? (row.value / highest.value) * (base - top) : 0, x = left + index * slot.value;
  const w = Math.min(24, slot.value - 2), start = x + (slot.value - w) / 2, tall = row.value ? Math.max(3, size) : 0, r = Math.min(4, tall, w / 2), y = base - tall;
  return { ...row, x, path: tall ? `M${start} ${base}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${base}Z` : '' };
}));
const shown = computed(() => hover.value === null ? null : props.days[hover.value] ?? null);
const total = computed(() => props.days.reduce((sum, row) => sum + row.value, 0));
</script>

<template>
  <figure class="card daily" data-daily-bars>
    <figcaption><h3>{{ title }}</h3><span aria-live="polite">{{ shown ? label(shown.day) : `${days.length} 天合计` }} <b>{{ format(shown ? shown.value : total) }}</b></span></figcaption>
    <p v-if="!highest" class="muted">{{ empty }}</p>
    <svg v-else :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="`${title}，合计 ${format(total)}，单日最高 ${format(highest)}`" @pointerleave="hover = null">
      <line :x1="left" :x2="width - left" :y1="base" :y2="base" class="axis" />
      <g v-for="(bar, index) in bars" :key="bar.day" @pointerenter="hover = index">
        <rect :x="bar.x" y="0" :width="slot" :height="base" fill="transparent" /><path v-if="bar.path" :d="bar.path" :class="{ active: hover === index }" />
      </g>
      <text :x="left" :y="height - 6">{{ label(days[0]!.day) }}</text><text :x="width - left" :y="height - 6" text-anchor="end">{{ label(days[days.length - 1]!.day) }}</text>
    </svg>
    <details v-if="highest"><summary>按日查看</summary><table><tbody><tr v-for="row in days.filter(item => item.value)" :key="row.day"><th>{{ label(row.day) }}</th><td>{{ format(row.value) }}</td></tr></tbody></table></details>
  </figure>
</template>

<style scoped>
.daily { display: grid; gap: .75rem; align-content: start; }
figcaption { display: flex; flex-wrap: wrap; gap: .5rem 1rem; justify-content: space-between; align-items: baseline; color: var(--yhc-text-muted); font-size: .9rem; }
figcaption h3 { margin: 0; color: var(--yhc-text); }
figcaption b { margin-left: .35rem; color: var(--yhc-text); font-size: 1.05rem; }
svg { display: block; width: 100%; height: auto; }
.axis { stroke: var(--yhc-line); }
path { fill: var(--yhc-blue-700); }
path.active { fill: var(--yhc-blue-600); }
text { fill: var(--yhc-text-muted); font-size: 13px; }
summary { color: var(--yhc-blue-action); font-size: .85rem; cursor: pointer; }
table { max-width: 20rem; }
</style>
