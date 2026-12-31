<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { hallFlow, hallLines, hallStates, type HallLine, type HallMoney, type HallMoneyRow, type HallShare } from '../api/hallFlow';
import { percent, toFen } from '../api/settlement';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { fen } from '../lib/displayText';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

/** 到账和付款: what our finance reads from the bank statement. Nothing here moves money. */
const emit = defineEmits<{ guard: [value: boolean] }>();
const saved = shallowRef<HallMoney>(), error = ref(''), done = ref(''), busy = ref(false);
const rows = computed(() => saved.value?.listings ?? []);
const deposits = computed(() => rows.value.flatMap(row => row.deposits.map(item => ({ row, item, missing: Math.max(0, row.depositFen - item.heldFen) }))));
const deals = computed(() => rows.value.filter(row => ['SIGNED', 'COMPLETED', 'ENDED'].includes(row.state)));
const payable = computed(() => deals.value.flatMap(row => row.roles.filter(role => role.openFen > 0 || role.heldFen > 0).map(role => ({ row, role }))).sort((a, b) => Number(!a.role.openFen) - Number(!b.role.openFen) || (a.role.payBy ?? '9').localeCompare(b.role.payBy ?? '9')));
const lines = computed(() => rows.value.flatMap(row => row.lines.map(line => ({ row, line }))).sort((a, b) => b.line.at.localeCompare(a.line.at)));
const total = (list: readonly number[]) => list.reduce((sum, value) => sum + value, 0);
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => {
  const real = payable.value.filter(({ role, row }) => role.openFen > 0 && !row.sample), owed = deals.value.filter(row => !row.sample && firstOpen(row) > 0);
  return [
    { key: 'deposits', title: '保证金', icon: 'account', text: '按附言登记到账，到账够了对方才能看到项目详情；没选上的退回后也在这里登记', state: `${deposits.value.filter(({ item, row }) => item.heldFen > 0 && !row.sample).length} 笔在账上` },
    { key: 'brokerage', title: '居间费到账', icon: 'billing', text: '登记一次到账，系统先扣技术服务费，再按锁定的比例分给各角色', ...saved.value ? { state: owed.length ? `${owed.length} 个项目待收款` : '没有待收款', todo: owed.length > 0 } : {} },
    { key: 'payouts', title: '付给各角色', icon: 'finance', text: '看谁该付多少、最晚哪天付，付完登记银行流水号', ...saved.value ? { state: real.length ? `${real.length} 笔待付，共 ${fen(total(real.map(({ role }) => role.openFen)))}` : '没有待付', todo: real.length > 0 } : {} },
    { key: 'lines', title: '全部流水', icon: 'table', text: '登记过的每一笔。录错的可以冲销，不能修改和删除' },
  ];
}));
type Entry = { row: HallMoneyRow; kind: string; title: string; accessId?: string; holderId?: string | null };
const entry = shallowRef<Entry | null>(null), form = reactive({ amount: '', day: '', bankRef: '', note: '' }), undoing = shallowRef<{ row: HallMoneyRow; line: HallLine } | null>(null), reason = ref('');
watch([entry, undoing, busy], () => emit('guard', !!entry.value || !!undoing.value || busy.value));
watch(part, () => { error.value = done.value = ''; });
/** What is due now: the share at signing, and everything once the project is finished. */
function firstOpen(row: HallMoneyRow) { return Math.max(0, (row.state === 'SIGNED' ? row.firstFen : row.brokerageFen) - row.receivedFen); }

