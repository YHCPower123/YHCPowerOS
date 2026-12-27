<script setup lang="ts">
import type { PagePart } from '../lib/pageParts';
import CardSections from './CardSections.vue';

defineProps<{ parts: readonly PagePart[] }>();
defineEmits<{ open: [part: string] }>();
</script>

<template>
  <CardSections :cards="parts" kind="part" data-page-cards @open="$emit('open', $event)">
    <template #default="{ card }"><span v-if="card.state" class="state" :class="{ todo: card.todo }">{{ card.state }}</span></template>
  </CardSections>
</template>

<style scoped>
.state { justify-self: start; align-self: end; padding: .15rem .6rem; color: var(--yhc-text-muted); font-size: var(--yhc-text-hint); background: var(--yhc-paper); border-radius: 1rem; }
.state.todo { color: var(--yhc-warning); background: var(--yhc-warning-bg); }
</style>
