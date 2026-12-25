<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import type { AccountPublicRow } from '../../api/products';
import { accountPaymentOverview, entitlementLabel, referredAccounts, type AccountPaymentOverview, type AccountSummary, type ReferredAccount } from '../../api/accountManagement';
import { day, fen, minute, points, yuan } from '../../lib/displayText';
import AccountConsumption from './AccountConsumption.vue';
import AccountPaymentRecords from './AccountPaymentRecords.vue';

const props = defineProps<{ row: AccountPublicRow; summary: AccountSummary | undefined }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const sections = ['订单', '源力点', '消费记录', '推荐用户'] as const;
const section = ref<typeof sections[number]>('订单');

const overview = shallowRef<AccountPaymentOverview>(), reading = ref(false), failed = ref(false);
const referrals = ref<ReferredAccount[]>([]), more = ref(false), listed = ref(false), listing = ref(false), listFailed = ref(false);
const request = new AbortController(), { signal } = request;

const headline = computed(() => [
  ['版本权益', props.summary ? entitlementLabel(props.summary.entitlements) : '—'],
  ['源力点', points(overview.value?.balance ?? props.summary?.availablePoints)],
  ['账户余额', fen(props.summary?.availableWalletFen)],
  ['累计消费', props.summary ? `${points(props.summary.spentPoints)}，${yuan(props.summary.spentAmountCny)}` : '—'],
]);

async function read() {
  if (reading.value) return;
  reading.value = true; failed.value = false;
  try { overview.value = await accountPaymentOverview(props.row.userId, signal); }
  catch { failed.value = !signal.aborted; }
  finally { reading.value = false; }
}
async function readReferrals() {
  if (listing.value) return;
  listing.value = true; listFailed.value = false;
  try {
    const page = await referredAccounts(props.row.userId, referrals.value.length, signal);
    referrals.value.push(...page.items); more.value = page.hasMore; listed.value = true;
  } catch { listFailed.value = !signal.aborted; }
  finally { listing.value = false; }
}
function select(next: typeof section.value) {
  section.value = next;
  if (next === '推荐用户' && !listed.value) void readReferrals();
}
onMounted(() => { dialog.value?.showModal(); void read(); });
onUnmounted(() => request.abort());
</script>

<template>
  <dialog ref="dialog" class="drawer" aria-labelledby="account-title" @close="emit('close')" @click.self="dialog?.close()">
    <div class="sheet">
      <header>
        <div><h2 id="account-title">{{ row.displayName }}</h2><p>{{ row.status === 'ACTIVE' ? '已激活' : '待激活' }}，{{ day(row.registeredAt ?? summary?.registeredAt) }} 注册</p></div>
        <button type="button" class="quiet" autofocus @click="dialog?.close()">关闭</button>
      </header>
      <dl class="headline"><div v-for="[label, value] in headline" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div></dl>
      <dl class="facts">
        <template v-if="summary?.entitlementExpiresAt"><dt>权益到期</dt><dd>{{ minute(summary.entitlementExpiresAt) }}</dd></template>
        <template v-if="summary?.addedProjects"><dt>项目加购</dt><dd>{{ summary.addedProjects }} 个云端项目</dd></template>
        <dt>登录账号</dt><dd>{{ row.loginName }}</dd>
        <dt>手机号</dt><dd>{{ row.phone ?? summary?.phone ?? '未绑定' }}</dd>
        <dt>注册时间</dt><dd>{{ minute(row.registeredAt ?? summary?.registeredAt) }}</dd>
      </dl>
      <div class="page-tabs" role="group" aria-label="用户记录">
        <button v-for="name in sections" :key="name" type="button" :aria-pressed="section === name" @click="select(name)">{{ name }}</button>
      </div>

      <AccountConsumption v-if="section === '消费记录'" :user-id="row.userId" />
      <section v-else-if="section === '推荐用户'" aria-label="推荐用户">
        <table v-if="referrals.length"><thead><tr><th>用户</th><th>注册时间</th><th class="number">奖励</th></tr></thead>
          <tbody><tr v-for="user in referrals" :key="user.userId"><td>{{ user.displayName }}</td><td>{{ minute(user.registeredAt) }}</td><td class="number">{{ points(user.rewardPoints) }}</td></tr></tbody></table>
        <p v-if="listing" role="status">正在读取…</p>
        <p v-else-if="listFailed" role="alert">推荐用户暂时没有读到。 <button type="button" class="quiet" @click="readReferrals">重试</button></p>
        <p v-else-if="!referrals.length" class="muted">没有推荐过其他用户。</p>
        <button v-else-if="more" type="button" class="quiet" @click="readReferrals">查看更多</button>
      </section>
      <section v-else :aria-label="section" :aria-busy="reading">
        <p v-if="failed" role="alert">订单和源力点记录暂时没有读到。 <button type="button" class="quiet" @click="read">重试</button></p>
        <p v-else-if="!overview" role="status">正在读取…</p>
        <AccountPaymentRecords v-else :overview="overview" :show="section" />
      </section>
    </div>
  </dialog>
</template>

<style scoped>
.drawer { width: min(46rem, 100%); max-width: none; height: 100dvh; max-height: none; margin: 0 0 0 auto; padding: 0; color: var(--yhc-text); background: var(--yhc-surface); border: 0; box-shadow: -12px 0 32px rgb(11 31 49 / 18%); }
.drawer::backdrop { background: rgb(11 31 49 / 35%); }
.sheet { min-height: 100%; padding: 1.25rem 1.5rem 2rem; }
header { display: flex; gap: 1rem; align-items: start; justify-content: space-between; }
h2 { margin: 0; font-size: 1.25rem; overflow-wrap: anywhere; }
header p { margin: .25rem 0 0; color: var(--yhc-text-muted); }
.headline { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .75rem; margin: 1.25rem 0; }
.headline div { padding: .75rem .9rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.headline dd { margin: .3rem 0 0; font-weight: 700; }
dt { color: var(--yhc-text-muted); font-size: .85rem; }
.facts { display: grid; grid-template-columns: 5rem minmax(0, 1fr); gap: .5rem 1rem; margin: 0 0 1.25rem; }
.facts dd { margin: 0; overflow-wrap: anywhere; }
.sheet :deep(table) { width: 100%; border-collapse: collapse; }
.sheet :deep(:is(th, td)) { padding: .55rem .5rem; text-align: left; vertical-align: top; border-bottom: 1px solid var(--yhc-line); }
.sheet :deep(th) { font-size: .85rem; white-space: nowrap; }
.sheet :deep(.number) { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sheet :deep(.muted) { color: var(--yhc-text-muted); }
.sheet :deep([role=alert]) { color: var(--yhc-danger); }
.sheet :deep(button.quiet) { min-height: 2.25rem; padding: .35rem .9rem; color: var(--yhc-blue-action); white-space: nowrap; cursor: pointer; background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
@media (max-width: 40rem) { .headline { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
