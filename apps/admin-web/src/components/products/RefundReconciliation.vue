<script setup lang="ts">
import { ref } from 'vue';
import { catalogFetch } from '../../lib/acceptanceSession';
import { fen } from '../../lib/displayText';

const emit = defineEmits<{ busy: [busy: boolean]; find: [login: string] }>();
const order = ref(''), refund = ref(''), busy = ref(false), message = ref(''), done = ref(false);

async function reconcile() {
  if (busy.value) return;
  busy.value = true; message.value = ''; done.value = false; emit('busy', true);
  try {
    const response = await catalogFetch('/api/v2/admin/product-accounts/refunds/reconcile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: order.value, refundNumber: refund.value }),
    });
    const result = await response.json();
    done.value = response.ok;
    if (response.ok) message.value = `已核对退款 ${fen(result.amountFen)}，用户的账户余额和推广收益已更新。`;
    else if (result.detail === 'PAYMENT_REFUND_NOT_CONFIRMED') message.value = '支付渠道还没有确认退款成功，请稍后重试。';
    else if (response.status === 503) message.value = '这里还没有启用退款核对。';
    else message.value = '核对失败，请检查订单号和退款单号。';
  } catch {
    message.value = '暂时无法查询支付渠道，请重试。';
  } finally {
    busy.value = false; emit('busy', false);
  }
}
</script>

<template>
  <section class="card" data-refunds>
    <h3>核对退款</h3>
    <p class="muted">先在微信支付或支付宝的商户后台退款，再把两个单号填在这里。查到退款成功后，用户的账户会自动更新。</p>
    <form class="refund" @submit.prevent="reconcile">
      <label>原订单号<input v-model.trim="order" name="refund-order" maxlength="36" required :disabled="busy"></label>
      <label>商户退款单号<input v-model.trim="refund" name="refund-number" maxlength="64" required :disabled="busy"></label>
      <div class="actions"><button :disabled="busy || !order || !refund">{{ busy ? '正在查询…' : '查询并更新账户' }}</button></div>
    </form>
    <p v-if="message" class="notice" :class="{ error: !done }" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.refund { display: grid; gap: 1rem; max-width: 32rem; margin-bottom: 1rem; }
label { display: grid; gap: .4rem; font-size: .9rem; }
</style>
