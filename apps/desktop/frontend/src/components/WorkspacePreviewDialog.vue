<script setup lang="ts">
import { nextTick, ref, useId, watch } from 'vue';

const props = defineProps<{ open: boolean; title: string; compact?: boolean }>();
const emit = defineEmits<{ requestClose: [] }>();
const panel = ref<HTMLDialogElement>();
const titleId = useId();
let opener: HTMLElement | null = null;

watch([() => props.open, panel], async ([open, dialog]) => {
  if (!dialog) return;
  if (open && !dialog.open) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.open = true;
  } else if (!open && dialog.open) {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.open = false;
    await nextTick();
    if (!props.open && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }
}, { flush: 'post' });
</script>

<template>
  <dialog ref="panel" class="workspace-preview" :class="{compact}" :aria-labelledby="titleId"
    @cancel.prevent.stop="emit('requestClose')">
    <header class="preview-header">
      <h2 :id="titleId">{{ title }}</h2>
      <button type="button" class="preview-close" autofocus @click="emit('requestClose')">关闭</button>
    </header>
    <div class="preview-body"><slot /></div>
    <slot name="overlays" />
  </dialog>
</template>

<style scoped>
.workspace-preview{box-sizing:border-box;width:min(94vw,100rem);max-width:none;max-height:92vh;padding:0;border:1px solid var(--yhc-line,#dce6ee);border-radius:var(--yhc-radius-card,1rem);background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);box-shadow:0 1rem 3rem #17394f40;overflow:visible}
.workspace-preview.compact{width:min(92vw,40rem)}
.workspace-preview[open]{display:flex;flex-direction:column}
.workspace-preview::backdrop{background:rgb(9 31 49 / 36%)}
.preview-header{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.8rem 1.25rem;border-bottom:1px solid var(--yhc-line,#dce6ee)}
.preview-header h2{margin:0;font-size:var(--desktop-font-section,1.15rem);overflow-wrap:anywhere}
.preview-close{font:inherit;min-height:2.5rem;padding:.4rem .85rem;white-space:nowrap;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;background:var(--yhc-surface,#fff);color:inherit;cursor:pointer}
.preview-close:focus-visible{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
.preview-body{padding:.25rem 1.25rem 1rem;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
</style>
