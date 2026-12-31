<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue';
import type { BuildPort } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';
import { accountText, billStates, bpsOf, fenOf, modeText, monthText, percent, priceKeyText, saleFault, yuan, type Agreement, type BillDetail, type ProjectSale, type SaleParty } from '../../application/projectSale';
import SaleBill from './SaleBill.vue';
import SaleTerms from './SaleTerms.vue';

/** 电费结算 of one project: what was agreed, the bill of every month, and what everybody gets. Mounted anew for every project and every account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort }>();
const emit = defineEmits<{ back: [] }>();
const answer = shallowRef<ProjectSale | null>(null), bill = shallowRef<BillDetail | null>(null), busy = ref(false), fault = ref(''), done = ref(''), wrong = ref('');
const editing = ref(false), older = ref(false), allBills = ref(false), asking = ref(''), copied = ref(false);

async function run(method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', tail = '', body?: Record<string, unknown>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = wrong.value = '';
  try { const next = await props.port.sale(props.project.id, method, tail, body); answer.value = next; if (next.bill) bill.value = next.bill; done.value = said; asking.value = ''; return true; }
  catch (reason) { fault.value = saleFault(reason); return false; }
  finally { busy.value = false; }
}
async function open(id: string) {
  if (busy.value) return;
  busy.value = true; fault.value = done.value = '';
  try { bill.value = (await props.port.saleBill(props.project.id, id)).bill; } catch (reason) { fault.value = saleFault(reason); } finally { busy.value = false; }
}
const current = computed(() => answer.value?.agreements.find(row => row.id === answer.value!.currentAgreement) ?? null), latest = computed(() => answer.value?.agreements.at(-1) ?? null);
const others = computed(() => (answer.value?.agreements ?? []).filter(row => row !== current.value).reverse());
const facts = (terms: Agreement) => ([['用电方', terms.userName + (terms.userContact ? `（${terms.userContact}）` : '')], ['计价方式', modeText(terms)], ['电网电价', terms.mode === 'FIXED' ? '' : terms.priceKey ? priceKeyText(terms.priceKey) : '没有选，出单时手工填写'],
  ['上网电价', terms.surplusPrice ? `${terms.surplusPrice} 元/度` : ''], ['出单和付款', `每月 ${terms.billDay} 号出上月的单，出单后 ${terms.payDays} 天内付款`], ['收款账户', accountText(terms) || '没有填写']] as const).filter(([, text]) => text);
const bills = computed(() => (answer.value?.bills ?? []).filter(row => row.state !== 'VOID' || allBills.value)), voids = computed(() => (answer.value?.bills ?? []).filter(row => row.state === 'VOID').length);
const rate = (received: number, billed: number) => billed ? `${(received / billed * 100).toFixed(1)}%` : '—';
const make = (month: string) => run('POST', '/bills', { month }, `${monthText(month)}的电费单草稿已生成，核对后出单。`);

// 出资和分配. A change is a new version; what was divided already stays.
interface ShareForm { fromDay: string; parties: { id: string | null; name: string; share: string }[]; deductions: { name: string; way: 'FEN' | 'BPS'; amount: string }[] }
const share = ref<ShareForm | null>(null), named = (id: string) => answer.value?.parties.find(row => row.id === id)?.name ?? '';
const shares = computed(() => { const rows = answer.value?.shares ?? []; return rows.filter(row => row.fromDay <= answer.value!.today).at(-1) ?? rows.at(-1) ?? null; });
const total = computed(() => (share.value?.parties ?? []).reduce((sum, row) => sum + (bpsOf(row.share) ?? 0), 0));
function editShares() {
  const now = answer.value!.shares.at(-1);
  wrong.value = done.value = '';
  share.value = reactive<ShareForm>({ fromDay: now ? answer.value!.today : answer.value!.agreements[0]?.fromDay ?? answer.value!.today,
    parties: now ? now.parties.map(row => ({ id: row.party, name: named(row.party), share: String(row.bps / 100) })) : [{ id: null, name: '', share: '' }, { id: null, name: '', share: '' }],
    deductions: (now?.deductions ?? []).map(row => ({ name: row.name, way: row.fen ? 'FEN' as const : 'BPS' as const, amount: String((row.fen ?? row.bps!) / 100) })) });
}
async function saveShares() {
  const now = share.value!, parties = now.parties.map(row => ({ id: row.id, name: row.name.trim(), bps: bpsOf(row.share) })), deductions = now.deductions.map(row => ({ name: row.name.trim(), [row.way === 'FEN' ? 'fen' : 'bps']: row.way === 'FEN' ? fenOf(row.amount) : bpsOf(row.amount) }));
  wrong.value = !now.fromDay ? '请选择从哪天起。' : parties.some(row => !row.name) ? '请填写每个出资方的名称。' : parties.some(row => !row.bps) ? '比例请填写大于 0 的数字，最多两位小数。' : total.value !== 10000 ? `比例加起来要正好 100%，现在是 ${percent(total.value)}。`
    : deductions.some(row => !row.name || !(row.fen || row.bps)) ? '每一项扣除都要填写名称和金额或比例。' : new Set(deductions.map(row => row.name)).size !== deductions.length ? '扣除项的名称不能重复。'
    : deductions.reduce((sum, row) => sum + Number(row.bps ?? 0), 0) > 10000 ? '按比例扣除的加起来不能超过 100%。' : '';
  if (!wrong.value && await run('POST', '/shares', { fromDay: now.fromDay, parties, deductions }, '分配比例已保存。')) share.value = null;
}
const left = (row: SaleParty) => row.dueFen - row.paidFen;
const pay = reactive({ amount: '', day: '', note: '' });
function askPay(row: SaleParty) { asking.value = `pay:${row.id}`; wrong.value = ''; Object.assign(pay, { amount: (left(row) / 100).toFixed(2), day: answer.value!.today, note: '' }); }
function payOut(row: SaleParty) {
  const fen = fenOf(pay.amount);
  wrong.value = !fen ? '请填写付出的金额，最多两位小数。' : fen > left(row) ? `还应付的只有 ${yuan(left(row))}，请核对金额。` : !pay.day || pay.day > answer.value!.today ? '付款日期不能晚于今天。' : '';
  if (!wrong.value) void run('POST', `/parties/${row.id}/payouts`, { amountFen: fen, day: pay.day, note: pay.note.trim() }, `已记付给「${row.name}」${yuan(fen!)}。`);
}
async function invite(row: SaleParty) { copied.value = false; if (await run('POST', `/parties/${row.id}/code`)) asking.value = `code:${row.id}`; }
async function copy() { try { await navigator.clipboard.writeText(answer.value!.invite!.code); copied.value = true; } catch { /* It can be read and typed. */ } }
const months = computed(() => [...new Set((answer.value?.split ?? []).map(row => row.month))].map(month => ({ month, rows: answer.value!.split.filter(row => row.month === month) })));
void run();
</script>

