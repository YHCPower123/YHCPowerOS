<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import UpdateNoticeCard from '../../../../../../packages/ui-components/src/UpdateNoticeCard.vue';
import { parseUpdateNotice, type UpdateInsideResult, type UpdateNotice } from '../../application/updateNotice';
import type { SoftwareUpdateWorkflow } from '../../application/softwareUpdateWorkflow';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';

const props = defineProps<{
  productName: string;
  software: Pick<SoftwareUpdateWorkflow, 'candidate' | 'status' | 'progress' | 'lastError'>;
  updateInside: (version: string) => Promise<UpdateInsideResult>;
  signedIn: boolean;
}>();
/** `settled`: nothing to show, or the user has closed it. Other notices wait for this. */
const emit = defineEmits<{ settled: []; install: []; signIn: [] }>();

const notice = ref<UpdateNotice | null>(null);
const inside = ref(false);
const starting = ref(false);
const failed = ref(false);
/** The window steps aside for the sign-in and goes on by itself afterwards. */
const signingIn = ref(false);
let signInTimer: number | undefined;
const pageOpened = ref(false);
const pageFailed = ref(false);
let active = true;
let waiting: number | undefined;

const working = computed(() => starting.value || inside.value && ['checking', 'downloading', 'installing'].includes(props.software.status));
const ready = computed(() => inside.value && props.software.status === 'downloaded');
/** Known once the program has compared its own files with the new version. */
const downloadBytes = computed(() => props.software.candidate && props.software.candidate.version === notice.value?.version ? props.software.candidate.sizeBytes : 0);
const message = computed(() => {
  if (starting.value && !['downloading', 'downloaded'].includes(props.software.status)) return '正在准备更新…';
  if (inside.value) {
    if (props.software.lastError) return props.software.lastError;
    if (props.software.status === 'installing') return '正在重启升级…';
    if (ready.value) return '已下载，重启后生效。';
    const progress = props.software.progress;
    if (progress && props.software.status === 'downloading') {
      const percent = Math.floor(progress.downloadedBytes / progress.totalBytes * 100);
      return percent >= 100 ? '正在验证…' : `正在下载 ${percent}%`;
    }
  }
  if (pageFailed.value) return '下载页没有打开，请重试。';
  if (failed.value && !pageOpened.value) return '暂时没有取到新版本，请检查网络后重试。';
  return pageOpened.value ? '下载页已在浏览器打开。下载并解压后，关闭本软件，再双击“双击绿色安装.exe”。账号和项目会保留。' : '';
});

function settle() {
  window.clearTimeout(waiting);
  window.clearTimeout(signInTimer);
  if (active) emit('settled');
}
function close() {
  if (inside.value && props.software.status === 'installing') return;
  notice.value = null;
  settle();
}
async function openPage() {
  pageFailed.value = false;
  try { await invokeDesktopCommand('open_desktop_download_page', {}); pageOpened.value = true; }
  catch { pageFailed.value = true; }
}
async function update() {
  if (!notice.value || working.value) return;
  starting.value = true;
  pageOpened.value = pageFailed.value = failed.value = false;
  let result: UpdateInsideResult = 'failed';
  try {
    // The download itself reports through `software`, so show it from the first moment.
    inside.value = true;
    result = await props.updateInside(notice.value.version).catch(() => 'failed' as const);
  } finally { starting.value = false; }
  inside.value = result === 'started';
  if (!active) return;
  if (result === 'page') await openPage();
  else if (result === 'failed') failed.value = true;
  else if (result === 'signIn' && notice.value) {
    signingIn.value = true;
    signInTimer = window.setTimeout(close, 600_000);
    emit('signIn');
  }
}
watch(() => props.signedIn, signedIn => {
  if (!signedIn || !signingIn.value) return;
  window.clearTimeout(signInTimer);
  signingIn.value = false;
  void update();
});

onMounted(async () => {
  // A slow network never holds back the other notices for long.
  waiting = window.setTimeout(() => { if (!notice.value) emit('settled'); }, 5000);
  const value = await invokeDesktopCommand('read_update_notice', {}).catch(() => null);
  if (!active) return;
  notice.value = parseUpdateNotice(value);
  if (!notice.value) settle();
});
onBeforeUnmount(() => { active = false; window.clearTimeout(waiting); window.clearTimeout(signInTimer); });
</script>

<template>
  <WorkspacePreviewDialog :open="notice !== null && !signingIn" title="版本更新" compact @request-close="close">
    <UpdateNoticeCard v-if="notice" data-update-notice :product-name="productName" :version="notice.version"
      :current-version="notice.currentVersion" :notes="notice.notes" :size-bytes="notice.sizeBytes" :download-bytes="downloadBytes">
      <p v-if="message" class="update-message" role="status">{{ message }}</p>
      <footer>
        <button v-if="!working && (failed || inside && software.lastError)" type="button" data-update-page @click="openPage">到下载页下载</button>
        <button type="button" data-update-later :disabled="inside && software.status === 'installing'" @click="close">{{ working ? '在后台继续' : '稍后再说' }}</button>
        <button v-if="ready" type="button" class="primary" data-update-restart @click="emit('install')">重启升级</button>
        <button v-else type="button" class="primary" data-update-now :disabled="working" @click="update">{{ failed || inside && software.lastError ? '重试' : '立即更新' }}</button>
      </footer>
    </UpdateNoticeCard>
  </WorkspacePreviewDialog>
</template>

<style scoped>
.update-message { margin:1rem 1.4rem 0; }
footer { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:.6rem; padding:1.2rem 1.4rem .3rem; }
button { font:inherit; min-height:2.75rem; padding:.5rem 1.1rem; border:1px solid var(--yhc-line,#cadce8); border-radius:.55rem; background:var(--yhc-surface,#fff); color:inherit; cursor:pointer; }
button.primary { background:var(--approved-blue,#0d3b66); border-color:var(--approved-blue,#0d3b66); color:#fff; }
button:disabled { opacity:.6; cursor:default; }
button:focus-visible { outline:3px solid var(--yhc-focus-color,#5b9ac8); outline-offset:2px; }
</style>
