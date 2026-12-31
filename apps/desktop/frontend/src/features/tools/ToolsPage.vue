<script setup lang="ts">
import { computed, inject, ref } from "vue";
import ModuleCard from "../../../../../../packages/ui-components/src/ModuleCard.vue";
import AiRuleToolCard from "./AiRuleToolCard.vue";
import DataRecognitionPluginPanel from "./DataRecognitionPluginPanel.vue";
import ProposalCatalogTools from "../proposals/ProposalCatalogTools.vue";
import type { AiRuleRelease } from "../../application/aiRules";
import type { RecognitionPort } from "../../application/dataRecognitionPlugin";
import type { ScreenId } from "../../app/screen";
import { accountAccessKey, toolEntry } from "../../application/accountAccess";

import type { LocalProject } from "../../infrastructure/desktopBridge";
import type { ProposalEntry } from "../proposals/proposalModels";

import { isToolPanel, type ToolPanel } from "../../app/desktopNavigation";
import { chosenCategory, shownCategories } from "../../app/toolCategories";
const props = defineProps<{
  panel?: ToolPanel | null;
  recognition?: RecognitionPort | undefined; countryCode?: string; accountId?: string|null; projects?:readonly LocalProject[];
  aiRuleCurrent?: AiRuleRelease | null; aiRuleBusy?: boolean; aiRuleMessage?: string;
}>();
const emit = defineEmits<{
  navigate: [target: ScreenId]; openProposal:[projectId:string, entry:ProposalEntry];
  checkAiRules: []; tryAiRuleQuestion: [question: string];
}>();
const access = inject(accountAccessKey, computed(() => null));
const sections = computed(() => {
  const all = shownCategories(access.value), chosen = all.filter(category => category.key === chosenCategory.value);
  return chosen.length ? chosen : all;
});
const localPanel = ref<ToolPanel|null>(null);
const current = computed(() => props.panel === undefined ? localPanel.value : props.panel);
function openModule(target: ScreenId) {
  if (props.panel === undefined && (isToolPanel(target) || target === "tools")) {
    localPanel.value = target === "tools" ? null : target;
    return;
  }
  emit("navigate",toolEntry(access.value, target) ?? target);
}
</script>

<template>
  <section class="tools-page">
    <h1>工具库</h1>
    <ProposalCatalogTools v-if="current==='proposal-templates'||current==='proposal-companies'" :key="current" :kind="current==='proposal-templates'?'templates':'companies'" :country-code="countryCode??'CN'"
      :account-id="accountId ?? null" :projects="projects ?? []" @back="openModule('tools')" @projects="emit('navigate','library')"
      @open-proposal="(projectId, entry) => emit('openProposal', projectId, entry)"/>
    <template v-else-if="current==='data-recognition'">
      <button type="button" @click="openModule('tools')">返回工具库</button>
      <DataRecognitionPluginPanel :port="recognition" :country-code="countryCode ?? 'CN'" />
    </template>
    <template v-else-if="current==='ai-rules'">
      <button type="button" @click="openModule('tools')">返回工具库</button>
      <AiRuleToolCard :current="aiRuleCurrent" :busy="aiRuleBusy" :message="aiRuleMessage"
        @check="emit('checkAiRules')" @try-question="emit('tryAiRuleQuestion', $event)" />
    </template>
    <div v-else class="tool-sections">
      <section v-for="category in sections" :key="category.key" :data-category="category.key" :aria-labelledby="`tools-${category.key}`">
        <h2 :id="`tools-${category.key}`">{{ category.title }}</h2>
        <div class="tool-cards">
          <ModuleCard v-for="tool in category.tools" :key="tool.id" :data-tool="tool.id"
            :title="tool.title" :description="tool.description" :icon="tool.icon" interactive @click="openModule(tool.screen)" />
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.tools-page { padding: clamp(1rem, 3vw, 2rem); }
.tools-page h1 { margin: 0 0 1.25rem; font-size: var(--desktop-font-title); }
.tools-page > button {
  min-height: 44px;
  padding: .55rem .9rem;
  color: var(--yhc-blue-action, #155b93);
  background: var(--yhc-surface, #fff);
  border: 1px solid var(--yhc-line, #dce6ee);
  border-radius: var(--yhc-radius-control, .625rem);
  cursor: pointer;
}
.tools-page > button:focus-visible { outline: 3px solid var(--yhc-focus-color, #14649b); outline-offset: 2px; }
.tool-sections { display: grid; gap: 1.75rem; }
.tool-sections h2 { display: flex; align-items: center; gap: .55rem; margin: 0 0 .75rem; color: var(--yhc-text, #17394f); }
.tool-sections h2::before { width: 4px; height: 1.05em; border-radius: 2px; background: var(--tool-ink); content: ""; }
.tool-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17.5rem), 1fr)); gap: 1rem; }

/* One quiet colour for each category. */
[data-category="data"] { --tool-ink: #155b93; --tool-soft: #e6f1fa; }
[data-category="simulation"] { --tool-ink: #0b6e74; --tool-soft: #e2f3f3; }
[data-category="returns"] { --tool-ink: #8a5a0b; --tool-soft: #fbf0dc; }
[data-category="output"] { --tool-ink: #5a4a9c; --tool-soft: #eeebf9; }
[data-category="products"] { --tool-ink: #a0452c; --tool-soft: #fbebe5; }
[data-category="energy"] { --tool-ink: #2d6b3c; --tool-soft: #e6f3e8; }

/* Icon, title and arrow share the first line; the description stands below. */
.tool-cards :deep(.yhc-module-card) {
  display: grid;
  grid-template-columns: 2.75rem minmax(0, 1fr) 1rem;
  grid-template-rows: auto 1fr;
  gap: .8rem .8rem;
  align-items: center;
  padding: 1.15rem 1.2rem 1.25rem;
  box-shadow: 0 1px 2px rgb(18 60 100 / 5%);
  transition: border-color .16s, box-shadow .16s, transform .16s;
}
.tool-cards :deep(.yhc-module-card__icon) {
  flex-basis: 2.75rem;
  block-size: 2.75rem;
  border-radius: .8rem;
  color: var(--tool-ink);
  background: var(--tool-soft);
}
.tool-cards :deep(.yhc-module-card__icon svg) { width: 1.5rem; height: 1.5rem; }
.tool-cards :deep(.yhc-module-card)::after {
  grid-area: 1 / 3;
  width: .5rem;
  height: .5rem;
  border: solid #9db1c1;
  border-width: 1.5px 1.5px 0 0;
  transform: rotate(45deg);
  transition: border-color .16s;
  content: "";
}
.tool-cards :deep(.yhc-module-card__section) { grid-column: 1 / -1; align-self: start; }
.tool-cards :deep(.yhc-module-card__label) { display: none; }
.tool-cards :deep(.yhc-module-card:hover) { border-color: var(--tool-ink); box-shadow: 0 8px 20px rgb(18 60 100 / 11%); transform: translateY(-2px); }
.tool-cards :deep(.yhc-module-card:hover)::after { border-color: var(--tool-ink); }
@media (prefers-reduced-motion: reduce) {
  .tool-cards :deep(.yhc-module-card), .tool-cards :deep(.yhc-module-card)::after { transition: none; }
  .tool-cards :deep(.yhc-module-card:hover) { transform: none; }
}
</style>
