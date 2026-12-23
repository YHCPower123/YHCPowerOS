<script setup lang="ts">
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';

/** Shown when somebody works on a page that nobody may use yet; what a membership opens is offered by MembershipDialog. */
defineProps<{ request: { feature: string } | null }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <WorkspacePreviewDialog :open="request !== null" :title="`${request?.feature ?? '此功能'}目前只能查看`" compact @request-close="emit('close')">
    <div class="access-guide" data-access-guide>
      <p>需要使用请联系客服。</p>
      <div><button type="button" @click="emit('close')">知道了</button></div>
    </div>
  </WorkspacePreviewDialog>
</template>

<style scoped>
.access-guide { display: grid; gap: 1.1rem; max-width: 30rem; padding: .25rem 0; line-height: 1.7; }
.access-guide p { margin: 0; }
button { min-height: 44px; padding: 0 1.1rem; border: 1px solid var(--yhc-blue-action, #155b93); border-radius: .625rem; background: #fff; color: var(--yhc-blue-action, #155b93); font: inherit; cursor: pointer; }
button:focus-visible { outline: 3px solid #2581af; outline-offset: 2px; }
</style>
