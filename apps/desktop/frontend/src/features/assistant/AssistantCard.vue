<script setup lang="ts">
import { computed } from 'vue';
import type { Card, Target } from '../../application/assistant/registry';
import { cardKinds } from '../../application/assistant/cards';
import AssistantYears from './AssistantYears.vue';
import { bands, clock, payback, splitFigure } from './figures';
const props = defineProps<{ card: Card; /** One line in the flow of the conversation. */ line?: boolean; /** Number of the source. */ mark?: number | undefined }>();
const emit = defineEmits<{ open: [target: Target] }>();
const kind = computed(() => cardKinds[props.card.type]);
const back = computed(() => kind.value.parts.includes('YEARS') && !props.card.years?.length ? payback([...props.card.figures ?? [], ...props.card.rows ?? []]) : null);
const span = computed(() => Math.max(25, Math.ceil((back.value?.years ?? 0) / 5) * 5));
/** Only the bands that the bill really has. */
const used = computed(() => { const rows = props.card.bands ?? []; return bands.map((band, i) => ({ ...band, i })).filter(band => rows.some(row => Number(row.parts[band.i]) > 0)); });
const most = computed(() => Math.max(1, ...(props.card.bands ?? []).map(row => Number(row.total))));
const amount = (value: string | null | undefined) => value === null || value === undefined ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
const when = (at: string | null) => { if (!at) return '—'; const date = new Date(at); return `${date.toDateString() === new Date().toDateString() ? '' : `${date.getMonth() + 1}-${date.getDate()} `}${clock(at)}`; };
const empty = (text: string) => /^(?:还没有|没有填|未填写|未计算)/u.test(text);
</script>
<template>
  <p v-if="line" class="as-line" :class="card.tone?.toLowerCase()" :data-card="card.type"><span>{{ kind.name }}</span><b>{{ card.title }}</b><em v-if="card.status">{{ card.status }}</em><span v-for="([label, text], i) in card.rows?.slice(0, 2)" :key="i">{{ label }} {{ text }}</span><button v-if="card.open" type="button" @click="emit('open', props.card.open!)">{{ card.openLabel ?? '打开' }}</button></p>
  <article v-else class="as-card" :class="`as-is-${card.type.toLowerCase()}`" :data-card="card.type">
    <header><h4><sup v-if="mark">{{ mark }}</sup>{{ card.title }}</h4><em v-if="card.status" :class="card.tone?.toLowerCase()">{{ card.status }}</em><small v-if="card.source">来源：{{ card.source }}</small></header>

    <template v-for="part in kind.parts" :key="part">
      <template v-if="part === 'FIGURES' && card.figures?.length">
        <template v-if="card.bands?.length"><p v-for="[label, text] in card.figures" :key="label" class="as-sum">{{ label }}<b>{{ splitFigure(text)[1] }}</b>{{ splitFigure(text)[2] }}</p></template>
        <dl v-else class="as-meter"><div v-for="[label, text] in card.figures" :key="label"><dt>{{ label }}</dt><dd><template v-if="splitFigure(text)[1]"><small v-if="splitFigure(text)[0]" class="before">{{ splitFigure(text)[0] }}</small>{{ splitFigure(text)[1] }}<small>{{ splitFigure(text)[2] }}</small></template><template v-else>{{ text }}</template></dd></div></dl>
      </template>
      <ol v-if="part === 'STAGES' && card.stages?.length" class="as-stages"><li v-for="stage in card.stages" :key="stage.title" :class="{ on: stage.at }"><b>{{ stage.title }}</b><small>{{ stage.at ?? '未开通' }}</small></li></ol>
      <AssistantYears v-if="part === 'YEARS' && card.years?.length" :years="card.years" />
      <div v-if="part === 'YEARS' && back" class="as-back" role="img" :aria-label="`${back.label} ${back.text}`"><p>{{ back.label }}<b>{{ back.text }}</b></p>
        <svg viewBox="0 0 600 46" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="8" :width="600 * back.years / span" height="12" fill="#9bb0bd" /><rect :x="600 * back.years / span" y="8" :width="600 - 600 * back.years / span" height="12" fill="#1f6fb5" /><line v-for="n in span + 1" :key="n" :x1="600 * (n - 1) / span" :x2="600 * (n - 1) / span" y1="22" :y2="(n - 1) % 5 ? 26 : 31" stroke="#8fa3b5" vector-effect="non-scaling-stroke" /></svg>
        <ol aria-hidden="true"><li v-for="n in span / 5 + 1" :key="n" :style="{ left: `${(n - 1) * 500 / span}%` }">{{ (n - 1) * 5 }}</li></ol><small><i style="background: #9bb0bd" />还没回本<i style="background: #1f6fb5" />回本以后<span>横轴：投运后第几年</span></small></div>
      <template v-if="part === 'BANDS' && card.bands?.length"><div class="as-bill"><table><thead><tr><th>月份</th><th class="as-bars">分时用电<span v-for="band in used" :key="band.key"><i :style="{ background: band.color }" />{{ band.label }}</span></th><th v-for="band in used" :key="band.key" class="num">{{ band.label }}</th><th class="num">合计（kWh）</th></tr></thead>
        <tbody><tr v-for="row in card.bands" :key="row.label"><th scope="row">{{ row.label }}</th><td class="as-bars"><span :style="{ width: `${Number(row.total) / most * 100}%` }"><template v-if="used.length"><i v-for="band in used" :key="band.key" :style="{ flexGrow: Number(row.parts[band.i] ?? 0), background: band.color }" /></template><i v-else style="flex-grow: 1; background: #9bb0bd" /></span></td>
          <td v-for="band in used" :key="band.key" class="num">{{ amount(row.parts[band.i]) }}</td><td class="num"><b>{{ amount(row.total) }}</b></td></tr></tbody></table></div></template>
      <div v-if="part === 'READINGS' && card.readings?.length" class="as-readings"><table class="as-grid"><thead><tr><th>设备</th><th>状态</th><th>读数</th><th class="num">时间</th></tr></thead>
        <tbody><tr v-for="(row, i) in card.readings" :key="i"><th scope="row">{{ row.device }}</th><td :class="row.tone?.toLowerCase()">{{ row.state }}</td><td><span v-for="[label, text] in row.values" :key="label">{{ label }}<b>{{ text }}</b></span><template v-if="!row.values.length">还没有读数</template></td><td class="num">{{ when(row.at) }}</td></tr></tbody></table></div>
      <table v-if="part === 'TABLE' && card.items?.length" class="as-grid"><thead><tr><th>名称</th><th>情况</th><th v-if="card.items.some(row => row.open)" /></tr></thead><tbody><tr v-for="(item, i) in card.items" :key="i"><th scope="row">{{ item.title }}</th><td>{{ item.text }}</td><td v-if="card.items.some(row => row.open)"><button v-if="item.open" type="button" @click="emit('open', item.open)">打开</button></td></tr></tbody></table>
      <ol v-if="part === 'REFS' && card.items?.length" class="as-refs"><li v-for="(item, i) in card.items" :key="i"><button v-if="item.open" type="button" @click="emit('open', item.open)">{{ item.title }}</button><span v-else>{{ item.title }}</span><small>{{ item.text }}</small></li></ol>
      <dl v-if="part === 'ROWS' && card.rows?.length" class="as-rows"><div v-for="([label, text], i) in card.rows" :key="i" :class="{ empty: empty(text) }"><dt>{{ label }}</dt><dd>{{ text }}</dd></div></dl>
    </template>
    <p v-if="card.note" class="as-note" :class="card.tone?.toLowerCase()">{{ card.note }}</p>
    <footer v-if="card.open"><button type="button" @click="emit('open', props.card.open!)">{{ card.openLabel ?? '打开' }}</button></footer>
  </article>
</template>
