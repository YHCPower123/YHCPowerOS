<script setup lang="ts">
/** Opens when a reader asks for something that only members may see: choose an edition, pay, go on. */
import { computed, inject, ref, watch } from 'vue';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';
import { accountAccessKey } from '../../application/accountAccess';
import type { MembershipRequest } from '../../application/membership';
import type { ProductAccountStatus } from '../../application/productAccount';
import AutoRenewalDialog from './AutoRenewalDialog.vue';
import ProductPayment, { type PaymentView } from './ProductPayment.vue';
import { accountEditions, editionHighlights, oemSkus } from './accountEditionGuide';

const props = defineProps<{ request: MembershipRequest | null; account: ProductAccountStatus }>();
const emit = defineEmits<{ close: []; login: []; opened: []; 'team-services': [] }>();
const access = inject(accountAccessKey, computed(() => null));
const payment = ref<InstanceType<typeof ProductPayment> | null>(null);
const view = ref<PaymentView | null>(null), failed = ref(false), chosen = ref(false), paid = ref(false), renewal = ref(false);
const connected = computed(() => Boolean(props.account.connected && props.account.user));
watch(() => props.request, () => { view.value = null; failed.value = chosen.value = paid.value = renewal.value = false; });

const yuan = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: fen % 100 ? 2 : 0 })}`;
/** Prices are the ones that the platform sells at; the list price stands in until they are read. */
const cards = computed(() => (props.request?.team ? ['team'] as const : ['monthly', 'personal', 'team'] as const).map(id => {
  const offer = view.value?.offers.find(item => item.sku === oemSkus[id] && item.kind === oemSkus[id]);
  return {
    id, offer, name: accountEditions[id].name, price: yuan(offer?.amountFen ?? accountEditions[id].amountFen),
    term: { monthly: '每月，手动续费', personal: '一次付费，长期使用', team: '起，可再选增配服务' }[id],
    points: [...editionHighlights(id, access.value?.projects, offer?.teamPoints),
      ...(id === 'monthly' ? [`每次付款赠送 ${(offer?.points ?? accountEditions.monthly.points).toLocaleString('zh-CN')} 源力点`] : [])],
  };
}));
function loaded(next: PaymentView | null) {
  view.value = next;
  if (next) failed.value = false;
  if (!next?.grants.some(grant => grant.active && (!props.request?.team || grant.edition === oemSkus.team))) return;
  // After a payment say so first; somebody who was a member all along goes straight on.
  if (chosen.value) paid.value = true; else emit('opened');
}
function buy(card: typeof cards.value[number]) {
  if (!connected.value) return emit('login');
  if (!card.offer) return;
  chosen.value = true;
  void payment.value?.openOemCheckout(card.offer);
}
function action(card: typeof cards.value[number]) {
  if (!connected.value) return '登录后开通';
  if (!view.value) return failed.value ? '暂不可购买' : '正在读取…';
  return view.value.enabled && card.offer ? '立即开通' : '暂不可购买';
}
</script>

<template>
  <WorkspacePreviewDialog class="membership" :open="request !== null" :title="paid ? '开通成功' : `${request?.feature ?? '此内容'}${request?.team ? '需要开通团队定制版' : '仅对会员开放'}`" @request-close="emit('close')">
    <div v-if="paid" class="membership-paid" data-membership-paid>
      <p>会员已开通，点“继续”打开刚才的内容。</p>
      <button type="button" class="buy" @click="emit('opened')">继续</button>
    </div>
    <div v-else class="membership-body" data-membership>
      <p>{{ request?.team ? '开通后马上可以使用。' : '开通下面任意一种 OEM 会员，马上可以查看。' }}</p>
      <div class="membership-cards">
        <article v-for="card in cards" :key="card.id" :data-edition="card.id">
          <h3>{{ card.name }}</h3>
          <p class="price"><strong>{{ card.price }}</strong> {{ card.term }}</p>
          <ul><li v-for="item in card.points" :key="item">{{ item }}</li></ul>
          <button v-if="card.id === 'monthly'" type="button" class="more" data-open-renewal aria-haspopup="dialog" @click="renewal = true">自动续费和退订</button>
          <button v-if="card.id === 'team'" type="button" class="more" @click="emit('team-services')">查看增配服务</button>
          <button type="button" class="buy" :disabled="connected && (!view?.enabled || !card.offer)" @click="buy(card)">{{ action(card) }}</button>
        </article>
      </div>
      <p v-if="failed" role="status">暂时读不到支付状态。<button type="button" class="more" @click="failed = false; payment?.refresh()">重新读取</button></p>
      <p v-else-if="view && !view.enabled" role="status">在线支付暂未开放，请联系客服开通。</p>
    </div>
    <template #overlays>
      <AutoRenewalDialog :open="renewal" :price="cards.find(card => card.id === 'monthly')?.price ?? ''" @close="renewal = false" />
      <ProductPayment v-if="request && connected" ref="payment" :epoch="account.epoch" connected close-on-oem-paid @loaded="loaded" @load-failed="failed = true" />
    </template>
  </WorkspacePreviewDialog>
</template>

<style scoped>
dialog.membership { width: min(94vw, 64rem); }
.membership-body, .membership-paid { display: grid; gap: 1rem; padding: .75rem 0 .25rem; }
p { margin: 0; }
.membership-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: .9rem; }
article { display: flex; flex-direction: column; gap: .6rem; min-width: 0; padding: 1.1rem; border: 1px solid var(--approved-line, #dce6ee); border-top: 3px solid #327387; border-radius: .9rem; background: #fff; }
article[data-edition=personal] { border-top-color: #155b93; }
article[data-edition=team] { border-top-color: #16816d; }
h3 { margin: 0; font-size: 1.05rem; }
.price { color: var(--approved-muted, #506a7e); }
.price strong { color: #164e76; font-size: 1.8rem; font-variant-numeric: tabular-nums; }
ul { flex: 1; margin: 0; padding-inline-start: 1.2rem; line-height: 1.75; }
button { font: inherit; cursor: pointer; }
.buy { min-height: 2.75rem; padding: 0 1.2rem; color: #fff; background: var(--yhc-blue-action, #155b93); border: 0; border-radius: .6rem; }
.membership-paid .buy { justify-self: start; }
.buy:disabled { opacity: .55; cursor: default; }
.more { align-self: flex-start; padding: .2rem 0; color: var(--yhc-blue-action, #155b93); background: none; border: 0; text-decoration: underline; }
button:focus-visible { outline: 3px solid #2581af; outline-offset: 2px; }
</style>
