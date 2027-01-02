<script setup lang="ts">
import { computed } from 'vue';
import type { Card, Target } from '../../application/assistant/registry';
import { bands, payback, splitFigure } from './figures';
const props = defineProps<{ card: Card; /** One line in the flow of the conversation. */ line?: boolean; /** Number of the source. */ mark?: number | undefined }>();
const emit = defineEmits<{ open: [target: Target] }>();
const kinds: Record<Card['type'], string> = { PROJECT: '项目档案', LIST: '清单', CALCULATION: '测算结果', PROPOSAL: '方案', DEVICE: '设备', ALARM: '告警', BILL: '电费单', KNOWLEDGE: '知识库', MEMORY: '记忆', DRAFT: '测算资料', NOTICE: '提示' };
const back = computed(() => props.card.type === 'CALCULATION' ? payback([...props.card.figures ?? [], ...props.card.rows ?? []]) : null);
const span = computed(() => Math.max(25, Math.ceil((back.value?.years ?? 0) / 5) * 5));
/** Only the bands that the bill really has. */
const used = computed(() => { const rows = props.card.bands ?? []; return bands.map((band, i) => ({ ...band, i })).filter(band => rows.some(row => Number(row.parts[band.i]) > 0)); });
const most = computed(() => Math.max(1, ...(props.card.bands ?? []).map(row => Number(row.total))));
const amount = (value: string | null | undefined) => value === null || value === undefined ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
const empty = (text: string) => /^(?:还没有|没有填|未填写|未计算)/u.test(text);
</script>
<template>
  <p v-if="line" class="as-line" :class="card.tone?.toLowerCase()" :data-card="card.type"><span>{{ kinds[card.type] }}</span><b>{{ card.title }}</b><em v-if="card.status">{{ card.status }}</em><span v-for="([label, text], i) in card.rows?.slice(0, 2)" :key="i">{{ label }} {{ text }}</span><button v-if="card.open" type="button" @click="emit('open', props.card.open!)">{{ card.openLabel ?? '打开' }}</button></p>
  <article v-else class="as-card" :class="`as-is-${card.type.toLowerCase()}`" :data-card="card.type">
    <header><h4><sup v-if="mark">{{ mark }}</sup>{{ card.title }}</h4><em v-if="card.status" :class="card.tone?.toLowerCase()">{{ card.status }}</em><small v-if="card.source">来源：{{ card.source }}</small></header>

    <template v-if="card.type === 'BILL' && card.bands?.length">
      <div class="as-bill"><table><thead><tr><th>月份</th><th class="as-bars">分时用电<span v-for="band in used" :key="band.key"><i :style="{ background: band.color }" />{{ band.label }}</span></th><th v-for="band in used" :key="band.key" class="num">{{ band.label }}</th><th class="num">合计（kWh）</th></tr></thead>
        <tbody><tr v-for="row in card.bands" :key="row.label"><th scope="row">{{ row.label }}</th><td class="as-bars"><span :style="{ width: `${Number(row.total) / most * 100}%` }"><template v-if="used.length"><i v-for="band in used" :key="band.key" :style="{ flexGrow: Number(row.parts[band.i] ?? 0), background: band.color }" /></template><i v-else style="flex-grow: 1; background: #9bb0bd" /></span></td>
          <td v-for="band in used" :key="band.key" class="num">{{ amount(row.parts[band.i]) }}</td><td class="num"><b>{{ amount(row.total) }}</b></td></tr></tbody></table></div>
      <p v-for="[label, text] in card.figures?.slice(0, 1)" :key="label" class="as-sum">{{ label }}<b>{{ splitFigure(text)[1] }}</b>{{ splitFigure(text)[2] }}</p>
    </template>

    <template v-else>
      <dl v-if="card.figures?.length" class="as-meter"><div v-for="[label, text] in card.figures" :key="label"><dt>{{ label }}</dt><dd><template v-if="splitFigure(text)[1]"><small v-if="splitFigure(text)[0]" class="before">{{ splitFigure(text)[0] }}</small>{{ splitFigure(text)[1] }}<small>{{ splitFigure(text)[2] }}</small></template><template v-else>{{ text }}</template></dd></div></dl>
      <div v-if="back" class="as-back" role="img" :aria-label="`${back.label} ${back.text}`"><p>{{ back.label }}<b>{{ back.text }}</b></p>
        <svg viewBox="0 0 600 46" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="8" :width="600 * back.years / span" height="12" fill="#9bb0bd" /><rect :x="600 * back.years / span" y="8" :width="600 - 600 * back.years / span" height="12" fill="#1f6fb5" /><line v-for="n in span + 1" :key="n" :x1="600 * (n - 1) / span" :x2="600 * (n - 1) / span" y1="22" :y2="(n - 1) % 5 ? 26 : 31" stroke="#8fa3b5" vector-effect="non-scaling-stroke" /></svg>
        <ol aria-hidden="true"><li v-for="n in span / 5 + 1" :key="n" :style="{ left: `${(n - 1) * 500 / span}%` }">{{ (n - 1) * 5 }}</li></ol><small><i style="background: #9bb0bd" />还没回本<i style="background: #1f6fb5" />回本以后<span>横轴：投运后第几年</span></small></div>
      <table v-if="card.type === 'LIST' && card.items?.length" class="as-grid"><thead><tr><th>名称</th><th>情况</th><th /></tr></thead><tbody><tr v-for="(item, i) in card.items" :key="i"><th scope="row">{{ item.title }}</th><td>{{ item.text }}</td><td><button v-if="item.open" type="button" @click="emit('open', item.open)">打开</button></td></tr></tbody></table>
      <ol v-else-if="card.items?.length" class="as-refs"><li v-for="(item, i) in card.items" :key="i"><button v-if="item.open" type="button" @click="emit('open', item.open)">{{ item.title }}</button><span v-else>{{ item.title }}</span><small>{{ item.text }}</small></li></ol>
      <dl v-if="card.rows?.length" class="as-rows"><div v-for="([label, text], i) in card.rows" :key="i" :class="{ empty: empty(text) }"><dt>{{ label }}</dt><dd>{{ text }}</dd></div></dl>
    </template>
    <p v-if="card.note" class="as-note" :class="card.tone?.toLowerCase()">{{ card.note }}</p>
    <footer v-if="card.open"><button type="button" @click="emit('open', props.card.open!)">{{ card.openLabel ?? '打开' }}</button></footer>
  </article>
</template>
