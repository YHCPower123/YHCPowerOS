<script setup lang="ts">
import { computed, inject, nextTick, onUnmounted, ref, shallowRef, type Ref } from 'vue';
import type { AdminProfile } from '../../api/adminStaff';
import { accountSummaries, entitlementLabel, type AccountSummary } from '../../api/accountManagement';
import { productApi, type AccountPublicRow } from '../../api/products';
import { day, fen, points } from '../../lib/displayText';
import FilterRow from '../filters/FilterRow.vue';
import ListPager from '../ListPager.vue';
import AccountDrawer from './AccountDrawer.vue';
import GiftDialog from './GiftDialog.vue';

const props = defineProps<{ initialSearch?: string }>();
const emit = defineEmits<{ busy: [busy: boolean]; find: [login: string] }>();
const PAGE = 20;
const tiers = [{ value: '', label: '全部' }, { value: 'REGISTERED', label: '免费用户' }, { value: 'OEM', label: 'OEM 用户' }, { value: 'TEAM_OEM', label: '团队 OEM 用户' }];
const statuses = [{ value: '', label: '全部' }, { value: 'ACTIVE', label: '已激活' }, { value: 'PENDING_ACTIVATION', label: '待激活' }];
const empty = () => ({ search: '', tier: '', status: '', registeredFrom: '', registeredTo: '' });
const filter = ref({ ...empty(), search: props.initialSearch ?? '' });
let submitted = { ...filter.value };
const narrowed = ref(!!submitted.search);

const rows = shallowRef<readonly AccountPublicRow[]>([]), total = ref(0), page = ref(0);
const summaries = shallowRef<ReadonlyMap<string, AccountSummary>>(new Map());
const loading = ref(false), loaded = ref(false), error = ref(''), partly = ref(false);
const selected = shallowRef<AccountPublicRow | null>(null);
const profile = inject<Ref<AdminProfile | null>>('adminProfile', ref(null));
/** Giving away what is sold is up to the owner of the site, like withdrawals and refunds. */
const mayGive = computed(() => profile.value?.owner !== false);
const receiver = shallowRef<AccountPublicRow | null>(null), given = ref('');
let request: AbortController | undefined;

async function load(target = page.value) {
  request?.abort();
  const { signal } = request = new AbortController();
  loading.value = true; error.value = ''; partly.value = false;
  try {
    const result = await productApi('CN').accounts({ ...submitted, limit: PAGE, offset: target * PAGE });
    if (signal.aborted) return;
    rows.value = result.items; total.value = result.total; page.value = target; loaded.value = true;
    summaries.value = new Map();
    if (!result.items.length) return;
    try {
      const { items } = await accountSummaries('CN', result.items.map(row => row.userId), signal);
      if (!signal.aborted) summaries.value = new Map(items.map(item => [item.userId, item]));
    } catch { if (!signal.aborted) partly.value = true; }
  } catch (reason) {
    if (!signal.aborted) error.value = reason instanceof Error ? reason.message : '暂时无法读取用户，请重试。';
  } finally { if (!signal.aborted) loading.value = false; }
}
function query() {
  submitted = { ...filter.value, search: filter.value.search.trim() };
  narrowed.value = Object.values(submitted).some(Boolean);
  void load(0);
}
function pick(key: 'tier' | 'status', value: string) { filter.value[key] = value; query(); }
function reset() { filter.value = empty(); query(); }

const people = computed(() => rows.value.map(row => {
  const summary = summaries.value.get(row.userId), balance = summary?.balances;
  return {
    row, summary,
    phone: row.phone ?? summary?.phone ?? '未绑定',
    edition: summary ? entitlementLabel(summary.entitlements) : '—',
    points: points(balance ? balance.personal + balance.team : summary?.availablePoints),
    funds: fen(summary?.availableWalletFen),
    spent: points(summary?.spentPoints),
  };
}));

function give(row: AccountPublicRow) { selected.value = null; given.value = ''; receiver.value = row; }
function gave(text: string) { receiver.value = null; given.value = text; void load(); }

