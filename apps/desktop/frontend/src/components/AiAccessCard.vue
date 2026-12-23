<script setup lang="ts">
import type {ConversationAccessPrompt} from '../application/conversationAccess';
defineProps<{prompt:ConversationAccessPrompt}>();
const emit=defineEmits<{action:[]}>();
</script>
<template>
 <section class="ai-access-card" data-ai-access-card :data-access-kind="prompt.kind" aria-label="继续对话" role="status">
  <div><h2>{{prompt.title}}</h2><p>{{prompt.description}}</p></div>
  <button type="button" @click="emit('action')">{{prompt.action}}</button>
 </section>
</template>
<style scoped>
.ai-access-card{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 4px;padding:14px 16px;border:1px solid var(--approved-line,#cfdeed);border-radius:12px;background:var(--yhc-surface,#fff);color:var(--approved-ink,#16364e)}
h2{margin:0 0 4px;font-size:var(--desktop-font-body,16px);font-weight:650}p{margin:0;line-height:1.5;font-size:var(--desktop-font-small,14px)}
button{flex-shrink:0;min-height:42px;padding:8px 16px;border:0;border-radius:9px;background:var(--approved-blue,#235ea7);color:#fff;font:inherit;cursor:pointer}button:focus-visible{outline:3px solid #83b7e7;outline-offset:3px}
@media(max-width:560px){.ai-access-card{align-items:flex-start;flex-wrap:wrap}button{margin-left:auto}}
</style>
