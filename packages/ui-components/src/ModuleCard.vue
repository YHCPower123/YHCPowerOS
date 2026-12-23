<script setup lang="ts">
import { moduleIcons, type ModuleIcon } from "./moduleIcons";

defineProps<{
  title: string;
  icon: ModuleIcon;
  version?: string;
  versionLabel?: string;
  description: string;
  releaseNotes?: string;
  status?: string;
  unavailable?: boolean;
  interactive?: boolean;
}>();
</script>

<template>
  <component :is="interactive ? 'button' : 'article'" :type="interactive ? 'button' : undefined"
    class="yhc-module-card" :class="{ 'yhc-module-card--interactive': interactive }">
    <span class="yhc-module-card__head">
      <span class="yhc-module-card__icon" data-module-icon aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"
          stroke-linecap="round" stroke-linejoin="round" focusable="false">
          <path :d="moduleIcons[icon]" />
        </svg>
      </span>
      <span v-if="version" class="yhc-module-card__version" data-module-version>{{ versionLabel ?? "当前版本" }} {{ version }}</span>
    </span>
    <span class="yhc-module-card__title" :role="interactive ? undefined : 'heading'"
      :aria-level="interactive ? undefined : 3">{{ title }}</span>
    <span v-if="status" class="yhc-module-card__status" :class="{ 'is-unavailable': unavailable }">{{ status }}</span>
    <span class="yhc-module-card__section">
      <span class="yhc-module-card__label">功能简介</span>
      <span>{{ description }}</span>
    </span>
    <span v-if="releaseNotes !== undefined" class="yhc-module-card__section yhc-module-card__release">
      <span class="yhc-module-card__label">当前版本更新</span>
      <span>{{ releaseNotes }}</span>
    </span>
    <slot />
  </component>
</template>

<style>
.yhc-module-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17.5rem), 1fr));
  gap: 1rem;
  align-items: stretch;
}
.yhc-module-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: .75rem;
  padding: 1.125rem;
  text-align: start;
  color: var(--yhc-text, #17394f);
  background: var(--yhc-surface, #fff);
  border: 1px solid var(--yhc-line, #dce6ee);
  border-radius: var(--yhc-radius-card, 1rem);
  box-shadow: var(--yhc-shadow-card, none);
  overflow-wrap: anywhere;
}
.yhc-module-card--interactive { font: inherit; cursor: pointer; }
.yhc-module-card--interactive:hover { border-color: var(--yhc-blue-600, #287db1); }
.yhc-module-card--interactive:focus-visible {
  outline: 3px solid var(--yhc-focus-color, #14649b);
  outline-offset: 2px;
}
.yhc-module-card__head { display: flex; justify-content: space-between; align-items: start; gap: .75rem; }
.yhc-module-card__icon {
  display: grid;
  flex: 0 0 2.5rem;
  place-items: center;
  block-size: 2.5rem;
  border-radius: var(--yhc-radius-control, .625rem);
  color: var(--yhc-blue-700, #155b93);
  background: var(--yhc-selected-soft, #e8f2fa);
}
.yhc-module-card__icon svg { width: 1.375rem; height: 1.375rem; }
.yhc-module-card__version {
  color: var(--yhc-blue-action, #155b93);
  background: var(--yhc-paper, #f3f7fa);
  border-radius: .4rem;
  padding: .26rem .5rem;
  font-size: .78rem;
  font-weight: 650;
}
.yhc-module-card__title { font-size: var(--desktop-font-section, 1.05rem); font-weight: 700; line-height: 1.4; }
.yhc-module-card__status { color: var(--yhc-success, #24623d); font-size: .8rem; }
.yhc-module-card__status.is-unavailable { color: var(--yhc-danger, #a52b36); }
.yhc-module-card__section {
  display: grid;
  gap: .25rem;
  color: var(--yhc-text-muted, #526d80);
  font-size: var(--desktop-font-body, .88rem);
  line-height: 1.55;
}
.yhc-module-card__label { color: var(--yhc-text, #17394f); font-weight: 650; font-size: .8em; }
.yhc-module-card__release { padding-top: .75rem; border-top: 1px solid var(--yhc-line, #dce6ee); }
</style>
