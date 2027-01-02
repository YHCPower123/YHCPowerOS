<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AnswerEntry } from '../../application/assistant/desk';
const props = defineProps<{ entry: AnswerEntry }>();
const open = ref(false), now = ref(Date.now());
const running = computed(() => props.entry.state === 'RUNNING');
const shown = computed(() => props.entry.steps.filter(step => step.state !== 'WAITING'));
const seconds = computed(() => Math.max(0, Math.round(((running.value ? now.value : Date.parse(props.entry.ended ?? props.entry.at)) - Date.parse(props.entry.at)) / 1000)));
/** What goes on right now, in one line. */
const doing = computed(() => { const step = [...props.entry.steps].reverse().find(row => row.state === 'RUNNING');
  return step?.text || (props.entry.text ? '正在写回答' : shown.value.length ? '正在整理结果' : '正在理解您的问题'); });
const summary = computed(() => { const bad = shown.value.filter(step => step.state === 'FAILED' || step.state === 'REFUSED' && !step.open).length;
  return `${props.entry.state === 'STOPPED' ? '已停止，' : ''}查看和处理了 ${shown.value.length} 步${bad ? `，其中 ${bad} 步没有完成` : ''}`; });
const marks = { RUNNING: '', DONE: '✓', FAILED: '!', REFUSED: '!', CANCELLED: '–', WAITING: '', UNDONE: '↺' } as const;
let clock: ReturnType<typeof setInterval> | undefined;
watch(running, on => { clearInterval(clock); if (on) clock = setInterval(() => { now.value = Date.now(); }, 1000); }, { immediate: true });
onBeforeUnmount(() => clearInterval(clock));
</script>
<template>
  <div v-if="running || shown.length" class="as-steps" :class="{ running }">
    <p v-if="running" class="as-doing" role="status"><span class="as-spin" aria-hidden="true" />{{ doing }}<small v-if="seconds > 2">{{ seconds }} 秒</small></p>
    <button v-else type="button" class="as-fold" :aria-expanded="open" @click="open = !open"><span aria-hidden="true">{{ open ? '▾' : '▸' }}</span>{{ summary }}<small v-if="seconds">用时 {{ seconds }} 秒</small></button>
    <ol v-if="shown.length && (running || open)"><li v-for="step in shown" :key="step.id" :class="step.state.toLowerCase()"><i aria-hidden="true">{{ marks[step.state] }}</i><span>{{ step.title }}</span><small v-if="step.state !== 'DONE' && step.state !== 'RUNNING'">{{ step.text }}</small><small v-else-if="step.cost">{{ step.cost }}</small></li></ol>
  </div>
</template>
