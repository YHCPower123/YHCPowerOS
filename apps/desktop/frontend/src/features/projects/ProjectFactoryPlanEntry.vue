<script setup lang="ts">
defineProps<{workspaceId?:string|null|undefined;scope:string;busy:boolean}>();
const emit=defineEmits<{select:[workspaceId:string]}>();
</script>
<template>
 <section v-if="workspaceId" class="factory-plan-entry" aria-label="项目方案">
  <span>项目方案</span>
  <button type="button" :aria-pressed="scope===workspaceId" :disabled="busy" @click="emit('select',workspaceId)">全厂光储</button>
 </section>
</template>
<style scoped>
.factory-plan-entry{display:flex;align-items:center;flex-wrap:wrap;gap:.55rem;margin-block:.65rem;color:var(--yhc-text,#17394f);font-size:var(--desktop-font-small,.85rem)}
.factory-plan-entry button{border:1px solid var(--yhc-line,#dce6ee);border-radius:.4rem;background:var(--yhc-surface,#fff);color:var(--yhc-blue-action,#176197);font:inherit;padding:.35rem .65rem;min-height:2rem;cursor:pointer}
.factory-plan-entry button[aria-pressed=true]{font-weight:700;background:var(--yhc-surface-tint,#e8f2fa);border-color:var(--yhc-blue-action,#176197)}
.factory-plan-entry button:disabled{cursor:default;opacity:.6}
.factory-plan-entry button:focus-visible{outline:2px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
</style>
