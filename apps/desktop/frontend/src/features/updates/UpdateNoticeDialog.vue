<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import UpdateNoticeCard from '../../../../../../packages/ui-components/src/UpdateNoticeCard.vue';
import { parseUpdateNotice, type UpdateNotice } from '../../application/updateNotice';
import type { SoftwareUpdateWorkflow } from '../../application/softwareUpdateWorkflow';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';

const props = defineProps<{
  productName: string;
  software: Pick<SoftwareUpdateWorkflow, 'candidate' | 'status' | 'progress' | 'lastError'>;
  /** Updates inside the program: true when that version is on its way, false when it is not offered here. */
  updateInside: (version: string) => Promise<boolean>;
}>();
/** `settled`: nothing to show, or the user has closed it. Other notices wait for this. */
const emit = defineEmits<{ settled: []; install: [] }>();

const notice = ref<UpdateNotice | null>(null);
const inside = ref(false);
const starting = ref(false);
const pageOpened = ref(false);
const pageFailed = ref(false);
let active = true;
let waiting: number | undefined;

const working = computed(() => starting.value || inside.value && ['checking', 'downloading', 'installing'].includes(props.software.status));
const ready = computed(() => inside.value && props.software.status === 'downloaded');
/** Known once the program has compared its own files with the new version. */
const downloadBytes = computed(() => props.software.candidate && props.software.candidate.version === notice.value?.version ? props.software.candidate.sizeBytes : 0);
const message = computed(() => {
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
  if (starting.value) return '正在准备更新…';
  if (pageFailed.value) return '下载页没有打开，请重试。';
  return pageOpened.value ? '下载页已在浏览器打开。下载并解压后，关闭本软件，再双击“双击绿色安装.exe”。账号和项目会保留。' : '';
});

function settle() {
  window.clearTimeout(waiting);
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
  pageOpened.value = pageFailed.value = false;
  try {
    const { version } = notice.value;
    // The download itself reports through `software`, so show it from the first moment.
    inside.value = true;
    inside.value = await props.updateInside(version).catch(() => false);
    if (active && !inside.value) await openPage();
  } finally { starting.value = false; }
}

onMounted(async () => {
  // A slow network never holds back the other notices for long.
  waiting = window.setTimeout(() => { if (!notice.value) emit('settled'); }, 5000);
  const value = await invokeDesktopCommand('read_update_notice', {}).catch(() => null);
  if (!active) return;
  notice.value = parseUpdateNotice(value);
  if (!notice.value) settle();
});
onBeforeUnmount(() => { active = false; window.clearTimeout(waiting); });
</script>

<template>
  <WorkspacePreviewDialog :open="notice !== null" title="版本更新" compact @request-close="close">
    <UpdateNoticeCard v-if="notice" data-update-notice :product-name="productName" :version="notice.version"
      :current-version="notice.currentVersion" :notes="notice.notes" :size-bytes="notice.sizeBytes" :download-bytes="downloadBytes">
      <p v-if="message" class="update-message" role="status">{{ message }}</p>
      <footer>
        <button v-if="inside && software.lastError" type="button" data-update-page @click="openPage">到下载页下载</button>
        <button type="button" data-update-later :disabled="inside && software.status === 'installing'" @click="close">{{ working ? '在后台继续' : '稍后再说' }}</button>
        <button v-if="ready" type="button" class="primary" data-update-restart @click="emit('install')">重启升级</button>
        <button v-else type="button" class="primary" data-update-now :disabled="working" @click="update">{{ pageOpened ? '再次打开下载页' : inside && software.lastError ? '重试' : '立即更新' }}</button>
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
