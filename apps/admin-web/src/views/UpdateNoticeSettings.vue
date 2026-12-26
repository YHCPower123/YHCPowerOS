<script setup lang="ts">
import { shownVersion } from '@yhcpower/domain/version';
import { onMounted, ref } from 'vue';
import UpdateNoticeCard from '../../../../packages/ui-components/src/UpdateNoticeCard.vue';
import { catalogFetch } from '../lib/acceptanceSession';

/** `version` is the one on the download page; notes of an earlier version come back empty. */
interface UpdateNotice { revision: number; enabled: boolean; version: string; notes: string }

const path = '/api/v2/admin/system/update-notice';
const draft = ref<UpdateNotice | null>(null);
const busy = ref(false);
const error = ref('');
const status = ref('');
const showPreview = ref(false);

async function request(init?: RequestInit) {
  busy.value = true;
  error.value = status.value = '';
  try {
    const response = await catalogFetch(path, init);
    if (response.status === 409) throw new Error('公告或版本号已被更新，请重新读取后再保存。');
    if (response.status === 422) throw new Error('更新内容太长，请控制在 2000 字以内。');
    if (!response.ok) throw new Error(init ? '无法保存更新公告，请重试。' : '无法读取更新公告，请重试。');
    const value = await response.json() as UpdateNotice | null;
    if (typeof value?.notes !== 'string') throw new Error('无法读取更新公告，请重试。');
    draft.value = value;
    if (init) status.value = '更新公告已保存。';
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '操作失败，请重试。';
  } finally {
    busy.value = false;
  }
}
onMounted(() => void request());

async function save() {
  if (!draft.value || busy.value) return;
  const { revision, enabled, version, notes } = draft.value;
  await request({ method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevision: revision, enabled, version, notes }) });
}
</script>

<template>
  <section class="settings-panel" data-update-notice-settings>
    <p>旧版软件启动时自动弹出，用户点“立即更新”开始更新。换了新版本，公告自动跟着换。</p>
    <p v-if="busy && !draft" role="status">正在读取更新公告…</p>
    <p v-if="error" role="alert">{{ error }}
      <button type="button" :disabled="busy" @click="request()">重新读取</button>
    </p>
    <form v-if="draft" class="editor" :aria-busy="busy" @submit.prevent="save">
      <p class="span">公告的版本：<strong>{{ shownVersion(draft.version) || '还没有填写' }}</strong>，在左侧“多端生成管理”里修改。</p>
      <label class="span notice-toggle"><input v-model="draft.enabled" type="checkbox" :disabled="busy" /> 有新版本时提醒用户</label>
      <label class="span">{{ shownVersion(draft.version) }} 更新了什么（一行写一条，可以不填）
        <textarea v-model="draft.notes" name="updateNotes" rows="6" maxlength="2000" :disabled="busy" />
      </label>
      <div class="span notice-actions">
        <button type="button" :disabled="!draft.version" @click="showPreview = !showPreview">{{ showPreview ? '收起预览' : '预览' }}</button>
        <button type="submit" :disabled="busy">{{ busy ? '请稍候…' : '保存更新公告' }}</button>
        <span role="status">{{ status }}</span>
      </div>
      <div v-if="showPreview && draft.version" class="span notice-preview">
        <UpdateNoticeCard product-name="源和储" :version="draft.version" :notes="draft.notes" />
      </div>
    </form>
  </section>
</template>

<style scoped>
.notice-toggle { display:flex; align-items:center; gap:.5rem; }
.notice-toggle input { width:auto; min-height:auto; }
textarea { width:100%; box-sizing:border-box; padding:.65rem; resize:vertical; color:inherit; font:inherit; border:1px solid var(--yhc-control-line); border-radius:var(--yhc-radius-control); }
.notice-actions { display:flex; flex-wrap:wrap; align-items:center; gap:.65rem; }
.notice-preview { width:min(100%,40rem); padding-bottom:1rem; border:1px solid var(--yhc-control-line); border-radius:.6rem; overflow:hidden; }
</style>
