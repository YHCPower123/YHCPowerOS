<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import ProductAccounts from '../components/products/ProductAccounts.vue';
import PromotionWithdrawals from '../components/products/PromotionWithdrawals.vue';
import RefundReconciliation from '../components/products/RefundReconciliation.vue';

const tabs = [['users', '用户列表'], ['withdrawals', '提现申请'], ['refunds', '退款核对']] as const;
const tab = ref<typeof tabs[number][0]>('users'), busy = ref(false), wanted = ref('');
const page = computed(() => ({ users: ProductAccounts, withdrawals: PromotionWithdrawals, refunds: RefundReconciliation })[tab.value]);
const emit = defineEmits<{ guard: [busy: boolean] }>();
function hold(value: boolean) { busy.value = value; emit('guard', value); }
function find(login: string) { wanted.value = login; tab.value = 'users'; }
function choose(key: typeof tab.value) { wanted.value = ''; tab.value = key; }
onUnmounted(() => emit('guard', false));
</script>

<template>
  <div class="rule-panel" data-account-management>
    <div class="page-tabs" role="group" aria-label="用户账号">
      <button v-for="[key, title] in tabs" :key="key" type="button" :data-tab="key" :aria-pressed="tab === key" :disabled="busy" @click="choose(key)">{{ title }}</button>
    </div>
    <component :is="page" v-bind="tab === 'users' ? { initialSearch: wanted } : {}" @busy="hold" @find="find" />
  </div>
</template>

<style scoped>
.page-tabs { margin-bottom: 0; }
</style>
