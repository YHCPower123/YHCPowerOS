<script setup lang="ts">
defineProps<{ text: string; action?: string }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <aside class="web-preview-notice" data-web-preview-notice role="note">
    <span>{{ text }}</span>
    <button v-if="action !== ''" type="button" data-web-allow @click="emit('open')">{{ action ?? '下载桌面端或定制专属版本' }}</button>
  </aside>
</template>

<style scoped>
.web-preview-notice { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem 1rem; margin: 0; padding: .5rem 1rem; background: #eef6fd; border-bottom: 1px solid #c9dff2; color: #20394e; }
button { min-height: 36px; padding: 0 .85rem; border: 1px solid var(--yhc-blue-action, #155b93); border-radius: .5rem; background: #fff; color: var(--yhc-blue-action, #155b93); font: inherit; cursor: pointer; }
button:focus-visible { outline: 3px solid #2581af; outline-offset: 2px; }
</style>
