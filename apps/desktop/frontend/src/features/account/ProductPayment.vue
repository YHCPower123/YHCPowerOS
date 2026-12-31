<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ProductOemEdition, ProductOemGrant } from '../../application/productAccount';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { accountEditions, oemPersonalBonus, oemSkus, type AccountPaidEdition } from './accountEditionGuide';
import type { AccountSection } from './accountSections';

type Kind = ProductOemEdition | 'POINTS' | 'CASH_TOPUP' | 'PROJECT_PACK' | 'SPACE_PACK';
type ExternalChannel = 'WECHAT' | 'ALIPAY';
type Channel = ExternalChannel | 'BALANCE';
export type Offer = { sku: string; kind: Kind; amountFen: number; points: number; /** Of the team edition: for the wallet of the team. */ teamPoints?: number };
type Withdrawal = { id: string; state: 'SUBMITTED' | 'PAID' | 'REJECTED'; amountFen: number; createdAt: string; note?: string };
type Order = Offer & { id: string; channel?: Channel; state: 'WAITING' | 'FULFILLED' | 'CLOSED'; qrImage: string | null; checkoutReady?: boolean; expiresAt: string };
/** Cloud projects of this account; `packs` are the ones bought for a year. */
export type CloudProjectAllowance = {
  limit: number; added: number; used: number; keepDays: number | null;
  packs: { projects: number; startsAt: string; expiresAt: string; renewed: boolean }[];
};
/** Room for the files of 工程记录. */
export type BuildSpace = {
  usedBytes: number; mostBytes: number; addedBytes: number; keepDays: number | null;
  packs: { gb: number; startsAt: string; expiresAt: string; renewed: boolean }[];
};
export type PaymentView = {
  buildSpace?: BuildSpace;
  projects?: CloudProjectAllowance;
  funds?: {
    prepaidFen: number; rechargeEnabled: boolean; balanceEnabled?: boolean; phoneVerified?: boolean; promotionEnabled?: boolean;
    promotionAvailableFen?: number; promotionRecoveryFen?: number; promotionPendingFen?: number;
    inviteEnabled?: boolean; inviteUrl?: string | null; inviteRewardPoints?: number;
    withdrawals?: Withdrawal[];
  };
  /** Has a paid edition now, an own one or as a member of a team. */ member?: boolean;
  /** What this person may still use of the team's points; null without a team. */ teamPoints?: number | null;
  enabled: boolean; channels?: Record<ExternalChannel, boolean>; balance: number; offers: Offer[]; orders: Order[]; grants: ProductOemGrant[];
};

export type PermanentOemStatus = 'loading' | 'unavailable' | 'owned' | 'available';

