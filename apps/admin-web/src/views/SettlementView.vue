<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { billState, monthName, percent, settlement, toFen, turningFen, type Contract, type Entry, type OwnedBill, type Settlement, type Term, type Tier } from '../api/settlement';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { fen, minute } from '../lib/displayText';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

/** 结算中心: what customers with a commercial contract owe. Nothing here moves money; payments are written down by the owner. */
type Issuing = Extract<Settlement, { issuing: true }>;
const emit = defineEmits<{ guard: [value: boolean] }>();
const answer = shallowRef<Settlement | null>(null), error = ref(''), done = ref(''), busy = ref(false);
const saved = computed(() => answer.value?.issuing ? answer.value as Issuing : null);
const open = computed(() => saved.value?.bills.filter(bill => bill.state === 'DUE' && !bill.sample) ?? []);
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => {
  const value = saved.value;
  return [
    { key: 'rule', title: '收费规则', icon: 'finance', text: '授权费和技术服务费比例的几个档位，账单几天内付清', ...value ? value.rule.tiers.length ? { state: `${value.rule.tiers.length} 个档位` } : { state: '还没有填写', todo: true } : {} },
    { key: 'contracts', title: '客户合同', icon: 'company', text: '哪家公司签了哪一档，名下有哪些网站', ...value ? { state: value.contracts.some(row => !row.sample) ? `${value.contracts.filter(row => !row.sample).length} 家客户` : value.contracts.length ? '只有示例客户' : '还没有客户' } : {} },
    { key: 'bills', title: '技术服务费账单', icon: 'billing', text: '每家客户每月一张，记下收款和发票号', ...value ? open.value.length ? { state: `${open.value.length} 张待收款，共 ${fen(open.value.reduce((sum, bill) => sum + bill.totalFen, 0))}`, todo: open.value.some(bill => bill.overdue) } : { state: '没有待收款的账单' } : {} },
  ];
}));

