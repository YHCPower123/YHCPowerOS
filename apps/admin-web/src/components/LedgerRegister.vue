<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { dayOf, greenNames, kindNames, monthText, rightNames, roleNames, shareText } from '../../../../packages/ui-components/src/ledger/format';
import type { GreenUse, LedgerDetail, LedgerListed, MeterRole, ProjectKind, RightKind } from '../../../../packages/ui-components/src/ledger/types';
import { addRight, fetchCompanies, ledgerPort, saveBill, saveGreen, saveMeter, saveProject, type Company, type MeterForm, type ProjectForm } from '../api/powerLedger';
import { productApi, type AccountPublicRow } from '../api/products';

/** What stands behind the ledger of a real project: its data, meters, who owns the electricity, and the grid bills. */
const props = defineProps<{ project: LedgerListed | null }>();
const emit = defineEmits<{ saved: [id: string]; close: [] }>();
const blank = (): ProjectForm => ({ name: '', kind: 'CI', place: '', pvKw: 0, windKw: 0, storageKwh: 0, ownerId: null });
const p = props.project;
const form = ref<ProjectForm>(p ? { name: p.name, kind: p.kind, place: p.place, pvKw: p.pvKw, windKw: p.windKw, storageKwh: p.storageKwh, ownerId: p.ownerId ?? null } : blank());
const ownerName = ref(p?.owner ?? ''), search = ref(''), accounts = shallowRef<readonly AccountPublicRow[] | null>(null);
const detail = shallowRef<LedgerDetail | null>(null), companies = shallowRef<Company[]>([]), busy = ref(false), error = ref(''), message = ref('');

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; }
}
const read = async () => { if (p) [detail.value, companies.value] = await Promise.all([ledgerPort.project(p.id), fetchCompanies()]); };
onMounted(() => run(read));
const save = () => run(async () => { const made = await saveProject(p?.id ?? null, form.value) as { id?: string }; emit('saved', p?.id ?? made.id!); });
const find = () => run(async () => { accounts.value = (await productApi('CN').accounts({ search: search.value.trim(), status: '', brand: '', offset: 0 })).items; });
function choose(row: AccountPublicRow | null) { form.value.ownerId = row?.userId ?? null; ownerName.value = row?.displayName ?? ''; accounts.value = null; }

const roles: readonly MeterRole[] = ['PV', 'IN', 'OUT', 'CHARGE', 'DISCHARGE', 'LOAD'];
const meter = ref<(MeterForm & { role: MeterRole }) | null>(null);
function editMeter(role?: MeterRole) {
  const old = detail.value?.meters.find(m => m.role === role), free = roles.find(r => !detail.value?.meters.some(m => m.role === r)) ?? 'PV';
  meter.value = old ? { role: old.role, name: old.name, meterNo: old.meterNo, ratio: old.ratio, checkedUntil: old.checkedUntil } : { role: free, name: `${roleNames[free]}电表`, meterNo: '', ratio: 1, checkedUntil: null };
}
const keepMeter = () => run(async () => { const { role, ...value } = meter.value!; await saveMeter(p!.id, role, { ...value, checkedUntil: value.checkedUntil || null }); meter.value = null; await read(); message.value = '电表已保存。'; });

type Part = { kind: RightKind; basis: string; parties: { company: string; percent: number }[] };
const right = ref<{ start: string; parts: Part[] } | null>(null);
function newRight() {
  const last = detail.value?.rights.at(-1), kinds: RightKind[] = ['PV', ...(form.value.storageKwh ? ['STORAGE' as const] : []), 'LOAD'];
  right.value = { start: dayOf(Date.now() / 1000 + 86400), parts: kinds.map(kind => ({ kind, basis: last?.energy[kind]?.basis ?? '', parties: last?.energy[kind]?.parties.map(x => ({ company: x.company, percent: x.share / 100 })) ?? [{ company: '', percent: 100 }] })) };
}
const total = (part: Part) => Math.round(part.parties.reduce((n, x) => n + x.percent * 100, 0));
const rightReady = computed(() => right.value?.start && right.value.parts.every(x => x.basis.trim() && total(x) === 10000 && x.parties.every(y => y.company && y.percent > 0)));
const keepRight = () => run(async () => {
  await addRight(p!.id, right.value!.start, Object.fromEntries(right.value!.parts.map(x => [x.kind, { basis: x.basis, parties: x.parties.map(y => ({ company: y.company, share: Math.round(y.percent * 100) })) }])));
  right.value = null; await read(); message.value = '权属已登记。';
});
const bill = ref({ month: '', bought: 0, sold: 0 });
const keepBill = () => run(async () => { await saveBill(p!.id, bill.value.month, bill.value.bought, bill.value.sold); await read(); message.value = '账单已保存。'; });

