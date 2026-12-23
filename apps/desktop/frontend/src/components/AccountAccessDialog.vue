<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import LoopbackAccess from "./LoopbackAccess.vue";
import type { LoopbackStatus } from "../infrastructure/desktopBridge";

const props=defineProps<{ status: LoopbackStatus | null; loading: boolean; hasProductAccount: boolean; directoryEnabled?: boolean; aiSignIn?: boolean; localDirectoryOnly?: boolean; directoryConnecting?: boolean; directoryError?:string }>();
const emit = defineEmits<{
  close: [];
  retry: [];
  changing: [];
  changed: [status: LoopbackStatus];
  "product-account": [];
  "connect-product-directory": [];
}>();
const dialog = ref<HTMLDialogElement | null>(null);
const busy = ref(false);

function close() {
  if (!busy.value&&!props.directoryConnecting) emit("close");
}

onMounted(() => dialog.value?.showModal());
onBeforeUnmount(() => dialog.value?.close());
</script>

<template>
  <dialog ref="dialog" class="account-access-dialog" aria-labelledby="account-access-title" @cancel.prevent="close">
    <header class="account-access-dialog__heading">
      <h2 id="account-access-title">{{ localDirectoryOnly ? '载入项目数据' : aiSignIn ? '登录后使用 AI' : '账户中心' }}</h2>
      <button type="button" class="account-access-dialog__secondary" :disabled="busy || directoryConnecting" @click="close">关闭</button>
    </header>
    <div v-if="localDirectoryOnly">
      <p v-if="directoryConnecting" role="status">正在载入项目数据…</p>
      <p v-else-if="directoryError" role="alert">{{ directoryError }}</p>
      <p v-else>产品账号已登录。请重试载入项目数据。</p>
      <button type="button" class="account-access-dialog__primary" :disabled="directoryConnecting" @click="emit('connect-product-directory')">重试连接</button>
    </div>
    <p v-else-if="aiSignIn">问题已保留，请登录后再发送。</p>
    <template v-if="directoryEnabled !== false && !localDirectoryOnly">
      <LoopbackAccess v-if="status" :status="status" @busy="busy = $event"
        @changing="emit('changing')" @changed="emit('changed', $event)" />
      <p v-else-if="loading" role="status">正在读取登录状态…</p>
      <div v-else>
        <p role="status">暂无法读取登录状态，请重试。</p>
        <button type="button" class="account-access-dialog__secondary" @click="emit('retry')">重试</button>
      </div>
    </template>
    <footer v-if="hasProductAccount">
      <button type="button" class="account-access-dialog__secondary" :disabled="busy"
        @click="emit('product-account')">{{ directoryEnabled === false ? '登录产品账号' : '产品账号与同步' }}</button>
    </footer>
  </dialog>
</template>

<style scoped>
.account-access-dialog {
  box-sizing: border-box;
  width: min(32rem, calc(100% - 2rem));
  max-height: calc(100% - 2rem);
  overflow: auto;
  padding: 1.25rem;
  color: var(--yhc-text, #17394f);
  background: var(--yhc-surface, #fff);
  border: 1px solid var(--yhc-line, #dce6ee);
  border-radius: var(--yhc-radius-card, 1rem);
  box-shadow: 0 18px 48px rgb(15 38 62 / .24);
}
.account-access-dialog::backdrop { background: rgb(10 30 49 / .48); }
.account-access-dialog__heading { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
.account-access-dialog__heading h2 { margin: 0; font-size: var(--desktop-font-section, 1.2rem); }
.account-access-dialog footer { margin-top: 1rem; padding-top: .9rem; border-top: 1px solid var(--yhc-line, #dce6ee); }
.account-access-dialog__secondary {
  min-height: 44px;
  padding: .45rem .85rem;
  font: inherit;
  color: var(--yhc-blue-action, #155b93);
  background: var(--yhc-surface, #fff);
  border: 1px solid var(--yhc-control-line, #b4c7d7);
  border-radius: var(--yhc-radius-control, .625rem);
  cursor: pointer;
}
.account-access-dialog__secondary:disabled { opacity: .55; cursor: default; }
.account-access-dialog__secondary:focus-visible { outline: 3px solid var(--yhc-focus-color, #14649b); outline-offset: 2px; }
.account-access-dialog__primary{min-height:44px;padding:8px 14px;border:1px solid var(--yhc-blue-action,#155b93);border-radius:.625rem;background:var(--yhc-blue-action,#155b93);color:white;font:inherit;cursor:pointer}
.account-access-dialog__primary:focus-visible{outline:3px solid #2581af;outline-offset:3px}
</style>
