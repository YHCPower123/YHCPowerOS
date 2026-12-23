<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ rows: string[][] }>();
const header = computed(() => props.rows[0] ?? []);
const body = computed(() => props.rows.slice(1));
const title = computed(() => header.value[0] ?? "");
const process = computed(() => title.value === "流程阶段" && header.value.length >= 2 && body.value.length > 0);
const time = computed(() => title.value === "时序示意（相对强度）" && header.value.length >= 3 && header.value.length <= 13
  && body.value.length > 0 && body.value.length <= 5 && body.value.every(row => row.length === header.value.length
  && row.slice(1).every(value => /^(?:100|[0-9]{1,2})(?:\.\d+)?$/.test(value) && Number(value) <= 100)));
const daily = computed(() => header.value.slice(1).every(period => /^\d{1,2}(?:[:：]\d{2}|时|点)?$/.test(period)));
const colors = ['#17695c', '#30558c', '#a85318', '#7a4b83', '#764424'];
const x = (i: number) => 52 + i * (540 / (header.value.length - 2));
const y = (value: number) => 112 - value * 0.9;
</script>

<template>
  <figure v-if="process" class="knowledge-figure" aria-label="流程阶段">
    <figcaption>流程图</figcaption>
    <ol class="flow-track">
      <li v-for="(row, index) in body" :key="index">
        <span class="flow-number" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
        <strong>{{ row[0] }}</strong>
        <dl v-for="(label, column) in header.slice(1)" :key="column">
          <dt>{{ label }}</dt><dd>{{ row[column + 1] }}</dd>
        </dl>
      </li>
    </ol>
  </figure>
  <figure v-else-if="time" class="knowledge-figure" :aria-label="title">
    <figcaption>{{ daily ? '典型日时序示意' : '变化示意' }} <small>相对强度 · 非实测 · 不用于项目计算</small></figcaption>
    <svg viewBox="0 0 624 144" role="img" :aria-label="`${title}：${body.map(row => row[0]).join('、')}`">
      <g v-for="level in [0, 25, 50, 75, 100]" :key="level" class="chart-axis">
        <path :d="`M46 ${y(level)}H598`" /><text x="38" :y="y(level) + 4" text-anchor="end">{{ level }}</text>
      </g>
      <text v-for="(period, i) in header.slice(1)" :key="i" :x="x(i)" y="132" text-anchor="middle">{{ period }}</text>
      <g v-for="(row, i) in body" :key="i" :stroke="colors[i]">
        <polyline :points="row.slice(1).map((value, j) => `${x(j)},${y(Number(value))}`).join(' ')"
          stroke-width="2.5" :stroke-dasharray="i % 2 ? '7 4' : undefined" fill="none" />
        <circle v-for="(value, j) in row.slice(1)" :key="j" :cx="x(j)" :cy="y(Number(value))" r="2.5" fill="white" stroke-width="1.4" />
      </g>
    </svg>
    <ul class="chart-legend" aria-label="图例">
      <li v-for="(row, i) in body" :key="i"><span :style="{color: colors[i], borderTopStyle: i % 2 ? 'dashed' : 'solid'}" />{{ row[0] }}</li>
    </ul>
    <details><summary>查看示意数据</summary>
      <div class="table-scroll">
        <table><thead><tr><th v-for="(cell, i) in header" :key="i" scope="col">{{ cell }}</th></tr></thead>
          <tbody><tr v-for="(row, i) in body" :key="i"><th scope="row">{{ row[0] }}</th><td v-for="(cell, j) in row.slice(1)" :key="j">{{ cell }}</td></tr></tbody>
        </table>
      </div>
    </details>
  </figure>
  <div v-else class="table-scroll reference-table" role="region" aria-label="知识表格" tabindex="0">
    <table><thead><tr><th v-for="(cell, i) in header" :key="i" scope="col"><slot name="cell" :text="cell">{{ cell }}</slot></th></tr></thead>
      <tbody><tr v-for="(row, i) in body" :key="i"><td v-for="(cell, j) in row" :key="j"><slot name="cell" :text="cell">{{ cell }}</slot></td></tr></tbody>
    </table>
  </div>
</template>

<style scoped>
.knowledge-figure { margin: 16px 0 22px; padding: clamp(12px, 2.2vw, 22px); border: 1px solid var(--approved-line); border-radius: 12px; background: #f5faf9; }
figcaption { display: flex; gap: 6px 16px; flex-wrap: wrap; align-items: baseline; margin-bottom: 12px; color: #174f59; font-weight: 700; }
figcaption small { color: var(--approved-muted); font-weight: 500; }
.flow-track { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 10px; margin: 0; padding: 0 !important; list-style: none; }
.flow-track li { min-width: 0; margin: 0; padding: 12px; border: 1px solid #d8e8e3; border-block-start: 3px solid #2a8277; border-radius: 9px; background: white; }
.flow-number { display: inline-block; margin-inline-end: 8px; color: #1c685f; font-size: .84em; font-weight: 700; }
.flow-track dl { margin: 8px 0 0; }
.flow-track dt { color: var(--approved-muted); font-size: .88em; }
.flow-track dd { margin: 0; }
svg { display: block; width: 100%; height: auto; }
svg text { fill: #456478; font-size: 11px; }
.chart-axis path { stroke: #d7e4e8; }
.chart-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 7px 16px; margin: 0 0 10px; padding: 0 !important; list-style: none; }
.chart-legend li { display: flex; gap: 7px; align-items: center; margin: 0; }
.chart-legend span { width: 16px; border-top-width: 2px; }
summary { width: fit-content; color: var(--approved-blue); cursor: pointer; }
.table-scroll { overflow-x: auto; margin: 12px 0; border: 1px solid var(--approved-line); border-radius: 9px; }
table { width: 100%; border-collapse: collapse; background: white; }
th, td { min-width: 62px; padding: 8px 11px; border-block-end: 1px solid var(--approved-line); text-align: start; vertical-align: top; }
th { background: #e7f1f5; color: #1b4b65; }
tbody tr:nth-child(even) { background: #f5f9fc; }
tbody tr:last-child :is(td,th) { border-bottom: 0; }
</style>