const props = defineProps<{ epoch: number; section?: AccountSection; connected: boolean; closeOnOemPaid?: boolean }>();
const emit = defineEmits<{ loaded: [view: PaymentView | null]; 'load-failed': []; 'oem-updated': [] }>();
const view = ref<PaymentView | null>(null);
const checkoutOffer = ref<Offer | null>(null);
const order = ref<Order | null>(null);
const message = ref('');
const checkoutMessage = ref('');
const busy = ref(false);
const checking = ref(false);
const quoteChanged = ref(false);
const now = ref(Date.now());
const recharge = ref<HTMLDialogElement | null>(null);
const checkout = ref<HTMLDialogElement | null>(null);
const checkIntervalMs = 3_000;
let checkTimer: ReturnType<typeof setTimeout> | undefined;
let grantTimer: ReturnType<typeof setTimeout> | undefined;
let checkoutGeneration = 0;
let balanceRequestId: string | undefined;
let refreshGeneration = 0;
const labels: Record<Kind, string> = { PERSONAL: accountEditions.personal.name, PERSONAL_MONTHLY: accountEditions.monthly.name, TEAM: '团队 OEM', POINTS: '源力点充值', CASH_TOPUP: '账户资金充值', PROJECT_PACK: '云端项目加购一年', SPACE_PACK: '工程记录空间一年' };
const states = { WAITING: '待支付', FULFILLED: '已到账', CLOSED: '已关闭' };
const paymentChannels = [
  { id: 'WECHAT', label: '微信支付', app: '微信' }, { id: 'ALIPAY', label: '支付宝', app: '支付宝' },
] as const;
const amount = (fen: number) => (fen / 100).toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' });
const points = (value: number) => value.toLocaleString('zh-CN');
const referenceFen = (offer: Offer) => offer.points / 10;
const discount = (offer: Offer) => (10 * offer.amountFen / referenceFen(offer)).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const previousOemOrder = computed(() => {
  const current = checkoutOffer.value;
  const previous = order.value;
  if (current && (current.kind === 'PERSONAL' || current.kind === 'TEAM') && previous?.state === 'WAITING'
      && (previous.amountFen !== current.amountFen || previous.points !== current.points)) return previous;
});
const checkoutQuote = computed(() => previousOemOrder.value ? checkoutOffer.value : order.value ?? checkoutOffer.value);
const channel = computed(() => order.value ? paymentChannels.find(item => item.id === (order.value?.channel ?? 'WECHAT')) : undefined);
const checkoutChannels = computed(() => checkoutQuote.value?.kind === 'CASH_TOPUP' ? paymentChannels.filter(item => item.id === 'WECHAT') : paymentChannels);
const expiration = computed(() => Date.parse(order.value?.expiresAt ?? ''));
const expired = computed(() => expiration.value <= now.value);
const channelsLocked = computed(() => busy.value || checking.value || quoteChanged.value || Boolean(previousOemOrder.value));
const payable = computed(() => order.value?.state === 'WAITING' && !expired.value && !quoteChanged.value && !previousOemOrder.value);
const qrImage = computed(() => payable.value && channel.value?.id === 'WECHAT' ? order.value?.qrImage : null);
const alipayCheckout = computed(() => payable.value && channel.value?.id === 'ALIPAY'
  && order.value?.checkoutReady && channelEnabled('ALIPAY'));

const usableFunds = computed(() => (view.value?.funds?.prepaidFen ?? 0) + (view.value?.funds?.promotionAvailableFen ?? 0));
const canPayFromFunds = computed(() => Boolean(view.value?.funds?.balanceEnabled && checkoutQuote.value?.kind !== 'CASH_TOPUP'));

function channelEnabled(id: Channel) {
  if (id === 'BALANCE') return canPayFromFunds.value && usableFunds.value >= (checkoutQuote.value?.amountFen ?? Infinity);
  if (!view.value?.enabled || (checkoutQuote.value?.kind === 'CASH_TOPUP' && id !== 'WECHAT')) return false;
  return view.value.channels ? view.value.channels[id] : id === 'WECHAT';
}

function openRecharge() {
  if (!props.connected || recharge.value?.open) return;
  message.value = '';
  recharge.value?.showModal();
  void refresh();
}
async function openCheckout(offer: Offer, existing?: Order) {
  if (!props.connected || checkoutOffer.value) return;
  const generation = checkoutGeneration;
  if (recharge.value?.open) recharge.value.close();
  checkoutOffer.value = offer;
  balanceRequestId = undefined;
  order.value = existing ?? view.value?.orders.find(item => item.sku === offer.sku && item.state === 'WAITING') ?? null;
  now.value = Date.now();
  await nextTick();
  if (generation !== checkoutGeneration) return;
  checkout.value?.showModal();
  if (order.value) await checkOrder();
  if (!existing && offer.kind === 'CASH_TOPUP' && generation === checkoutGeneration && checkout.value?.open) {
    await chooseChannel('WECHAT');
  }
}

