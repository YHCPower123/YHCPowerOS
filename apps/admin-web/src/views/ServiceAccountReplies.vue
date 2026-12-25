<script setup lang="ts">
import { ref } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

interface Replies { revision: number; welcome: string; answerEnabled: boolean; answer: string }

const path = '/api/v2/admin/system/service-account-replies';
const draft = ref<Replies | null>(null);
const busy = ref(false);
const error = ref('');
const status = ref('');

async function request(init?: RequestInit) {
  busy.value = true;
  error.value = status.value = '';
  try {
    const response = await catalogFetch(path, init);
    if (response.status === 409) throw new Error('回复内容已被别人改过，请重新读取后再保存。');
    if (response.status === 422) throw new Error('两段文字都要填写，每段不超过 500 字，不能包含尖括号。');
    if (!response.ok) throw new Error(init ? '无法保存，请重试。' : '无法读取回复内容，请重试。');
    const value = await response.json() as Replies | null;
    if (typeof value?.welcome !== 'string') throw new Error('无法读取回复内容，请重试。');
    draft.value = value;
    if (init) status.value = '已保存，立即生效。';
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '操作失败，请重试。';
  } finally {
    busy.value = false;
  }
}

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !draft.value && !busy.value) void request();
}

async function save() {
  if (!draft.value || busy.value) return;
  const { revision, ...replies } = draft.value;
  await request({ method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevision: revision, ...replies }) });
}
</script>

<template>
  <details open class="settings-panel" data-service-account-replies @toggle="open">
    <summary>服务号自动回复</summary>
    <p>每条回复后面会自动加上“了解源和储”和“下载桌面端”两个链接。</p>
    <p v-if="busy && !draft" role="status">正在读取…</p>
    <p v-if="error" class="replies-error" role="alert">{{ error }}
      <button type="button" :disabled="busy" @click="request()">重新读取</button>
    </p>
    <form v-if="draft" class="editor" :aria-busy="busy" @submit.prevent="save">
      <label class="span">新关注时的欢迎语（每人一次）
        <textarea v-model="draft.welcome" name="welcomeReply" rows="3" maxlength="500" required :disabled="busy" />
      </label>
      <label class="span replies-toggle"><input v-model="draft.answerEnabled" type="checkbox" :disabled="busy" /> 用户发文字时自动回复（每人每天一次）</label>
      <label class="span">自动回复内容
        <textarea v-model="draft.answer" name="answerReply" rows="3" maxlength="500" required :disabled="busy" />
      </label>
      <div class="span replies-actions">
        <button type="submit" :disabled="busy">{{ busy ? '请稍候…' : '保存自动回复' }}</button>
        <span role="status">{{ status }}</span>
      </div>
    </form>
  </details>
</template>

<style scoped>
.replies-toggle { display: flex; align-items: center; gap: .5rem; }
.replies-toggle input { width: auto; }
.replies-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .8rem; }
.replies-error { color: var(--yhc-danger); }
</style>
