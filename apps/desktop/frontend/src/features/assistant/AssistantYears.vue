<script setup lang="ts">
import { computed } from 'vue';
import { moneyText } from '../../application/assistant/modules/calculation';
import { axisSteps } from './figures';
/** Money gathered by the end of each year: below the line it is not back yet. */
const props = defineProps<{ years: readonly { year: number; cny: string }[] }>();
const values = computed(() => props.years.map(row => ({ ...row, value: Number(row.cny) })));
const steps = computed(() => axisSteps(Math.min(0, ...values.value.map(row => row.value)), Math.max(0, ...values.value.map(row => row.value))));
const high = computed(() => steps.value.at(-1)!), low = computed(() => steps.value[0]!), at = (value: number) => (high.value - value) / (high.value - low.value) * 150 + 6;
const wide = computed(() => 600 / values.value.length);
const unit = computed(() => Math.max(high.value, -low.value) >= 10_000 ? { by: 10_000, name: '万元' } : { by: 1, name: '元' });
</script>
<template>
  <div class="as-years" role="img" :aria-label="`全投资累计净现金流：${years.map(row => `第 ${row.year} 年 ${moneyText(row.cny)}`).join('，')}`">
    <p>全投资累计净现金流<small>单位：{{ unit.name }}</small></p>
    <div class="as-plot" aria-hidden="true"><ul><li v-for="step in steps" :key="step" :style="{ top: `${at(step)}px` }">{{ (step / unit.by).toLocaleString('zh-CN') }}</li></ul>
      <svg viewBox="0 0 600 162" preserveAspectRatio="none"><line v-for="step in steps" :key="step" x1="0" x2="600" :y1="at(step)" :y2="at(step)" :stroke="step ? '#e6edf3' : '#566b80'" vector-effect="non-scaling-stroke" />
        <rect v-for="(row, i) in values" :key="row.year" :x="i * wide + wide * .18" :width="wide * .64" :y="Math.min(at(0), at(row.value))" :height="Math.max(1, Math.abs(at(row.value) - at(0)))" :fill="row.value < 0 ? '#9bb0bd' : '#1f6fb5'"><title>第 {{ row.year }} 年末 {{ moneyText(row.cny) }}</title></rect></svg>
      <ol><li v-for="(row, i) in values" v-show="row.year % 5 === 0" :key="row.year" :style="{ left: `${(i + .5) / values.length * 100}%` }">{{ row.year }}</li></ol></div>
    <small class="as-key"><i style="background: #9bb0bd" />还没回本<i style="background: #1f6fb5" />回本以后<span>横轴：第几年末，0 为建设期</span></small>
  </div>
</template>
