<script setup lang="ts">
import type { CatalogIssue } from "../api/catalog";
defineProps<{ issues: readonly CatalogIssue[] }>();
</script>

<template>
  <section v-if="issues.length" class="issues" aria-label="校验问题" aria-live="polite">
    <article v-for="(issue, index) in issues" :key="`${issue.code}:${issue.fieldPath}:${index}`" class="issue" :class="`issue--${issue.severity.toLowerCase()}`">
      <strong>{{ issue.severity }}</strong>
      <div><p>{{ issue.code }}</p><span>{{ issue.message }}</span><code>{{ issue.fieldPath }}</code></div>
    </article>
  </section>
</template>

<style scoped>
.issues { display: grid; gap: .65rem; }
.issue { display: grid; grid-template-columns: 5.5rem 1fr; gap: .8rem; padding: var(--yhc-card-padding); border: 1px solid var(--yhc-line); border-left: .3rem solid; border-radius: var(--yhc-radius-card); background: var(--yhc-surface); }
.issue--block { color: var(--yhc-danger); background: var(--yhc-danger-bg); border-left-color: var(--yhc-danger); }.issue--warning { color: var(--yhc-warning); background: var(--yhc-warning-bg); border-left-color: var(--yhc-warning); }.issue--info { color: var(--yhc-info); background: var(--yhc-info-bg); border-left-color: var(--yhc-info); }
.issue strong { font: var(--yhc-text-hint) var(--yhc-font-mono); }.issue p { margin: 0 0 .2rem; font-weight: 700; }.issue span { display: block; color: #526d80; }.issue code { display: block; margin-top: .35rem; color: var(--yhc-text-muted); font-size: var(--yhc-text-hint); }
</style>