<template>
  <div class="sale" data-sale>
    <header class="library-heading"><div><h1>电费结算</h1><p>{{ project.name }}　{{ project.code }}</p></div><button type="button" data-sale-back @click="emit('back')">返回项目档案</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="run()">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <p v-if="!answer && busy" role="status">正在读取…</p>
    <SaleBill v-if="answer && bill" :key="bill.id" :bill="bill" :can-change="answer.canChange" :today="answer.today" :busy="busy" @back="bill = null; done = fault = ''" @send="(method, tail, body, said) => run(method, `/bills/${bill!.id}${tail}`, body, said)" />

    <template v-else-if="answer">
      <p v-if="answer.retired" class="card">项目已经退役，只能查看。</p>
      <p v-if="answer.accountOld && answer.canChange" class="note" role="alert" data-account-old>项目换过业主，约定里还是原业主的收款账户。请先修改约定，确认您的收款账户，再出单。</p>
      <section v-if="!answer.agreements.length" class="card" data-section="terms"><h2>先填写结算约定</h2><p>写清卖给谁、电费怎么算、付到哪个账户。之后每个月按约定出一张电费单，用电方直接付给业主，钱不经过平台。</p>
        <SaleTerms v-if="editing" :project="project.id" :port="port" :before="null" :today="answer.today" :busy="busy" @save="async body => { if (await run('POST', '/agreements', body, '结算约定已保存，可以出电费单了。')) editing = false; }" @cancel="editing = false" />
        <div v-else-if="answer.canChange" class="actions"><button type="button" class="library-primary" data-terms-new @click="editing = true">填写约定</button></div><p v-else class="soft">还没有填写。由项目业主或团队负责人、管理员填写。</p></section>

      <template v-else>
        <section v-if="answer.years.length" class="card" data-section="years"><h2>各年汇总</h2><dl v-for="row in answer.years" :key="row.year" class="tiles"><div><dt>年份</dt><dd>{{ row.year }}</dd></div><div><dt>已出单</dt><dd>{{ yuan(row.billedFen) }}</dd></div><div><dt>已收</dt><dd>{{ yuan(row.receivedFen) }}</dd></div><div><dt>收款率</dt><dd>{{ rate(row.receivedFen, row.billedFen) }}</dd></div></dl></section>

        <section class="card" data-section="bills"><h2>每月电费单</h2>
          <div v-if="answer.canChange && answer.waiting.length" class="ask" data-waiting><span>{{ answer.waiting.length === 1 ? '这个月可以出单了：' : `有 ${answer.waiting.length} 个月还没有出单：` }}</span><button v-for="month in answer.waiting.slice(-6)" :key="month" type="button" class="library-primary" :disabled="busy" :data-make="month" @click="make(month)">生成{{ monthText(month) }}电费单</button><small v-if="answer.waiting.length > 6">更早的，出完这几个月以后会显示。</small></div>
          <p v-if="!bills.length" class="soft">还没有电费单。{{ answer.waiting.length ? '' : `每月 ${current?.billDay ?? 5} 号起可以出上个月的单。` }}</p>
          <ul class="list"><li v-for="row in bills" :key="row.id" :data-bill-row="row.id"><span class="what"><b>{{ monthText(row.month) }}</b>　{{ row.totalFen === null ? '还缺内容' : yuan(row.totalFen) }}<small v-if="row.receivedFen">　已收 {{ yuan(row.receivedFen) }}</small></span>
            <span v-if="row.overdue" class="tag over">逾期，还差 {{ yuan(row.openFen) }}</span><span v-else-if="row.openFen && row.receivedFen" class="tag near">还差 {{ yuan(row.openFen) }}</span><span v-else-if="row.openFen === 0 && row.issuedOn && row.state !== 'VOID'" class="tag good">已收齐</span><span class="tag" :class="{ good: row.state === 'CONFIRMED', near: row.state === 'DISPUTED' }">{{ billStates[row.state] }}</span><span v-if="row.invoicedOn" class="tag">已开票</span><button type="button" :disabled="busy" @click="open(row.id)">打开</button></li></ul>
          <button v-if="voids" type="button" class="plain" @click="allBills = !allBills">{{ allBills ? '不看作废的' : `查看作废的 ${voids} 张` }}</button></section>

        <section class="card" data-section="terms"><header><h2>结算约定</h2><button v-if="answer.canChange && !editing" type="button" data-terms-edit @click="editing = true">修改约定</button></header>
          <SaleTerms v-if="editing" :project="project.id" :port="port" :before="latest" :today="answer.today" :busy="busy" @save="async body => { if (await run('POST', '/agreements', body, '新的约定已保存。已经出的电费单不受影响。')) editing = false; }" @cancel="editing = false" />
          <template v-else><p class="soft">{{ current!.fromDay }} 起</p><dl class="facts"><div v-for="[name, text] in facts(current!)" :key="name"><dt>{{ name }}</dt><dd>{{ text }}</dd></div></dl>
            <template v-if="others.length"><button type="button" class="plain" @click="older = !older">{{ older ? '收起其他约定' : `查看其他 ${others.length} 版约定` }}</button><ul v-if="older" class="list"><li v-for="row in others" :key="row.id"><span class="what"><b>{{ row.fromDay }} 起</b>　{{ modeText(row) }}<small>　用电方：{{ row.userName }}</small></span></li></ul></template></template></section>

        <section class="card" data-section="shares"><header><h2>出资和分配</h2><button v-if="answer.canChange && !share" type="button" data-share-edit @click="editShares">{{ answer.shares.length ? '修改比例' : '填写出资方' }}</button></header>
          <p v-if="!answer.shares.length && !share" class="soft">几方一起出资时，把各方比例写在这里。每收到一笔电费，自动算出各方应得多少。只有您一个人出资就不用填。</p>
          <p v-if="answer.unsplitFen && !share" class="note">有 {{ yuan(answer.unsplitFen) }} 收款还没有分配，{{ answer.shares.length ? '因为它所在的月份早于分配比例的生效日期。' : '填写出资方后会自动分配。' }}</p>
          <form v-if="share" class="form" data-share-form novalidate @submit.prevent="saveShares">
            <div class="pair"><label>从哪天起<input v-model="share.fromDay" type="date" data-share-from><small>一个月按月末那天的比例分；已经分过的不变</small></label></div>
            <fieldset><legend>出资方</legend><div v-for="(row, at) in share.parties" :key="at" class="pair" :data-share-row="at"><label>名称<input v-model="row.name" maxlength="60" data-share-name></label><label>比例（%）<input v-model="row.share" inputmode="decimal" data-share-bps></label><button v-if="share.parties.length > 1" type="button" class="take" @click="share.parties.splice(at, 1)">移除</button></div>
              <div class="actions"><button v-if="share.parties.length < 20" type="button" data-share-more @click="share.parties.push({ id: null, name: '', share: '' })">添加出资方</button><span :class="total === 10000 ? 'soft' : 'fault'" data-share-total>合计 {{ percent(total) }}</span></div></fieldset>
            <fieldset><legend>分配前先扣除</legend><p class="soft">例如运维费、还贷。固定金额是每个月扣这么多，不够扣时从当月下一笔收款接着扣。没有就不填。</p>
              <div v-for="(row, at) in share.deductions" :key="at" class="pair" :data-cut-row="at"><label>名称<input v-model="row.name" maxlength="30" data-cut-name></label><label>怎么扣<select v-model="row.way" data-cut-way><option value="FEN">每月固定金额（元）</option><option value="BPS">按收款的比例（%）</option></select></label><label>{{ row.way === 'FEN' ? '金额（元）' : '比例（%）' }}<input v-model="row.amount" inputmode="decimal" data-cut-amount></label><button type="button" class="take" @click="share.deductions.splice(at, 1)">移除</button></div>
              <div v-if="share.deductions.length < 10" class="actions"><button type="button" data-cut-more @click="share.deductions.push({ name: '', way: 'FEN', amount: '' })">添加扣除项</button></div></fieldset>
            <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p><div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存比例</button><button type="button" :disabled="busy" @click="share = null">取消</button></div></form>
          <template v-else-if="shares">
            <p class="soft">{{ shares.fromDay }} 起<template v-if="shares.deductions.length">。分配前先扣：{{ shares.deductions.map(row => `${row.name} ${row.fen ? `每月 ${yuan(row.fen)}` : percent(row.bps!)}`).join('，') }}</template></p>
            <ul class="list"><li v-for="row in answer.parties.filter(row => row.dueFen || row.linked || shares!.parties.some(one => one.party === row.id))" :key="row.id" :data-party="row.id"><span class="what"><b>{{ row.name }}</b>　{{ percent(shares.parties.find(one => one.party === row.id)?.bps ?? 0) }}<small>　应得 {{ yuan(row.dueFen) }}，已付 {{ yuan(row.paidFen) }}</small></span>
              <span v-if="left(row) > 0" class="tag near">还应付 {{ yuan(left(row)) }}</span><span v-else-if="left(row) < 0" class="tag over">多付了 {{ yuan(-left(row)) }}</span><span v-if="row.linked" class="tag good">已关联账号</span>
              <span v-if="answer.canChange" class="actions"><button v-if="left(row) > 0" type="button" data-pay @click="askPay(row)">记付款</button><button v-if="row.linked" type="button" data-unlink @click="asking = `unlink:${row.id}`">取消关联</button><button v-else type="button" :disabled="busy" data-invite @click="invite(row)">{{ row.codeUntil ? '重新生成邀请码' : '邀请查看' }}</button></span>
              <form v-if="asking === `pay:${row.id}`" class="ask wide" data-pay-form novalidate @submit.prevent="payOut(row)"><span>您把钱付给「{{ row.name }}」以后，在这里记一笔。</span><label>金额（元）<input v-model="pay.amount" inputmode="decimal" data-pay-amount></label><label>付款日期<input v-model="pay.day" type="date" :max="answer.today"></label><label>备注<input v-model="pay.note" maxlength="200" placeholder="可以不填"></label><button type="submit" class="library-primary" :disabled="busy">保存付款</button><button type="button" @click="asking = ''">取消</button><p v-if="wrong" class="fault" role="alert">{{ wrong }}</p></form>
              <p v-if="asking === `code:${row.id}` && answer.invite" class="ask wide" data-invite-code><span>邀请码：<b class="code">{{ answer.invite.code }}</b><br>只显示这一次，请现在复制发给「{{ row.name }}」。对方在“项目档案 → 我出资的项目”里填写，7 天内有效。对方只能看到自己的应得和已付，以及已出的电费单，看不到收款账户和其他出资方。</span><button type="button" class="library-primary" @click="copy">{{ copied ? '已复制' : '复制' }}</button><button type="button" @click="asking = ''">好了</button></p>
              <p v-if="asking === `unlink:${row.id}`" class="ask wide">取消后，对方不能再查看。应得和已付的记录不变。<button type="button" class="danger" :disabled="busy" data-unlink-sure @click="run('DELETE', `/parties/${row.id}/link`, undefined, '已取消关联。')">取消关联</button><button type="button" @click="asking = ''">返回</button></p></li></ul>
            <details v-if="months.length"><summary>每月分配明细</summary><ul class="list"><li v-for="row in months" :key="row.month" :data-split="row.month"><b>{{ monthText(row.month) }}</b><span class="what">{{ row.rows.map(one => `${one.party ? named(one.party) : `扣除 ${one.deduction}`} ${yuan(one.fen)}`).join('，') }}</span></li></ul></details>
            <details v-if="answer.payouts.length" data-payouts><summary>付款记录</summary><ul class="list"><li v-for="row in answer.payouts" :key="row.id"><span class="what" :class="{ gone: row.back || row.takenBack }">{{ named(row.party) }}　<b>{{ yuan(row.fen) }}</b>　{{ row.day }}{{ row.note ? `　${row.note}` : '' }}</span><span v-if="row.back" class="tag">冲销</span><span v-else-if="row.takenBack" class="tag">已冲销</span>
              <template v-else-if="answer.canChange"><span v-if="asking === row.id" class="actions">记错了？冲销后会多一笔相反的记录。<button type="button" class="danger" :disabled="busy" data-payout-back-sure @click="run('POST', `/parties/${row.party}/payouts/${row.id}/back`, { note: '' }, '已冲销这笔付款。')">冲销</button><button type="button" @click="asking = ''">取消</button></span><button v-else type="button" data-payout-back @click="asking = row.id">冲销</button></template></li></ul></details>
          </template></section>
      </template>
    </template>
  </div>
</template>

<style scoped src="./sale.css"></style>
<style scoped>.wide { flex: 1 1 100%; } .take { align-self: end; justify-self: start; min-height: 36px; } summary { cursor: pointer; color: #245ba7; }</style>
