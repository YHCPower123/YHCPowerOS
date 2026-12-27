<script setup lang="ts" generic="Card extends { key: string; title: string; icon: ModuleIcon; text: string; section?: string }">
import { computed } from 'vue';
import ModuleCard from '../../../../packages/ui-components/src/ModuleCard.vue';
import type { ModuleIcon } from '../../../../packages/ui-components/src/moduleIcons';

/** The admin's cards, grouped under their section titles. The slot adds lines at the foot of a card. */
const props = defineProps<{ cards: readonly Card[]; kind: 'page' | 'part' }>();
defineEmits<{ open: [key: string] }>();
defineSlots<{ default?: (slot: { card: Card }) => unknown }>();
const sections = computed(() => {
  const named = new Map<string, Card[]>();
  for (const card of props.cards) named.set(card.section ?? '', [...named.get(card.section ?? '') ?? [], card]);
  return [...named].map(([title, cards]) => ({ title, cards }));
});
</script>

<template>
  <div class="group">
    <section v-for="section in sections" :key="section.title">
      <h2 v-if="section.title">{{ section.title }}</h2>
      <div class="cards">
        <ModuleCard v-for="card in section.cards" :key="card.key" :title="card.title" :icon="card.icon" :description="card.text" interactive
          v-bind="{ [`data-${kind}`]: card.key }" @click="$emit('open', card.key)"><slot :card="card" /></ModuleCard>
      </div>
    </section>
  </div>
</template>

<style scoped>
.group { display: grid; gap: 1.5rem; }
h2 { margin: 0 0 .7rem; color: var(--yhc-text-muted); font-size: var(--yhc-text-body); font-weight: 600; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16.5rem), 1fr)); gap: 1rem; }
.cards :deep(.yhc-module-card) { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: .6rem .75rem; align-items: center; min-height: 8.5rem; }
.cards :deep(.yhc-module-card__section), .cards :slotted(*) { grid-column: 1 / -1; }
.cards :deep(.yhc-module-card__section) { align-self: start; }
.cards :deep(.yhc-module-card__label) { display: none; }
</style>
