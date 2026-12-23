<script setup lang="ts">
import { ref } from 'vue';
import ApplicationScenePanel from '../components/products/ApplicationScenePanel.vue';

const tiers = [['PV', '光伏档位'], ['STORAGE', '储能档位'], ['WIND', '风电档位']] as const;
const selected = ref<typeof tiers[number][0]>('PV');
</script>

<template>
  <section>
    <nav class="page-tabs" aria-label="档位类型">
      <button v-for="[key, label] in tiers" :key="key" type="button" :data-tier-page="key" :aria-pressed="selected === key" @click="selected = key">{{ label }}</button>
    </nav>
    <ApplicationScenePanel configuration-only :tier-page="selected" />
  </section>
</template>
