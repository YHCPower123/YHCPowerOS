<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import LoginAnnouncementH5 from '../../../../../packages/ui-components/src/LoginAnnouncementH5.vue';
import { invokeDesktopCommand } from '../infrastructure/desktopBridge';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';

const props = defineProps<{ sessionKey: string | null; /** Another notice is open: wait until it is closed. */ hold?: boolean }>();
interface Announcement {
  title: string;
  body: string;
  autoCloseSeconds: number;
}
const announcement = ref<Announcement | null>(null);
const visible = computed(() => announcement.value !== null && !props.hold);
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
  }).catch(() => { /* An unavailable announcement never interrupts login. */ });
}, { immediate: true });
// The time to read it starts when it is on screen.
watch(visible, shown => {
  const seconds = announcement.value?.autoCloseSeconds ?? 0;
  if (shown && seconds > 0) timer = window.setTimeout(close, seconds * 1000);
});
</script>

<template>
  <WorkspacePreviewDialog :open="visible" title="登录公告" compact @request-close="close">
    <LoginAnnouncementH5 v-if="announcement" :title="announcement.title" :body="announcement.body" />
  </WorkspacePreviewDialog>
</template>
