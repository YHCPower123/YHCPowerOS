<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';
import { workspaceSectionPreviewKey, type WorkspacePreviewSection } from './workspacePreview';

const props = defineProps<{ title: string; previewSection?: WorkspacePreviewSection | undefined }>();
const context = inject(workspaceSectionPreviewKey, null);
const active = computed(() => !!props.previewSection && context?.assistantSection.value === props.previewSection);
const dialogTarget = computed(() => active.value ? context?.assistantDialogTarget.value : null);
const content = ref<HTMLElement | null>(null);
const overlays = ref<HTMLElement | null>(null);

function close() { context?.closeAssistant(); }
watch([active, overlays], ([open, target], [, previousTarget]) => {
  if (!context) return;
  if (open && target) context.overlayTarget.value = target;
  else if (context.overlayTarget.value === previousTarget) context.overlayTarget.value = null;
}, { flush: 'post' });
onBeforeUnmount(() => {
  if (context && context.overlayTarget.value === overlays.value) context.overlayTarget.value = null;
});
</script>

<template>
  <Teleport v-if="dialogTarget" :to="dialogTarget">
    <WorkspacePreviewDialog open :title="title" @request-close="close">
      <div ref="content" />
      <template #overlays><div ref="overlays" /></template>
    </WorkspacePreviewDialog>
  </Teleport>
  <Teleport :to="content ?? 'body'" :disabled="!active || !content">
    <slot />
  </Teleport>
</template>
