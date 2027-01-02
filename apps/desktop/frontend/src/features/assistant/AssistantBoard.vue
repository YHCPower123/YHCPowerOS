<script setup lang="ts">
import { computed } from 'vue';
import { daysText, dueKinds, dueTitle } from '../../application/buildRecords';
import type { AnswerEntry } from '../../application/assistant/desk';
import type { Target } from '../../application/assistant/registry';
import { sizeText, stageTitles, type Due, type ProjectRecord } from '../../application/projectRecords';
import AssistantCard from './AssistantCard.vue';
/** Beside the conversation: how the project stands, and what the last question brought up. */
const props = defineProps<{ project: string | null; projects: readonly ProjectRecord[]; dues: readonly Due[]; calculation?: string | undefined; entry?: AnswerEntry | undefined; marks: Readonly<Record<string, number>> }>();
const emit = defineEmits<{ open: [target: Target] }>();
const row = computed(() => props.projects.find(item => item.id === props.project));
const rows = computed(() => props.projects.filter(item => !item.retiredOn));
const own = computed(() => props.dues.filter(due => !props.project || due.project === props.project).slice().sort((a, b) => a.days - b.days));
const title = (due: Due) => dueTitle(due.kind === 'BILL' ? '电费' : dueKinds[due.kind], due.title);
const stage = (item: ProjectRecord) => stageTitles.find(known => known.key === item.stages.at(-1)?.stage)?.title ?? '还没有';
/** The result above is this very project: it is not set out twice. */
const told = computed(() => cards.value.some(({ card }) => card.type === 'PROJECT' && !!card.stages && card.title === row.value?.name));
const opened = (key: string) => row.value?.stages.find(item => item.stage === key);
const cards = computed(() => props.entry?.steps.flatMap(step => step.cards.map(card => ({ card, step: step.id }))) ?? []);
</script>
<template>
  <aside class="as-board" aria-label="项目看板">
    <section v-if="cards.length" class="as-found"><h3>这次的结果</h3><div v-for="({ card, step }, i) in cards" :key="i" :data-step="step"><AssistantCard :card="card" :mark="marks[step]" @open="emit('open', $event)" /></div></section>
    <section v-if="row && !told" class="as-state"><header><h3>项目现状</h3><small>{{ row.code }}</small></header>
      <ol class="as-stages"><li v-for="item in stageTitles" :key="item.key" :class="{ on: opened(item.key) }"><b>{{ item.title }}</b><small>{{ opened(item.key)?.openedAt.slice(0, 10) ?? '未开通' }}</small></li></ol>
      <dl class="as-rows"><div><dt>容量</dt><dd>{{ sizeText(row) || '未填写' }}</dd></div><div><dt>地址</dt><dd>{{ row.place || '未填写' }}</dd></div><div><dt>没做完的工单</dt><dd>{{ row.openOrders ?? 0 }} 张</dd></div><div><dt>测算</dt><dd>{{ calculation ?? '还没有关联' }}</dd></div></dl></section>
    <section v-else-if="!row && rows.length" class="as-state"><header><h3>全部项目</h3><small>{{ rows.length }} 个</small></header>
      <table class="as-grid"><thead><tr><th>项目</th><th>阶段</th><th>容量</th></tr></thead><tbody><tr v-for="item in rows.slice(0, 8)" :key="item.id"><th scope="row"><button type="button" @click="emit('open', { to: 'CONVERSATION', project: item.id })">{{ item.name }}</button></th><td>{{ stage(item) }}</td><td>{{ sizeText(item) || '未填写' }}</td></tr></tbody></table></section>
    <section v-if="own.length" class="as-state"><header><h3>要办的事</h3><small>{{ own.length }} 项</small></header>
      <table class="as-grid"><thead><tr><th>事项</th><th v-if="!project">项目</th><th class="num">到期日</th><th class="num">时间</th></tr></thead><tbody><tr v-for="due in own.slice(0, 6)" :key="due.id"><th scope="row">{{ title(due) }}</th><td v-if="!project">{{ projects.find(item => item.id === due.project)?.name }}</td><td class="num">{{ due.dueOn }}</td><td class="num" :class="{ late: due.days < 0 }">{{ daysText(due.days) }}</td></tr></tbody></table></section>
  </aside>
</template>