const dialog = ref<HTMLDialogElement | null>(null), opening = ref(false), busy = ref(false), notice = ref('');
const name = ref(''), display = ref(''), activation = ref<{ loginName: string; value: string } | null>(null);
async function startProvision() {
  opening.value = true; notice.value = ''; activation.value = null; name.value = ''; display.value = '';
  await nextTick();
  dialog.value?.showModal();
}
async function provision() {
  if (busy.value) return;
  busy.value = true; notice.value = ''; emit('busy', true);
  try {
    const result = await productApi('CN').provision(name.value, display.value);
    activation.value = { loginName: result.user.loginName, value: result.activationToken };
    void load(0);
  } catch (reason) { notice.value = reason instanceof Error ? reason.message : '暂时无法开通，请重试。'; }
  finally { busy.value = false; emit('busy', false); }
}
onUnmounted(() => { request?.abort(); emit('busy', false); });
void load(0);
</script>

<template>
  <form class="filter-card" data-account-query @submit.prevent="query">
    <FilterRow label="版本权益" :options="tiers" :model-value="filter.tier" @update:model-value="pick('tier', $event)" />
    <FilterRow label="账号状态" :options="statuses" :model-value="filter.status" @update:model-value="pick('status', $event)" />
    <div class="filter-row"><strong>查找用户</strong>
      <div class="search">
        <input v-model="filter.search" name="account-search" maxlength="120" aria-label="名称、账号或手机号后四位" placeholder="名称、账号或手机号后四位">
        <span class="dates">注册时间 <input v-model="filter.registeredFrom" type="date" aria-label="注册时间从" :max="filter.registeredTo || undefined"> 至 <input v-model="filter.registeredTo" type="date" aria-label="注册时间到" :min="filter.registeredFrom || undefined"></span>
        <button class="primary">查询</button><button type="button" data-reset @click="reset">重置</button>
      </div>
    </div>
  </form>

  <section class="card">
    <div class="toolbar-line"><h3>用户</h3>
      <button type="button" class="quiet" :disabled="loading" @click="load()">刷新</button>
      <button type="button" data-open-provision @click="startProvision">开通账号</button></div>
    <p v-if="given" class="notice" role="status">{{ given }}</p>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load()">重试</button></p>
    <p v-if="partly" class="notice error" role="alert">权益和余额暂时没有读到。 <button type="button" class="quiet" @click="load()">重试</button></p>
    <div v-if="people.length" class="table-scroll" tabindex="0" :aria-busy="loading"><table aria-label="用户">
      <thead><tr><th>用户</th><th>手机号</th><th>版本权益</th><th class="number">源力点</th><th class="number">账户余额</th><th class="number">累计消费</th><th>注册时间</th><th>状态</th><th>操作</th></tr></thead>
      <tbody><tr v-for="person in people" :key="person.row.userId" :data-user="person.row.userId">
        <td class="person"><strong>{{ person.row.displayName }}</strong><small :title="person.row.loginName">{{ person.row.loginName }}</small></td>
        <td :class="{ muted: person.phone === '未绑定' }">{{ person.phone }}</td>
        <td data-edition>{{ person.edition }}<small v-if="person.summary?.entitlementExpiresAt">{{ day(person.summary.entitlementExpiresAt) }} 到期</small></td>
        <td class="number">{{ person.points }}</td>
        <td class="number">{{ person.funds }}</td>
        <td class="number">{{ person.spent }}</td>
        <td>{{ day(person.row.registeredAt) }}</td>
        <td><span class="status" :data-status="person.row.status">{{ person.row.status === 'ACTIVE' ? '已激活' : '待激活' }}</span></td>
        <td><button type="button" aria-haspopup="dialog" :aria-label="`查看${person.row.displayName}`" @click="selected = person.row">查看</button>
          <button v-if="mayGive" type="button" aria-haspopup="dialog" :aria-label="`赠送给${person.row.displayName}`" @click="give(person.row)">赠送</button></td>
      </tr></tbody>
    </table></div>
    <p v-else-if="loading" class="muted" role="status">正在读取…</p>
    <p v-else-if="loaded && !error" class="muted">{{ narrowed ? '没有符合条件的用户。' : '还没有用户注册。' }}</p>
    <ListPager v-if="total" :model-value="page" :total="total" :page-size="PAGE" unit="位用户" :disabled="loading" @update:model-value="load" />
  </section>

  <dialog v-if="opening" ref="dialog" class="card" aria-labelledby="provision-title" @close="opening = false; activation = null" @cancel="busy && $event.preventDefault()">
    <div v-if="activation" class="stack" data-activation>
      <h3 id="provision-title">账号已开通</h3>
      <p>请把登录账号和激活码交给使用者，由本人在桌面端设置密码。激活码 24 小时内有效，关闭后不再显示。</p>
      <label>登录账号<input :value="activation.loginName" readonly></label>
      <label>激活码<input :value="activation.value" readonly autocomplete="off" @focus="($event.target as HTMLInputElement).select()"></label>
      <div class="actions"><button type="button" @click="dialog?.close()">我已记下，关闭</button></div>
    </div>
    <form v-else class="stack" data-account-provision @submit.prevent="provision">
      <h3 id="provision-title">开通账号</h3>
      <p class="muted">用户一般用微信自己注册。这里用于给没有微信的使用者开通。</p>
      <label>登录账号<input v-model.trim="name" name="account-login-name" autocomplete="off" minlength="3" maxlength="80" pattern="[A-Za-z0-9_.\-]+" title="3 位以上的字母、数字、点、横线或下划线" placeholder="字母和数字，3 位以上" required :disabled="busy"></label>
      <label>显示名称<input v-model.trim="display" name="account-display-name" maxlength="120" required :disabled="busy"></label>
      <p v-if="notice" class="notice error" role="alert">{{ notice }}</p>
      <div class="actions"><button :disabled="busy">{{ busy ? '正在开通…' : '开通' }}</button><button type="button" class="quiet" :disabled="busy" @click="dialog?.close()">取消</button></div>
    </form>
  </dialog>
  <GiftDialog v-if="receiver" :key="receiver.userId" :row="receiver" :summary="summaries.get(receiver.userId)" @close="receiver = null" @done="gave" @busy="emit('busy', $event)" />
  <AccountDrawer v-if="selected" :key="selected.userId" :row="selected" :may-give="mayGive" :summary="summaries.get(selected.userId)" @close="selected = null" @give="give(selected)" />
