<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { isValidKnowledgeVisualReference, type KnowledgeVisualReference } from "../../../../../../packages/domain/src/platformKnowledge";
import SceneFrame from '../assets3d/SceneFrame.vue';

const props = defineProps<{ references: readonly KnowledgeVisualReference[]; accountEpoch?:number|undefined }>();
const dialog = ref<HTMLDialogElement | null>(null);
const heading = useId();
const activeKey = ref("");
const available = computed(() => props.references.filter(isValidKnowledgeVisualReference));
const referenceKey = (reference: KnowledgeVisualReference) => `${reference.articleId}/${reference.articleVersion}/${reference.assetId}`;
const active = computed(() => available.value.find(reference => referenceKey(reference) === activeKey.value));

function open(assetId?: string, articleId?: string) {
  const target = available.value.find(reference =>
    (assetId === undefined || reference.assetId === assetId) && (articleId === undefined || reference.articleId === articleId));
  if (!dialog.value || !target) return;
  activeKey.value = referenceKey(target);
  if (!dialog.value.open) dialog.value.showModal();
}

function close() {
  if (dialog.value?.open) dialog.value.close();
  activeKey.value = "";
}

watch(active, current => {
  if (!current) close();
});
watch(()=>props.accountEpoch,close);
defineExpose({ open, close });
</script>

<template>
  <dialog v-if="available.length" ref="dialog" class="knowledge-visual-dialog" :aria-labelledby="heading" @cancel.prevent="close">
    <header>
      <h3 :id="heading">互动图解</h3>
      <button type="button" aria-label="关闭互动图解" autofocus @click="close">关闭</button>
    </header>
    <nav v-if="active && available.length > 1" class="knowledge-visual-choices" aria-label="选择互动资源">
      <button v-for="reference in available" :key="referenceKey(reference)" type="button"
        :aria-pressed="activeKey === referenceKey(reference)" @click="activeKey = referenceKey(reference)">{{ reference.label }}</button>
    </nav>
    <SceneFrame v-if="active" :path="active.path" :label="active.label" :account-epoch="accountEpoch" />
  </dialog>
</template>

<style scoped>
.knowledge-visual-dialog {
  box-sizing: border-box; width: min(1280px, calc(100% - 32px)); height: min(900px, calc(100% - 32px));
  padding: 16px; color: var(--approved-ink); border: 1px solid var(--approved-line); border-radius: 14px;
}
.knowledge-visual-dialog[open] { display: flex; flex-direction: column; gap: 10px; }
.knowledge-visual-dialog::backdrop { background: rgb(12 33 54 / 55%); }
.knowledge-visual-dialog > header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.knowledge-visual-dialog h3 { margin: 0; }
.knowledge-visual-dialog button{min-height:36px;padding:7px 12px;border:1px solid var(--approved-line,#cbd5e1);border-radius:8px;background:var(--approved-surface,#fff);color:var(--approved-ink,#243247);font:inherit;line-height:1.35;cursor:pointer}
.knowledge-visual-dialog button:hover:not(:disabled),.knowledge-visual-dialog button[aria-pressed="true"]{background:#edf5fa;border-color:#93b4c8}
.knowledge-visual-dialog button:focus-visible{outline:3px solid #195f87;outline-offset:2px}
.knowledge-visual-dialog button:disabled{opacity:.55;cursor:not-allowed}
.knowledge-visual-choices { display: flex; flex-wrap: wrap; gap: 8px; }
.knowledge-visual-dialog :deep(iframe) { flex: 1 1 auto; min-height: 0; width: 100%; border: 1px solid var(--approved-line); border-radius: 8px; }
</style>
