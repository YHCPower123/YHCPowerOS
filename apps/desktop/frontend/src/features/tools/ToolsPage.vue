<script setup lang="ts">
import { computed, inject, ref } from "vue";
import ModuleCard from "../../../../../../packages/ui-components/src/ModuleCard.vue";
import { desktopModules } from "../../../../../../packages/ui-components/src/desktopModules";
import AiRuleToolCard from "./AiRuleToolCard.vue";
import DataRecognitionPluginPanel from "./DataRecognitionPluginPanel.vue";
import ProposalCatalogTools from "../proposals/ProposalCatalogTools.vue";
import type { AiRuleRelease } from "../../application/aiRules";
import type { RecognitionPort } from "../../application/dataRecognitionPlugin";
import type { ScreenId } from "../../app/screen";
import { accountAccessKey, toolEntry } from "../../application/accountAccess";

import type { LocalProject } from "../../infrastructure/desktopBridge";
import type { ProposalEntry } from "../proposals/proposalModels";

import { isToolPanel, moduleScreen, type ToolPanel } from "../../app/desktopNavigation";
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
const shown = (screen: ScreenId) => toolEntry(access.value, screen) !== null;
const modules = computed(() => desktopModules.filter(module => shown(moduleScreen(module))));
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
      <AiRuleToolCard open :current="aiRuleCurrent" :busy="aiRuleBusy" :message="aiRuleMessage"
        @check="emit('checkAiRules')" @try-question="emit('tryAiRuleQuestion', $event)" />
    </template>
    <div v-else class="yhc-module-card-grid">
      <AiRuleToolCard v-if="shown('ai-rules')" :current="aiRuleCurrent" @open="openModule('ai-rules')" />
      <ModuleCard v-for="module in modules" :key="module.id"
        :data-tool="module.target === null ? 'data-recognition' : module.id"
        :title="module.title" :description="module.target === null ? '查看可以识别哪些负荷表和电费单' : module.description" :icon="module.id"
        interactive
        @click="openModule(moduleScreen(module))" />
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
</style>
