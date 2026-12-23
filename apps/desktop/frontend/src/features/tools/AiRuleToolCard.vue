<script setup lang="ts">
import { computed } from "vue";
import ModuleCard from "../../../../../../packages/ui-components/src/ModuleCard.vue";
import type { AiRuleRelease } from "../../application/aiRules";

const props = defineProps<{
  current?: AiRuleRelease | null | undefined;
  open?: boolean;
  busy?: boolean | undefined;
  message?: string | undefined;
}>();
const emit = defineEmits<{ open: []; check: []; tryQuestion: [question: string] }>();

const trialQuestion = computed(() => {
  const rules = props.current?.config.project ?? [];
  const ids = new Set(rules.map(rule => rule.id));
  return rules.flatMap(rule => rule.related)
    .find(item => !item.requires && (!item.targetId || ids.has(item.targetId)) && item.question.trim())?.question.trim();
});
</script>

<template>
  <ModuleCard v-if="!open" data-tool="ai-rules" title="AI 问答规则" icon="recognition"
    description="更新 AI 问答和资料识别的规则"
    interactive @click="emit('open')" />
  <section v-else class="ai-rule-detail" aria-labelledby="ai-rule-detail-title">
    <h2 id="ai-rule-detail-title">AI 问答规则</h2>
    <p data-ai-rule-current>{{ current ? '已可使用' : '还没有更新，请点“检查更新”' }}</p>
    <p v-if="current?.config.notes.trim()" class="ai-rule-message">{{ current.config.notes }}</p>
    <div class="ai-rule-actions">
      <button type="button" :disabled="busy" @click="emit('check')">检查更新</button>
      <button v-if="trialQuestion" type="button" :disabled="busy" title="将示例填入 AI 对话输入框"
        @click="emit('tryQuestion', trialQuestion)">试问示例</button>
    </div>
    <p v-if="busy || message" class="ai-rule-message" role="status">{{ busy ? '正在检查规则更新…' : message }}</p>
  </section>
</template>

<style scoped>
.ai-rule-detail {
  display: grid;
  gap: .75rem;
  margin-top: 1rem;
  padding: 1.125rem;
  border: 1px solid var(--yhc-line, #dce6ee);
  border-radius: var(--yhc-radius-card, 1rem);
  background: var(--yhc-surface, #fff);
}
.ai-rule-detail h2 { margin: 0; font-size: var(--desktop-font-section); }
.ai-rule-detail p { margin: 0; }
.ai-rule-message {
  color: var(--yhc-text-muted, #526d80);
  font-size: var(--desktop-font-body, .88rem);
  line-height: 1.55;
  white-space: pre-line;
}
.ai-rule-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.ai-rule-actions button {
  min-height: 44px;
  padding: .5rem .75rem;
  font: inherit;
  color: var(--yhc-blue-action, #155b93);
  background: var(--yhc-surface, #fff);
  border: 1px solid var(--yhc-line, #dce6ee);
  border-radius: var(--yhc-radius-control, .625rem);
  cursor: pointer;
}
.ai-rule-actions button:disabled { opacity: .55; cursor: default; }
</style>
