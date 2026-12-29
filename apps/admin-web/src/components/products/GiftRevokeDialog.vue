<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { giftTitle, quoteRevocation, revokeGift, type GiftRecord, type GiftReturn } from '../../api/accountManagement';
import { day, fen, points } from '../../lib/displayText';

const props = defineProps<{ gift: GiftRecord }>();
const emit = defineEmits<{ close: []; done: [text: string]; busy: [busy: boolean] }>();
const dialog = ref<HTMLDialogElement | null>(null), note = ref(''), busy = ref(false), failure = ref(''), problem = ref('');
const back = shallowRef<GiftReturn | null>(null);
const request = new AbortController();
const name = props.gift.displayName ?? '这位用户';

async function read() {
  problem.value = '';
  try { back.value = await quoteRevocation(props.gift.id, request.signal); }
  catch (reason) { if (!request.signal.aborted) problem.value = reason instanceof Error ? reason.message : '暂时查不到可以撤回多少，请重试。'; }
}
const edition = (value: GiftReturn) => value.edition === 'ENDED' ? '马上失效' : value.edition === 'SHORTENED' ? `有效期改到 ${day(value.expiresAt)}` : '不变，用户自己已经购买';

async function revoke() {
  if (busy.value || !back.value || !note.value) return;
  busy.value = true; failure.value = ''; emit('busy', true);
  try {
    const result = await revokeGift(props.gift.id, note.value);
    emit('done', `已撤回送给${name}的${giftTitle(props.gift.kind)}，${result.points ? `收回 ${points(result.points)}，` : ''}赠送金减少 ${fen(result.returnedFen)}。`);
  } catch (reason) { failure.value = reason instanceof Error ? reason.message : '没有收到结果，请刷新赠送记录核对。'; }
  finally { busy.value = false; emit('busy', false); }
}
onMounted(() => { dialog.value?.showModal(); void read(); });
onUnmounted(() => request.abort());
</script>

<template>
  <dialog ref="dialog" class="card" aria-labelledby="revoke-title" @close="emit('close')" @cancel="busy && $event.preventDefault()">
    <form class="stack" data-gift-revoke @submit.prevent="revoke">
      <h3 id="revoke-title">撤回送给{{ name }}的{{ giftTitle(gift.kind) }}</h3>
      <p class="muted">只收回这笔赠送里还没用掉的部分，用户自己付费买的不受影响。</p>
      <p v-if="problem" class="notice error" role="alert">{{ problem }} <button type="button" class="quiet" @click="read">重试</button></p>
      <dl v-else aria-live="polite" :aria-busy="!back">
        <template v-if="gift.kind !== 'POINTS'"><dt>{{ giftTitle(gift.kind) }}</dt><dd>{{ back ? edition(back) : '正在计算…' }}</dd></template>
        <dt>收回源力点</dt><dd>{{ back ? points(back.points) : '正在计算…' }}</dd>
        <dt>赠送金减少</dt><dd data-returned>{{ back ? fen(back.returnedFen) : '正在计算…' }}</dd>
      </dl>
      <label>原因<input v-model.trim="note" name="revoke-note" maxlength="160" placeholder="例如：送错了人" required :disabled="busy"></label>
      <p v-if="failure" class="notice error" role="alert">{{ failure }}</p>
      <div class="actions"><button class="danger" :disabled="busy || !back || !note">{{ busy ? '正在撤回…' : '确认撤回' }}</button><button type="button" class="quiet" :disabled="busy" @click="dialog?.close()">取消</button></div>
    </form>
  </dialog>
</template>

<style scoped>
dialog.card { width: min(30rem, calc(100% - 2rem)); margin: auto; }
dialog::backdrop { background: rgb(10 31 52 / 45%); }
.stack { display: grid; gap: 1rem; }
.stack :is(h3, p) { margin: 0; }
.stack > label { display: grid; gap: .4rem; }
dl { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: .5rem 1rem; margin: 0; padding: .75rem .9rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; font-weight: 700; }
</style>
