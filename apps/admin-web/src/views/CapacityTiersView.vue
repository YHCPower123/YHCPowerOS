<script setup lang="ts">
import { computed } from 'vue';
import PageCards from '../components/PageCards.vue';
import ApplicationScenePanel from '../components/products/ApplicationScenePanel.vue';
import { usePageParts } from '../lib/pageParts';

const { part, parts, openPart } = usePageParts([
  { key: 'pv', title: '光伏档位', icon: 'pv', text: '每个场景推荐哪几档光伏容量' },
  { key: 'storage', title: '储能档位', icon: 'storage', text: '每个场景推荐哪几档储能功率和容量' },
  { key: 'wind', title: '风电档位', icon: 'wind', text: '每个场景推荐哪几档风电容量' },
]);
const tier = computed(() => part.value.toUpperCase() as 'PV' | 'STORAGE' | 'WIND');
</script>

<template>
  <div>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <ApplicationScenePanel v-else configuration-only :tier-page="tier" />
  </div>
</template>
