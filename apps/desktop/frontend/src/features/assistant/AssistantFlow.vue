<script setup lang="ts">
import { computed } from 'vue';
import type { Flow, FlowRun } from '../../application/assistant/flows';
/** Where the work stands: one line above the conversation, the same in both looks. */
const props = defineProps<{ flow: Flow; run: FlowRun; busy: boolean; /** A card waits for the click. */ waiting: boolean }>();
const emit = defineEmits<{ stop: []; go: [] }>();
/** Goes on in another conversation: what comes next was not done here. */
const moved = computed(() => props.run.state === 'ENDED' && props.run.at < props.flow.steps.length);
const ended = computed(() => props.run.state === 'ENDED'), step = computed(() => props.flow.steps[props.run.at]);
const steps = computed(() => props.flow.steps.map((row, i) => ({ title: row.title, state: props.run.skipped?.includes(i) ? 'skipped' : i < props.run.at || ended.value && (!moved.value || i === props.run.at) ? 'done' : i === props.run.at ? 'now' : 'later' })));
const words = { done: '已完成', skipped: '没有用到', now: '正在办', later: '还没到' } as const;
const note = computed(() => props.run.note ?? (ended.value ? '已经办完' : props.busy ? '正在办' : props.waiting ? '等您确认' : props.run.missing?.length ? `还缺 ${props.run.missing.length} 项资料` : ''));
</script>
<template>
  <section class="as-flow" :aria-label="`办事流程：${flow.name}`">
    <strong>{{ flow.name }}</strong>
    <ol><li v-for="(row, i) in steps" :key="i" :class="row.state" :aria-current="row.state === 'now' ? 'step' : undefined"><b aria-hidden="true">{{ i + 1 }}</b>{{ row.title }}<span class="as-hidden">，{{ words[row.state as keyof typeof words] }}</span></li></ol>
    <p class="as-flow-short">{{ moved ? run.note : ended ? '全部完成' : `第 ${run.at + 1} 步，共 ${steps.length} 步：${step?.title}` }}</p>
    <p role="status">{{ note }}</p>
    <button v-if="run.state === 'ON' && (busy || waiting || run.missing)" type="button" @click="emit('stop')">停下</button>
    <button v-else-if="!ended" type="button" :disabled="busy" @click="emit('go')">继续</button>
  </section>
</template>
