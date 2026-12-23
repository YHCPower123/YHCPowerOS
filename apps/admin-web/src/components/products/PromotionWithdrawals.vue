<script setup lang="ts">
import { ref } from 'vue';
import { catalogFetch } from '../../lib/acceptanceSession';

type Status = 'SUBMITTED' | 'PAID' | 'REJECTED';
type Item = { id: string; userId: string; amountFen: number; createdAt: string; state: Status; note?: string; receipt?: string };
const endpoint = '/api/v2/admin/product-accounts/withdrawals';
const stateLabels = { SUBMITTED: '待处理', PAID: '已打款', REJECTED: '已退回' };
const items = ref<Item[]>([]);
const selected = ref<Item|null>(null);
const decision = ref<'PAID'|'REJECTED'>('PAID');
const receipt = ref('');
const note = ref('');
const busy = ref(false);
const message = ref('');
const refundOrder = ref('');
const refundNumber = ref('');
const refundBusy = ref(false);
const refundMessage = ref('');
const money = (fen: number) => (fen / 100).toLocaleString('zh-CN', {style: 'currency', currency: 'CNY'});

async function load() {
  if (busy.value) return;
  busy.value = true;
  message.value = '';
  try {
    const response = await catalogFetch(endpoint, { cache: 'no-store' });
    if (response.status === 503) message.value = '当前环境尚未启用推广提现。';
    else if (!response.ok) throw Error();
    else items.value = (await response.json()).items;
  } catch {
    message.value = '暂时无法读取提现申请。';
  } finally {
    busy.value = false;
  }
}

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) void load();
}

function review(row: Item) {
  selected.value = row;
  decision.value = 'PAID';
  receipt.value = '';
  note.value = '';
}

async function save() {
  if (!selected.value || busy.value || !note.value || (decision.value === 'PAID' && !receipt.value)) return;
  busy.value = true;
  message.value = '';
  try {
    const response = await catalogFetch(`${endpoint}/${selected.value.id}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({state: decision.value, note: note.value, receipt: decision.value === 'PAID' ? receipt.value : null}),
    });
    if (!response.ok) throw Error();
    selected.value = null;
  } catch {
    message.value = '暂时无法登记，请核对申请状态和回单编号。';
  } finally {
    busy.value = false;
  }
  if (!selected.value) await load();
}
async function reconcileRefund() {
  if (refundBusy.value) return;
  refundBusy.value = true;
  refundMessage.value = '';
  try {
    const response = await catalogFetch('/api/v2/admin/product-accounts/refunds/reconcile', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({orderId: refundOrder.value, refundNumber: refundNumber.value}),
    });
    const result = await response.json();
    if (response.ok) refundMessage.value = `已核对原渠道退款 ${money(result.amountFen)}，账户资金与推广收益已更新。`;
    else if (result.detail === 'PAYMENT_REFUND_NOT_CONFIRMED') refundMessage.value = '原渠道尚未确认退款成功，请稍后重试。';
    else if (response.status === 503) refundMessage.value = '当前渠道或环境尚未启用退款核对。';
    else refundMessage.value = '核对失败，请检查原订单号和商户退款单号。';
  } catch {
    refundMessage.value = '暂时无法查询原支付渠道，请重试。';
  } finally {
    refundBusy.value = false;
  }
}
</script>

<template>
  <details class="withdrawal-queue" @toggle="open">
    <summary>推广提现申请</summary>
    <div class="queue-actions"><button type="button" class="secondary" :disabled="busy" @click="load">刷新</button></div>
    <p v-if="message" role="status">{{message}}</p>
    <p v-else-if="!items.length">{{busy ? '正在读取…' : '暂无申请。'}}</p>
    <ul v-else>
      <li v-for="row in items" :key="row.id">
        <div><strong>{{money(row.amountFen)}} · {{stateLabels[row.state]}}</strong>
          <small>{{row.userId}} · {{new Date(row.createdAt).toLocaleString('zh-CN')}}</small>
          <small v-if="row.receipt">回单 {{row.receipt}}</small>
        </div>
        <button v-if="row.state === 'SUBMITTED'" type="button" :disabled="busy" @click="review(row)">处理</button>
      </li>
    </ul>
    <form v-if="selected" @submit.prevent="save">
      <h3>处理 {{money(selected.amountFen)}} 的提现申请</h3>
      <p>打款完成后登记回单。退回会释放冻结的推广收益。</p>
      <label>处理结果<select v-model="decision" :disabled="busy"><option value="PAID">已打款</option><option value="REJECTED">退回</option></select></label>
      <label v-if="decision === 'PAID'">打款回单编号<input v-model.trim="receipt" maxlength="100" pattern="[A-Za-z0-9_\-]+" required :disabled="busy"></label>
      <label>处理备注<input v-model.trim="note" maxlength="160" required :disabled="busy"></label>
      <button type="submit" :disabled="busy || !note || (decision === 'PAID' && !receipt)">保存处理结果</button>
      <button type="button" class="secondary" :disabled="busy" @click="selected=null">取消</button>
    </form>
  </details>
  <details class="withdrawal-queue">
    <summary>原渠道退款核对</summary>
    <form class="refund-form" @submit.prevent="reconcileRefund">
      <p>在原支付渠道处理退款后，填写原订单号及商户退款单号核对。</p>
      <label>原订单号<input v-model.trim="refundOrder" maxlength="36" required :disabled="refundBusy"></label>
      <label>商户退款单号<input v-model.trim="refundNumber" maxlength="64" required :disabled="refundBusy"></label>
      <button type="submit" :disabled="refundBusy || !refundOrder || !refundNumber">查询退款并更新账户</button>
      <p v-if="refundMessage" role="status">{{refundMessage}}</p>
    </form>
  </details>
</template>

<style scoped>
.withdrawal-queue{margin-block:1rem;padding:1rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}
summary{cursor:pointer;font-weight:650}
.queue-actions{margin-top:.75rem}
ul{list-style:none;padding:0}
li{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.65rem 0;border-bottom:1px solid var(--yhc-control-line)}
small{display:block;color:var(--yhc-text-muted);overflow-wrap:anywhere}
form,label{display:grid;gap:.4rem}
form{max-width:34rem;gap:.65rem}
</style>