async function run(work: () => Promise<HallMoney>, said = '') {
  if (busy.value) return false;
  busy.value = true; error.value = ''; done.value = '';
  try { saved.value = await work(); done.value = said; return true; }
  catch (problem) { error.value = problem instanceof Error ? problem.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
onMounted(() => run(hallFlow.money));
function begin(value: Entry, amountFen: number) { entry.value = value; Object.assign(form, { amount: String(amountFen / 100), day: saved.value!.today, bankRef: '', note: '' }); error.value = done.value = ''; }
async function save() {
  const { row, kind, accessId, holderId } = entry.value!, amountFen = toFen(form.amount);
  if (!amountFen) { error.value = '请填写金额。'; return; }
  if (await run(() => hallFlow.book(row.id, kind, { amountFen, day: form.day, bankRef: form.bankRef.trim(), note: form.note.trim(), ...(accessId ? { accessId } : {}), ...(holderId !== undefined ? { holderId } : {}) }), '已登记。')) entry.value = null;
}
const undo = async () => { const { row, line } = undoing.value!; if (await run(() => hallFlow.takeBack(row.id, line.id, reason.value.trim()), '已冲销，原来的一笔仍然保留。')) { undoing.value = null; reason.value = ''; } };
const pay = (row: HallMoneyRow, role: HallShare) => begin({ row, kind: 'payouts', title: `付给${role.us ? '本公司' : role.person}（${role.name}）`, holderId: role.us ? null : role.holder }, role.openFen);
const roleName = (row: HallMoneyRow, key: string | null) => row.roles.find(role => role.role === key)?.name ?? '';
const canBook = (row: HallMoneyRow) => row.state !== 'ENDED';
</script>

<template>
  <div class="rule-panel" data-hall-money>
    <PageCards v-if="saved && !part" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved && !busy" type="button" class="quiet" @click="run(hallFlow.money)">重新读取</button></p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>

    <form v-if="entry" class="card" data-hall-entry @submit.prevent="save">
      <h3>{{ entry.title }}</h3><p class="muted">{{ entry.row.title }}（{{ entry.row.no }}）{{ entry.row.sample ? '，示例' : '' }}。请照银行流水填写，这里只登记，不会转账。</p>
      <div class="fields"><label>金额（元）<input v-model="form.amount" name="amount" inputmode="decimal" required></label><label>银行日期<input v-model="form.day" type="date" name="day" :max="saved?.today" required></label>
        <label>银行流水号<input v-model="form.bankRef" name="bank-ref" maxlength="80" required><small>同一个流水号不能登记两次</small></label><label class="wide">备注<input v-model="form.note" maxlength="200"></label></div>
      <div class="actions"><button class="primary" :disabled="busy">登记</button><button type="button" class="quiet" :disabled="busy" @click="entry = null">取消</button></div>
    </form>
    <form v-if="undoing" class="card" data-hall-undo @submit.prevent="undo">
      <h3>冲销：{{ hallLines[undoing.line.kind] }} {{ fen(Math.abs(undoing.line.fen)) }}</h3><p class="muted">会加一笔相反的记录，原来的一笔保留。{{ undoing.line.kind === 'BROKERAGE_IN' ? '这次到账扣的技术服务费和分给各角色的份额一起冲销。' : '' }}</p>
      <label>原因<input v-model="reason" maxlength="200" required></label><div class="actions"><button class="danger" :disabled="busy">确认冲销</button><button type="button" class="quiet" @click="undoing = null">取消</button></div>
    </form>

    <template v-if="saved && !entry && !undoing">
      <PagePart :active="part === 'deposits'"><section class="card"><p v-if="!deposits.length" class="empty">还没有人要交保证金。</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>转账附言</th><th>交款人</th><th>项目</th><th>应交</th><th>账上</th><th>操作</th></tr></thead><tbody>
          <tr v-for="{ row, item, missing } in deposits" :key="item.id" data-deposit><td>{{ item.reference }}</td><td>{{ item.person }}</td><td>{{ row.title }} <span v-if="row.sample" class="tag">示例</span><small>{{ hallStates[row.state] }}</small></td><td>{{ fen(row.depositFen) }}</td><td>{{ fen(item.heldFen) }}<small v-if="item.heldFen && missing">还差 {{ fen(missing) }}</small></td>
            <td><template v-if="canBook(row)"><button v-if="missing" type="button" class="quiet" data-deposit-in @click="begin({ row, kind: 'deposits', title: `${item.person}的保证金到账`, accessId: item.id }, missing)">登记到账</button><button v-if="item.heldFen" type="button" class="quiet" @click="begin({ row, kind: 'deposits/back', title: `退回${item.person}的保证金`, accessId: item.id }, item.heldFen)">登记退回</button></template></td></tr></tbody></table></div></section></PagePart>

      <PagePart :active="part === 'brokerage'"><section class="card"><p v-if="!deals.length" class="empty">还没有签约的项目。</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>项目</th><th>付款方</th><th>居间费</th><th>已到账</th><th>技术服务费</th><th>现在应收</th><th>操作</th></tr></thead><tbody>
          <tr v-for="row in deals" :key="row.id" :data-deal="row.id"><td>{{ row.title }} <span v-if="row.sample" class="tag">示例</span><small>{{ hallStates[row.state] }}，{{ row.signedOn }} 签约</small></td><td>{{ row.payer }}</td><td>{{ fen(row.brokerageFen) }}<small>签约时 {{ percent(row.firstBps) }}，其余完工后</small></td><td>{{ fen(row.receivedFen) }}</td><td>{{ fen(row.feeFen) }}</td>
            <td>{{ fen(firstOpen(row)) }}<small>{{ row.gridOn ? `并网验收 ${row.gridOn} 已确认，其余可以收` : '并网验收还没有确认' }}</small></td><td><button v-if="canBook(row) && row.receivedFen < row.brokerageFen" type="button" class="quiet" data-brokerage @click="begin({ row, kind: 'receipts', title: '居间费到账' }, firstOpen(row) || row.brokerageFen - row.receivedFen)">登记到账</button></td></tr></tbody></table></div></section></PagePart>

      <PagePart :active="part === 'payouts'"><section class="card"><p v-if="!payable.length" class="empty">没有要付的款。</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>付给</th><th>角色</th><th>项目</th><th>待付</th><th>最晚付款日</th><th>操作</th></tr></thead><tbody>
          <tr v-for="{ row, role } in payable" :key="row.id + role.role" data-payable><td>{{ role.us ? '本公司' : role.person }}<small v-if="role.team">{{ role.team }}</small></td><td>{{ role.name }}</td><td>{{ row.title }} <span v-if="row.sample" class="tag">示例</span></td><td>{{ fen(role.openFen || role.heldFen) }}</td>
            <td>{{ role.openFen ? role.payBy : '—' }}<small v-if="role.openFen && role.payBy && role.payBy < saved.today">已超过期限</small></td><td><button v-if="role.openFen && canBook(row)" type="button" class="quiet" data-pay @click="pay(row, role)">登记付款</button><span v-else class="muted">工作还没确认{{ row.gridOn ? '，并网验收已确认' : '' }}</span></td></tr></tbody></table></div></section></PagePart>

      <PagePart :active="part === 'lines'"><section class="card"><p v-if="!lines.length" class="empty">还没有登记过。</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>日期</th><th>事项</th><th>金额</th><th>对方</th><th>项目</th><th>流水号和登记人</th><th>操作</th></tr></thead><tbody>
          <tr v-for="{ row, line } in lines" :key="line.id"><td>{{ line.day }}</td><td>{{ hallLines[line.kind] }}<small v-if="line.ofRole && line.ofRole !== line.role">{{ roleName(row, line.ofRole) }}没人担任，归{{ roleName(row, line.role) }}</small><small v-else-if="line.role">{{ roleName(row, line.role) }}</small></td><td>{{ fen(line.fen) }}</td><td>{{ line.person || (line.role === 'OPERATOR' ? '本公司' : '—') }}<small v-if="line.team">{{ line.team }}</small></td>
            <td>{{ row.title }} <span v-if="row.sample" class="tag">示例</span></td><td>{{ line.bankRef || line.note || '—' }}<small>{{ line.by }}</small></td><td><button v-if="line.canBack" type="button" class="danger" data-undo @click="undoing = { row, line }">冲销</button><span v-else-if="line.gone" class="muted">已冲销</span><span v-else-if="line.back" class="muted">冲销记录</span></td></tr></tbody></table></div></section></PagePart>
    </template>
  </div>
</template>
