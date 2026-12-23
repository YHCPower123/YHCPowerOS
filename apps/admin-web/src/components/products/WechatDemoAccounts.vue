<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import type { AccountPublicRow } from '../../api/products';
import { entitlementLabel, referredAccounts, type AccountSummary, type ReferredAccount } from '../../api/accountManagement';
import { catalogFetch } from '../../lib/acceptanceSession';
import AccountConsumption from './AccountConsumption.vue';
import AccountPaymentRecords from './AccountPaymentRecords.vue';

type Sku = 'PERSONAL' | 'TEAM' | 'POINTS' | 'TEAM_POINTS';
interface WechatAccount {
  userId: string;
  phone: string | null;
  lastLogin: string | null;
  wechatBound: boolean;
  balances: { personal: number; team: number };
  referrals?: { registrations: number; earnedPoints: number };
  grants: { sku: Sku; teamId: string | null; orderId: string }[];
  orders: { id: string; sku: Sku; amountFen: number; state: string; paidAt: string | null }[];
  ledger: { eventId?: string; kind?: 'PAYMENT' | 'REFERRAL' | 'CONSUMPTION'; orderId: string | null; points: number; teamId: string | null; paidAt: string }[];
}

const props = defineProps<{ row: AccountPublicRow; summary: AccountSummary | undefined; wechatDetails: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const account = ref<WechatAccount | null>(null);
const busy = ref(false);
const error = ref('');
const sections = ['注册资料', '推荐用户', '消费记录', '支付与源力点', '模板使用'] as const;
const section = ref<typeof sections[number]>('注册资料');
const referrals = ref<ReferredAccount[]>([]);
const referralsMore = ref(false);
const referralsLoaded = ref(false);
const referralsBusy = ref(false);
const referralsError = ref(false);
const names: Record<Sku, string> = {
  PERSONAL: '个人 OEM', TEAM: '团队 OEM', POINTS: '个人源力点', TEAM_POINTS: '团队源力点',
};
const orderStatus: Record<string, string> = { WAITING: '待支付', FULFILLED: '已到账', CLOSED: '已关闭' };
const date = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN') : '—';
const yuan = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
let request: AbortController | undefined;
let referralRequest: AbortController | undefined;

async function loadReferrals() {
  if (referralsBusy.value) return;
  const active = referralRequest = new AbortController();
  referralsBusy.value = true;
  referralsError.value = false;
  try {
    const page = await referredAccounts(props.row.userId, referrals.value.length, active.signal);
    if (active.signal.aborted) return;
    referrals.value.push(...page.items);
    referralsMore.value = page.hasMore;
    referralsLoaded.value = true;
  } catch {
    if (!active.signal.aborted) referralsError.value = true;
  } finally {
    if (!active.signal.aborted) referralsBusy.value = false;
  }
}

function select(next: typeof sections[number]) {
  section.value = next;
  if (next === '推荐用户' && !referralsLoaded.value) void loadReferrals();
}

async function load() {
  if (!props.wechatDetails || busy.value) return;
  const active = new AbortController();
  request = active;
  busy.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams({ userId: props.row.userId });
    const response = await catalogFetch('/api/v2/admin/product-accounts/wechat-demo?' + query, { signal: active.signal });
    if (!response.ok) throw Error();
    const result = await response.json() as { account: WechatAccount | null };
    if (result.account !== null && result.account?.userId !== props.row.userId) throw Error();
    if (!active.signal.aborted) account.value = result.account;
  } catch {
    if (!active.signal.aborted) error.value = '微信和点数记录暂时无法读取，请重试。';
  } finally {
    if (!active.signal.aborted) busy.value = false;
  }
}

onMounted(() => {
  dialog.value?.showModal();
  void load();
});
onUnmounted(() => {
  request?.abort();
  referralRequest?.abort();
});
</script>