const green = ref<{ month: string; items: { kind: GreenUse['kind']; count: number; document: string }[] } | null>(null);
const greenMonths = computed(() => detail.value?.months.filter(m => m.carbon.state !== 'OPEN') ?? []);
const editGreen = (month: string) => { green.value = { month, items: detail.value!.months.find(m => m.month === month)!.carbon.green.map(g => ({ kind: g.kind, count: g.wh / 1e6, document: g.document })) }; if (!green.value.items.length) moreGreen(); };
const moreGreen = () => green.value!.items.push({ kind: 'CERT_SOLD', count: 1, document: '' });
const keepGreen = () => run(async () => { await saveGreen(p!.id, green.value!.month, green.value!.items); green.value = null; await read(); message.value = '绿证已保存，当月碳量已重新计算。'; });
</script>

<template>
  <div><button type="button" class="quiet" data-ledger-back @click="emit('close')">返回项目列表</button></div>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <p v-if="message" class="notice" role="status">{{ message }}</p>
  <section class="card"><h3>{{ p ? `${p.code}　${p.name}` : '登记项目' }}</h3>
    <form data-ledger-project-form @submit.prevent="save"><div class="fields">
      <label>项目名称<input v-model="form.name" name="ledger-name" maxlength="60" required></label>
      <label>类型<select v-model="form.kind"><option v-for="(name, kind) in kindNames" :key="kind" :value="kind as ProjectKind">{{ name }}</option></select></label>
      <label>所在地<input v-model="form.place" name="ledger-place" maxlength="80" placeholder="例如 浙江省 宁波市"></label>
      <label>光伏容量（kW）<input v-model.number="form.pvKw" type="number" min="0" step="any" required></label>
      <label>风电容量（kW）<input v-model.number="form.windKw" type="number" min="0" step="any" required></label>
      <label>储能容量（kWh）<input v-model.number="form.storageKwh" type="number" min="0" step="any" required></label></div>
      <div class="toolbar-line owner"><p>所属用户：{{ ownerName || '还没有指定' }}。指定后，这位用户在桌面端能看到这个项目的台账。</p><button v-if="form.ownerId" type="button" class="quiet" @click="choose(null)">取消指定</button>
        <label>用户名称或账号<input v-model="search" name="ledger-owner" maxlength="120" @keydown.enter.prevent="find"></label><button type="button" class="quiet" :disabled="busy" @click="find">查找</button></div>
      <ul v-if="accounts" class="history"><li v-for="row in accounts" :key="row.userId"><span>{{ row.displayName }}</span><button type="button" class="quiet" @click="choose(row)">选择</button></li><li v-if="!accounts.length">没有找到这个用户。</li></ul>
      <div class="actions"><button class="primary" :disabled="busy || !form.name.trim()">保存</button></div></form></section>
  <template v-if="p && detail">
    <section class="card"><div class="toolbar-line"><h3>电表</h3><button type="button" class="primary" data-meter-new :disabled="!!meter || detail.meters.length === roles.length" @click="editMeter()">登记电表</button></div>
      <form v-if="meter" @submit.prevent="keepMeter"><div class="fields">
        <label>计量什么<select v-model="meter.role" :disabled="detail.meters.some(m => m.role === meter!.role)"><option v-for="r in roles" :key="r" :value="r">{{ roleNames[r] }}</option></select></label>
        <label>电表名称<input v-model="meter.name" maxlength="60" required></label><label>表号<input v-model="meter.meterNo" name="meter-no" maxlength="40" pattern="[0-9A-Za-z\-]{4,40}" required></label>
        <label>倍率<input v-model.number="meter.ratio" type="number" min="1" max="1000000" required></label><label>检定有效期<input v-model="meter.checkedUntil" type="date"></label></div>
        <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" @click="meter = null">取消</button></div></form>
      <div v-if="detail.meters.length" class="table-scroll"><table><thead><tr><th>计量什么</th><th>名称</th><th>表号</th><th>倍率</th><th>检定有效期</th><th /></tr></thead>
        <tbody><tr v-for="m in detail.meters" :key="m.role"><td>{{ roleNames[m.role] }}</td><td>{{ m.name }}</td><td>{{ m.meterNo }}</td><td>{{ m.ratio }}</td><td>{{ m.checkedUntil ?? '未填写' }}</td><td class="actions"><button type="button" class="quiet" @click="editMeter(m.role)">修改</button></td></tr></tbody></table></div>
      <p v-else class="muted">一块双向电表的买入和卖出分别登记，表号相同。</p></section>
    <section class="card"><div class="toolbar-line"><h3>权属</h3><button type="button" class="primary" data-right-new :disabled="!!right || !companies.length" @click="newRight">登记权属</button></div>
      <p v-if="!companies.length" class="muted">请先在“权属公司”里新增公司。</p>
      <form v-if="right" data-right-form @submit.prevent="keepRight"><div class="fields"><label>从哪天起<input v-model="right.start" type="date" required></label></div>
        <fieldset v-for="part in right.parts" :key="part.kind"><legend>{{ rightNames[part.kind] }}属于谁</legend>
          <label>依据<input v-model="part.basis" maxlength="200" placeholder="合同或协议名称、编号、签订日期" required></label>
          <div v-for="(party, i) in part.parties" :key="i" class="toolbar-line"><label>公司<select v-model="party.company" required><option value="" disabled>请选择</option><option v-for="c in companies" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
            <label>比例（%）<input v-model.number="party.percent" type="number" min="0.01" max="100" step="0.01" required></label><button v-if="part.parties.length > 1" type="button" class="quiet" @click="part.parties.splice(i, 1)">移除</button></div>
          <div class="actions"><button type="button" class="quiet" @click="part.parties.push({ company: '', percent: 0 })">再加一方</button><span v-if="total(part) !== 10000" class="muted">现在合计 {{ total(part) / 100 }}%，要等于 100%</span></div></fieldset>
        <div class="actions"><button class="primary" :disabled="busy || !rightReady">登记</button><button type="button" class="quiet" @click="right = null">取消</button></div></form>
      <ul v-if="detail.rights.length" class="history"><li v-for="r in [...detail.rights].reverse()" :key="r.from"><span>{{ dayOf(r.from) }} 起<small v-for="(part, kind) in r.energy" :key="kind">{{ rightNames[kind] }}：{{ part!.parties.map(x => `${x.name} ${shareText(x.share)}`).join('，') }}（{{ part!.basis }}）</small></span></li></ul>
      <p class="muted">登记后不能修改。股权或合同变化时，从新的日期起再登记一次，以前的电量仍按原来的比例。</p></section>
    <section class="card"><h3>电网账单</h3><form @submit.prevent="keepBill"><div class="fields"><label>月份<input v-model="bill.month" type="month" required></label><label>买入电量（kWh）<input v-model.number="bill.bought" type="number" min="0" step="any" required></label><label>卖出电量（kWh）<input v-model.number="bill.sold" type="number" min="0" step="any" required></label></div>
      <div class="actions"><button class="primary" :disabled="busy || !bill.month">保存</button></div></form><p class="muted">台账会按月和账单核对，相差超过 0.5% 时提醒。核对一致以后，当月的碳量自动记账。</p></section>
    <section class="card"><h3>绿证</h3>
      <form v-if="green" data-green-form @submit.prevent="keepGreen"><h4>{{ monthText(green.month) }}</h4>
        <div v-for="(item, i) in green.items" :key="i" class="toolbar-line"><label>用途<select v-model="item.kind"><option v-for="(name, kind) in greenNames" :key="kind" :value="kind">{{ name }}</option></select></label>
          <label>个数（每个 1000 kWh）<input v-model.number="item.count" type="number" min="1" step="1" required></label><label>绿证编号<input v-model="item.document" maxlength="120" required></label><button type="button" class="quiet" @click="green.items.splice(i, 1)">移除</button></div>
        <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" @click="moreGreen">再加一份</button><button type="button" class="quiet" @click="green = null">取消</button></div></form>
      <div v-else-if="greenMonths.length" class="table-scroll"><table><thead><tr><th>月份</th><th>已登记</th><th /></tr></thead><tbody><tr v-for="m in greenMonths" :key="m.month"><td>{{ monthText(m.month) }}</td><td>{{ m.carbon.green.map(g => `${greenNames[g.kind]} ${g.wh / 1e6} 个`).join('，') || '没有' }}</td><td class="actions"><button type="button" class="quiet" :data-green="m.month" @click="editGreen(m.month)">修改</button></td></tr></tbody></table></div>
      <p class="muted">一度电的绿色属性只能算一次。绿证卖出后，这部分电不再算作业主少排的碳；同一份绿证不能登记两次。</p></section>
  </template>
</template>

<style scoped>
.owner { margin-top: 1rem; }
fieldset { display: grid; gap: .75rem; margin: 1rem 0; }
form + .table-scroll, form + .history { margin-top: 1rem; }
</style>
