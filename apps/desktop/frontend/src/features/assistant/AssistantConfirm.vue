<script setup lang="ts">
import { ref } from 'vue';
import type { Step } from '../../application/assistant/executor';
const props = defineProps<{ step: Step; confirm: (id: string) => Promise<void> }>();
const emit = defineEmits<{ cancel: [id: string] }>();
const busy = ref(false);
async function yes() { if (busy.value) return; busy.value = true; try { await props.confirm(props.step.id); } finally { busy.value = false; } }
</script>
<template>
  <section class="as-confirm" :class="step.state.toLowerCase()" :aria-label="`请确认：${step.review!.title}`" :data-confirm="step.state">
    <header><small>{{ step.state === 'WAITING' ? '需要您确认' : step.state === 'DONE' ? '已确认，已完成' : step.state === 'RUNNING' ? '正在执行' : '没有执行' }}</small><h4>{{ step.review!.title }}</h4></header>
    <dl><div v-for="row in step.review!.changes" :key="row.label"><dt>{{ row.label }}</dt><dd><template v-if="row.from"><del>{{ row.from }}</del><span aria-label="改为"> → </span></template>{{ row.to }}</dd></div>
      <div v-if="step.review!.receiver"><dt>谁会收到</dt><dd>{{ step.review!.receiver }}</dd></div><div v-if="step.review!.cost"><dt>费用</dt><dd>{{ step.review!.cost }}</dd></div></dl>
    <p v-if="step.review!.note" class="as-note">{{ step.review!.note }}</p>
    <p v-if="step.state === 'FAILED' || step.state === 'CANCELLED' || step.state === 'REFUSED' || step.state === 'WAITING' && step.text !== '等您确认'" class="as-note warn" role="status">{{ step.text }}</p>
    <footer v-if="step.state === 'WAITING' || step.state === 'RUNNING'"><button type="button" class="primary" :disabled="busy || step.state === 'RUNNING'" @click="yes">{{ busy || step.state === 'RUNNING' ? '正在执行…' : step.review!.button }}</button><button type="button" :disabled="busy || step.state === 'RUNNING'" @click="emit('cancel', step.id)">取消</button></footer>
  </section>
</template>
