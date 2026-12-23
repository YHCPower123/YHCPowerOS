<script setup lang="ts">
import type {GridCapacityWording} from '../../application/gridCapacity';
import type {ModelCode} from '../../application/couplingTypes';
import ModelBadges from './ModelBadges.vue';
import WorkspacePanel from './WorkspacePanel.vue';

defineProps<{title:string;models:readonly ModelCode[];regionLabels?:readonly string[]|undefined;energy:string;energyLabel?:string|undefined;transformer:string;transformerEstimated?:boolean;billingLabel?:string|undefined;wording?:GridCapacityWording|undefined}>();
</script>
<template>
 <WorkspacePanel preview-section="project-summary" :title="title" summary-placement="HEADER">
  <template #summary>
   <div class="project-summary">
    <span v-if="regionLabels?.length" class="summary-chip summary-region" data-summary-region>{{regionLabels.join(' / ')}}</span>
    <span class="summary-chip summary-energy" data-summary-energy>{{energyLabel??'年用电量'}} {{energy}} 万kWh</span>
    <span class="summary-chip summary-transformer" data-summary-transformer>{{wording?.name??'变压器'}}{{transformerEstimated?'估算':''}} {{transformer}} {{wording?.unit??'kVA'}}</span>
    <span v-if="billingLabel" class="summary-chip summary-transformer" data-summary-billing>{{billingLabel}}</span>
   </div>
  </template>
  <template #badges><ModelBadges :models="models"/></template>
  <template v-if="$slots.settings" #settings><slot name="settings"/></template>
  <template v-if="$slots.default" #default><slot/></template>
 </WorkspacePanel>
</template>
<style scoped>
.project-summary{display:flex;align-items:center;flex-wrap:wrap;gap:.45rem;margin-top:.4rem}
.summary-chip{display:inline-flex;align-items:center;white-space:nowrap;border:1px solid;border-radius:.35rem;padding:.15rem .5rem;font-size:calc(var(--desktop-font-caption) + 2px);line-height:1.5}
.summary-region{border-color:#91b6d3;color:#315c7d;background:#f5f9fd}
.summary-energy{border-color:#8fbba7;color:#336c54;background:#f4faf6}
.summary-transformer{border-color:#cfb279;color:#796033;background:#fcf9f1}
</style>