async function run(work: () => Promise<Settlement>, said = '') {
  if (busy.value) return false;
  busy.value = true; error.value = ''; done.value = '';
  try { answer.value = await work(); done.value = said; return true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
onMounted(() => run(settlement.load));
watch(part, () => { error.value = done.value = ''; });

// 收费规则
const ruleForm = reactive({ tiers: [] as { name: string; licence: string; rate: string }[], dueDays: 15, carry: '100', minimum: '0', stopDays: 30, waitDays: 10 });
const ruleOpen = ref(false);
function editRule() {
  const rule = saved.value!.rule;
  Object.assign(ruleForm, { tiers: rule.tiers.map(tier => ({ name: tier.name, licence: String(tier.licenceFen / 100), rate: String(tier.rateBps / 100) })), dueDays: rule.dueDays, carry: String(rule.carryFen / 100), minimum: String(rule.minimumBps / 100), stopDays: rule.stopDays, waitDays: rule.waitDays });
  if (!ruleForm.tiers.length) ruleForm.tiers.push({ name: '', licence: '', rate: '' });
  ruleOpen.value = true;
}
const typedTiers = computed<Tier[] | null>(() => {
  const rows = ruleForm.tiers.map(row => ({ name: row.name.trim(), licenceFen: toFen(row.licence), rateBps: toFen(row.rate) }));
  return rows.length && rows.every(row => row.name && row.licenceFen !== null && row.rateBps !== null && row.rateBps <= 3000) && new Set(rows.map(row => row.name)).size === rows.length ? rows as Tier[] : null;
});
const turning = (tiers: readonly Tier[]) => tiers.slice(1).map((tier, index) => ({ from: tiers[index]!.name, to: tier.name, fen: turningFen(tiers[index]!, tier) })).filter(row => row.fen !== null);
const saveRule = async () => {
  const carryFen = toFen(ruleForm.carry), minimumBps = toFen(ruleForm.minimum);
  if (minimumBps === null || minimumBps > 10000) { error.value = '每年保底的比例请填 0 到 100 之间的数，0 表示不设保底。'; return; }
  if (!typedTiers.value || carryFen === null) { error.value = '每一档都要填名称、授权费和比例，名称不能重复，比例不超过 30%。'; return; }
  if (await run(() => settlement.rule({ tiers: typedTiers.value!, dueDays: ruleForm.dueDays, carryFen, minimumBps, stopDays: ruleForm.stopDays, waitDays: ruleForm.waitDays, expectedRevision: saved.value!.rule.revision }), '已保存。已签的合同不受影响，新签和换档时用新的档位。')) ruleOpen.value = false;
};

// 客户合同
const creating = ref(false), form = reactive({ name: '', grantIds: [] as string[], tier: '', startsOn: '', note: '' });
const changing = ref<{ id: string; name: string; endsOn: string; note: string; revision: number } | null>(null);
const upgrading = ref<{ id: string; tier: string; fromDay: string } | null>(null), adding = ref<{ id: string; grantId: string } | null>(null);
const paying = ref<{ kind: 'term' | 'bill'; id: string; day: string; title: string; paidOn: string; receipt: string; invoiceNo: string } | null>(null);
const stopping = ref('');
const stop = async (id: string) => { if (await run(() => settlement.stop(id), '已停用这家客户的数据更新。')) stopping.value = ''; };
const tierNamed = (name: string) => saved.value!.rule.tiers.find(tier => tier.name === name);
const current = (contract: Contract): Term | undefined => contract.terms.find(term => term.from <= saved.value!.today) ?? contract.terms.at(-1);
const coming = (contract: Contract) => contract.terms.find(term => term.from > saved.value!.today);
function startNew() { Object.assign(form, { name: '', grantIds: [], tier: saved.value!.rule.tiers[0]?.name ?? '', startsOn: saved.value!.today, note: '' }); creating.value = true; done.value = error.value = ''; }
const create = async () => { if (await run(() => settlement.create({ name: form.name.trim(), grantIds: [...form.grantIds], tier: tierNamed(form.tier)!, startsOn: form.startsOn, note: form.note.trim() }), '合同已建立。对方的网站明天起每天自动上报一次订单。')) creating.value = false; };
const change = async () => { const row = changing.value!; if (await run(() => settlement.change(row.id, { name: row.name.trim(), endsOn: row.endsOn || null, note: row.note.trim(), expectedRevision: row.revision }), '已保存。')) changing.value = null; };
const upgrade = async () => { const row = upgrading.value!; if (await run(() => settlement.term(row.id, row.fromDay, tierNamed(row.tier)!), '已换档。从开始日起的订单按新比例计算，之前的不变。')) upgrading.value = null; };
const addSite = async () => { const row = adding.value!; if (await run(() => settlement.addSite(row.id, row.grantId), '已加入。')) adding.value = null; };
const pay = async () => {
  const row = paying.value!, payment = { paidOn: row.paidOn || null, receipt: row.receipt.trim(), invoiceNo: row.invoiceNo.trim() };
  if (await run(() => row.kind === 'bill' ? settlement.billPaid(row.id, payment) : settlement.licencePaid(row.id, row.day, payment), payment.paidOn ? '已记为收款。' : '已改回未收款。')) paying.value = null;
};
const payTerm = (contract: Contract, term: Term) => { paying.value = { kind: 'term', id: contract.id, day: term.from, title: `${contract.name}的授权费 ${fen(term.dueFen)}`, paidOn: term.paidOn ?? saved.value!.today, receipt: term.receipt, invoiceNo: term.invoiceNo }; };
const payBill = (bill: OwnedBill) => { paying.value = { kind: 'bill', id: bill.id, day: '', title: `${bill.name} ${monthName(bill.month)}的账单 ${fen(bill.totalFen)}`, paidOn: bill.paidOn ?? saved.value!.today, receipt: bill.receipt, invoiceNo: bill.invoiceNo }; };
const tomorrow = computed(() => { const day = new Date(saved.value!.today + 'T00:00:00Z'); day.setUTCDate(day.getUTCDate() + 1); return day.toISOString().slice(0, 10); });

// 账单
const detail = ref<{ bill: OwnedBill; entries: readonly Entry[] | null } | null>(null);
async function show(bill: OwnedBill) {
  detail.value = { bill, entries: null }; error.value = '';
  try { const entries = await settlement.entries(bill.contractId, bill.month); if (detail.value?.bill.id === bill.id) detail.value = { bill, entries }; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有读到明细，请稍后再试。'; }
}
watch([ruleOpen, creating, changing, upgrading, adding, paying, busy], () => emit('guard', ruleOpen.value || creating.value || !!changing.value || !!upgrading.value || !!adding.value || !!paying.value || busy.value));
</script>

<template>
  <div class="rule-panel" data-settlement>
    <p v-if="answer && !answer.issuing" class="notice">这个网站不对外收取技术服务费。本站要缴的技术服务费在“本站的技术服务费”里查看。</p>
    <PageCards v-if="saved && !part" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!answer" type="button" class="quiet" @click="run(settlement.load)">重新读取</button></p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>

    <form v-if="saved && paying" class="card" data-pay @submit.prevent="pay">
      <h3>{{ paying.title }}</h3>
      <div class="fields"><label>收款日期<input v-model="paying.paidOn" type="date" :max="saved.today"><small>清空日期再保存，就改回未收款</small></label>
        <label>收款凭证<input v-model="paying.receipt" maxlength="80" placeholder="例如：招行 4 月 10 日转账"></label><label>发票号<input v-model="paying.invoiceNo" maxlength="80"></label></div>
      <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" :disabled="busy" @click="paying = null">取消</button></div>
    </form>

    <template v-if="saved">
      <PagePart :active="part === 'rule'">
        <section v-if="!ruleOpen" class="card" data-rule>
          <h3>档位</h3>
          <p v-if="!saved.rule.tiers.length" class="muted">还没有填写档位。程序里不带任何价格，请按您定的价格填写，之后才能建合同和生成示例客户。</p>
          <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>档位</th><th>授权费</th><th>技术服务费比例</th></tr></thead>
            <tbody><tr v-for="tier in saved.rule.tiers" :key="tier.name"><td>{{ tier.name }}</td><td>{{ fen(tier.licenceFen) }}</td><td>{{ percent(tier.rateBps) }}</td></tr></tbody></table></div>
          <p v-for="row in turning(saved.rule.tiers)" :key="row.to" class="muted">累计收入超过 {{ fen(row.fen) }} 的客户，选“{{ row.to }}”比“{{ row.from }}”划算。</p>
          <dl><dt>付款期限</dt><dd>账单出来后 {{ saved.rule.dueDays }} 天内</dd><dt>小额账单</dt><dd>不到 {{ fen(saved.rule.carryFen) }} 的并入下个月</dd>
            <dt>每年保底</dt><dd>{{ saved.rule.minimumBps ? `从第二年起，全年技术服务费不到授权费的 ${percent(saved.rule.minimumBps)} 时补足` : '不设保底' }}</dd>
            <dt>出账时间</dt><dd>客户的网站都报完上月的订单就出账；有网站一直没报的，月底后最多等 {{ saved.rule.waitDays }} 天</dd>
            <dt>逾期停用</dt><dd>账单逾期 {{ saved.rule.stopDays }} 天后，您可以停用这家客户的数据更新（不会自动停）</dd>
            <template v-if="saved.rule.changedBy"><dt>最近修改</dt><dd>{{ minute(saved.rule.changedAt) }}，{{ saved.rule.changedBy }}</dd></template></dl>
          <div class="actions"><button type="button" class="primary" data-edit-rule @click="editRule">{{ saved.rule.tiers.length ? '修改' : '填写档位' }}</button></div>
        </section>
        <form v-else class="card" data-rule-form @submit.prevent="saveRule">
          <h3>档位</h3>
          <p class="muted">比例只按对方在软件里收到的钱计算（微信、支付宝的真实收款），用余额支付和赠送的不算。</p>
          <div v-for="(tier, index) in ruleForm.tiers" :key="index" class="fields" data-tier>
            <label>名称<input v-model="tier.name" maxlength="20" placeholder="例如：基础版"></label><label>授权费（元）<input v-model="tier.licence" inputmode="decimal"></label>
            <label>技术服务费比例（%）<input v-model="tier.rate" inputmode="decimal"></label>
            <p v-if="ruleForm.tiers.length > 1"><button type="button" class="link" @click="ruleForm.tiers.splice(index, 1)">删除这一档</button></p>
          </div>
          <p v-if="typedTiers"><span v-for="row in turning(typedTiers)" :key="row.to" class="muted">累计收入超过 {{ fen(row.fen) }} 的客户，选“{{ row.to }}”比“{{ row.from }}”划算。</span></p>
          <p><button v-if="ruleForm.tiers.length < 10" type="button" class="quiet" data-add-tier @click="ruleForm.tiers.push({ name: '', licence: '', rate: '' })">加一档</button></p>
          <div class="fields"><label>账单出来后几天内付清<input v-model.number="ruleForm.dueDays" type="number" min="1" max="90" required></label>
            <label>不到多少元的账单并入下个月<input v-model="ruleForm.carry" inputmode="decimal"></label>
            <label>每年保底：授权费的百分之几<input v-model="ruleForm.minimum" inputmode="decimal" data-minimum><small>从合同第二年起，全年技术服务费不到这个数就补足。填 0 表示不设</small></label>
            <label>逾期多少天后可以停用<input v-model.number="ruleForm.stopDays" type="number" min="1" max="365" required><small>到时由您决定点不点，不会自动停</small></label>
            <label>出账最多等几天<input v-model.number="ruleForm.waitDays" type="number" min="1" max="60" required><small>客户网站没报上月订单时，月底后等这么多天再出账</small></label></div>
          <div class="actions"><button class="primary" :disabled="busy" data-save-rule>保存</button><button type="button" class="quiet" :disabled="busy" @click="ruleOpen = false">取消</button></div>
        </form>
      </PagePart>

      <PagePart :active="part === 'contracts'">
        <form v-if="creating" class="card" data-contract-form @submit.prevent="create">
          <h3>新建合同</h3>
          <div class="fields"><label>公司名称<input v-model="form.name" required maxlength="80" placeholder="签合同的公司"></label>
            <label>档位<select v-model="form.tier" required><option v-for="tier in saved.rule.tiers" :key="tier.name" :value="tier.name">{{ tier.name }}：{{ fen(tier.licenceFen) }} + {{ percent(tier.rateBps) }}</option></select></label>
            <label>开始日<input v-model="form.startsOn" type="date" required><small>这一天起付款的订单才计算</small></label>
            <fieldset><legend>这家公司的网站（可以选多个，每个网站用自己的授权码上报）</legend>
              <p v-if="!saved.grants.length" class="muted">没有可选的网站。请先在“系统管理 → 数据授权”里给对方的网站建授权。</p>
              <label v-for="grant in saved.grants" :key="grant.id" class="choice"><input v-model="form.grantIds" type="checkbox" :value="grant.id">{{ grant.name }}<small>授权码末四位 {{ grant.hint }}</small></label></fieldset>
            <label class="wide">备注<input v-model="form.note" maxlength="500" placeholder="只有您能看到，例如合同编号"></label></div>
          <div class="actions"><button class="primary" :disabled="busy || !form.name.trim() || !form.grantIds.length || !form.tier || !form.startsOn" data-create>建立合同</button>
            <button type="button" class="quiet" :disabled="busy" @click="creating = false">取消</button></div>
        </form>
        <div v-else class="actions">
          <button type="button" class="primary" :disabled="!saved.rule.tiers.length" data-new @click="startNew">新建合同</button>
          <button v-if="!saved.contracts.some(row => row.sample)" type="button" class="quiet" :disabled="busy || !saved.rule.tiers.length" data-sample @click="run(settlement.sample, '已生成示例客户：两个网站、三个月的虚构订单，可以到“技术服务费账单”里看效果。')">生成示例客户</button>
          <span v-if="!saved.rule.tiers.length" class="muted">请先在“收费规则”里填写档位。</span>
        </div>
        <p v-if="!saved.contracts.length" class="muted">还没有客户。想先看看效果，可以生成一个虚构的示例客户，随时能删除。</p>

        <section v-for="contract in saved.contracts" :key="contract.id" class="card" :data-contract="contract.id">
          <h3>{{ contract.name }}</h3>
          <p v-if="contract.sample" class="muted">虚构的客户和订单，用来试用，不会向任何人收费。</p>
          <p v-if="contract.stoppedAt" class="notice error" data-stopped>{{ minute(contract.stoppedAt) }} 已由{{ contract.stoppedBy }}停用数据更新。对方已有的数据照常使用，不能再下载和更新。收到欠款后请点“恢复”。</p>
          <p v-else-if="contract.canStop" class="notice error">有账单逾期超过 {{ saved.rule.stopDays }} 天。您可以先联系对方，也可以停用他们的数据更新。</p>
          <form v-if="changing?.id === contract.id" data-change @submit.prevent="change">
            <div class="fields"><label>公司名称<input v-model="changing.name" required maxlength="80"></label><label>结束日<input v-model="changing.endsOn" type="date" :min="contract.startsOn"><small>不填就一直有效。结束日之后付款的订单不再计算</small></label>
              <label>备注<input v-model="changing.note" maxlength="500"></label></div>
            <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" :disabled="busy" @click="changing = null">取消</button></div>
          </form>
          <div v-else-if="stopping === contract.id" role="group" aria-label="确认停用"><p>停用后，这家客户的所有网站不能再下载和更新数据，已有的数据照常使用。账单和订单上报不受影响，随时可以恢复。</p>
            <div class="actions"><button type="button" class="danger" :disabled="busy" data-stop-confirm @click="stop(contract.id)">确认停用</button><button type="button" class="quiet" @click="stopping = ''">取消</button></div></div>
          <form v-else-if="upgrading?.id === contract.id" data-upgrade @submit.prevent="upgrade">
            <div class="fields"><label>换到<select v-model="upgrading.tier" required><option v-for="tier in saved.rule.tiers" :key="tier.name" :value="tier.name">{{ tier.name }}：{{ fen(tier.licenceFen) }} + {{ percent(tier.rateBps) }}</option></select></label>
              <label>从哪天开始<input v-model="upgrading.fromDay" type="date" :min="tomorrow" required><small>最早明天。授权费只补差价</small></label></div>
            <div class="actions"><button class="primary" :disabled="busy || !upgrading.tier">换档</button><button type="button" class="quiet" :disabled="busy" @click="upgrading = null">取消</button></div>
          </form>
          <template v-else>
            <dl>
              <dt>现在的档位</dt><dd>{{ current(contract)?.tier }}，技术服务费 {{ percent(current(contract)?.rateBps ?? 0) }}<template v-if="coming(contract)">；{{ coming(contract)!.from }} 起换到“{{ coming(contract)!.tier }}”（{{ percent(coming(contract)!.rateBps) }}）</template></dd>
              <dt>合同期</dt><dd>{{ contract.startsOn }} 起{{ contract.endsOn ? `，到 ${contract.endsOn}` : '，一直有效' }}</dd>
              <template v-if="contract.note"><dt>备注</dt><dd>{{ contract.note }}</dd></template>
              <template v-if="contract.invoice"><dt>开票信息</dt><dd data-invoice>{{ contract.invoice.kind === 'SPECIAL' ? '增值税专用发票' : '增值税普通发票' }}，{{ contract.invoice.title }}，税号 {{ contract.invoice.taxNo }}<small v-if="contract.invoice.kind === 'SPECIAL'">{{ [contract.invoice.address, contract.invoice.phone, contract.invoice.bank, contract.invoice.account].filter(Boolean).join('，') }}</small><small v-if="contract.invoice.email">发到 {{ contract.invoice.email }}</small></dd></template>
            </dl>
            <h4>网站</h4>
            <ul class="history"><li v-for="site in contract.sites" :key="site.id" data-site><span>{{ site.name }}<small v-if="site.hint"> 授权码末四位 {{ site.hint }}</small>
              <small>{{ site.lastReportAt ? `最近上报：${minute(site.lastReportAt)}` : '还没有上报过' }}</small></span>
              <button v-if="!contract.sample && !site.lastReportAt && contract.sites.length > 1" type="button" class="link" :disabled="busy" data-remove-site @click="run(() => settlement.removeSite(contract.id, site.id), '已移出。')">移出</button></li></ul>
            <form v-if="adding?.id === contract.id" class="toolbar-line" data-add-site @submit.prevent="addSite"><label>加入网站<select v-model="adding.grantId" required><option v-for="grant in saved.grants" :key="grant.id" :value="grant.id">{{ grant.name }}（末四位 {{ grant.hint }}）</option></select></label>
              <button class="primary" :disabled="busy || !adding.grantId">加入</button><button type="button" class="quiet" @click="adding = null">取消</button></form>
            <h4>授权费</h4>
            <ul class="history"><li v-for="term in contract.terms" :key="term.from" data-term><span>{{ term.from }} {{ term.tier }}：{{ term.dueFen ? fen(term.dueFen) : '不用再交' }}<template v-if="term.dueFen && term.dueFen < term.licenceFen">（补差价）</template>
              <small v-if="term.dueFen">{{ term.paidOn ? `${term.paidOn} 已收款${term.receipt ? '，' + term.receipt : ''}${term.invoiceNo ? '，发票 ' + term.invoiceNo : ''}` : '还没有收款' }}</small></span>
              <button v-if="term.dueFen && !contract.sample" type="button" class="link" data-pay-term @click="payTerm(contract, term)">{{ term.paidOn ? '修改' : '记为已收款' }}</button></li></ul>
            <template v-if="contract.running.length"><h4>还没有出账单的月份</h4>
              <ul class="history"><li v-for="month in contract.running" :key="month.month"><span>{{ monthName(month.month) }}：{{ month.orders }} 笔订单，收入 {{ fen(month.incomeFen) }}，技术服务费 {{ fen(month.feeFen) }}</span></li></ul></template>
            <div class="actions">
              <template v-if="!contract.sample"><button type="button" class="quiet" data-change-open @click="changing = { id: contract.id, name: contract.name, endsOn: contract.endsOn ?? '', note: contract.note, revision: contract.revision }">修改</button>
                <button v-if="saved.grants.length" type="button" class="quiet" data-add-site-open @click="adding = { id: contract.id, grantId: saved.grants[0]!.id }">加入网站</button>
                <button v-if="contract.stoppedAt" type="button" class="quiet" :disabled="busy" data-reopen @click="run(() => settlement.reopen(contract.id), '已恢复，对方可以继续下载和更新数据。')">恢复数据更新</button>
                <button v-else-if="contract.canStop" type="button" class="danger" :disabled="busy" data-stop @click="stopping = contract.id">停用数据更新</button>
                <button v-if="!coming(contract)" type="button" class="quiet" data-upgrade-open @click="upgrading = { id: contract.id, tier: '', fromDay: tomorrow }">换档</button></template>
              <button v-else type="button" class="danger" :disabled="busy" data-no-sample @click="run(settlement.noSample, '示例客户已删除。')">删除示例客户</button>
            </div>
          </template>
        </section>
      </PagePart>

      <PagePart :active="part === 'bills'">
        <section v-if="detail" class="card" data-detail>
          <div class="toolbar-line"><h3>{{ detail.bill.name }} {{ monthName(detail.bill.month) }}</h3><button type="button" class="quiet" @click="detail = null">返回账单列表</button></div>
          <dl><dt>订单</dt><dd>{{ detail.bill.orders }} 笔，收入 {{ fen(detail.bill.incomeFen) }}（已减去退款）</dd><dt>本月技术服务费</dt><dd>{{ fen(detail.bill.feeFen) }}<template v-if="detail.bill.minimumFen">，其中补足全年保底 {{ fen(detail.bill.minimumFen) }}</template></dd>
            <template v-if="detail.bill.broughtFen"><dt>上月转来</dt><dd>{{ fen(detail.bill.broughtFen) }}</dd></template><dt>应付</dt><dd>{{ fen(detail.bill.totalFen) }}，{{ billState(detail.bill) }}</dd></dl>
          <template v-if="detail.bill.sites.length > 1"><h4>各网站</h4>
            <ul class="history"><li v-for="share in detail.bill.sites" :key="share.site"><span>{{ share.site }}：{{ share.orders }} 笔，收入 {{ fen(share.incomeFen) }}，技术服务费 {{ fen(share.feeFen) }}</span></li></ul></template>
          <h4>明细</h4>
          <p v-if="!detail.entries" class="muted">正在读取…</p>
          <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>时间</th><th>网站</th><th>订单号</th><th>金额</th><th>比例</th><th>技术服务费</th></tr></thead>
            <tbody><tr v-for="entry in detail.entries" :key="entry.site + entry.ref + entry.refund" data-entry><td>{{ minute(entry.at) }}</td><td>{{ entry.minimum ? '—' : entry.site }}</td><td>{{ entry.minimum ? '补足全年保底' : entry.ref }}<small v-if="entry.refund">退款</small></td>
              <td>{{ entry.minimum ? '—' : fen(entry.amountFen) }}</td><td>{{ entry.minimum ? '—' : percent(entry.rateBps) }}</td><td>{{ fen(entry.feeFen) }}</td></tr></tbody></table></div>
          <p v-if="detail.entries?.length === 2000" class="muted">只显示最近的 2000 行。</p>
        </section>
        <section v-else class="card">
          <h3>账单</h3>
          <p class="muted">每月 2 日出上个月的账单。现在用转账付款，收到后在这里记一下；扫码付款在下一版加入。</p>
          <p v-if="!saved.bills.length" class="muted">还没有账单。</p>
          <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>客户</th><th>月份</th><th>订单</th><th>收入</th><th>应付</th><th>状态</th><th>操作</th></tr></thead>
            <tbody><tr v-for="bill in saved.bills" :key="bill.id" :data-bill="bill.id"><td>{{ bill.name }}</td><td>{{ monthName(bill.month) }}</td><td>{{ bill.orders }} 笔</td><td>{{ fen(bill.incomeFen) }}</td><td>{{ fen(bill.totalFen) }}</td>
              <td>{{ billState(bill) }}<small v-if="bill.state === 'DUE'">{{ bill.dueOn }} 前付清</small><small v-if="bill.state === 'PAID'">{{ bill.paidOn }}{{ bill.invoiceNo ? '，发票 ' + bill.invoiceNo : '' }}</small></td>
              <td><button type="button" class="quiet" data-show @click="show(bill)">明细</button>
                <button v-if="bill.state !== 'CARRIED' && !bill.sample" type="button" class="quiet" data-pay-bill @click="payBill(bill)">{{ bill.state === 'PAID' ? '修改' : '记为已收款' }}</button></td></tr></tbody></table></div>
        </section>
      </PagePart>
    </template>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
.card > .actions, form > .actions { margin-top: 1rem; }
h4 { margin: 1rem 0 .4rem; font-size: inherit; }
fieldset { margin: 0; padding: 0; border: 0; }
.choice { display: flex; align-items: baseline; gap: .5rem; padding: .25rem 0; }
.choice input { width: auto; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: .6rem 0 0; }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
small { display: block; color: var(--yhc-text-muted); }
[data-tier] + [data-tier] { margin-top: .8rem; }
</style>
