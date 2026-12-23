<script setup lang="ts">
import { computed, ref } from 'vue';
import LoginAnnouncementH5 from '../../../../packages/ui-components/src/LoginAnnouncementH5.vue';
import { catalogFetch } from '../lib/acceptanceSession';

interface Announcement {
  revision: number;
  enabled: boolean;
  autoCloseSeconds: number | string;
  title: string;
  body: string;
}

const path = '/api/v2/admin/system/login-announcement';
const draft = ref<Announcement | null>(null);
const busy = ref(false);
const error = ref('');
const status = ref('');
const showPreview = ref(false);
const valid = computed(() => {
  const value = draft.value;
  return value && typeof value.autoCloseSeconds === 'number' && Number.isInteger(value.autoCloseSeconds)
    && value.autoCloseSeconds >= 0 && value.autoCloseSeconds <= 600
    && (!value.enabled || (!!value.title.trim() && !!value.body.trim()));
});

async function request(init?: RequestInit) {
  busy.value = true;
  error.value = status.value = '';
  try {
    const response = await catalogFetch(path, init);
    if (response.status === 409) throw new Error('公告已被更新，请重新读取后再保存。');
    if (response.status === 422) throw new Error('请检查公告标题、正文和自动关闭时间。');
    if (!response.ok) throw new Error(init ? '无法保存公告，请重试。' : '无法读取公告，请重试。');
    draft.value = await response.json();
    if (init) status.value = '登录公告已保存。';
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '公告操作失败，请重试。';
  } finally {
    busy.value = false;
  }
}

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !draft.value && !busy.value) void request();
}

async function save() {
  if (!draft.value || !valid.value || busy.value) return;
  const { revision, ...settings } = draft.value;
  await request({ method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevision: revision, ...settings }) });
}
</script>

<template>
  <details open class="settings-panel announcement-settings" @toggle="open">
    <summary>登录公告</summary>
    <p v-if="busy && !draft" role="status">正在读取登录公告…</p>
    <p v-if="error" role="alert">{{ error }}
      <button type="button" :disabled="busy" @click="request()">重新读取</button>
    </p>
    <form v-if="draft" class="editor" :aria-busy="busy" @submit.prevent="save">
      <label class="announcement-toggle">
        <input v-model="draft.enabled" type="checkbox" :disabled="busy" /> 登录后弹窗
      </label>
      <label>自动关闭（秒）
        <input v-model.number="draft.autoCloseSeconds" type="number" min="0" max="600" step="1" required :disabled="busy" />
        <small>填 0 时手动关闭。</small>
      </label>
      <label class="span">公告标题
        <input v-model="draft.title" type="text" maxlength="80" :required="draft.enabled" :disabled="busy" />
      </label>
      <label class="span">公告正文
        <textarea v-model="draft.body" rows="8" maxlength="20000" :required="draft.enabled" :disabled="busy"
          aria-describedby="announcement-format" />
        <small id="announcement-format">可以直接输入文字，也可以粘贴带标题、列表、图片和链接的网页内容。</small>
      </label>
      <div class="span announcement-actions">
        <button type="button" :disabled="!draft.title.trim() || !draft.body.trim()" @click="showPreview = !showPreview">
          {{ showPreview ? '收起预览' : '预览 H5' }}
        </button>
        <button type="submit" :disabled="busy || !valid">保存公告</button>
        <span role="status">{{ status }}</span>
      </div>
      <div v-if="showPreview" class="span announcement-preview">
        <LoginAnnouncementH5 :title="draft.title" :body="draft.body" />
      </div>
    </form>
  </details>
</template>

<style scoped>
.announcement-toggle { align-self:start; }
.announcement-toggle input { min-height:auto; width:auto; margin-right:.4rem; }
textarea { width:100%; box-sizing:border-box; padding:.65rem; resize:vertical; color:inherit; font:inherit; border:1px solid var(--yhc-control-line); border-radius:var(--yhc-radius-control); }
.announcement-actions { display:flex; flex-wrap:wrap; align-items:center; gap:.65rem; }
.announcement-preview { width:min(100%,40rem); border:1px solid var(--yhc-control-line); border-radius:.6rem; overflow:hidden; }
</style>
