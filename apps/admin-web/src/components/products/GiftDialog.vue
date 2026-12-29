<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { entitlementLabel, giftTitle, giveGift, GiftError, quoteGift, type AccountSummary, type GiftContent, type GiftQuote } from '../../api/accountManagement';
import type { AccountPublicRow } from '../../api/products';
import { day, fen, points } from '../../lib/displayText';

const props = defineProps<{ row: AccountPublicRow; summary: AccountSummary | undefined }>();
const emit = defineEmits<{ close: []; done: [text: string]; busy: [busy: boolean] }>();
type Choice = 'PERSONAL' | 'TEAM' | 'POINTS';
const choices: readonly Choice[] = ['PERSONAL', 'TEAM', 'POINTS'];
// Someone who has an edition for good mostly gets points.
const choice = ref<Choice>(props.summary?.entitlements?.length && !props.summary.entitlementExpiresAt ? 'POINTS' : 'PERSONAL');
const limited = ref(true), months = ref<number | ''>(1), amount = ref<number | ''>(10_000), note = ref('');
const dialog = ref<HTMLDialogElement | null>(null), busy = ref(false), failure = ref('');
const quote = shallowRef<GiftQuote | null>(null), quoting = ref(false), problem = ref('');
const whole = (value: number | '', most: number) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= most;
const content = computed<GiftContent | null>(() => {
  const { userId } = props.row, wanted = choice.value;
  if (limited.value && !whole(months.value, 36)) return null;
  const term = limited.value ? { months: months.value as number } : {};
  if (wanted === 'POINTS') return whole(amount.value, 10_000_000) ? { userId, kind: wanted, points: amount.value as number, ...term } : null;
  return { userId, kind: wanted === 'PERSONAL' && limited.value ? 'PERSONAL_MONTHLY' : wanted, ...term };
});
// One number for one gift: pressing again after a broken connection does not give twice.
let requestId = crypto.randomUUID(), request: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined;

async function read() {
  request?.abort();
  const wanted = content.value;
  quote.value = null; problem.value = '';
  if (!wanted) { quoting.value = false; return; }
  const { signal } = request = new AbortController();
  quoting.value = true;
  try { const result = await quoteGift(wanted, signal); if (!signal.aborted) quote.value = result; }
  catch (reason) { if (!signal.aborted) problem.value = reason instanceof Error ? reason.message : '暂时算不出赠送金，请重试。'; }
  finally { if (!signal.aborted) quoting.value = false; }
}
watch(content, () => { requestId = crypto.randomUUID(); request?.abort(); quote.value = null; failure.value = ''; clearTimeout(timer); timer = setTimeout(read, 250); });

async function give() {
  if (busy.value || !quote.value || !content.value) return;
  busy.value = true; failure.value = ''; emit('busy', true);
  const wanted = content.value, { amountFen, points: added, expiresAt } = quote.value;
  try {
    await giveGift({ ...wanted, requestId, amountFen, note: note.value });
    emit('done', `已送给${props.row.displayName}：${wanted.kind === 'POINTS' ? points(added) : giftTitle(wanted.kind)}，${expiresAt ? `有效期到 ${day(expiresAt)}` : '长期有效'}，赠送金 ${fen(amountFen)}。`);
  } catch (reason) {
    failure.value = reason instanceof GiftError ? reason.message : '没有收到结果，请再点一次确认，不会重复赠送。';
    if (reason instanceof GiftError && reason.code === 'GIFT_VALUE_CHANGED') void read();
  } finally { busy.value = false; emit('busy', false); }
}
onMounted(() => { dialog.value?.showModal(); void read(); });
onUnmounted(() => { request?.abort(); clearTimeout(timer); });
</script>

<template>
  <dialog ref="dialog" class="card" aria-labelledby="gift-title" @close="emit('close')" @cancel="busy && $event.preventDefault()">
    <form class="stack" data-gift @submit.prevent="give">
      <h3 id="gift-title">赠送给 {{ row.displayName }}</h3>
      <p class="muted">手机号 {{ row.phone ?? summary?.phone ?? '未绑定' }}，现在是{{ summary ? entitlementLabel(summary.entitlements) : '—' }}<template v-if="summary?.entitlementExpiresAt">，{{ day(summary.entitlementExpiresAt) }} 到期</template></p>
      <fieldset :disabled="busy"><legend>赠送内容</legend>
        <div class="kinds"><label v-for="item in choices" :key="item" class="check"><input v-model="choice" type="radio" name="gift-kind" :value="item">{{ giftTitle(item) }}</label></div>
      </fieldset>
      <label v-if="choice === 'POINTS'">源力点数量<input v-model.number="amount" name="gift-points" type="number" min="1" max="10000000" step="1" required :disabled="busy"></label>
      <fieldset :disabled="busy"><legend>有效期</legend>
        <div class="kinds"><label class="check"><input v-model="limited" type="radio" name="gift-term" :value="true">按月，到期自动失效</label><label class="check"><input v-model="limited" type="radio" name="gift-term" :value="false">长期有效</label></div>
      </fieldset>
      <label v-if="limited">月数<input v-model.number="months" name="gift-months" type="number" min="1" max="36" step="1" required :disabled="busy"></label>
      <label>原因<input v-model.trim="note" name="gift-note" maxlength="160" placeholder="例如：老客户答谢" required :disabled="busy"></label>
      <p v-if="problem" class="notice error" role="alert">{{ problem }} <button type="button" class="quiet" @click="read">重试</button></p>
      <dl v-else aria-live="polite" :aria-busy="quoting">
        <dt>赠送金</dt><dd data-gift-value>{{ quote ? fen(quote.amountFen) : quoting ? '正在计算…' : '—' }}</dd>
        <template v-if="choice !== 'POINTS'"><dt>同时到账</dt><dd>{{ quote ? points(quote.points) : '—' }}</dd></template>
        <dt>有效期到</dt><dd>{{ quote?.expiresAt ? day(quote.expiresAt) : quote ? '长期' : '—' }}</dd>
      </dl>
      <p v-if="failure" class="notice error" role="alert">{{ failure }}</p>
      <div class="actions"><button class="primary" :disabled="busy || !quote || !note">{{ busy ? '正在赠送…' : '确认赠送' }}</button><button type="button" class="quiet" :disabled="busy" @click="dialog?.close()">取消</button></div>
    </form>
  </dialog>
</template>

<style scoped>
dialog.card { width: min(30rem, calc(100% - 2rem)); margin: auto; }
dialog::backdrop { background: rgb(10 31 52 / 45%); }
.stack { display: grid; gap: 1rem; }
.stack :is(h3, p) { margin: 0; }
.stack > label { display: grid; gap: .4rem; }
fieldset { margin: 0; padding: 0; border: 0; }
legend { margin-bottom: .6rem; padding: 0; }
.kinds { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem 1rem; }
dl { display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: .5rem 1rem; margin: 0; padding: .75rem .9rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; font-weight: 700; }
</style>
