<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { accountText, billPage, billStates, dayTiers, energyText, fenOf, kwh, missingText, modeText, monthText, percent, priceFromText, tierNames, typed, yuan, type BillDetail, type BillState, type Tier } from '../../application/projectSale';

/** One 电费单: a draft can be filled in, one that is out only gets receipts and states. */
const props = defineProps<{ bill: BillDetail; canChange: boolean; today: string; busy: boolean }>();
const emit = defineEmits<{ send: [method: 'POST' | 'PUT', tail: string, body: Record<string, unknown>, said: string]; back: [] }>();
const terms = computed(() => props.bill.body.agreement), out = computed(() => ['ISSUED', 'CONFIRMED', 'DISPUTED'].includes(props.bill.state));
const asking = ref(''), note = ref(''), wrong = ref(''), copied = ref(''), money = reactive({ amount: '', day: props.today, note: '' });
const ask = (what: string) => { asking.value = what; note.value = wrong.value = ''; };
const day = (at: string) => new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' });

type How = 'LEDGER' | 'TOTAL' | 'TIERS';
const hand = ref<{ how: How; total: string; kwh: Record<Tier, string>; prices: Record<Tier, string>; surplus: string } | null>(null);
const blank = (values: Readonly<Partial<Record<Tier, string>>>) => Object.fromEntries([...dayTiers, 'ALL'].map(tier => [tier, values[tier as Tier] ?? ''])) as Record<Tier, string>;
function fill() {
  const { typed: before, energy } = props.bill.body;
  hand.value = { how: before.kwh ? before.kwh.ALL !== undefined ? 'TOTAL' : 'TIERS' : energy ? 'LEDGER' : 'TOTAL', total: before.kwh?.ALL ?? '', kwh: blank(before.kwh ?? {}), prices: blank(before.prices), surplus: before.surplusKwh ?? '' };
  wrong.value = '';
}
/** The periods whose grid price can be typed. */
const priced = computed<readonly Tier[]>(() => !hand.value || terms.value.mode === 'FIXED' ? [] : hand.value.how === 'TOTAL' ? ['ALL'] : hand.value.how === 'TIERS' ? dayTiers : props.bill.body.lines.map(line => line.tier));
function recount() {
  const now = hand.value!, prices: Partial<Record<Tier, string>> = {}, amounts: Partial<Record<Tier, string>> = {};
  let good = true;
  const read = (text: string, into: Partial<Record<Tier, string>>, tier: Tier, digits: number, most?: number) => { if (!String(text).trim()) return; const value = typed(text, digits, most); if (value === null) good = false; else into[tier] = value; };
  for (const tier of priced.value) read(now.prices[tier], prices, tier, 8, 1000);
  if (now.how === 'TOTAL') read(now.total, amounts, 'ALL', 3); else if (now.how === 'TIERS') for (const tier of dayTiers) read(now.kwh[tier], amounts, tier, 3);
  const surplus = String(now.surplus).trim() ? typed(now.surplus, 3) : null;
  wrong.value = !good || String(now.surplus).trim() && surplus === null ? '请填写 0 或更大的数字：电量最多三位小数，电价最多八位小数。' : now.how !== 'LEDGER' && !Object.keys(amounts).length ? '请填写电量。' : '';
  if (!wrong.value) emit('send', 'PUT', '', { kwh: now.how === 'LEDGER' ? null : amounts, surplusKwh: surplus, prices }, '已重新计算。');
}
const move = (state: BillState, said: string) => {
  if (state === 'DISPUTED' && !note.value.trim()) { wrong.value = '请写明对方有什么异议。'; return; }
  emit('send', 'POST', '/state', { state, note: note.value.trim() }, said);
};
function askMoney() { ask('money'); Object.assign(money, { amount: (props.bill.openFen / 100).toFixed(2), day: props.today, note: '' }); }
function receive() {
  const fen = fenOf(money.amount);
  wrong.value = !fen ? '请填写收到的金额，最多两位小数。' : fen > props.bill.openFen ? `还没有收的只有 ${yuan(props.bill.openFen)}，请核对金额。` : !money.day || money.day > props.today ? '收款日期不能晚于今天。' : '';
  if (!wrong.value) emit('send', 'POST', '/receipts', { amountFen: fen, day: money.day, note: money.note.trim() }, `已记收款 ${yuan(fen!)}。`);
}
function save() {
  const url = URL.createObjectURL(new Blob([billPage(props.bill)], { type: 'text/html;charset=utf-8' })), link = document.createElement('a');
  link.href = url; link.download = `${props.bill.projectName.replace(/[\\/:*?"<>|]/g, '')}-${monthText(props.bill.month)}电费单.html`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  copied.value = '电费单已保存到下载文件夹。双击打开后可以打印，或另存为 PDF 发给用电方。';
}
// Every answer brings the bill anew: what was open is done with.
watch(() => props.bill, () => { asking.value = wrong.value = copied.value = ''; hand.value = null; });
</script>

