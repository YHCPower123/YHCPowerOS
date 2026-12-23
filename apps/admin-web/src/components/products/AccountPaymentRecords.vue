<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { accountPaymentOverview, type AccountPaymentOverview } from '../../api/accountManagement';

const props = defineProps<{ userId: string }>();
const overview = ref<AccountPaymentOverview>();
const busy = ref(false);
const failed = ref(false);
let pending: AbortController | undefined;
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const orderNames = { POINTS: '源力点充值', PERSONAL: '个人 OEM', TEAM: '团队 OEM', PERSONAL_MONTHLY: '个人 OEM（按月）', CASH_TOPUP: '账户资金充值', PROJECT_PACK: '云端项目加购' };
const orderStatuses = { WAITING: '待支付', FULFILLED: '已支付', CLOSED: '已关闭' };
const date = (value: string) => new Date(value).toLocaleString('zh-CN');

async function load() {
  if (busy.value) return;
  const current = pending = new AbortController();
  busy.value = true;
  failed.value = false;
  try {
    const result = await accountPaymentOverview(props.userId, current.signal);
    if (!current.signal.aborted) overview.value = result;
  } catch {
    if (!current.signal.aborted) failed.value = true;
  } finally {
    if (!current.signal.aborted) busy.value = false;
  }
}

onMounted(() => void load());
onUnmounted(() => pending?.abort());
</script>

<template>
  <section aria-label="支付与源力点" :aria-busy="busy">
    <p v-if="busy" role="status">正在读取支付记录…</p>
    <p v-if="failed" role="alert">暂时无法读取支付记录。 <button type="button" @click="load">重试</button></p>
    <template v-if="overview">
      <dl>
        <div><dt>可用源力点</dt><dd>{{ overview.balance.toLocaleString('zh-CN') }} 点</dd></div>
        <div><dt>已开通的 OEM 版本</dt>
          <dd>{{ overview.grants.map(grant => orderNames[grant.edition]).join('、') || '暂无' }}</dd>
        </div>
      </dl>
      <h3>支付订单</h3>
      <p v-if="overview.orders.length >= 20">显示最近 20 笔订单。</p>
      <p v-if="!overview.orders.length">暂无支付订单。</p>
      <ul v-else class="payment-records">
        <li v-for="order in overview.orders" :key="order.id">
          <strong>{{ orderNames[order.kind] }} · {{ currency.format(order.amountFen / 100) }}</strong>
          <p>{{ orderStatuses[order.state] }}<template v-if="order.points"> · {{ order.points.toLocaleString('zh-CN') }} 点</template>
            · {{ date(order.paidAt ?? order.createdAt) }}</p>
          <code>{{ order.id }}</code>
        </li>
      </ul>
      <h3>源力点流水</h3>
      <p v-if="overview.ledger.length >= 20">显示最近 20 条流水。</p>
      <p v-if="!overview.ledger.length">暂无源力点流水。</p>
      <ul v-else class="payment-records">
        <li v-for="entry in overview.ledger" :key="entry.id">
          <strong>{{ entry.delta > 0 ? '+' : '' }}{{ entry.delta.toLocaleString('zh-CN') }} 点</strong>
          <p>{{ entry.kind === 'REFERRAL' ? '推荐注册奖励' : entry.orderId ? '充值到账' : entry.delta > 0 ? '首次登录赠送' : '联网 AI 扣点' }} · {{ date(entry.recordedAt) }}</p>
          <code>{{ entry.orderId ?? entry.id }}</code>
        </li>
      </ul>
      <button v-if="!failed" class="secondary" type="button" :disabled="busy" @click="load">刷新支付记录</button>
    </template>
  </section>
</template>

<style scoped>
dl, .payment-records { display: grid; gap: .65rem; }
dl { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
dl div, li { padding: .7rem .85rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); }
dt, li p { color: var(--yhc-text-muted); font-size: .85rem; }
dd, li p { margin: .25rem 0; }
dd { font-weight: 650; }
.payment-records { list-style: none; padding: 0; }
code { overflow-wrap: anywhere; }
.secondary { background: var(--yhc-surface); color: var(--yhc-blue-action); }
</style>