function openOemCheckout(offer: Offer) {
  if (!view.value?.enabled || offer.kind === 'POINTS' || offer.kind === 'CASH_TOPUP') return;
  return openCheckout(offer);
}
function permanentOemOffer(edition: AccountPaidEdition) {
  const sku = oemSkus[edition];
  const offers = view.value?.offers.filter(offer => offer.sku === sku);
  const offer = offers?.length === 1 ? offers[0] : undefined;
  if (offer?.kind === sku && offer.amountFen === accountEditions[edition].amountFen && offer.points === oemPersonalBonus) return offer;
}
function permanentOemStatus(edition: AccountPaidEdition): PermanentOemStatus {
  if (!props.connected) return 'unavailable';
  if (!view.value) return message.value ? 'unavailable' : 'loading';
  if (view.value.grants.some(grant => grant.edition === oemSkus[edition] && grant.active && !grant.expiresAt)) return 'owned'; // One lent for some months can still be bought.
  return view.value.enabled && permanentOemOffer(edition) ? 'available' : 'unavailable';
}
function openPermanentOemCheckout(edition: AccountPaidEdition) {
  if (permanentOemStatus(edition) !== 'available') return;
  const offer = permanentOemOffer(edition);
  if (offer) return openCheckout(offer);
}
function openFundsCheckout(amountFen: number) {
  if (!view.value?.funds?.rechargeEnabled || !Number.isInteger(amountFen) || amountFen < 100 || amountFen > 300_000) return;
  return openCheckout({ sku: `CASH-${amountFen}`, kind: 'CASH_TOPUP', amountFen, points: 0 });
}
async function createPromotionLink() {
  if (!props.connected || !view.value?.funds?.phoneVerified) return;
  const epoch = props.epoch;
  await invokeDesktopCommand('product_account_payment', { accountEpoch: epoch, promotionLink: true });
  if (epoch === props.epoch) await refresh();
}
async function requestWithdrawal(amountFen: number, requestId: string) {
  if (!props.connected || !view.value?.funds?.phoneVerified) return;
  const epoch = props.epoch;
  await invokeDesktopCommand('product_account_payment', { accountEpoch: epoch, withdrawal: { amountFen, requestId } });
  if (epoch === props.epoch) await refresh();
}
defineExpose({ openRecharge, openOemCheckout, permanentOemStatus, openPermanentOemCheckout, openFundsCheckout, createPromotionLink, requestWithdrawal, refresh });

function publishView(next: PaymentView) {
  clearTimeout(grantTimer);
  const now = Date.now();
  let nextExpiry = Infinity;
  const grants = next.grants.map(grant => {
    const expiry = Date.parse(grant.expiresAt ?? '');
    const ends = grant.edition === 'PERSONAL_MONTHLY' || !!grant.expiresAt;
    const active = ends ? grant.active === true && expiry > now : grant.active !== false;
    if (active && ends) nextExpiry = Math.min(nextExpiry, expiry);
    return { ...grant, active };
  });
  view.value = { ...next, grants };
  emit('loaded', view.value);
  if (Number.isFinite(nextExpiry)) {
    grantTimer = setTimeout(refreshOnFocus, Math.min(nextExpiry - now, 2_147_483_647));
  }
}

function refreshOnFocus() {
  if (view.value) publishView(view.value);
  void refresh();
}

async function refresh() {
  const epoch = props.epoch;
  if (!props.connected) return;
  const generation = ++refreshGeneration;
  try {
    const next = await invokeDesktopCommand<PaymentView>('product_account_payment', { accountEpoch: epoch });
    if (generation === refreshGeneration && epoch === props.epoch && props.connected) publishView(next);
  } catch {
    if (generation === refreshGeneration && epoch === props.epoch && props.connected) {
      message.value = '暂时无法读取支付状态，请重试。';
      emit('load-failed');
    }
  }
}

