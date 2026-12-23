<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps<{ available: boolean }>();
const emit = defineEmits<{ close: []; signedIn: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const frame = ref<HTMLIFrameElement | null>(null);
function receive(event: MessageEvent) {
  if (event.origin === location.origin && event.source === frame.value?.contentWindow
      && event.data?.type === 'yhcpower-signed-in') emit('signedIn');
}
onMounted(() => { window.addEventListener('message', receive); dialog.value?.showModal?.(); });
onBeforeUnmount(() => { window.removeEventListener('message', receive); dialog.value?.close?.(); });
</script>

<template>
  <dialog ref="dialog" class="web-sign-in" aria-labelledby="web-sign-in-title" @cancel.prevent="emit('close')">
    <header><h2 id="web-sign-in-title">微信登录</h2><button type="button" @click="emit('close')">关闭</button></header>
    <iframe v-if="props.available" ref="frame" src="/login?inline=1" title="微信扫码登录" />
    <p v-else role="status">网页登录暂不可用，请稍后刷新页面重试。</p>
  </dialog>
</template>

<style scoped>
.web-sign-in { box-sizing: border-box; width: min(30rem, calc(100% - 2rem)); max-height: calc(100% - 2rem); padding: 1.1rem; border: 1px solid #dce6ee; border-radius: 1rem; background: #fff; color: #17394f; box-shadow: 0 18px 48px rgb(15 38 62 / .24); }
.web-sign-in::backdrop { background: rgb(10 30 49 / .48); }
header { display: flex; align-items: center; justify-content: space-between; }
h2 { margin: 0; font-size: 1.2rem; }
button { min-height: 44px; padding: 0 .85rem; border: 1px solid #b4c7d7; border-radius: .625rem; background: #fff; color: #155b93; font: inherit; cursor: pointer; }
iframe { display: block; width: 100%; height: min(34rem, 70vh); margin-top: .75rem; border: 0; }
</style>
