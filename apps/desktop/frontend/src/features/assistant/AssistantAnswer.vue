<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { answerText, readAnswer, type Piece } from '../../application/assistant/answer';
import type { AnswerEntry } from '../../application/assistant/desk';
import type { Target } from '../../application/assistant/registry';
import AssistantCard from './AssistantCard.vue';
import AssistantConfirm from './AssistantConfirm.vue';
import AssistantPieces from './AssistantPieces.vue';
import AssistantSteps from './AssistantSteps.vue';
import { clock, numeric, splitFigure } from './figures';
import { sourcesOf } from './sources';

const props = defineProps<{ entry: AnswerEntry; last: boolean; busy: boolean; confirm: (id: string) => Promise<void>; undo: (id: string) => Promise<void>; /** Its results lie on the board beside it. */ shown?: boolean | undefined }>();
const emit = defineEmits<{ open: [target: Target]; cancel: [id: string]; ask: [text: string]; retry: []; memory: []; show: [] }>();
const root = ref<HTMLElement>(), marked = ref(''), copied = ref(false), fault = ref('');
const running = computed(() => props.entry.state === 'RUNNING');
const answer = computed(() => readAnswer(props.entry.text, props.entry.figures, new Set(props.entry.known), running.value));
// Only what was actually named by the answer, and only what the program had really handed over.
const habits = computed(() => answer.value.habits.flatMap(id => props.entry.habits[id] ?? []));
const waiting = computed(() => props.entry.steps.filter(step => step.review));
const pointers = computed(() => props.entry.steps.filter(step => step.state === 'REFUSED' && step.open));
/** Figures that a result below shows just as large are not set twice. */
const figures = computed(() => answer.value.figures.filter(item => !cards.value.some(({ card }) => card.figures?.some(row => row[1] === item.text))));
const undoable = computed(() => props.entry.steps.filter(step => step.undoable && step.state === 'DONE'));
const cards = computed(() => props.entry.steps.flatMap(step => step.cards.map(card => ({ step, card }))));
/** The sources of this answer, numbered in the order in which it uses them. */
const sources = computed(() => sourcesOf(props.entry, answer.value)), marks = computed(() => Object.fromEntries(sources.value.map((row, i) => [row.step, i + 1])));
async function source(step: string) {
  emit('show'); marked.value = ''; await nextTick(); marked.value = step;
  const places = Array.from(root.value?.closest('.as-page')?.querySelectorAll<HTMLElement>(`[data-step="${step}"]`) ?? []), place = places.find(item => item.offsetParent) ?? places[0];
  place?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  place?.animate?.([{ background: '#e3eefa' }, { background: 'transparent' }], 1600);
}
const plain = (pieces: readonly Piece[]) => pieces.map(piece => 'doubt' in piece ? piece.doubt : piece.text).join('');
/** Columns of numbers stand to the right, one number under the other. */
const aligned = (rows: readonly (readonly (readonly Piece[])[])[], at: number) => at > 0 && rows.length > 0 && rows.every(row => { const text = plain(row[at] ?? []).trim(); return !text || text === '—' || numeric(text); });
async function copy() {
  const text = answerText(props.entry.text, props.entry.figures).split('\n').filter(row => !/^\**用到的习惯/u.test(row.trim())).join('\n').replaceAll('**', '').replace(/^#+\s*/gmu, '');
  try { await navigator.clipboard.writeText(text); copied.value = true; setTimeout(() => { copied.value = false; }, 1500); } catch { fault.value = '没有复制成功，请选中文字复制。'; }
}
async function takeBack(id: string) { fault.value = ''; try { await props.undo(id); } catch (reason) { fault.value = reason instanceof Error ? reason.message : '没有撤回成功。'; } }
</script>
<template>
  <div ref="root" class="as-answer" :class="entry.state.toLowerCase()" :aria-busy="running">
    <AssistantSteps v-if="running" :entry="entry" />
    <p v-if="habits.length" class="as-habit">按您的习惯：{{ habits.map(row => row.text).join('；') }}<button type="button" @click="emit('memory')">查看记忆</button></p>
    <div v-if="answer.lead.length || figures.length" class="as-body">
      <p v-if="answer.lead.length" class="as-lead"><AssistantPieces :marks="marks" :pieces="answer.lead" @source="source" /></p>
      <dl v-if="figures.length" class="as-meter"><div v-for="item in figures" :key="item.figure"><dt>{{ item.label }}<button v-if="marks[item.step]" type="button" :aria-label="`来源 ${marks[item.step]}：${item.source}`" @click="source(item.step)">{{ marks[item.step] }}</button></dt><dd><small v-if="splitFigure(item.text)[0]" class="before">{{ splitFigure(item.text)[0] }}</small>{{ splitFigure(item.text)[1] }}<small>{{ splitFigure(item.text)[2] }}</small></dd></div></dl>
    </div>
    <button v-if="cards.length && shown !== undefined" type="button" class="as-shown" :aria-pressed="shown" @click="emit('show')">结果 {{ cards.length }} 项：{{ cards.map(row => row.card.title).slice(0, 2).join('、') }}<span>{{ shown ? '正在右侧显示' : '在右侧显示' }}</span></button>
    <div v-if="cards.length" class="as-cards"><div v-for="({ step, card }, i) in cards" :key="i" :data-step="step.id"><AssistantCard :card="card" :mark="marks[step.id]" @open="emit('open', $event)" /></div></div>
    <div v-if="answer.parts.length || answer.doubts" class="as-body">
      <section v-for="(part, i) in answer.parts" :key="i"><h3 v-if="part.title">{{ part.title }}</h3>
        <template v-for="(block, n) in part.blocks" :key="n">
          <p v-if="block.kind === 'TEXT'"><template v-for="(line, k) in block.lines" :key="k"><br v-if="k"><AssistantPieces :marks="marks" :pieces="line" @source="source" /></template></p>
          <component :is="block.ordered ? 'ol' : 'ul'" v-else-if="block.kind === 'LIST'"><li v-for="(item, k) in block.items" :key="k"><AssistantPieces :marks="marks" :pieces="item" @source="source" /></li></component>
          <div v-else class="as-table"><table><thead><tr><th v-for="(cell, k) in block.head" :key="k" :class="{ num: aligned(block.rows, k) }"><AssistantPieces :marks="marks" :pieces="cell" @source="source" /></th></tr></thead>
            <tbody><tr v-for="(row, k) in block.rows" :key="k"><td v-for="(cell, m) in row" :key="m" :class="{ num: aligned(block.rows, m) }"><AssistantPieces :marks="marks" :pieces="cell" @source="source" /></td></tr></tbody></table></div>
        </template></section>
      <p v-if="answer.doubts && !running" class="as-doubts">标黄的数字没有找到来源，用之前请核实。</p>
    </div>
    <p v-if="entry.state === 'STOPPED'" class="as-note">已停止。{{ entry.text ? '上面是停止前写好的内容。' : '' }}没有确认的事情不会执行。</p>
    <div v-if="entry.state === 'FAILED'" class="as-failed" role="alert"><p>{{ entry.fault }}</p><button v-if="entry.retry && last" type="button" :disabled="busy" @click="emit('retry')">再试一次</button><span v-else>请重新发送。</span></div>
    <AssistantConfirm v-for="step in waiting" :key="step.id" :step="step" :confirm="confirm" @cancel="emit('cancel', $event)" />
    <p v-if="undoable.length" class="as-undo"><button v-for="step in undoable" :key="step.id" type="button" @click="takeBack(step.id)">撤回：{{ step.title }}</button></p>
    <p v-if="fault" class="as-note warn" role="alert">{{ fault }}</p>
    <table v-if="pointers.length" class="as-pointer"><tbody><tr v-for="step in pointers" :key="step.id"><th scope="row">{{ step.title }}</th><td>{{ step.text }}</td><td><button type="button" @click="emit('open', step.open!)">去办理</button></td></tr></tbody></table>
    <ol v-if="sources.length && !running" class="as-sources" aria-label="来源"><li v-for="(row, i) in sources" :key="row.step"><button type="button" @click="source(row.step)"><sup>{{ i + 1 }}</sup>{{ row.source }}</button><small>{{ clock(row.at) }} 读取</small></li></ol>
    <div v-if="last && !running && answer.next.length" class="as-next"><h3>可以接着办</h3><ul><li v-for="text in answer.next" :key="text"><button type="button" :disabled="busy" @click="emit('ask', text)">{{ text }}</button></li></ul></div>
    <AssistantSteps v-if="!running" :entry="entry" />
    <p v-if="!running && entry.text && !waiting.length" class="as-copy"><button type="button" @click="copy">{{ copied ? '已复制' : '复制这条回答' }}</button></p>
  </div>
</template>
