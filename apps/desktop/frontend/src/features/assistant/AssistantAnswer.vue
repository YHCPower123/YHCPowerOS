<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { answerText, readAnswer } from '../../application/assistant/answer';
import type { AnswerEntry } from '../../application/assistant/desk';
import type { Target } from '../../application/assistant/registry';
import AssistantCard from './AssistantCard.vue';
import AssistantConfirm from './AssistantConfirm.vue';
import AssistantPieces from './AssistantPieces.vue';
import AssistantSteps from './AssistantSteps.vue';

const props = defineProps<{ entry: AnswerEntry; last: boolean; busy: boolean; confirm: (id: string) => Promise<void>; undo: (id: string) => Promise<void> }>();
const emit = defineEmits<{ open: [target: Target]; cancel: [id: string]; ask: [text: string]; retry: []; memory: [] }>();
const root = ref<HTMLElement>(), marked = ref(''), copied = ref(false), fault = ref('');
const running = computed(() => props.entry.state === 'RUNNING');
const answer = computed(() => readAnswer(props.entry.text, props.entry.figures, new Set(props.entry.known), running.value));
// Only what was actually named by the answer, and only what the program had really handed over.
const habits = computed(() => answer.value.habits.flatMap(id => props.entry.habits[id] ?? []));
const waiting = computed(() => props.entry.steps.filter(step => step.review));
const cards = computed(() => props.entry.steps.flatMap(step => step.cards.map(card => ({ step, card }))));
async function source(step: string) {
  marked.value = ''; await nextTick(); marked.value = step;
  root.value?.querySelector(`[data-step="${step}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function copy() {
  const text = answerText(props.entry.text, props.entry.figures).split('\n').filter(row => !/^\**用到的习惯/u.test(row.trim())).join('\n').replaceAll('**', '').replace(/^#+\s*/gmu, '');
  try { await navigator.clipboard.writeText(text); copied.value = true; setTimeout(() => { copied.value = false; }, 1500); } catch { fault.value = '没有复制成功，请选中文字复制。'; }
}
async function takeBack(id: string) { fault.value = ''; try { await props.undo(id); } catch (reason) { fault.value = reason instanceof Error ? reason.message : '没有撤回成功。'; } }
</script>
<template>
  <div ref="root" class="as-answer" :class="entry.state.toLowerCase()" :aria-busy="running">
    <AssistantSteps :entry="entry" />
    <p v-if="habits.length" class="as-habit"><span aria-hidden="true">♡</span>按您的习惯：{{ habits.map(row => row.text).join('；') }}<button type="button" @click="emit('memory')">查看记忆</button></p>
    <div v-if="answer.lead.length || answer.parts.length || answer.figures.length" class="as-body">
      <p v-if="answer.lead.length" class="as-lead"><AssistantPieces :pieces="answer.lead" @source="source" /></p>
      <div v-if="answer.figures.length" class="as-keys"><button v-for="item in answer.figures" :key="item.figure" type="button" :title="`来自${item.source}。点一下看来源`" @click="source(item.step)"><small>{{ item.label }}</small><b>{{ item.text }}</b></button></div>
      <section v-for="(part, i) in answer.parts" :key="i"><h3 v-if="part.title">{{ part.title }}</h3>
        <template v-for="(block, n) in part.blocks" :key="n">
          <p v-if="block.kind === 'TEXT'"><template v-for="(line, k) in block.lines" :key="k"><br v-if="k"><AssistantPieces :pieces="line" @source="source" /></template></p>
          <component :is="block.ordered ? 'ol' : 'ul'" v-else-if="block.kind === 'LIST'"><li v-for="(item, k) in block.items" :key="k"><AssistantPieces :pieces="item" @source="source" /></li></component>
          <div v-else class="as-table"><table><thead><tr><th v-for="(cell, k) in block.head" :key="k"><AssistantPieces :pieces="cell" @source="source" /></th></tr></thead>
            <tbody><tr v-for="(row, k) in block.rows" :key="k"><td v-for="(cell, m) in row" :key="m"><AssistantPieces :pieces="cell" @source="source" /></td></tr></tbody></table></div>
        </template></section>
      <p v-if="answer.doubts && !running" class="as-doubts">标黄的数字没有找到来源，用之前请核实。</p>
    </div>
    <p v-if="entry.state === 'STOPPED'" class="as-note">已停止。{{ entry.text ? '上面是停止前写好的内容。' : '' }}没有确认的事情不会执行。</p>
    <div v-if="entry.state === 'FAILED'" class="as-failed" role="alert"><p>{{ entry.fault }}</p><button v-if="entry.retry && last" type="button" :disabled="busy" @click="emit('retry')">再试一次</button><span v-else>请重新发送。</span></div>
    <AssistantConfirm v-for="step in waiting" :key="step.id" :step="step" :confirm="confirm" @cancel="emit('cancel', $event)" />
    <div v-if="cards.length" class="as-cards"><div v-for="({ step, card }, i) in cards" :key="i" :data-step="step.id" :class="{ marked: marked === step.id, wide: card.type === 'LIST' || (card.rows?.length ?? 0) > 8 }" @animationend="marked = ''">
      <AssistantCard :card="card" @open="emit('open', $event)" />
      <button v-if="step.undoable && step.state === 'DONE'" type="button" class="as-undo" @click="takeBack(step.id)">撤回</button></div></div>
    <p v-if="fault" class="as-note warn" role="alert">{{ fault }}</p>
    <div v-if="entry.steps.some(step => step.state === 'REFUSED' && step.open)" class="as-next"><button v-for="step in entry.steps.filter(row => row.open)" :key="step.id" type="button" @click="emit('open', step.open!)">去页面操作：{{ step.title }}</button></div>
    <div v-if="last && !running && answer.next.length" class="as-next" aria-label="接下来可以"><span>接下来</span><button v-for="text in answer.next" :key="text" type="button" :disabled="busy" @click="emit('ask', text)">{{ text }}</button></div>
    <footer v-if="!running && entry.text && !waiting.length"><button type="button" @click="copy">{{ copied ? '已复制' : '复制' }}</button></footer>
  </div>
</template>
