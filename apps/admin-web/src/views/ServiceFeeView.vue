<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { billState, monthName, percent, serviceFee, type Bill, type Entry, type ServiceFee } from '../api/settlement';
import { fen, minute } from '../lib/displayText';

/** What this site owes under its own commercial contract, and exactly what it reports for it. */
type Mine = Extract<ServiceFee, { issuing: false }>;
const answer = shallowRef<ServiceFee | null>(null), error = ref(''), done = ref(''), busy = ref(false);
const mine = computed(() => answer.value && !answer.value.issuing ? answer.value as Mine : null);
const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const term = computed(() => mine.value?.terms.find(row => row.from <= today) ?? mine.value?.terms.at(-1));
const detail = ref<{ bill: Bill; entries: readonly Entry[] | null } | null>(null);

async function run(work: () => Promise<ServiceFee>, said = '') {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { answer.value = await work(); done.value = !said || (!answer.value.issuing && answer.value.error) ? '' : said; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = false; }
}
async function show(bill: Bill) {
  detail.value = { bill, entries: null }; error.value = '';
  try { const entries = await serviceFee.entries(bill.month); if (detail.value?.bill.id === bill.id) detail.value = { bill, entries }; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有读到明细，请稍后再试。'; }
}
onMounted(() => run(serviceFee.load));
</script>

<template>
  <div class="rule-panel" data-service-fee>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!answer" type="button" class="quiet" @click="run(serviceFee.load)">重新读取</button></p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <p v-if="answer?.issuing" class="notice">本站是收取技术服务费的一方，客户的合同和账单在“结算中心”里。</p>
    <template v-if="mine">
      <section v-if="!mine.contract" class="card" data-none>
        <h3>本站不需要缴技术服务费</h3>
        <p>只有和数据提供方签了商业合同的网站才需要缴。本站没有合同，不会上报任何订单。</p>
        <p v-if="!mine.hasCode" class="muted">如果已经签了合同，请先到“系统管理 → 数据更新”里填写对方给的授权码。</p>
      </section>
      <template v-else>
        <section class="card" data-contract>
          <h3>{{ mine.contract.name }}</h3>
          <dl><dt>本站</dt><dd>{{ mine.contract.site }}</dd>
            <dt>现在的比例</dt><dd>{{ term ? `${term.tier}，${percent(term.rateBps)}` : '—' }}</dd>
            <dt>合同期</dt><dd>{{ mine.contract.startsOn }} 起{{ mine.contract.endsOn ? `，到 ${mine.contract.endsOn}` : '' }}</dd>
            <dt>最近上报</dt><dd>{{ mine.reportedAt ? minute(mine.reportedAt) : '还没有上报过' }}</dd></dl>
          <p v-if="mine.error" class="notice error" role="alert">上一次没有报成功：{{ mine.error }}</p>
          <div class="actions"><button type="button" class="primary" :disabled="busy" data-run @click="run(serviceFee.run, '已上报。')">{{ busy ? '正在上报…' : '现在上报' }}</button><span class="muted">平时每天自动上报一次，不用手动点。</span></div>
        </section>
        <section class="card">
          <h3>上报什么</h3>
          <p>只上报用户在本站用微信或支付宝真实付款的订单：订单号、金额、付款时间，以及退款。用余额支付和赠送的不算。</p>
          <p>不上报用户的姓名、手机号，也不上报买了什么。下面账单的“明细”就是上报的全部内容。</p>
        </section>
        <section v-if="detail" class="card" data-detail>
          <div class="toolbar-line"><h3>{{ monthName(detail.bill.month) }}，本站的订单</h3><button type="button" class="quiet" @click="detail = null">返回账单列表</button></div>
          <p v-if="!detail.entries" class="muted">正在读取…</p>
          <p v-else-if="!detail.entries.length" class="muted">这个月本站没有订单。</p>
          <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>时间</th><th>订单号</th><th>金额</th><th>比例</th><th>技术服务费</th></tr></thead>
            <tbody><tr v-for="entry in detail.entries" :key="entry.ref + entry.refund" data-entry><td>{{ minute(entry.at) }}</td><td>{{ entry.ref }}<small v-if="entry.refund">退款</small></td>
              <td>{{ fen(entry.amountFen) }}</td><td>{{ percent(entry.rateBps) }}</td><td>{{ fen(entry.feeFen) }}</td></tr></tbody></table></div>
        </section>
        <section v-else class="card">
          <h3>账单</h3>
          <p class="muted">每月 2 日出上个月的账单，一家公司的几个网站合在一张里。请按合同上的账户转账。</p>
          <p v-if="!mine.bills.length" class="muted">还没有账单。</p>
          <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>月份</th><th>订单</th><th>收入</th><th>应付</th><th>状态</th><th>操作</th></tr></thead>
            <tbody><tr v-for="bill in mine.bills" :key="bill.id" data-bill><td>{{ monthName(bill.month) }}</td><td>{{ bill.orders }} 笔</td><td>{{ fen(bill.incomeFen) }}</td><td>{{ fen(bill.totalFen) }}</td>
              <td>{{ bill.state === 'PAID' ? '已付款' : billState(bill) }}<small v-if="bill.state === 'DUE'">请在 {{ bill.dueOn }} 前付清</small></td>
              <td><button type="button" class="quiet" data-show @click="show(bill)">明细</button></td></tr></tbody></table></div>
        </section>
        <section v-if="mine.terms.some(term => term.dueFen)" class="card">
          <h3>授权费</h3>
          <ul class="history"><li v-for="term in mine.terms.filter(row => row.dueFen)" :key="term.from"><span>{{ term.from }} {{ term.tier }}：{{ fen(term.dueFen) }}<small>{{ term.paidOn ? `${term.paidOn} 已付款` : '对方还没有记为收款' }}</small></span></li></ul>
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-top: 1rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0; }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
small { display: block; color: var(--yhc-text-muted); }
</style>
