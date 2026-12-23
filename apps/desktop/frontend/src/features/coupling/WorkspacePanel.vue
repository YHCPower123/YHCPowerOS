<script setup lang="ts">
import HelpTip from '../../components/HelpTip.vue';
import {useId} from 'vue';
import WorkspaceSectionPreview from '../../components/WorkspaceSectionPreview.vue';
import type { WorkspacePreviewSection } from '../../components/workspacePreview';
defineOptions({inheritAttrs:false});
withDefaults(defineProps<{title:string;summary?:string;busy?:boolean;summaryPlacement?:'HEADER'|'FOOTER';unit?:string|undefined;previewSection?:WorkspacePreviewSection|undefined}>(),{summaryPlacement:'FOOTER'});
const titleId=useId();
</script>
<template>
 <WorkspaceSectionPreview :title="title" :preview-section="previewSection">
 <section v-bind="$attrs" class="workspace-panel" :aria-labelledby="titleId" :aria-busy="busy||undefined">
  <header class="panel-header">
   <div class="panel-heading"><div class="panel-title"><h2 :id="titleId"><slot name="title">{{title}}</slot></h2><slot name="badges"/><HelpTip v-if="summary&&summaryPlacement==='FOOTER'" :label="title+'说明'"><span data-panel-summary>{{summary}}</span></HelpTip></div><div v-if="$slots.summary&&summaryPlacement==='HEADER'" data-panel-summary><slot name="summary"/></div><p v-else-if="summary&&summaryPlacement==='HEADER'" data-panel-summary>{{summary}}</p></div>
   <div v-if="$slots.views" class="panel-views" data-panel-views><slot name="views"/></div>
   <div v-if="$slots.settings" class="panel-settings" data-panel-settings><slot name="settings"/></div>
  </header>
  <div v-if="$slots.default" class="panel-content"><slot/></div>
  <footer v-if="unit||$slots.notes||$slots.legend" class="panel-notes"><div data-panel-explanation class="panel-explanation"><p v-if="unit"><span data-panel-unit class="panel-unit">单位：{{unit}}</span></p><slot name="notes"/></div><div v-if="$slots.legend" data-panel-legend class="panel-legend"><slot name="legend"/></div></footer>
 </section>
 </WorkspaceSectionPreview>
</template>
<style scoped>
.workspace-panel{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);border:1px solid var(--yhc-line,#dce6ee);border-radius:var(--yhc-radius-card,1rem);padding:1.25rem;margin-block:1rem;min-width:0}
.panel-header{display:flex;align-items:flex-start;gap:1rem;flex-wrap:wrap}.panel-heading{flex:1;min-width:12rem}h2{font-size:var(--desktop-font-section);margin:0;line-height:1.5}.panel-heading p{margin:.25rem 0 0;color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-caption);line-height:1.6}.panel-content{margin-top:1rem;min-width:0}.panel-views,.panel-settings{display:flex;flex-wrap:wrap;gap:0}.panel-views{background:var(--yhc-surface-tint,#e8f2fa);border-radius:.65rem .65rem 0 0;overflow:visible}.panel-settings{margin-left:auto}.panel-views :deep(button[aria-pressed]){margin:0;border:0;border-radius:0;background:transparent;color:var(--yhc-text,#17394f);font:inherit;min-height:2.75rem;padding:.55rem .85rem;cursor:pointer}.panel-views :deep(button[aria-pressed=true]){background:var(--yhc-surface,#fff);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}.panel-settings :deep(button){background:var(--yhc-blue-action,#176197);color:var(--yhc-on-primary,#fff);border:1px solid var(--yhc-blue-action,#176197);border-radius:.6rem;font:inherit;padding:.55rem .85rem;min-height:2.75rem;cursor:pointer}.panel-notes{margin-top:.75rem;color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-caption);line-height:1.6}.panel-notes p{margin:.25rem 0 0}
@media(max-width:48rem){.panel-heading{flex-basis:100%}.panel-views{max-width:100%;overflow:visible}.workspace-panel{padding:1rem}}
</style>

<style scoped>
.panel-title{display:flex;align-items:center;gap:.7rem;flex-wrap:wrap}.panel-title h2{display:flex;align-items:center;gap:.35rem}.panel-notes{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem 1rem;flex-wrap:wrap}.panel-explanation{flex:1;min-width:0}.panel-unit{white-space:nowrap}.panel-unit:not(:first-child){margin-left:.75rem}.panel-legend{margin-left:auto;max-width:100%}@media(max-width:40rem){.panel-explanation{flex-basis:100%}.panel-legend{margin-left:auto}}
</style>