</template>

<style scoped>
.filter-card { margin: 0; }
.search { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding-block: .25rem; }
.search input[name=account-search] { width: 16rem; }
.dates { display: inline-flex; flex-wrap: wrap; gap: .4rem; align-items: center; margin-inline: .5rem; color: var(--yhc-text-muted); }
.toolbar-line { align-items: center; }
.toolbar-line h3 { flex: 1; margin: 0; }
.table-scroll { margin-top: 0; }
table { min-width: 56rem; }
tbody tr:hover { background: var(--yhc-selected-soft); }
[aria-busy=true] tbody { opacity: .55; }
.person strong { display: block; max-width: 14rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.person small { display: block; max-width: 14rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-edition] { white-space: nowrap; }
[data-edition] small { display: block; }
tbody td:last-child { white-space: nowrap; }
.number { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.status::before { content: ''; display: inline-block; width: .5rem; height: .5rem; margin-right: .4rem; background: var(--yhc-warning); border-radius: 50%; }
.status[data-status=ACTIVE]::before { background: var(--yhc-success); }
dialog.card { width: min(28rem, calc(100% - 2rem)); margin: auto; }
dialog::backdrop { background: rgb(10 31 52 / 45%); }
.stack { display: grid; gap: 1rem; }
.stack :is(h3, p) { margin: 0; }
.stack label { display: grid; gap: .4rem; }
</style>
