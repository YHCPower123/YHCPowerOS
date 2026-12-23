<script setup lang="ts">
import { ref } from 'vue';
import type { ProposalCatalogKind } from '../api/proposalCatalog';
import ProposalCatalogPanel from '../components/tools/ProposalCatalogPanel.vue';

defineProps<{ kind: ProposalCatalogKind }>();
const country = ref<'CN' | 'VN'>('CN');
</script>

<template>
  <section>
    <label class="page-filter">国家／地区<select v-model="country" data-proposal-country><option value="CN">中国</option><option value="VN">越南</option></select></label>
    <ProposalCatalogPanel :key="kind + country" :kind="kind" :country="country" />
  </section>
</template>
