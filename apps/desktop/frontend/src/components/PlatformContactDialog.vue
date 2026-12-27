<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from "vue";
import type { Wants } from "../application/enquiry";
import EnquiryForm from "./EnquiryForm.vue";
import { proposalPort, type PlatformContact, type WechatSupport } from "../features/proposals/proposalModels";

const props = defineProps<{
  countryCode?: string; title: string; description?: string; contextKey?: string | undefined; variant?: "wechat-support"; wants?: Wants;
}>();
const titleId = useId();
const descriptionId = useId();
const opened = ref(false);
const dialog = ref<HTMLDialogElement | null>(null);
const contact = shallowRef<PlatformContact | null>(null);
const wechatSupport = shallowRef<WechatSupport | null>(null);
const qrPath = computed(() => {
  const modules = wechatSupport.value?.qrModules;
  if (!modules) return "";
  return modules.map((row, y) => Array.from(row, (module, x) =>
    module === "1" ? `M${x} ${y}h1v1h-1z` : "",
  ).join("")).join("");
});
const busy = ref(false);
const failed = ref(false);
const launching = ref(false);
const launchFailed = ref(false);
let request = 0;

async function load() {
  const ticket = ++request;
  busy.value = true;
  failed.value = false;
  contact.value = null;
  wechatSupport.value = null;
  try {
    if (props.variant === "wechat-support") {
      const value = await proposalPort.wechatSupport();
      if (ticket === request) wechatSupport.value = value;
    } else if (props.countryCode) {
      const value = await proposalPort.platformContact(props.countryCode);
      if (ticket === request) contact.value = value;
    }
  } catch {
    if (ticket === request) failed.value = true;
  } finally {
    if (ticket === request) busy.value = false;
  }
}

function open() {
  opened.value = true;
  dialog.value?.showModal?.();
  void load();
}

async function openWechat() {
  const url = wechatSupport.value?.url;
  if (!url || launching.value) return;
  const ticket = request;
  launching.value = true;
  launchFailed.value = false;
  try {
    await proposalPort.openWechatSupport(url);
  } catch {
    if (ticket === request) launchFailed.value = true;
  } finally {
    if (ticket === request) launching.value = false;
  }
}

function close() {
  opened.value = false;
  request++;
  busy.value = false;
  failed.value = false;
  contact.value = null;
  wechatSupport.value = null;
  launching.value = false;
  launchFailed.value = false;
  if (dialog.value?.open) dialog.value.close();
}
watch([() => props.countryCode, () => props.contextKey], close);
onBeforeUnmount(close);
defineExpose({ open, close });
</script>

<template>
  <dialog ref="dialog" class="platform-contact-dialog" :class="{ 'wechat-support-dialog': variant === 'wechat-support' }" :aria-labelledby="titleId"
    :aria-describedby="description ? descriptionId : undefined" @cancel.prevent="close">
    <header>
      <h3 :id="titleId">{{ title }}</h3>
      <button type="button" autofocus @click="close">关闭</button>
    </header>
    <p v-if="description" :id="descriptionId">{{ description }}</p>
    <p v-if="busy" role="status">{{ variant === 'wechat-support' ? '正在读取微信客服…' : '正在读取平台联系方式…' }}</p>
    <p v-else-if="failed" role="alert">
      {{ variant === 'wechat-support' ? '暂时无法读取微信客服，请检查网络。' : '暂时无法读取平台联系方式，请检查网络和登录状态。' }}
      <button type="button" @click="load">重试</button>
    </p>
    <template v-else-if="wechatSupport">
      <div v-if="wechatSupport.url && wechatSupport.qrModules" class="wechat-support-contact">
        <p>用微信扫一扫，联系平台客服。</p>
        <svg :viewBox="`0 0 ${wechatSupport.qrModules.length} ${wechatSupport.qrModules.length}`"
          role="img" aria-label="微信客服二维码" shape-rendering="crispEdges">
          <path :d="qrPath" fill="#000" />
        </svg>
        <button type="button" data-open-wechat-support :disabled="launching" @click="openWechat">在浏览器打开</button>
        <p v-if="launchFailed" role="alert">暂时无法打开浏览器，请用微信扫码。</p>
      </div>
      <p v-else>平台尚未配置微信客服。</p>
    </template>
    <template v-else-if="contact">
      <img v-if="contact.customerServiceQrCode" :src="contact.customerServiceQrCode" alt="平台客服微信二维码" />
      <p v-else>平台尚未配置客服微信二维码。</p>
      <p v-if="contact.phone">平台联系电话 {{ contact.phone }}</p>
    </template>
    <EnquiryForm v-if="opened" :wants="wants" @leave="close" />
  </dialog>
</template>

<style scoped>
.platform-contact-dialog { box-sizing: border-box; width: min(27rem, calc(100vw - 2rem)); padding: 1.1rem; border: 1px solid var(--approved-line, #dce6ee); border-radius: .9rem; color: var(--approved-ink, #14283d); background: #fff; }
.platform-contact-dialog::backdrop { background: #132c4580; }
.platform-contact-dialog header { display: flex; align-items: center; justify-content: space-between; gap: .8rem; }
.platform-contact-dialog h3 { margin: 0; }
.platform-contact-dialog button { border: 1px solid var(--approved-line, #dce6ee); border-radius: .5rem; padding: .45rem .65rem; background: #fff; color: inherit; font: inherit; cursor: pointer; }
.platform-contact-dialog p { margin: .75rem 0 0; }
.platform-contact-dialog img { display: block; width: min(100%, 17rem); height: auto; margin: .85rem auto; }
.wechat-support-contact { text-align: center; }
.wechat-support-contact svg { display: block; width: min(100%, 15rem); height: auto; margin: .65rem auto; background: white; }
.wechat-support-contact button { color: #fff; background: var(--yhc-blue-action, #176197); border-color: transparent; }
</style>