async function chooseChannel(nextChannel: Channel) {
  const expected = checkoutQuote.value;
  if (!expected || !props.connected || !channelEnabled(nextChannel) || channelsLocked.value
      || order.value?.state === 'FULFILLED' || (channel.value?.id === nextChannel && (qrImage.value || alipayCheckout.value))) return;
  const previous = order.value;
  const replaceOrderId = previous?.state === 'WAITING' && channel.value?.id !== nextChannel ? previous.id : undefined;
  clearTimeout(checkTimer);
  const generation = checkoutGeneration;
  const epoch = props.epoch;
  busy.value = true;
  checkoutMessage.value = '';
  try {
    const balance = nextChannel === 'BALANCE'
      ? { requestId: balanceRequestId ??= crypto.randomUUID(), amountFen: expected.amountFen, points: expected.points }
      : undefined;
    const next = await invokeDesktopCommand<Order>('product_account_payment', {
      accountEpoch: epoch, sku: expected.sku, channel: nextChannel,
      ...(replaceOrderId ? { replaceOrderId } : {}), ...(balance ? { balance } : {}),
    });
    if (generation !== checkoutGeneration || epoch !== props.epoch || !checkout.value?.open) return;
    if (next.sku !== expected.sku || next.kind !== expected.kind) {
      checkoutMessage.value = '订单与所选商品不一致，请查询支付结果或重新打开收银台。';
      return;
    }
    order.value = next;
    quoteChanged.value = next.state === 'WAITING' && !previousOemOrder.value
      && (next.amountFen !== expected.amountFen || next.points !== expected.points);
    if (quoteChanged.value) {
      checkoutMessage.value = '报价已变更，请核对新金额和点数。';
    }
    await refresh();
    finishOemCheckout(next, generation, epoch);
  } catch (reason) {
    if (generation !== checkoutGeneration || epoch !== props.epoch) return;
    const code = reason instanceof Error ? reason.message : reason;
    if (code === 'PAYMENT_SWITCH_PENDING') {
      checkoutMessage.value = '原订单仍在确认，请先查询支付结果。';
    } else if (code === 'PAYMENT_ORDER_CHANGED') {
      checkoutMessage.value = '订单状态已变更，请查询结果或重新打开收银台。';
      await refresh();
    } else if (code === 'PAYMENT_OFFER_CHANGED') {
      checkoutMessage.value = '报价已变更，请重新打开收银台核对金额和点数。';
      await refresh();
    } else if (code === 'PAYMENT_BALANCE_INSUFFICIENT') {
      checkoutMessage.value = '账户资金不足，可以选择微信支付或支付宝。';
      await refresh();
    } else if (code === 'PAYMENT_CHANNEL_UNAVAILABLE') {
      checkoutMessage.value = '此支付渠道当前不可用，请选择其他渠道。';
      await refresh();
    } else {
      checkoutMessage.value = '暂时无法处理订单，请查询订单状态后重试。';
    }
  } finally {
    if (generation === checkoutGeneration) {
      busy.value = false;
      scheduleCheck();
    }
  }
}

async function openAlipayCheckout() {
  now.value = Date.now();
  if (!alipayCheckout.value || !order.value || busy.value || checking.value || !props.connected) return;
  clearTimeout(checkTimer);
  const generation = checkoutGeneration;
  const epoch = props.epoch;
  busy.value = true;
  checkoutMessage.value = '';
  try {
    await invokeDesktopCommand('open_product_alipay_checkout', { accountEpoch: epoch, orderId: order.value.id });
  } catch {
    if (generation === checkoutGeneration && epoch === props.epoch) {
      checkoutMessage.value = '暂时无法打开支付宝收银台，请查询订单后重试。';
    }
  } finally {
    if (generation === checkoutGeneration) {
      busy.value = false;
      scheduleCheck();
    }
  }
}

function confirmQuote() {
  if (!quoteChanged.value || busy.value || checking.value || order.value?.state !== 'WAITING') return;
  quoteChanged.value = false;
  checkoutMessage.value = '';
  scheduleCheck();
}

