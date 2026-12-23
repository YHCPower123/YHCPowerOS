<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId } from 'vue';

// A small ⓘ next to a title. The explanation shows on hover, focus or click,
// so that pages with figures keep only the figures.
withDefaults(defineProps<{ label?: string }>(), { label: '说明' });
const id = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const tip = ref<HTMLElement | null>(null);
const open = ref(false);
const pinned = ref(false);
const position = ref({ left: '0px', top: '0px' });

async function show() {
  if (open.value) return;
  open.value = true;
  await nextTick();
  if (!open.value || !trigger.value || !tip.value) return;
  // The top layer keeps the text above dialogs and outside scrolling areas.
  tip.value.showPopover?.();
  const anchor = trigger.value.getBoundingClientRect(), box = tip.value.getBoundingClientRect(), gap = 6;
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8));
  const below = anchor.bottom + gap;
  const top = below + box.height > window.innerHeight - 8 ? Math.max(8, anchor.top - gap - box.height) : below;
  position.value = { left: `${left}px`, top: `${top}px` };
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
}
function hide() {
  window.removeEventListener('scroll', hide, true);
  window.removeEventListener('resize', hide);
  if (open.value) tip.value?.hidePopover?.();
  open.value = false;
  pinned.value = false;
}
function leave() { if (!pinned.value) hide(); }
function toggle() {
  if (pinned.value) return hide();
  pinned.value = true;
  void show();
}
function escape(event: KeyboardEvent) {
  if (!open.value) return;
  event.preventDefault();
  event.stopPropagation();
  hide();
}
onBeforeUnmount(hide);
</script>

<template>
  <span class="help-tip" @mouseenter="show" @mouseleave="leave" @keydown.esc="escape">
    <button ref="trigger" type="button" class="help-tip__trigger" data-help-tip data-web-allow
      :aria-label="label" :aria-describedby="id" @focus="show" @blur="hide" @click.prevent.stop="toggle">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-10v1" /></svg>
    </button>
    <span :id="id" ref="tip" class="help-tip__text" :class="{ 'is-open': open }" popover="manual" role="tooltip" :style="position"><slot /></span>
  </span>
</template>

<style scoped>
.help-tip { display: inline-flex; vertical-align: middle; }
.help-tip .help-tip__trigger {
  display: inline-grid; place-items: center; width: 1.75rem; min-width: 0; height: 1.75rem; min-height: 0;
  margin: 0; padding: 0; border: 0; border-radius: 50%; background: transparent; box-shadow: none;
  color: var(--yhc-text-muted, #526d80); cursor: help;
}
.help-tip .help-tip__trigger:hover, .help-tip .help-tip__trigger:focus-visible { color: var(--yhc-blue-action, #155b93); }
.help-tip .help-tip__trigger:focus-visible { outline: 2px solid var(--yhc-focus-color, #14649b); outline-offset: 0; }
.help-tip svg { width: 1.1rem; height: 1.1rem; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; }
.help-tip__text {
  position: fixed; inset: auto; z-index: 1200; display: none; box-sizing: border-box; width: max-content; max-width: min(24rem, calc(100vw - 1rem));
  margin: 0; padding: .7rem .9rem; border: 1px solid var(--yhc-line, #dce6ee); border-radius: .6rem;
  background: var(--yhc-surface, #fff); color: var(--yhc-text, #17394f); box-shadow: 0 8px 24px rgb(15 38 62 / .16);
  font-size: var(--desktop-font-caption, .8rem); font-weight: 400; line-height: 1.65; text-align: left; white-space: normal; overflow-wrap: anywhere;
}
.help-tip__text.is-open { display: block; }
.help-tip__text :deep(p) { margin: 0; color: inherit; font: inherit; line-height: inherit; }
.help-tip__text :deep(p + p) { margin-top: .45rem; }
</style>
