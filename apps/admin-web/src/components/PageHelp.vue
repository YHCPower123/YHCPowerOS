<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ title: string; help: readonly string[] }>();
const open = ref(false);
watch(() => props.title, () => { open.value = false; });
</script>

<template>
  <div class="page-help" @keydown.esc="open = false">
    <button type="button" data-page-help :aria-expanded="open" @click="open = !open">使用说明</button>
    <aside v-if="open" :aria-label="`${title}使用说明`">
      <p v-for="line in help" :key="line">{{ line }}</p>
      <button type="button" @click="open = false">知道了</button>
    </aside>
  </div>
</template>

<style scoped>
.page-help { position: relative; }
aside { position: absolute; top: calc(100% + .5rem); right: 0; z-index: 30; width: min(26rem, 80vw); padding: var(--yhc-card-padding); line-height: 1.75; background: var(--yhc-surface); border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); box-shadow: 0 12px 32px rgb(16 42 67 / 18%); }
aside p { margin: 0 0 .7rem; }
</style>
