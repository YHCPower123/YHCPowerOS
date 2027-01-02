<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AnswerEntry } from '../../application/assistant/desk';
import type { Step } from '../../application/assistant/executor';
import { clock } from './figures';
/** The work log: when, what, and what came of it. */
const props = defineProps<{ entry: AnswerEntry }>();
const open = ref(false), now = ref(Date.now());
const running = computed(() => props.entry.state === 'RUNNING');
const shown = computed(() => props.entry.steps.filter(step => step.state !== 'WAITING'));
const took = (from: string, to?: string) => Math.max(0, ((to ? Date.parse(to) : now.value) - Date.parse(from)) / 1000);
const lasting = (seconds: number) => `${seconds < 9.95 ? seconds.toFixed(1) : Math.round(seconds)} 秒`;
const seconds = computed(() => took(props.entry.at, running.value ? undefined : props.entry.ended ?? props.entry.at));
/** What goes on besides the steps. */
const writing = computed(() => props.entry.steps.some(step => step.state === 'RUNNING') ? '' : props.entry.text ? '写回答' : shown.value.length ? '整理结果' : '理解要求');
const since = computed(() => shown.value.at(-1)?.ended ?? props.entry.at);
const words = { RUNNING: '进行中', DONE: '完成', FAILED: '没有成功', REFUSED: '没有执行', CANCELLED: '已取消', WAITING: '', UNDONE: '已撤回' } as const;
const result = (step: Step) => step.state === 'RUNNING' ? step.text : step.state === 'DONE' ? step.cost ?? '' : step.text;
const bad = computed(() => shown.value.filter(step => step.state === 'FAILED' || step.state === 'REFUSED' && !step.open).length);
let timer: ReturnType<typeof setInterval> | undefined;
watch(running, on => { clearInterval(timer); if (on) timer = setInterval(() => { now.value = Date.now(); }, 200); }, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
</script>
<template>
  <div v-if="running || shown.length" class="as-steps" :class="{ running }">
    <button v-if="!running" type="button" class="as-fold" :aria-expanded="open" @click="open = !open">工作记录 {{ shown.length }} 步，用时 {{ lasting(seconds) }}<template v-if="bad">，{{ bad }} 步没有完成</template><i>{{ open ? '收起' : '展开' }}</i></button>
    <table v-if="running || open"><tbody>
      <tr v-for="step in shown" :key="step.id" :class="step.state.toLowerCase()"><td>{{ clock(step.at, true) }}</td><th scope="row">{{ step.title }}</th><td>{{ result(step) }}</td><td>{{ words[step.state] }}</td><td>{{ lasting(took(step.at, step.ended)) }}</td></tr>
      <tr v-if="running && writing" class="running" role="status"><td>{{ clock(since, true) }}</td><th scope="row">{{ writing }}</th><td /><td>进行中</td><td>{{ lasting(took(since)) }}</td></tr>
    </tbody></table>
  </div>
</template>