function scheduleCheck() {
  clearTimeout(checkTimer);
  now.value = Date.now();
  if (!props.connected || !checkout.value?.open || order.value?.state !== 'WAITING' || quoteChanged.value) return;
  const remaining = expiration.value - now.value;
  if (Number.isFinite(remaining) && remaining >= 0) {
    checkTimer = setTimeout(() => void checkOrder(true), Math.min(checkIntervalMs, remaining + 100));
  }
}

async function checkOrder(automatic = false) {
  if (busy.value || checking.value || !props.connected || !checkout.value?.open || order.value?.state !== 'WAITING') return;
  clearTimeout(checkTimer);
  now.value = Date.now();
  const generation = checkoutGeneration;
  const epoch = props.epoch;
  const orderId = order.value.id;
  const previousQuotePending = Boolean(previousOemOrder.value);
  checking.value = true;
  try {
    const next = await invokeDesktopCommand<Order>('product_account_payment', { accountEpoch: epoch, orderId });
    if (generation !== checkoutGeneration || epoch !== props.epoch || !checkout.value?.open) return;
    order.value = previousQuotePending && next.state === 'CLOSED' ? null : next;
    if (next.state !== 'WAITING' || (!automatic && !quoteChanged.value)) checkoutMessage.value = '';
    if (next.state !== 'WAITING') {
      quoteChanged.value = false;
      await refresh();
      finishOemCheckout(next, generation, epoch);
    }
  } catch {
    if (!automatic && generation === checkoutGeneration) checkoutMessage.value = '暂时无法查询支付结果，请稍后重试。';
  } finally {
    if (generation === checkoutGeneration) {
      checking.value = false;
      scheduleCheck();
    }
  }
}

function finishOemCheckout(next: Order, generation: number, epoch: number) {
  if (generation !== checkoutGeneration || epoch !== props.epoch || next.state !== 'FULFILLED' ||
      next.kind === 'POINTS' || next.kind === 'CASH_TOPUP' || next.kind === 'PROJECT_PACK' || next.kind === 'SPACE_PACK') return;
  emit('oem-updated');
  if (props.closeOnOemPaid) checkout.value?.close();
}

function resetCheckout() {
  checkoutGeneration++;
  clearTimeout(checkTimer);
  busy.value = false;
  checking.value = false;
  quoteChanged.value = false;
  checkoutMessage.value = '';
  checkoutOffer.value = null;
  order.value = null;
}

watch(() => [props.epoch, props.connected] as const, () => {
  ++refreshGeneration;
  clearTimeout(grantTimer);
  recharge.value?.close();
  checkout.value?.close();
  resetCheckout();
  message.value = '';
  view.value = null;
  emit('loaded', null);
  void refresh();
}, { immediate: true });
watch(() => props.section, () => recharge.value?.close());
onMounted(() => window.addEventListener('focus', refreshOnFocus));
onBeforeUnmount(() => {
  ++refreshGeneration;
  clearTimeout(grantTimer);
  window.removeEventListener('focus', refreshOnFocus);
  resetCheckout();
});
</script>

