<script setup lang="ts">
import { computed, ref } from 'vue';
import { monthlyAnalysisGeometry } from '../../../../../../packages/ui-components/src/proposal-preview/monthlyAnalysisChart';
import { energy, monthName, share, type ReviewMonth } from '../../application/postReview';

/** Forecast against real generation, month by month. A month that does not count is drawn pale. */
const props = defineProps<{ months: readonly ReviewMonth[] }>();
const active = ref<number | null>(null), svg = ref<SVGSVGElement>();
const forecast = '#9bb0bd', real = '#1f6fb5', bar = (key: string, label: string, color: string, wh: number | null) => {
  const value = wh === null ? null : String(wh / 1000);
  return { key, label, total: value, bands: [], sources: [{ key, label, color, value }] };
};
const shape = computed(() => monthlyAnalysisGeometry({ bands: [], months: props.months.map(row => ({ month: row.month, measures: [bar('forecast', '预测', forecast, row.forecastWh), bar('real', '实际', real, row.wh)] })) }));
const measures = (row: ReviewMonth) => [bar('forecast', '预测', forecast, row.forecastWh), bar('real', '实际', real, row.wh)];
const tick = (value: number) => value >= 10_000 ? `${Number((value / 10_000).toFixed(1))} 万` : String(Math.round(value)), tip = computed(() => active.value === null ? null : props.months[active.value] ?? null);
defineExpose({ markup: () => svg.value?.outerHTML ?? '' });
</script>

<template>
  <div class="review-chart" @mouseleave="active = null" @keydown.esc="active = null">
    <p class="legend"><span><i :style="{ background: forecast }"></i>预测</span><span><i :style="{ background: real }"></i>实际</span><span><i class="pale" :style="{ background: real }"></i>实际（没有计入）</span><small>单位：度</small></p>
    <svg ref="svg" xmlns="http://www.w3.org/2000/svg" :viewBox="`0 0 ${shape.width} ${shape.height}`" role="img" aria-label="每月预测和实际发电量">
      <g v-for="at in [0, 1, 2, 3, 4]" :key="at"><line :x1="shape.left" :x2="shape.width - shape.right" :y1="shape.y(shape.maximum * at / 4)" :y2="shape.y(shape.maximum * at / 4)" stroke="#e1e8ef" /><text :x="shape.left - 8" :y="shape.y(shape.maximum * at / 4) + 4" text-anchor="end" font-size="13" fill="#5a6b7f">{{ tick(shape.maximum * at / 4) }}</text></g>
      <g v-for="(row, at) in months" :key="row.month" tabindex="0" role="group" :data-chart-month="row.month" :aria-label="`${monthName(row.month)}，预测 ${energy(row.forecastWh)}，实际 ${energy(row.wh)}`" @mouseenter="active = at" @focus="active = at" @blur="active = null">
        <rect :x="shape.left + at * shape.groupWidth" :y="shape.top" :width="shape.groupWidth" :height="shape.plotHeight" fill="transparent" />
        <template v-for="(measure, column) in measures(row)" :key="measure.key"><rect v-if="measure.total !== null" :data-chart-bar="measure.key" :x="shape.x(at, column, 2)" :y="shape.y(Number(measure.total))" :width="shape.barWidth" :height="Math.max(1, shape.y(0) - shape.y(Number(measure.total)))" rx="2" :fill="column ? real : forecast" :opacity="column && !row.counts ? .35 : 1" /></template>
        <text :x="shape.center(at)" :y="shape.height - 14" text-anchor="middle" font-size="13" fill="#42566b">{{ Number(row.month.slice(5, 7)) }}月</text>
      </g>
    </svg>
    <p v-if="tip" class="tip" role="tooltip" :style="{ left: `${Math.min(80, Math.max(20, (active! + .5) / months.length * 100))}%` }"><b>{{ monthName(tip.month) }}</b><span>预测 {{ energy(tip.forecastWh) }}</span><span>实际 {{ energy(tip.wh) }}</span><span v-if="tip.ratio !== null">实际 ÷ 预测 {{ share(tip.ratio) }}</span></p>
  </div>
</template>

<style scoped>
.review-chart { position: relative; min-width: 0; overflow-x: auto; } svg { display: block; width: 100%; min-width: 560px; height: auto; } g:focus { outline: 0; } g:focus-visible > rect:first-child { stroke: #245ba7; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; margin: 0; color: #42566b; } .legend i { display: inline-block; width: 12px; height: 12px; margin-right: 6px; border-radius: 3px; vertical-align: -1px; } .pale { opacity: .35; } small { color: #5a6b7f; }
.tip { position: absolute; top: 34px; display: grid; gap: 2px; margin: 0; padding: 8px 12px; transform: translateX(-50%); color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; box-shadow: 0 4px 14px #16263a22; pointer-events: none; }
</style>
