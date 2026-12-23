<script setup lang="ts">
import { ref, watch } from 'vue';
import LoginAnnouncementH5 from '../../../../../packages/ui-components/src/LoginAnnouncementH5.vue';
import { invokeDesktopCommand } from '../infrastructure/desktopBridge';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';

const props = defineProps<{ sessionKey: string | null }>();
interface Announcement {
  title: string;
  body: string;
  autoCloseSeconds: number;
}
const announcement = ref<Announcement | null>(null);
let timer: number | undefined;

function close() {
  window.clearTimeout(timer);
  timer = undefined;
  announcement.value = null;
}

watch(() => props.sessionKey, (session, _, onCleanup) => {
  if (session === null) return;
  let active = true;
  onCleanup(() => { active = false; close(); });
  void invokeDesktopCommand<{ announcement?: Partial<Announcement> | null }>('read_login_announcement', {}).then(response => {
    const value = response?.announcement;
    if (!active || !value || typeof value.title !== 'string' || !value.title.trim()
      || typeof value.body !== 'string' || !value.body.trim()
      || typeof value.autoCloseSeconds !== 'number' || !Number.isInteger(value.autoCloseSeconds)
      || value.autoCloseSeconds < 0 || value.autoCloseSeconds > 600) return;
    announcement.value = { title: value.title, body: value.body, autoCloseSeconds: value.autoCloseSeconds };
    if (value.autoCloseSeconds > 0) timer = window.setTimeout(close, value.autoCloseSeconds * 1000);
  }).catch(() => { /* An unavailable announcement never interrupts login. */ });
}, { immediate: true });
</script>

<template>
  <WorkspacePreviewDialog :open="announcement !== null" title="登录公告" compact @request-close="close">
    <LoginAnnouncementH5 v-if="announcement" :title="announcement.title" :body="announcement.body" />
  </WorkspacePreviewDialog>
</template>
