<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { projectTouMatrix, serializeTouMatrix, splitTouHour, type TouMatrixProjection, type TouMinutePeriod, type TouTier } from "../../lib/touMatrixProjection";

const props = defineProps<{
  months?: readonly (readonly TouTier[])[];
  periods?: readonly Readonly<Record<string, unknown>>[];
  editable: boolean;
  selectedMonth?: number | null;
}>();
const emit = defineEmits<{
  "update:months": [months: TouTier[][]];
  "update:periods": [periods: TouMinutePeriod[]];
}>();
const tiers = [
  { value: null, label: "—" },
  { value: "SHARP", label: "尖" },
  { value: "PEAK", label: "峰" },
  { value: "FLAT", label: "平" },
  { value: "VALLEY", label: "谷" },
  { value: "DEEP_VALLEY", label: "深谷" },
] as const;

function fromProps(): TouMatrixProjection {
  return props.periods !== undefined
    ? projectTouMatrix({ periods: props.periods })
    : projectTouMatrix({ months: props.months ?? [] });
}

const projection = ref<TouMatrixProjection>(fromProps());
watch(() => [props.months, props.periods], () => { projection.value = fromProps(); });
const visibleMonths = computed(() => props.selectedMonth ? [props.selectedMonth] : Array.from({ length: 12 }, (_, index) => index + 1));
const expandedCount = computed(() => projection.value.expandedHours.filter(Boolean).length);

function publishEdit(next: TouMatrixProjection): void {
  projection.value = next;
  if (props.periods !== undefined || next.expandedHours.some(Boolean)) {
    emit("update:periods", serializeTouMatrix(next));
  } else {
    emit("update:months", next.slots.map((slots) => Array.from({ length: 24 }, (_, hour) => slots[hour * 2] ?? null)));
  }
}

function expandHour(hour: number): void {
  if (!props.editable || projection.value.issue || projection.value.expandedHours[hour]) return;
  publishEdit(splitTouHour(projection.value, hour));
}

function changeTier(month: number, hour: number, half: 0 | 1, event: Event): void {
  if (!props.editable || projection.value.issue) return;
  const value = (event.target as HTMLSelectElement).value as Exclude<TouTier, null> | "";
  const slots = projection.value.slots.map((row) => [...row]);
  slots[month]![hour * 2 + half] = value || null;
  if (!projection.value.expandedHours[hour]) slots[month]![hour * 2 + 1] = value || null;
  publishEdit({ ...projection.value, slots });
}

function tierAt(month: number, hour: number, half: 0 | 1): TouTier {
  return projection.value.slots[month]?.[hour * 2 + half] ?? null;
}

function tierClass(tier: TouTier): string {
  return `tier-${(tier ?? "missing").toLowerCase()}`;
}
</script>
<template>
  <div class="matrix-wrap" data-tou-review-matrix data-density="compact">
    <p v-if="projection.issue" class="projection-issue" role="alert">{{ projection.issue }}</p>
    <table v-else aria-label="12个月分时时段矩阵" :style="{ minWidth: `${62 + expandedCount * 2.6}rem` }">
      <thead>
        <tr>
          <th scope="col" rowspan="2">月份</th>
          <template v-for="hour in 24" :key="hour">
            <th :scope="projection.expandedHours[hour - 1] ? 'colgroup' : 'col'" :colspan="projection.expandedHours[hour - 1] ? 2 : 1" class="hour-heading">{{ hour - 1 }}时</th>
          </template>
        </tr>
        <tr>
          <template v-for="hour in 24" :key="hour">
            <template v-if="projection.expandedHours[hour - 1]">
              <th scope="col" class="half-heading" :aria-label="`${hour - 1}时00分`">00</th>
              <th scope="col" class="half-heading" :aria-label="`${hour - 1}时30分`">30</th>
            </template>
            <th v-else scope="col" class="expand-heading"><button type="button" class="expand-hour" :aria-label="`展开${hour - 1}时的半小时列`" :aria-expanded="false" :disabled="!editable" @click="expandHour(hour - 1)">+</button></th>
          </template>
        </tr>
      </thead>
      <tbody>
        <tr v-for="month in visibleMonths" :key="month">
          <th scope="row">{{ month }}月</th>
          <template v-for="hour in 24" :key="hour">
            <td :class="tierClass(tierAt(month - 1, hour - 1, 0))">
              <select :value="tierAt(month - 1, hour - 1, 0) ?? ''" :disabled="!editable" :aria-label="`${month}月${hour - 1}时`" @change="changeTier(month - 1, hour - 1, 0, $event)">
                <option v-for="tier in tiers" :key="String(tier.value)" :value="tier.value ?? ''">{{ tier.label }}</option>
              </select>
            </td>
            <td v-if="projection.expandedHours[hour - 1]" :class="tierClass(tierAt(month - 1, hour - 1, 1))">
              <select :value="tierAt(month - 1, hour - 1, 1) ?? ''" :disabled="!editable" :aria-label="`${month}月${hour - 1}时30分`" @change="changeTier(month - 1, hour - 1, 1, $event)">
                <option v-for="tier in tiers" :key="String(tier.value)" :value="tier.value ?? ''">{{ tier.label }}</option>
              </select>
            </td>
          </template>
        </tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.hour-heading,.half-heading,.expand-heading{white-space:nowrap}.half-heading{font-size:.62rem}
thead tr:nth-child(2) th:first-child{width:auto}
.expand-hour{display:inline-flex;align-items:center;justify-content:center;width:1.2rem;height:1.2rem;padding:0;color:#185583;font-size:.8rem;line-height:1;background:#fff;border:1px solid #b9d0e3;border-radius:.25rem;cursor:pointer}
.expand-hour:disabled{opacity:.45;cursor:default}.expand-hour:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:-2px}
.projection-issue{margin:0;padding:.75rem;color:#834a27;background:#fff6e7}
</style>
<style scoped>.matrix-wrap{max-width:100%;overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}table{width:100%;min-width:62rem;table-layout:fixed;border-collapse:separate;border-spacing:0;background:var(--yhc-surface)}th{position:sticky;z-index:2;height:1.35rem;padding:.1rem .12rem;color:#24485f;background:var(--yhc-table-head);font-size:.68rem;line-height:1.1}thead tr:first-child th{top:0}thead tr:nth-child(2) th{top:1.35rem}thead th:first-child,tbody th{width:3rem}tbody th{left:0}td{height:var(--yhc-density-control-height);padding:0;border-top:1px solid rgba(255,255,255,.8);border-left:1px solid rgba(255,255,255,.8)}select{width:100%;min-width:0;min-height:32px;padding:.1rem .05rem;color:#24485f;font-size:.75rem;line-height:1;text-align:center;background:transparent;border:0;cursor:pointer}.tier-sharp{background:#f9d4d7}.tier-peak{background:#ffe3bd}.tier-flat{background:#fff6bf}.tier-valley{background:#dff1dc}.tier-deep_valley{background:#d9e9f5}.tier-missing{background:repeating-linear-gradient(135deg,#eef2f5 0 5px,#fff 5px 10px)}select:disabled{color:inherit;opacity:1;cursor:default}select:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:-3px}</style>
