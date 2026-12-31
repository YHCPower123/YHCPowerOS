<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { basisNames, codesFrom, dataService, feeOf, stateNames, type CheckPage, type ServiceContract, type Services, type ServiceState } from '../api/dataService';
import { percent, toFen } from '../api/settlement';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { fen, minute } from '../lib/displayText';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

/** 数据服务合同, and the switch of the page that checks 融资资料. Nothing here moves money. */
const emit = defineEmits<{ guard: [value: boolean] }>();
const saved = shallowRef<Services | null>(null), check = shallowRef<CheckPage | null>(null), error = ref(''), done = ref(''), busy = ref(false);
const waiting = computed(() => saved.value?.contracts.filter(row => row.state === 'SIGNED' && row.openFen) ?? []);
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => [
  { key: 'contracts', title: '数据服务合同', icon: 'company', text: '按合同金额或融资金额收取的数据服务费，登记合同和收款', ...saved.value ? waiting.value.length ? { state: `${waiting.value.length} 份待收款，共 ${fen(waiting.value.reduce((sum, row) => sum + row.openFen, 0))}`, todo: true } : { state: saved.value.contracts.length ? `${saved.value.contracts.length} 份合同` : '还没有合同' } : {} },
  { key: 'check', title: '融资资料核对页面', icon: 'settings', text: '银行等收到资料的人在网站上核对，可以设为登录后才能用', ...check.value ? { state: check.value.open ? '不用登录就能核对' : '登录后才能核对' } : {} },
]));
async function run(work: () => Promise<void>, said = '') {
  if (busy.value) return false;
  busy.value = true; error.value = done.value = '';
  try { await work(); done.value = said; return true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
const load = () => run(async () => { [saved.value, check.value] = await Promise.all([dataService.load(), dataService.check()]); });
const keep = (work: () => Promise<Services>, said: string) => run(async () => { saved.value = await work(); }, said);
onMounted(load);
watch(part, () => { error.value = done.value = ''; });

const form = reactive({ id: '', revision: 0, party: '', company: '', title: '', basis: 'CONTRACT' as 'CONTRACT' | 'FINANCING', base: '', rate: '', projects: '', note: '', signed: false }), editing = ref(false);
function edit(row?: ServiceContract) {
  Object.assign(form, { id: row?.id ?? '', revision: row?.revision ?? 0, party: row?.partyId ?? '', company: row && !row.partyId ? row.customer : '', title: row?.title ?? '', basis: row?.basis ?? 'CONTRACT', base: row ? String(row.baseFen / 100) : '', rate: row ? String(row.rateBps / 100) : '',
    projects: row?.projects.map(one => one.code).join(' ') ?? '', note: row?.note ?? '', signed: !!row && row.state !== 'DRAFT' });
  error.value = done.value = ''; receiving.value = null; signing.value = null; editing.value = true;
}
/** Typed as percent with two digits, that is basis points. */
const amount = computed(() => toFen(form.base)), rate = computed(() => { const value = toFen(form.rate); return value && value <= 10000 && Math.abs(Number(form.rate) * 100 - value) < 1e-9 ? value : null; });
const due = computed(() => amount.value && rate.value ? feeOf(amount.value, rate.value) : null);
async function save() {
  const projects = codesFrom(form.projects), bad = projects.find(code => !/^YP[0-9]{8}$/.test(code));
  error.value = !form.party && !form.company.trim() ? '请选择客户，或填写公司名称。' : !amount.value ? '金额请填写大于 0 的数。' : !rate.value ? '费率请填写 0.01 到 100 之间的数，最多两位小数。' : bad ? `项目编号“${bad}”不对，应为 YP 加 8 位数字。` : '';
  if (error.value) return;
  const input = { partyId: form.party || null, company: form.party ? null : form.company.trim(), title: form.title.trim(), basis: form.basis, baseFen: amount.value!, rateBps: rate.value!, projects, note: form.note.trim() };
  if (await keep(() => form.id ? dataService.change(form.id, { ...input, expectedRevision: form.revision }) : dataService.create(input), '已保存。')) editing.value = false;
}
const signing = ref<{ id: string; day: string } | null>(null), receiving = ref<{ id: string; amount: string; day: string; bankRef: string; note: string } | null>(null), undoing = ref('');
const move = (row: ServiceContract, state: ServiceState, signedOn: string | null, said: string) => keep(() => dataService.state(row.id, { state, signedOn, expectedRevision: row.revision }), said).then(ok => { if (ok) signing.value = null; });
async function receive() {
  const now = receiving.value!, amountFen = toFen(now.amount);
  if (!amountFen) { error.value = '收款金额请填写大于 0 的数。'; return; }
  if (await keep(() => dataService.receive(now.id, { amountFen, day: now.day, bankRef: now.bankRef.trim(), note: now.note.trim() }), '收款已登记。')) receiving.value = null;
}
const takeBack = (row: ServiceContract, line: string) => keep(() => dataService.takeBack(row.id, line), '已冲销，原来的记录还在。').then(ok => { if (ok) undoing.value = ''; });
const turn = () => run(async () => { check.value = await dataService.setCheck(!check.value!.open); }, '已保存，马上生效。');
watch([editing, signing, receiving, busy], () => emit('guard', editing.value || !!signing.value || !!receiving.value || busy.value));
</script>

<template>
  <div class="rule-panel" data-data-service>
    <PageCards v-if="!part && saved" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved" type="button" class="quiet" @click="load">重新读取</button></p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <template v-if="saved && check">
      <PagePart :active="part === 'contracts'">
        <p class="notice" data-lawyer>合同条款要先请律师确认，再拿去签。这里只登记结果：收的是数据服务费，不撮合投资、不承诺收益，也不代收项目的钱。</p>
        <form v-if="editing" class="card" data-service-form novalidate @submit.prevent="save"><h3>{{ form.id ? '修改合同' : '登记合同' }}</h3>
          <p v-if="form.signed" class="muted">合同已经签约，只能改备注。</p>
          <div class="fields"><label>客户<select v-model="form.party" :disabled="form.signed" data-service-party><option value="">其他公司（在右边填写）</option><option v-for="row in saved.parties" :key="row.id" :value="row.id">{{ row.name }}</option></select></label>
            <label v-if="!form.party">公司名称<input v-model="form.company" maxlength="80" :disabled="form.signed" data-service-company></label><label>合同名称或编号<input v-model="form.title" maxlength="120" required :disabled="form.signed" data-service-title></label>
            <label>按什么计算<select v-model="form.basis" :disabled="form.signed" data-service-basis><option v-for="(name, key) in basisNames" :key="key" :value="key">{{ name }}</option></select></label>
            <label>{{ basisNames[form.basis] }}（元）<input v-model="form.base" inputmode="decimal" :disabled="form.signed" data-service-base></label><label>费率（%）<input v-model="form.rate" inputmode="decimal" :disabled="form.signed" data-service-rate></label>
            <label>涉及的项目编号（可不填）<input v-model="form.projects" placeholder="YP 加 8 位数字，几个用空格隔开" :disabled="form.signed" data-service-projects></label><label>备注<input v-model="form.note" maxlength="500" data-service-note></label></div>
          <p v-if="due !== null" data-service-due>应收 {{ fen(due) }}</p>
          <div class="actions"><button class="primary" :disabled="busy || !form.title.trim()">保存</button><button type="button" class="quiet" :disabled="busy" @click="editing = false">取消</button></div></form>
        <div v-else class="actions"><button type="button" class="primary" data-service-new @click="edit()">登记合同</button></div>
        <p v-if="!saved.contracts.length && !editing" class="muted">还没有合同。</p>
        <section v-for="row in saved.contracts" :key="row.id" class="card" :data-service="row.id">
          <h3>{{ row.title }}　<small>{{ stateNames[row.state] }}{{ row.signedOn ? `，${row.signedOn} 签约` : '' }}</small></h3>
          <dl><dt>客户</dt><dd>{{ row.customer }}</dd><dt>计算</dt><dd>{{ basisNames[row.basis] }} {{ fen(row.baseFen) }} × {{ percent(row.rateBps) }}</dd><dt>应收</dt><dd>{{ fen(row.dueFen) }}</dd><dt>已收</dt><dd>{{ fen(row.receivedFen) }}<template v-if="row.state !== 'DRAFT'">{{ row.openFen ? `，还差 ${fen(row.openFen)}` : row.receivedFen > row.dueFen ? `，多收 ${fen(row.receivedFen - row.dueFen)}` : '，已收齐' }}</template></dd>
            <template v-if="row.projects.length"><dt>项目</dt><dd>{{ row.projects.map(one => `${one.name}（${one.code}）`).join('、') }}</dd></template><template v-if="row.note"><dt>备注</dt><dd>{{ row.note }}</dd></template></dl>
          <div v-if="row.receipts.length" class="table-scroll" tabindex="0"><table><thead><tr><th>收款日期</th><th>金额</th><th>银行流水</th><th>备注</th><th>登记人</th><th></th></tr></thead><tbody><tr v-for="line in row.receipts" :key="line.id" :data-line="line.id"><td>{{ line.day }}</td><td>{{ fen(line.fen) }}</td><td>{{ line.bankRef || '—' }}</td><td>{{ line.back ? '冲销' : line.note || '—' }}</td><td>{{ line.by }}</td>
            <td><template v-if="line.takenBack">已冲销</template><template v-else-if="!line.back"><template v-if="undoing === line.id">确定冲销吗？<button type="button" class="quiet" :disabled="busy" data-line-back-sure @click="takeBack(row, line.id)">冲销</button><button type="button" class="link" @click="undoing = ''">取消</button></template><button v-else type="button" class="link" data-line-back @click="undoing = line.id">记错了</button></template></td></tr></tbody></table></div>
          <form v-if="signing?.id === row.id" data-sign-form @submit.prevent="move(row, 'SIGNED', signing.day, '已记为签约。')"><div class="fields"><label>签约日期<input v-model="signing.day" type="date" :max="saved.today" required></label></div><div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" @click="signing = null">取消</button></div></form>
          <form v-else-if="receiving?.id === row.id" data-receive-form novalidate @submit.prevent="receive"><div class="fields"><label>收款金额（元）<input v-model="receiving.amount" inputmode="decimal" data-receive-amount></label><label>收款日期<input v-model="receiving.day" type="date" :max="saved.today" required></label><label>银行流水号<input v-model="receiving.bankRef" maxlength="80"></label><label>备注<input v-model="receiving.note" maxlength="200"></label></div>
            <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" @click="receiving = null">取消</button></div></form>
          <div v-else class="actions"><button v-if="row.state === 'DRAFT'" type="button" class="primary" data-service-sign @click="signing = { id: row.id, day: saved.today }">记为已签约</button><button v-if="row.state !== 'DRAFT'" type="button" class="primary" data-service-receive @click="receiving = { id: row.id, amount: row.openFen ? String(row.openFen / 100) : '', day: saved.today, bankRef: '', note: '' }">登记收款</button>
            <button type="button" class="quiet" data-service-edit @click="edit(row)">{{ row.state === 'DRAFT' ? '修改' : '改备注' }}</button><button v-if="row.state === 'SIGNED' && !row.receivedFen" type="button" class="quiet" :disabled="busy" data-service-draft @click="move(row, 'DRAFT', null, '已改回草稿，可以修改条款。')">改回草稿</button>
            <button v-if="row.state !== 'DRAFT'" type="button" class="quiet" :disabled="busy" data-service-end @click="move(row, row.state === 'SIGNED' ? 'ENDED' : 'SIGNED', null, row.state === 'SIGNED' ? '已记为结束。' : '已恢复为签约。')">{{ row.state === 'SIGNED' ? '记为已结束' : '恢复为已签约' }}</button></div></section>
      </PagePart>
      <PagePart :active="part === 'check'">
        <section class="card" data-check><h3>{{ check.open ? '不用登录就能核对' : '登录后才能核对' }}</h3>
          <p>业主把融资资料交给银行等，对方打开网站的 /workspace/check 页面，填核对码、选数据文件，只会得到“一致”“不一致”或“核对码已失效或不存在”，以及资料的生成时间和期间，看不到项目的任何内容。</p>
          <p class="muted">同一个地址每分钟最多核对 10 次，同一个核对码每小时最多 30 次。</p>
          <dl><dt>登记的资料</dt><dd>{{ check.packs }} 份{{ check.revoked ? `，其中 ${check.revoked} 份已作废` : '' }}</dd><dt>最近 30 天核对</dt><dd>一致 {{ check.last30Days.same }} 次，不一致 {{ check.last30Days.different }} 次，已失效或不存在 {{ check.last30Days.gone }} 次</dd><template v-if="check.changedBy"><dt>最近修改</dt><dd>{{ minute(check.changedAt) }}，{{ check.changedBy }}</dd></template></dl>
          <div class="actions"><button type="button" class="primary" :disabled="busy" data-check-turn @click="turn">{{ check.open ? '改为登录后才能核对' : '改为不用登录' }}</button></div></section>
      </PagePart>
    </template>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; } .card > .actions, form > .actions { margin-top: 1rem; } form { margin-top: 1rem; } .card > form:first-child { margin-top: 0; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: .6rem 0; } dt { color: var(--yhc-text-muted); } dd { margin: 0; overflow-wrap: anywhere; } small { font-weight: 400; color: var(--yhc-text-muted); }
</style>
