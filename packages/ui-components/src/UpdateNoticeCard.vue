<script setup lang="ts">
import { computed } from 'vue';

/** What users see when a newer desktop version is available; the admin preview shows the same card. */
const props = defineProps<{ productName: string; version: string; notes: string; currentVersion?: string;
  /** The whole installer, for a download by hand. */ sizeBytes?: number;
  /** What an update inside the program fetches. */ downloadBytes?: number }>();
const megabytes = (bytes: number) => {
  const value = bytes / 1024 / 1024;
  return value < 10 ? Math.max(.1, value).toFixed(1) : String(Math.round(value));
};
const lines = computed(() => props.notes.split(/\r?\n/).map(line => line.replace(/^\s*(?:[-*•·]|\d+[.、])\s*/, '').trim()).filter(Boolean));
const facts = computed(() => [
  props.currentVersion && `当前版本 ${props.currentVersion}`,
  props.downloadBytes ? `本次只需下载约 ${megabytes(props.downloadBytes)} MB`
    : props.sizeBytes && `安装包约 ${megabytes(props.sizeBytes)} MB`,
].filter(Boolean).join('，'));
</script>

<template>
  <article class="update-notice">
    <header>
      <h3>{{ productName }} {{ version }} 可以更新了</h3>
      <p v-if="facts">{{ facts }}</p>
    </header>
    <section v-if="lines.length">
      <h4>本次更新</h4>
      <ul><li v-for="(line, index) in lines" :key="index">{{ line }}</li></ul>
    </section>
    <slot />
  </article>
</template>

<style scoped>
.update-notice { color:#213b4d; line-height:1.7; overflow-wrap:anywhere; }
header { padding:1.1rem 1.4rem; border-top:4px solid #197392; background:#eaf5f9; color:#123b54; }
.update-notice h3 { margin:0; font-size:1.35rem; font-weight:700; line-height:1.35; }
header p { margin:.35rem 0 0; }
section { padding:1rem 1.4rem 0; }
.update-notice h4 { margin:0 0 .4rem; font-size:1rem; font-weight:700; color:#123b54; }
ul { margin:0; padding-left:1.3rem; max-height:min(38vh,18rem); overflow:auto; }
li + li { margin-top:.3rem; }
</style>
