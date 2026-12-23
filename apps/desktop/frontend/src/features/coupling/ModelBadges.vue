<script setup lang="ts">
import {modelLabel} from '../../application/couplingProjection';
import type {ModelCode} from '../../application/couplingTypes';
defineProps<{models:readonly ModelCode[]}>();
</script>
<template><span v-if="models.length" class="model-badges" aria-label="采用模型"><span v-for="model in models" :key="model" :data-model-badge="model">{{modelLabel(model)}}</span></span></template>
<style scoped>
.model-badges{display:inline-flex;gap:.35rem;align-items:center;flex-wrap:wrap;font-size:var(--desktop-font-caption);font-weight:500;line-height:1.5;vertical-align:middle}.model-badges>span{padding:.12rem .5rem;border-radius:.35rem;white-space:nowrap}[data-model-badge=PV]{color:#785800;background:#fff4d6}[data-model-badge=STORAGE]{color:#256343;background:#e8f5ed}[data-model-badge=WIND]{color:#26647a;background:#e7f3f9}[data-model-badge=CHARGING]{color:#684b8a;background:#f0ebf8}[data-model-badge=DIESEL]{color:#7b5039;background:#f7ece5}
</style>
