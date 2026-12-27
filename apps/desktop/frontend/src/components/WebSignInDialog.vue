<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { productLogo, productName } from '../application/desktopBrand';

const props = defineProps<{ available: boolean }>();
const emit = defineEmits<{ close: []; signedIn: [] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const frame = ref<HTMLIFrameElement | null>(null);
const height = ref(272);
function receive(event: MessageEvent) {
  if (event.origin !== location.origin || event.source !== frame.value?.contentWindow) return;
  if (event.data?.type === 'yhcpower-signed-in') emit('signedIn');
  // The sign-in page tells its height, so it is shown whole and never scrolls.
  if (event.data?.type === 'yhcpower-login-size') height.value = event.data.height;
}
onMounted(() => { window.addEventListener('message', receive); dialog.value?.showModal?.(); dialog.value?.focus(); });
onBeforeUnmount(() => { window.removeEventListener('message', receive); dialog.value?.close?.(); });
</script>

<template>
  <dialog ref="dialog" tabindex="-1" class="web-sign-in" aria-labelledby="web-sign-in-title" @cancel.prevent="emit('close')">
    <button type="button" class="close" aria-label="关闭" @click="emit('close')">×</button>
    <img v-if="productLogo()" class="logo" :src="productLogo()!" alt="" />
    <h2 id="web-sign-in-title">登录{{ productName() }}</h2>
    <iframe v-if="props.available" ref="frame" src="/login?inline=1" title="微信扫码登录" :style="{ height: `${height}px` }" />
    <p v-else role="status">网页登录暂不可用，请稍后刷新页面重试。</p>
  </dialog>
</template>

<style scoped>
.web-sign-in { position: relative; box-sizing: border-box; width: min(24rem, calc(100% - 2rem)); max-height: calc(100% - 2rem); padding: 2rem 1.5rem 1.5rem; border: 1px solid #d3e0ed; border-radius: 1.15rem; background: #fff; color: #142d46; text-align: center; box-shadow: 0 18px 48px rgb(15 38 62 / .24); }
.web-sign-in::backdrop { background: rgb(10 30 49 / .48); }
.web-sign-in:focus { outline: none; }
.logo { width: 3.25rem; height: 3.25rem; object-fit: contain; }
#web-sign-in-title { margin: .5rem 0 1.25rem; font-size: 1.35rem; font-weight: 700; line-height: 1.3; }
.close { position: absolute; top: .75rem; right: .75rem; width: 44px; height: 44px; padding: 0; border: 0; border-radius: .625rem; background: none; color: #526f89; font: inherit; font-size: 1.6rem; line-height: 1; cursor: pointer; }
.close:hover { background: #eef4f9; }
.close:focus-visible { outline: 3px solid #247aa8; outline-offset: 2px; }
iframe { display: block; width: 100%; border: 0; }
</style>