<template>
  <section v-if="connected && (section === 'version' || section === 'consumption')" class="payment-panel"
    aria-labelledby="desktop-payment-title">
    <h2 id="desktop-payment-title">在线支付</h2>
    <template v-if="view">
      <p>可用源力点 {{ view.balance.toLocaleString('zh-CN') }} 点</p>
      <p v-if="!view.enabled">暂未开通在线支付。</p>
      <template v-if="section === 'consumption'">
        <h3>最近支付订单</h3>
        <ul v-if="view.orders.length">
          <li v-for="entry in view.orders" :key="entry.id">
            {{ labels[entry.kind] }} · {{ amount(entry.amountFen) }} · {{ states[entry.state] }}
            <button v-if="entry.state === 'WAITING'" type="button" :disabled="busy"
              @click="openCheckout(entry, entry)">查看订单</button>
          </li>
        </ul>
        <p v-else>暂无支付订单。</p>
      </template>
    </template>
    <button v-else-if="message" type="button" @click="message=''; refresh()">重新读取</button>
    <p v-else>正在读取支付状态…</p>
    <p v-if="message && !order" role="status">{{ message }}</p>
  </section>
  <dialog ref="recharge" class="payment-checkout recharge-dialog" aria-labelledby="desktop-recharge-title">
    <header class="recharge-header">
      <h2 id="desktop-recharge-title">充值源力点</h2>
      <button class="recharge-close" type="button" aria-label="关闭充值" :disabled="busy" @click="recharge?.close()">×</button>
    </header>
    <template v-if="view">
      <p v-if="!view.enabled" class="recharge-status">暂未开通在线支付。</p>
      <template v-if="view.offers.some(offer => offer.kind === 'POINTS')">
        <p class="recharge-reference">折扣按 ¥10／10,000 点计算。</p>
        <div class="recharge-options">
          <button v-for="offer in view.offers.filter(item => item.kind === 'POINTS')" :key="offer.sku" class="recharge-option"
            type="button" :disabled="busy || !view.enabled" @click="openCheckout(offer)">
            <strong>{{ amount(offer.amountFen) }}</strong>
            <span>到账 {{ points(offer.points) }} 点</span>
            <small v-if="offer.amountFen < referenceFen(offer)">{{ discount(offer) }} 折</small>
          </button>
        </div>
      </template>
    </template>
    <p v-else-if="!message" role="status">正在读取充值档位…</p>
    <p v-if="message" role="status">{{ message }}</p>
    <button v-if="!view && message" type="button" @click="message=''; refresh()">重新读取</button>
  </dialog>
  <dialog v-if="checkoutQuote" ref="checkout" class="payment-checkout checkout-dialog" aria-labelledby="desktop-checkout-title"
    @close="resetCheckout" @cancel="busy && $event.preventDefault()">
    <header class="recharge-header">
      <h2 id="desktop-checkout-title">订单支付</h2>
      <button class="recharge-close" type="button" aria-label="关闭收银台" :disabled="busy" @click="checkout?.close()">×</button>
    </header>
    <div class="checkout-summary">
      <span>{{ labels[checkoutQuote.kind] }}</span>
      <strong>{{ amount(checkoutQuote.amountFen) }}</strong>
      <span v-if="checkoutQuote.kind === 'PERSONAL_MONTHLY' || checkoutQuote.points" class="checkout-points">
        {{ checkoutQuote.kind === 'POINTS' ? '到账' : '赠送' }} {{ points(checkoutQuote.points) }} 源力点
      </span>
    </div>
    <div v-if="order?.state !== 'FULFILLED'" class="checkout-channels" role="group" aria-label="选择支付渠道">
      <button v-for="option in checkoutChannels" :key="option.id" type="button" class="checkout-channel"
        :data-payment-channel="option.id" :aria-pressed="!previousOemOrder && channel?.id === option.id"
        :disabled="channelsLocked || !channelEnabled(option.id) || (channel?.id === option.id && Boolean(qrImage || alipayCheckout))"
        @click="chooseChannel(option.id)">
        {{ option.label }}
        <small v-if="!channelEnabled(option.id)">{{ option.label }}暂未开通</small>
      </button>
      <button v-if="canPayFromFunds" type="button" class="checkout-channel" data-payment-channel="BALANCE"
        :disabled="channelsLocked || !channelEnabled('BALANCE')" @click="chooseChannel('BALANCE')">
        用账户资金支付
        <small>可用 {{ amount(usableFunds) }} · 优先使用充值金额</small>
      </button>
    </div>
    <p v-if="busy" class="checkout-message" role="status">正在处理支付订单…</p>
    <section v-if="order" class="checkout-result" aria-label="订单状态">
      <div class="checkout-order-status">
        <span v-if="channel">{{ previousOemOrder ? '原订单支付渠道' : '支付渠道' }} {{ channel.label }}</span>
        <span v-else-if="order.channel === 'BALANCE'">支付渠道 账户资金</span>
        <strong role="status">{{ order.state === 'FULFILLED' ? (['POINTS', 'CASH_TOPUP'].includes(order.kind) ? '充值成功' : ['PERSONAL_MONTHLY', 'PROJECT_PACK', 'SPACE_PACK'].includes(order.kind) ? '支付成功' : '开通成功') : states[order.state] }}</strong>
      </div>
      <template v-if="qrImage && channel">
        <img :src="qrImage" :alt="`${channel.label}二维码`" width="192" height="192" />
        <p>请使用手机{{ channel.app }}扫一扫。</p>
      </template>
      <template v-else-if="alipayCheckout">
        <p>在浏览器打开支付宝收银台，用手机支付宝扫码。付款后可返回这里查看结果。</p>
        <button data-open-alipay-checkout type="button" class="checkout-channel" :disabled="busy || checking"
          @click="openAlipayCheckout">前往支付宝</button>
      </template>
      <p v-if="order.state === 'WAITING' && Number.isFinite(expiration)" class="checkout-expiry">
        <template v-if="expired">订单已过期，请查询支付结果。</template>
        <template v-else>订单有效至 <time :datetime="order.expiresAt">{{ new Date(expiration).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' }) }}</time></template>
      </p>
    </section>
    <p v-if="previousOemOrder" class="checkout-message" role="status">
      原订单 {{ amount(previousOemOrder.amountFen) }}（赠送 {{ points(previousOemOrder.points) }} 源力点）仍在确认。原订单关闭后可按当前报价支付。
    </p>
    <p v-if="checkoutMessage" class="checkout-message" role="status">{{ checkoutMessage }}</p>
    <div class="payment-actions">
      <button v-if="quoteChanged" type="button" class="confirm-quote" :disabled="busy || checking" @click="confirmQuote">确认新报价</button>
      <button v-if="order?.state === 'WAITING'" type="button" :disabled="busy || checking" @click="checkOrder()">
        {{ checking ? '正在查询…' : '查询支付结果' }}
      </button>
      <button type="button" :disabled="busy" @click="checkout?.close()">关闭</button>
    </div>
  </dialog>
</template>

<style scoped>
.payment-panel,.payment-checkout{background:white;border:1px solid var(--approved-line);color:var(--approved-ink);border-radius:16px;padding:20px}
.payment-panel{margin:20px 0}
.payment-checkout{min-width:min(20rem,85vw)}
.payment-checkout::backdrop{background:#122e4b55}
button{min-height:38px;padding:6px 12px;border:1px solid var(--approved-line);border-radius:8px;background:white;color:var(--approved-blue);font:inherit;cursor:pointer}
button:disabled{opacity:.55;cursor:default}
li{margin:.45rem 0}

.checkout-dialog {
  box-sizing: border-box;
  width: min(30rem, calc(100% - 2rem));
  min-width: 0;
  max-height: calc(100% - 2rem);
  padding: clamp(16px, 4vw, 24px);
  border-radius: 20px;
  box-shadow: 0 24px 64px rgb(12 38 64 / 22%);
}
.checkout-summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 16px 0;
  padding: 14px 16px;
  border-radius: 12px;
  background: #edf4fa;
}
.checkout-summary strong { color: var(--approved-blue); font-size: 1.8em; font-variant-numeric: tabular-nums; }
.checkout-points { width: 100%; color: var(--approved-muted); }
.checkout-channels { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.checkout-channel {
  --channel-color: #155b93;
  min-height: 52px;
  border-color: var(--channel-color);
  background: var(--channel-color);
  color: white;
  font-weight: 650;
}
.checkout-channel[data-payment-channel='WECHAT'] { --channel-color: #087643; }
.checkout-channel[aria-pressed='true'] { background: white; color: var(--channel-color); opacity: 1; }
.checkout-channel:has(small) { background: #f0f4f8; border-color: var(--approved-line); color: var(--approved-muted); opacity: 1; }
.checkout-channel small { display: block; margin-top: 2px; font-size: .8em; font-weight: 400; }
.checkout-dialog button:focus-visible { outline: 2px solid var(--approved-blue); outline-offset: 3px; }
.checkout-result { margin-top: 16px; padding: 12px 14px; border: 1px solid var(--approved-line); border-radius: 12px; text-align: center; }
.checkout-order-status { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; }
.checkout-order-status strong { margin-left: auto; }
.checkout-result img { display: block; margin: 8px auto 0; max-width: 100%; height: auto; }
.checkout-result p { margin: 8px 0 0; }
.checkout-expiry, .checkout-message { color: var(--approved-muted); }
.payment-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.confirm-quote { border-color: #155b93; background: #155b93; color: white; }

.recharge-dialog {
  box-sizing: border-box;
  width: min(46rem, calc(100% - 2rem));
  min-width: 0;
  max-height: calc(100% - 2rem);
  padding: 24px;
  border-radius: 20px;
  box-shadow: 0 24px 64px rgb(12 38 64 / 22%);
}
.recharge-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.recharge-header h2 { margin: 0; }
.recharge-close { width: 38px; padding: 0; font-size: 1.25em; }
.recharge-reference { margin: 4px 0 16px; color: var(--approved-muted); }
.recharge-status { margin: 10px 0; }
.recharge-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.recharge-option {
  --card-tint: #e3effd;
  --card-accent: #194e83;
  --card-pattern: #6598c837;
  position: relative;
  isolation: isolate;
  display: grid;
  align-content: start;
  justify-items: start;
  gap: 8px;
  min-width: 0;
  min-height: 168px;
  padding: 18px;
  border-radius: 14px;
  color: var(--approved-ink);
  text-align: left;
  overflow-wrap: anywhere;
  overflow: hidden;
  background: linear-gradient(145deg, #fcfdff 12%, var(--card-tint) 100%);
}
.recharge-option::before {
  position: absolute;
  z-index: -1;
  inset: 0;
  content: '';
  background:
    repeating-radial-gradient(circle at 100% 100%, transparent 0 16px, var(--card-pattern) 16px 17px),
    linear-gradient(to right, var(--card-pattern) 1px, transparent 1px) 0 0 / 22px 22px,
    linear-gradient(to bottom, var(--card-pattern) 1px, transparent 1px) 0 0 / 22px 22px;
  mask-image: linear-gradient(145deg, transparent 44%, #000 92%);
}
.recharge-option:nth-child(3n + 2) {
  --card-tint: #dff2f1;
  --card-accent: #17615e;
  --card-pattern: #64a9a43c;
}
.recharge-option:nth-child(3n + 3) {
  --card-tint: #e9f1e0;
  --card-accent: #3b5f31;
  --card-pattern: #8ea48143;
}
.recharge-option strong { color: var(--card-accent); font-size: clamp(1.35rem, 3vw, 1.9rem); line-height: 1.15; }
.recharge-option small { padding: 3px 8px; border-radius: 6px; background: var(--card-tint); color: var(--card-accent); }
.recharge-option:enabled:hover, .recharge-close:enabled:hover { border-color: var(--approved-blue); }
.recharge-option:focus-visible, .recharge-close:focus-visible { outline: 2px solid var(--approved-blue); outline-offset: 3px; }
.recharge-option:disabled { opacity: .82; cursor: not-allowed; }
@media (max-width: 540px) {
  .recharge-dialog { padding: 16px; }
  .recharge-options { grid-template-columns: 1fr; gap: 10px; }
  .recharge-option { min-height: 140px; }
}
</style>
