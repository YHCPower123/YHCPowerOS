<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Step } from '../../application/assistant/executor';
const props = defineProps<{ step: Step; confirm: (id: string) => Promise<void> }>();
const emit = defineEmits<{ cancel: [id: string] }>();
const busy = ref(false);
async function yes() { if (busy.value) return; busy.value = true; try { await props.confirm(props.step.id); } finally { busy.value = false; } }
const states = { WAITING: '等您确认', DONE: '已执行', RUNNING: '正在执行', FAILED: '没有成功', CANCELLED: '没有执行', REFUSED: '没有执行', UNDONE: '已撤回' } as const;
/** Something that exists is changed: then it also says what it is now. */
const changing = computed(() => props.step.review!.changes.some(row => row.from));
</script>
<template>
  <section class="as-confirm" :class="step.state.toLowerCase()" :aria-label="`请确认：${step.review!.title}`" :data-confirm="step.state">
    <header><h4>{{ step.review!.title }}</h4><em>{{ states[step.state] }}</em></header>
    <table><thead v-if="changing"><tr><th>项目</th><th>现在</th><th>改为</th></tr></thead><tbody>
      <tr v-for="row in step.review!.changes" :key="row.label"><th scope="row">{{ row.label }}</th><td v-if="changing" class="from">{{ row.from ?? '—' }}</td><td :class="{ to: row.from }">{{ row.to }}</td></tr>
      <tr v-if="step.review!.receiver"><th scope="row">谁会收到</th><td :colspan="changing ? 2 : 1">{{ step.review!.receiver }}</td></tr>
      <tr v-if="step.review!.cost"><th scope="row">费用</th><td :colspan="changing ? 2 : 1">{{ step.review!.cost }}</td></tr></tbody></table>
    <p v-if="step.review!.note" class="as-note">{{ step.review!.note }}</p>
    <p v-if="step.state === 'FAILED' || step.state === 'CANCELLED' || step.state === 'REFUSED' || step.state === 'WAITING' && step.text !== '等您确认'" class="as-note warn" role="status">{{ step.text }}</p>
    <footer v-if="step.state === 'WAITING' || step.state === 'RUNNING'"><button type="button" class="primary" :disabled="busy || step.state === 'RUNNING'" @click="yes">{{ busy || step.state === 'RUNNING' ? '正在执行…' : step.review!.button }}</button><button type="button" :disabled="busy || step.state === 'RUNNING'" @click="emit('cancel', step.id)">取消</button></footer>
  </section>
</template>