<template>
  <dialog ref="dialog" class="account-detail" aria-labelledby="account-detail-title" @close="emit('close')">
    <header>
      <div><p class="eyebrow">账号详情</p><h2 id="account-detail-title">{{ row.displayName }}</h2></div>
      <button class="secondary" type="button" autofocus @click="dialog?.close()">关闭</button>
    </header>

    <nav aria-label="账号详情栏目">
      <button v-for="name in sections" :key="name" type="button" class="secondary"
        :aria-pressed="section === name" @click="select(name)">{{ name }}</button>
    </nav>
    <p v-if="wechatDetails && busy" role="status">正在读取…</p>
    <p v-else-if="wechatDetails && error" role="alert">{{ error }} <button class="secondary" type="button" @click="load">重试</button></p>

    <section v-if="section === '注册资料'" aria-label="注册资料">
      <dl class="facts">
        <div><dt>登录账号</dt><dd>{{ row.loginName }}</dd></div>
        <div><dt>账号状态</dt><dd>{{ row.status === 'ACTIVE' ? '已激活' : '待激活' }}</dd></div>
        <div><dt>注册日期</dt><dd>{{ date(summary?.registeredAt ?? null) }}</dd></div>
        <div><dt>手机号</dt><dd>{{ summary?.phone ?? account?.phone ?? (summary ? '未绑定' : '—') }}</dd></div>
        <div><dt>账号有效期</dt><dd>{{ date(row.expiresAt) }}</dd></div>
        <div><dt>目录品牌</dt><dd>{{ row.brand }}</dd></div>
        <div><dt>版本权益</dt><dd>{{ entitlementLabel(summary?.entitlements) }}</dd></div>
        <div v-if="account"><dt>微信绑定</dt><dd>{{ account.wechatBound ? '已绑定' : '未绑定' }}</dd></div>
        <div v-if="account"><dt>最近登录</dt><dd>{{ date(account.lastLogin) }}</dd></div>
      </dl>
      <p v-if="wechatDetails && !busy && !error && !account">没有微信或支付记录。</p>
    </section>

    <section v-else-if="section === '模板使用'" aria-label="模板使用">
      <dl class="facts">
        <div><dt>OEM 品牌配置</dt><dd>暂无可查配置</dd></div>
        <div><dt>方案模板</dt><dd>实际使用记录未同步</dd></div>
        <div><dt>界面模板</dt><dd>实际使用记录未同步</dd></div>
      </dl>
    </section>

    <section v-else-if="section === '推荐用户'" aria-label="推荐用户">
      <dl v-if="account?.referrals" class="facts">
        <div><dt>有效推荐注册</dt><dd>{{ account.referrals.registrations }} 人</dd></div>
        <div><dt>推荐累计奖励</dt><dd>{{ account.referrals.earnedPoints }} 点</dd></div>
      </dl>
      <p v-if="referralsBusy" role="status">正在读取推荐用户…</p>
      <p v-if="referralsError" role="alert">无法读取推荐用户。 <button type="button" @click="loadReferrals">重试</button></p>
      <p v-if="referralsLoaded && !referrals.length">暂无推荐注册。</p>
      <ul v-if="referrals.length">
        <li v-for="user in referrals" :key="user.userId">
          {{ user.displayName }} · {{ date(user.registeredAt) }} · 奖励 {{ user.rewardPoints }} 点
        </li>
      </ul>
      <button v-if="referralsMore && !referralsError" type="button" :disabled="referralsBusy" @click="loadReferrals">查看更多</button>
    </section>

    <AccountPaymentRecords v-else-if="section === '支付与源力点'" :key="row.userId" :user-id="row.userId" />

    <section v-else aria-labelledby="account-usage-title">
      <h3 id="account-usage-title">消费额度与记录</h3>
      <AccountConsumption :key="row.userId" :user-id="row.userId" />
      <template v-if="wechatDetails && account">
        <p class="context">模拟记录</p>
        <dl class="facts">
          <div><dt>个人／团队源力点余额</dt><dd>{{ account.balances.personal }} / {{ account.balances.team }} 点</dd></div>
          <div v-if="summary"><dt>合计消费</dt><dd>{{ summary.spentPoints }} 点 · ¥{{ summary.spentAmountCny }}</dd></div>
        </dl>
        <details open>
          <summary>支付订单</summary>
          <ul v-if="account.orders.length">
            <li v-for="order in account.orders" :key="order.id">
              {{ names[order.sku] }} · {{ yuan.format(order.amountFen / 100) }} · {{ orderStatus[order.state] ?? order.state }}
              <span v-if="order.paidAt"> · {{ date(order.paidAt) }}</span><br><code>{{ order.id }}</code>
            </li>
          </ul>
          <p v-else>暂无订单。</p>
        </details>
        <details open>
          <summary>源力点流水</summary>
          <ul v-if="account.ledger.length">
            <li v-for="entry in account.ledger" :key="entry.eventId ?? entry.orderId ?? ''">
              {{ entry.teamId ? '团队' : '个人' }} {{ entry.points > 0 ? '+' : '' }}{{ entry.points }} 点
              · {{ date(entry.paidAt) }}<template v-if="entry.kind === 'REFERRAL'"> · 推荐注册奖励</template>
              <template v-else-if="entry.kind === 'CONSUMPTION'"> · 模拟消费</template>
              <template v-if="entry.orderId"><br><code>{{ entry.orderId }}</code></template>
            </li>
          </ul>
          <p v-else>暂无点数流水。</p>
        </details>
      </template>
    </section>
  </dialog>
</template>

<style scoped>
.account-detail {
  width: min(42rem, calc(100% - 2rem)); max-height: calc(100dvh - 3rem); overflow: auto;
  box-sizing: border-box; padding: 1.25rem; color: var(--yhc-text); background: var(--yhc-surface);
  border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); box-shadow: var(--yhc-shadow-card);
}
.account-detail::backdrop { background: rgb(10 31 52 / 54%); }
.account-detail header { display: flex; align-items: start; justify-content: space-between; gap: 1rem; }
.account-detail nav { display: flex; flex-wrap: wrap; gap: .35rem; margin: .8rem 0; padding: .3rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.account-detail nav button { border-color: transparent; }
.account-detail nav button[aria-pressed="true"] { background: var(--yhc-blue-action); color: white; }
.account-detail h2, dd, code { overflow-wrap: anywhere; }
.account-detail h3 { margin: 1rem 0 .6rem; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: .65rem; margin: .65rem 0; }
.facts div { min-width: 0; padding: .65rem .8rem; border-radius: var(--yhc-radius-control); background: var(--yhc-paper); }
dt, .context { color: var(--yhc-text-muted); font-size: .85rem; }
dd { margin: .3rem 0 0; font-weight: 650; }
details { margin-top: .65rem; padding: .75rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); }
summary { cursor: pointer; font-weight: 700; }
li + li { margin-top: .5rem; }
.secondary { background: var(--yhc-surface); color: var(--yhc-blue-action); }
[role="alert"] { color: var(--yhc-danger); }
:is(button, summary):focus-visible { outline: 2px solid var(--yhc-blue-action); outline-offset: 2px; }
</style>
