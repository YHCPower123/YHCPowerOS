<script setup lang="ts">
import {onUnmounted,ref} from 'vue';
import PromotionWithdrawals from '../components/products/PromotionWithdrawals.vue';
import ProductAccounts from '../components/products/ProductAccounts.vue';
import {acceptanceProfile} from '../lib/acceptanceSession';
const country=ref<'CN'|'VN'>('CN'),busy=ref(false);
const emit=defineEmits<{guard:[busy:boolean]}>();
onUnmounted(()=>emit('guard',false));
</script>
<template><section class="catalog-view" data-account-management>
  <label class="country">国家／地区<select v-model="country" :disabled="busy"><option value="CN">中国</option><option value="VN">越南</option></select></label>
 <ProductAccounts :country="country" :wechat-details="country==='CN' && acceptanceProfile?.environment==='local'"
  @busy="busy=$event;emit('guard',$event)" />
 <PromotionWithdrawals v-if="country === 'CN'" />
</section></template>
<style scoped>.country{display:grid;gap:.4rem;max-width:15rem;margin-bottom:1rem;color:var(--yhc-text-muted)}select{font:inherit;min-height:var(--yhc-control-height);padding:.6rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:var(--yhc-text);background:var(--yhc-surface)}select:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}</style>
