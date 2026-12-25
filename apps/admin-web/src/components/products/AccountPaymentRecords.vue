<script setup lang="ts">
import type { AccountPaymentOverview } from '../../api/accountManagement';
import { fen, minute, points } from '../../lib/displayText';

type Order = AccountPaymentOverview['orders'][number];
type Entry = AccountPaymentOverview['ledger'][number];
defineProps<{ overview: AccountPaymentOverview; show: '订单' | '源力点' }>();
const kinds: Record<Order['kind'], string> = { POINTS: '源力点充值', PERSONAL: '个人 OEM', TEAM: '团队 OEM', PERSONAL_MONTHLY: '个人 OEM（按月）', CASH_TOPUP: '账户充值', PROJECT_PACK: '云端项目加购' };
const states: Record<Order['state'], string> = { WAITING: '待支付', FULFILLED: '已支付', CLOSED: '已关闭' };
const reason = (entry: Entry) => entry.kind === 'REFERRAL' ? '推荐注册奖励' : entry.orderId ? '充值到账' : entry.delta > 0 ? '首次登录赠送' : '使用扣除';
</script>

<template>
  <template v-if="show === '订单'">
    <table v-if="overview.orders.length"><thead><tr><th>时间</th><th>内容</th><th class="number">金额</th><th>状态</th></tr></thead>
      <tbody><tr v-for="order in overview.orders" :key="order.id">
        <td>{{ minute(order.paidAt ?? order.createdAt) }}</td>
        <td>{{ kinds[order.kind] }}<template v-if="order.points">，{{ points(order.points) }}</template><small>订单号 {{ order.id }}</small></td>
        <td class="number">{{ fen(order.amountFen) }}</td><td>{{ states[order.state] }}</td></tr></tbody></table>
    <p v-else class="muted">还没有订单。</p>
    <p v-if="overview.orders.length >= 20" class="muted">只显示最近 20 笔。</p>
  </template>
  <template v-else>
    <table v-if="overview.ledger.length"><thead><tr><th>时间</th><th>内容</th><th class="number">变动</th></tr></thead>
      <tbody><tr v-for="entry in overview.ledger" :key="entry.id"><td>{{ minute(entry.recordedAt) }}</td><td>{{ reason(entry) }}</td>
        <td class="number">{{ entry.delta > 0 ? '+' : '' }}{{ points(entry.delta) }}</td></tr></tbody></table>
    <p v-else class="muted">还没有源力点记录。</p>
    <p v-if="overview.ledger.length >= 20" class="muted">只显示最近 20 条。</p>
  </template>
</template>

<style scoped>
small { display: block; margin-top: .2rem; color: var(--yhc-text-muted); overflow-wrap: anywhere; }
</style>
