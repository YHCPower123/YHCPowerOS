<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue';
import { catalogFetch } from '../../lib/acceptanceSession';
import { fen, minute } from '../../lib/displayText';
import FilterRow from '../filters/FilterRow.vue';

type Status = 'SUBMITTED' | 'PAID' | 'REJECTED';
type Item = { id: string; userId: string; displayName: string; loginName: string; amountFen: number; createdAt: string; state: Status; note?: string | null; receipt?: string | null };
const emit = defineEmits<{ busy: [busy: boolean]; find: [login: string] }>();
const endpoint = '/api/v2/admin/product-accounts/withdrawals';
const states: Record<Status, string> = { SUBMITTED: '待处理', PAID: '已打款', REJECTED: '已退回' };
const items = shallowRef<readonly Item[]>([]), loaded = ref(false), busy = ref(false), message = ref('');
const state = ref<Status | ''>('SUBMITTED');
const options = computed(() => [{ value: '', label: '全部' }, ...Object.entries(states).map(([value, label]) => (
  { value, label: `${label} ${items.value.filter(row => row.state === value).length}` }))]);
const shown = computed(() => items.value.filter(row => !state.value || row.state === state.value));
const dialog = ref<HTMLDialogElement | null>(null), selected = ref<Item | null>(null), failure = ref('');
const decision = ref<'PAID' | 'REJECTED'>('PAID'), receipt = ref(''), note = ref('');

async function load() {
  if (busy.value) return;
  busy.value = true; message.value = '';
  try {
    const response = await catalogFetch(endpoint, { cache: 'no-store' });
    if (response.status === 503) message.value = '这里还没有启用推广提现。';
    else if (!response.ok) throw Error();
    else { items.value = (await response.json()).items; loaded.value = true; }
  } catch { message.value = '暂时无法读取提现申请，请重试。'; }
  finally { busy.value = false; }
}
async function review(row: Item) {
  selected.value = row; decision.value = 'PAID'; receipt.value = ''; note.value = ''; failure.value = '';
  await nextTick();
  dialog.value?.showModal();
}
async function save() {
  if (!selected.value || busy.value) return;
  busy.value = true; failure.value = ''; emit('busy', true);
  try {
    const response = await catalogFetch(`${endpoint}/${selected.value.id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: decision.value, note: note.value, receipt: decision.value === 'PAID' ? receipt.value : null }),
    });
    if (!response.ok) throw Error();
    dialog.value?.close();
  } catch { failure.value = '没有保存成功，请核对申请状态和回单编号后重试。'; }
  finally { busy.value = false; emit('busy', false); }
  if (!failure.value) await load();
}
onMounted(load);
</script>

<template>
  <div class="filter-card"><FilterRow label="处理状态" :options="options" :model-value="state" @update:model-value="state = $event as Status | ''" /></div>
  <section class="card" data-withdrawals>
    <div class="toolbar-line"><h3>提现申请</h3><button type="button" class="quiet" :disabled="busy" @click="load">刷新</button></div>
    <p v-if="message" class="notice error" role="alert">{{ message }}</p>
    <div v-if="shown.length" class="table-scroll" tabindex="0"><table>
      <thead><tr><th>申请时间</th><th>用户</th><th class="number">金额</th><th>状态</th><th>回单和备注</th><th>操作</th></tr></thead>
      <tbody><tr v-for="row in shown" :key="row.id">
        <td>{{ minute(row.createdAt) }}</td>
        <td><button type="button" @click="emit('find', row.loginName)">{{ row.displayName }}</button></td>
        <td class="number">{{ fen(row.amountFen) }}</td>
        <td><span class="state" :data-state="row.state">{{ states[row.state] }}</span></td>
        <td>{{ [row.receipt && `回单 ${row.receipt}`, row.note].filter(Boolean).join('，') || '—' }}</td>
        <td><button v-if="row.state === 'SUBMITTED'" type="button" :data-review="row.id" :disabled="busy" @click="review(row)">处理</button><template v-else>—</template></td>
      </tr></tbody>
    </table></div>
    <p v-else-if="busy && !loaded" class="muted" role="status">正在读取…</p>
    <p v-else-if="loaded" class="muted">{{ state === 'SUBMITTED' ? '没有待处理的提现申请。' : '没有符合条件的提现申请。' }}</p>
  </section>

  <dialog v-if="selected" ref="dialog" class="card" aria-labelledby="withdrawal-title" @close="selected = null">
    <form @submit.prevent="save">
      <h3 id="withdrawal-title">处理 {{ selected.displayName }} 的提现申请，{{ fen(selected.amountFen) }}</h3>
      <label class="check"><input v-model="decision" type="radio" value="PAID" :disabled="busy">已经打款，登记回单</label>
      <label class="check"><input v-model="decision" type="radio" value="REJECTED" :disabled="busy">退回申请，金额回到用户的推广收益</label>
      <label v-if="decision === 'PAID'">打款回单编号<input v-model.trim="receipt" name="receipt" maxlength="100" pattern="[A-Za-z0-9_\-]+" required :disabled="busy"></label>
      <label>备注<input v-model.trim="note" name="note" maxlength="160" required :disabled="busy"></label>
      <p v-if="failure" class="notice error" role="alert">{{ failure }}</p>
      <div class="actions"><button :disabled="busy || !note || (decision === 'PAID' && !receipt)">{{ busy ? '正在保存…' : '保存' }}</button>
        <button type="button" class="quiet" :disabled="busy" @click="dialog?.close()">取消</button></div>
    </form>
  </dialog>
</template>

<style scoped>
.filter-card { margin: 0; }
.toolbar-line { align-items: center; }
.toolbar-line h3 { flex: 1; margin: 0; }
.number { text-align: right; font-variant-numeric: tabular-nums; }
.state[data-state=SUBMITTED] { color: var(--yhc-warning); font-weight: 700; }
.state[data-state=PAID] { color: var(--yhc-success); }
.state[data-state=REJECTED] { color: var(--yhc-text-muted); }
dialog.card { width: min(30rem, calc(100% - 2rem)); margin: auto; }
dialog::backdrop { background: rgb(10 31 52 / 45%); }
dialog form { display: grid; gap: 1rem; }
dialog h3 { margin: 0; }
dialog label { display: grid; gap: .4rem; font-size: .9rem; }
</style>
