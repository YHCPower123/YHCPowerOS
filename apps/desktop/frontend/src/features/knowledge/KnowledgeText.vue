<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ text: string }>();
const emit = defineEmits<{ article: [id: string] }>();
const parts = computed(() => {
  const matches = props.text.matchAll(/\[([^\]\n]+)\]\((knowledge:[a-z0-9-]{1,64}|https:\/\/[^\s)]+)\)/gi);
  const result: Array<{ text: string; id?: string }> = [];
  let start = 0;
  for (const match of matches) {
    result.push({ text: props.text.slice(start, match.index) });
    const [, text, url] = match;
    result.push({ text: text!, ...(url?.startsWith("knowledge:") ? { id: url.slice(10) } : {}) });
    start = match.index + match[0].length;
  }
  result.push({ text: props.text.slice(start) });
  return result;
});
</script>

<template>
  <template v-for="(part, index) in parts" :key="index"><button v-if="part.id" type="button" class="article-link" @click="emit('article', part.id)">{{ part.text }}</button><template v-else>{{ part.text }}</template></template>
</template>

<style scoped>
.article-link { border: 0; padding: 0; background: transparent; color: #17537d; text-decoration: underline; cursor: pointer; font: inherit; text-align: start; }
</style>
