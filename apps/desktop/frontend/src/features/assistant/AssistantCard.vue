<script setup lang="ts">
import type { Card, Target } from '../../application/assistant/registry';
const props = defineProps<{ card: Card; compact?: boolean }>();
const emit = defineEmits<{ open: [target: Target] }>();
const kinds: Record<Card['type'], readonly [name: string, icon: string]> = {
  PROJECT: ['项目', 'M4 20V9l8-5 8 5v11M9 20v-6h6v6'], LIST: ['清单', 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01'], CALCULATION: ['测算', 'M4 20h16M7 16v-4M12 16V7M17 16v-7'],
  PROPOSAL: ['方案', 'M7 3h7l4 4v14H7zM10 12h5M10 16h5'], DEVICE: ['设备', 'M5 5h14v10H5zM9 19h6M12 15v4'], ALARM: ['告警', 'M12 4l9 16H3zM12 10v4M12 17h.01'], BILL: ['电费', 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'],
  KNOWLEDGE: ['知识库', 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h6'], MEMORY: ['记忆', 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z'], DRAFT: ['草稿', 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3'], NOTICE: ['提示', 'M12 8v5M12 16h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18'],
};
</script>
<template>
  <article class="as-card" :class="[`as-${card.type.toLowerCase()}`, { compact }]" :data-card="card.type">
    <header>
      <span class="as-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path :d="kinds[card.type][1]" /></svg></span>
      <div><small>{{ kinds[card.type][0] }}</small><h4>{{ card.title }}</h4></div>
      <em v-if="card.status" :class="card.tone?.toLowerCase()">{{ card.status }}</em>
    </header>
    <dl v-if="card.figures?.length" class="as-tiles"><div v-for="[label, text] in card.figures" :key="label"><dt>{{ label }}</dt><dd>{{ text }}</dd></div></dl>
    <dl v-if="card.rows?.length" class="as-rows"><div v-for="([label, text], i) in card.rows" :key="i"><dt>{{ label }}</dt><dd>{{ text }}</dd></div></dl>
    <ul v-if="card.items?.length" class="as-items"><li v-for="(item, i) in card.items" :key="i">
      <button v-if="item.open" type="button" @click="emit('open', item.open)"><b>{{ item.title }}</b><span>{{ item.text }}</span><i aria-hidden="true">›</i></button>
      <p v-else><b>{{ item.title }}</b><span>{{ item.text }}</span></p></li></ul>
    <p v-if="card.note" class="as-note" :class="card.tone?.toLowerCase()">{{ card.note }}</p>
    <footer v-if="card.open || card.source"><small>{{ card.source ? `来自 ${card.source}` : '' }}</small><button v-if="card.open" type="button" @click="emit('open', props.card.open!)">{{ card.openLabel ?? '打开' }}<i aria-hidden="true">›</i></button></footer>
  </article>
</template>
