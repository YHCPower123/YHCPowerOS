<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import PageCards from '../components/PageCards.vue';
import GiftRecords from '../components/products/GiftRecords.vue';
import ProductAccounts from '../components/products/ProductAccounts.vue';
import PromotionWithdrawals from '../components/products/PromotionWithdrawals.vue';
import RefundReconciliation from '../components/products/RefundReconciliation.vue';
import { usePageParts } from '../lib/pageParts';

const { part, parts, openPart } = usePageParts([
  { key: 'users', title: '用户列表', icon: 'account', text: '每位用户的权益、余额和订单，开通账号，赠送 OEM 和源力点' },
  { key: 'gifts', title: '赠送记录', icon: 'product', text: '送给用户的 OEM 和源力点，有效期和赠送金，撤回赠送' },
  { key: 'withdrawals', title: '提现申请', icon: 'finance', text: '推广收益的提现，打款后登记回单编号' },
  { key: 'refunds', title: '退款核对', icon: 'billing', text: '在支付渠道退款后，到这里核对' },
]);
const wanted = ref('');
const emit = defineEmits<{ guard: [busy: boolean] }>();
function find(login: string) { wanted.value = login; openPart('users'); }
// Coming back from the cards starts with all users again.
watch(part, now => { if (!now) wanted.value = ''; emit('guard', false); });
onUnmounted(() => emit('guard', false));
</script>

<template>
  <div class="rule-panel" data-account-management>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <ProductAccounts v-else-if="part === 'users'" :initial-search="wanted" @busy="emit('guard', $event)" />
    <GiftRecords v-else-if="part === 'gifts'" @busy="emit('guard', $event)" @find="find" />
    <PromotionWithdrawals v-else-if="part === 'withdrawals'" @busy="emit('guard', $event)" @find="find" />
    <RefundReconciliation v-else @busy="emit('guard', $event)" @find="find" />
  </div>
</template>