<template>
  <section class="card" data-bill>
    <header><h2>{{ monthText(bill.month) }}电费单　<span class="tag" :class="{ good: bill.state === 'CONFIRMED', near: bill.state === 'DISPUTED' }">{{ billStates[bill.state] }}</span> <span v-if="bill.byHand" class="tag near" data-bill-hand>含手工填写</span> <span v-if="bill.overdue" class="tag over">已到付款期限，未收齐</span></h2><button type="button" data-bill-back @click="emit('back')">返回电费结算</button></header>
    <dl class="tiles"><div><dt>应付合计</dt><dd data-bill-total>{{ bill.totalFen === null ? '还算不出' : yuan(bill.totalFen) }}</dd></div><template v-if="out"><div><dt>已收</dt><dd>{{ yuan(bill.receivedFen) }}</dd></div><div><dt>还没有收</dt><dd data-bill-open>{{ yuan(bill.openFen) }}</dd></div><div><dt>付款期限</dt><dd>{{ bill.dueOn }}</dd></div></template></dl>
    <dl class="facts"><div><dt>用电方</dt><dd>{{ terms.userName }}{{ terms.userContact ? `（${terms.userContact}）` : '' }}</dd></div><div><dt>计价方式</dt><dd>{{ modeText(terms) }}</dd></div><div v-if="bill.issuedOn"><dt>出单日期</dt><dd>{{ bill.issuedOn }}</dd></div>
      <div v-if="accountText(terms)"><dt>收款账户</dt><dd>{{ accountText(terms) }}</dd></div></dl>
    <div v-if="bill.body.lines.length || bill.body.surplus" class="scroll" tabindex="0" role="region" aria-label="电费明细"><table><thead><tr><th>项目</th><th>电量</th><th>{{ terms.mode === 'FIXED' ? '单价（元/度）' : '电网电价（元/度）' }}</th><th v-if="terms.mode === 'DISCOUNT'">折扣</th><th>{{ terms.mode === 'SAVING' ? '省下的电费' : '金额' }}</th></tr></thead>
      <tbody><tr v-for="line in bill.body.lines" :key="line.tier" :data-line="line.tier"><td>{{ tierNames[line.tier] }}</td><td>{{ kwh(line.wh) }}</td><td>{{ line.price ?? '—' }} <small v-if="line.price">{{ priceFromText(line) }}</small></td><td v-if="terms.mode === 'DISCOUNT'">{{ line.bps ? percent(line.bps) : '—' }}</td><td>{{ line.fen === null ? '—' : yuan(line.fen) }}</td></tr>
        <tr v-if="terms.mode === 'SAVING' && bill.body.savedFen !== null"><td colspan="3">合计省下 {{ yuan(bill.body.savedFen) }}，业主分得 {{ percent(terms.savingBps!) }}</td><td>{{ yuan(bill.body.energyFen!) }}</td></tr>
        <tr v-if="bill.body.surplus"><td>上网电量</td><td>{{ kwh(bill.body.surplus.wh) }}</td><td>{{ bill.body.surplus.price }} <small>约定</small></td><td v-if="terms.mode === 'DISCOUNT'"></td><td>{{ yuan(bill.body.surplus.fen) }}</td></tr></tbody></table></div>
    <p v-if="bill.body.energy" class="soft">{{ energyText(bill.body) }}</p>
    <ul v-if="bill.state === 'DRAFT' && bill.body.missing.length" class="note" data-bill-missing><li v-for="name in new Set(bill.body.missing)" :key="name">{{ missingText(name, bill.body) }}</li></ul>
    <p v-if="copied" class="done" role="status">{{ copied }}</p>

    <form v-if="hand" class="form" data-hand-form novalidate @submit.prevent="recount">
      <fieldset><legend>电量</legend><div class="choices"><label v-for="[key, title, words] in ([['LEDGER', '用电量台账', '按项目上传的发电记录算'], ['TOTAL', '填一个总数', '用电方这个月用了多少度光伏电'], ['TIERS', '分时段填', '按尖峰、高峰、平段、低谷分别填']] as const)" :key="key" class="choice" :class="{ chosen: hand.how === key }"><input v-model="hand.how" type="radio" name="hand-how" :value="key"><span><b>{{ title }}</b><small>{{ words }}</small></span></label></div>
        <div v-if="hand.how !== 'LEDGER'" class="pair"><label v-if="hand.how === 'TOTAL'">电量（度）<input v-model="hand.total" inputmode="decimal" data-hand-total></label><template v-else><label v-for="tier in dayTiers" :key="tier">{{ tierNames[tier] }}（度）<input v-model="hand.kwh[tier]" inputmode="decimal" placeholder="没有就不填" :data-hand-kwh="tier"></label></template></div></fieldset>
      <fieldset v-if="priced.length"><legend>电网电价</legend><p class="soft">{{ bill.body.pricesPublished ? '不填就用当月公布的电价。' : '没有查到当月公布的电价，请对照用电方的电费账单填写。' }}</p><div class="pair"><label v-for="tier in priced" :key="tier">{{ tierNames[tier] }}（元/度）<input v-model="hand.prices[tier]" inputmode="decimal" :data-hand-price="tier"></label></div></fieldset>
      <fieldset v-if="terms.surplusPrice !== null"><legend>上网电量</legend><div class="pair"><label>上网电量（度）<input v-model="hand.surplus" inputmode="decimal" placeholder="不填就用电量台账" data-hand-surplus></label></div></fieldset>
      <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
      <div class="actions"><button type="submit" class="library-primary" :disabled="busy">重新计算</button><button type="button" :disabled="busy" @click="hand = null">取消</button></div></form>

    <template v-else>
      <div class="actions"><button v-if="bill.state !== 'DRAFT' || bill.totalFen !== null" type="button" :class="{ 'library-primary': out && !canChange }" data-bill-save @click="save">导出电费单</button>
        <template v-if="canChange && bill.state === 'DRAFT'"><button type="button" class="library-primary" :disabled="busy || bill.totalFen === null" data-bill-issue @click="ask('issue')">出单</button><button type="button" data-bill-fill @click="fill">手工填写</button><button type="button" :disabled="busy" data-bill-again @click="emit('send', 'PUT', '', { ...bill.body.typed }, '已按现在的台账和电价重新计算。')">重新计算</button></template>
        <template v-else-if="canChange && out"><button v-if="bill.openFen" type="button" class="library-primary" data-bill-receive @click="askMoney">记收款</button><button v-if="bill.state !== 'CONFIRMED'" type="button" :disabled="busy" data-bill-confirm @click="move('CONFIRMED', '已标为用电方已确认。')">用电方已确认</button><button v-if="bill.state !== 'DISPUTED'" type="button" data-bill-dispute @click="ask('dispute')">有异议</button>
          <button type="button" data-bill-invoice @click="ask('invoice'); note = bill.invoiceNote">{{ bill.invoicedOn ? '修改开票' : '标为已开票' }}</button></template>
        <button v-if="canChange && bill.state !== 'VOID'" type="button" data-bill-void @click="ask('void')">作废</button></div>
      <p v-if="asking === 'issue'" class="ask"><span>出单后，电量、电价和金额都不能再改；要改只能作废重开。付款期限是出单后 {{ terms.payDays }} 天。出单后请导出电费单，发给用电方。</span><button type="button" class="library-primary" :disabled="busy" data-bill-issue-sure @click="move('ISSUED', '已出单。请导出电费单，发给用电方。')">确定出单</button><button type="button" @click="ask('')">取消</button></p>
      <form v-else-if="asking === 'money'" class="ask" data-money-form novalidate @submit.prevent="receive"><span>收到用电方付的电费，在这里记一笔。可以分几次记。</span><label>金额（元）<input v-model="money.amount" inputmode="decimal" data-money-amount></label><label>收款日期<input v-model="money.day" type="date" :max="today" data-money-day></label><label>备注<input v-model="money.note" maxlength="200" placeholder="可以不填"></label><button type="submit" class="library-primary" :disabled="busy">保存收款</button><button type="button" @click="ask('')">取消</button></form>
      <form v-else-if="asking === 'dispute'" class="ask" @submit.prevent="move('DISPUTED', '已标为有异议。')"><label>对方的意见<input v-model="note" maxlength="300" placeholder="例如：电量和电表对不上" data-bill-note></label><button type="submit" class="library-primary" :disabled="busy" data-bill-dispute-sure>保存</button><button type="button" @click="ask('')">取消</button></form>
      <form v-else-if="asking === 'invoice'" class="ask" @submit.prevent="emit('send', 'PUT', '/invoice', { invoiced: true, note: note.trim() }, '已保存开票情况。')"><span>这里只做标记，不会开出发票。</span><label>备注<input v-model="note" maxlength="200" placeholder="例如：发票号码，可以不填"></label><button type="submit" class="library-primary" :disabled="busy" data-bill-invoice-sure>已开票</button><button v-if="bill.invoicedOn" type="button" :disabled="busy" @click="emit('send', 'PUT', '/invoice', { invoiced: false, note: '' }, '已取消开票标记。')">取消开票标记</button><button type="button" @click="ask('')">取消</button></form>
      <form v-else-if="asking === 'void'" class="ask" @submit.prevent="move('VOID', '已作废。这个月可以重新出单。')"><span>{{ bill.receivedFen ? '这张电费单已经记了收款。请先在下面冲销收款，再作废。' : '作废后这张单仍然保留，可以查看；这个月可以重新出单。' }}</span><template v-if="!bill.receivedFen"><label>原因<input v-model="note" maxlength="300" placeholder="可以不填"></label><button type="submit" class="danger" :disabled="busy" data-bill-void-sure>确定作废</button></template><button type="button" @click="ask('')">取消</button></form>
      <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
    </template>
  </section>

  <section v-if="bill.receipts.length" class="card" data-receipts><h2>收款记录</h2>
    <ul class="list"><li v-for="row in bill.receipts" :key="row.id"><span class="what" :class="{ gone: row.takenBack || row.back }"><b>{{ yuan(row.fen) }}</b>　{{ row.day }}{{ row.note ? `　${row.note}` : '' }}</span><span v-if="row.back" class="tag">冲销</span><span v-else-if="row.takenBack" class="tag">已冲销</span>
      <span v-else-if="canChange" class="actions"><template v-if="asking === row.id">记错了？冲销后会多一笔相反的记录，分给出资方的也一起冲回。<button type="button" class="danger" :disabled="busy" data-receipt-back-sure @click="emit('send', 'POST', `/receipts/${row.id}/back`, { note: '' }, '已冲销这笔收款。')">冲销</button><button type="button" @click="ask('')">取消</button></template><button v-else type="button" data-receipt-back @click="ask(row.id)">冲销</button></span></li></ul></section>
  <section class="card"><h2>经过</h2><ul class="list"><li v-for="(row, at) in bill.events" :key="at"><span class="what"><b>{{ billStates[row.state] }}</b>{{ row.note ? `：${row.note}` : '' }}</span><small>{{ day(row.at) }}</small></li><li v-if="bill.invoicedOn"><span class="what"><b>已开票</b>{{ bill.invoiceNote ? `：${bill.invoiceNote}` : '' }}</span><small>{{ bill.invoicedOn }}</small></li></ul></section>
</template>

<style scoped src="./sale.css"></style>
<style scoped>ul.note { display: grid; gap: 4px; margin: 0; padding-left: 28px; }</style>
