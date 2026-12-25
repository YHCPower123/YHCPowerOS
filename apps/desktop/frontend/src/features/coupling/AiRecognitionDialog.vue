<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';
import ConversationComposer from '../../components/ConversationComposer.vue';
import { defaultDesktopBrandName, useConversationNames } from '../../application/desktopBrand';

defineProps<{ title: string; guidance: string; backLabel: string }>();
const emit = defineEmits<{ back: [] }>();
const panel = ref<HTMLDialogElement>();
const titleId = useId();
const names = useConversationNames();
onMounted(() => {
  const dialog = panel.value;
  if (dialog?.showModal) dialog.showModal();
  else dialog?.setAttribute('open', '');
});
onBeforeUnmount(() => {
  if (panel.value?.open) panel.value.close?.();
});
</script>

<template>
  <dialog ref="panel" class="ai-recognition-dialog" data-ai-dialog :aria-labelledby="titleId"
    @cancel.prevent="emit('back')" @keydown.stop>
    <header>
      <h2 :id="titleId">{{ title }} · AI 识别</h2>
      <button type="button" class="ai-recognition-close" aria-label="关闭 AI 识别" @click="emit('back')">×</button>
    </header>
    <div class="ai-recognition-messages" role="region" aria-label="识别对话" tabindex="0">
      <div class="approved-conversation-reply"><b>{{ names?.assistant ?? defaultDesktopBrandName }}</b><p>{{ guidance }}</p></div>
      <slot />
    </div>
    <slot name="composer">
      <ConversationComposer objective="" :draft-available="false" :draft-busy="true"
        label="识别说明" placeholder="识别服务接通后，可在此添加资料和说明。" />
    </slot>
    <button type="button" class="ai-recognition-back" data-ai-return @click="emit('back')">{{ backLabel }}</button>
  </dialog>
</template>

<style scoped>
.ai-recognition-dialog { width: min(54rem, calc(100% - 2rem)); height: min(42rem, calc(100% - 2rem)); box-sizing: border-box; border: 1px solid var(--approved-line); border-radius: 16px; padding: 20px; background: #f6f9fc; color: var(--approved-ink); box-shadow: 0 16px 48px #09203338; }
.ai-recognition-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto auto; gap: 12px; }
.ai-recognition-dialog::backdrop { background: #09203366; }
header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
h2 { margin: 0; font-size: var(--desktop-font-section); }
.ai-recognition-messages { min-width: 0; overflow: auto; }
.ai-recognition-messages > div { background: #eaf3f9; }
.ai-recognition-messages p { margin: 4px 0 0; }
.ai-recognition-back { justify-self: end; }
.ai-recognition-back, .ai-recognition-close { border: 1px solid var(--approved-line); border-radius: 8px; background: #fff; color: var(--approved-blue); min-height: 32px; padding-inline: 10px; font: inherit; cursor: pointer; }
</style>
