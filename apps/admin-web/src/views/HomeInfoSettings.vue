<script setup lang="ts">
import { computed, ref } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

interface HomeInfo {
  revision: number;
  theme: string;
  cards: { title: string; description: string }[];
}

const path = '/api/v2/admin/system/desktop-home-info';
const draft = ref<HomeInfo | null>(null);
const busy = ref(false);
const error = ref('');
const status = ref('');
const valid = computed(() => !!draft.value?.theme.trim()
  && draft.value.cards.every(card => card.title.trim() && card.description.trim()));

function decode(value: unknown): HomeInfo {
  const row = value as HomeInfo | null;
  if (!row || !Number.isSafeInteger(row.revision) || row.revision < 1 || typeof row.theme !== 'string'
    || !Array.isArray(row.cards) || row.cards.length !== 3
    || !row.cards.every(card => card && typeof card.title === 'string' && typeof card.description === 'string')) {
    throw new Error('首页信息响应无效。');
  }
  return row;
}

async function load() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  status.value = '';
  try {
    const response = await catalogFetch(path);
    if (!response.ok) throw new Error('无法读取首页信息，请重试。');
    draft.value = decode(await response.json());
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '无法读取首页信息，请重试。';
  } finally {
    busy.value = false;
  }
}

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !draft.value) void load();
}

async function save() {
  if (!draft.value || !valid.value || busy.value) return;
  busy.value = true;
  error.value = '';
  status.value = '';
  const { revision, theme, cards } = draft.value;
  try {
    const response = await catalogFetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedRevision: revision, theme, cards }) });
    if (response.status === 409) throw new Error('首页信息已被更新，请重新读取后保存。');
    if (response.status === 422) throw new Error('请检查主题语及三张卡片的标题和说明。');
    if (!response.ok) throw new Error('首页信息保存失败，请重试。');
    draft.value = decode(await response.json());
    status.value = '首页信息已保存';
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '首页信息保存失败，请重试。';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <details open class="settings-panel home-info-settings" data-home-info @toggle="open">
    <summary>首页信息设置</summary>
    <p>用户打开桌面端时看到的主题语和三张介绍卡片。</p>
    <p v-if="busy && !draft" role="status">正在读取首页信息…</p>
    <p v-if="error" class="home-error" role="alert">{{ error }}
      <button type="button" :disabled="busy" @click="load">重新读取</button>
    </p>
    <form v-if="draft" class="editor" data-home-info-form :aria-busy="busy" @submit.prevent="save">
      <label class="span">首页主题语
        <textarea v-model="draft.theme" name="homeTheme" rows="3" maxlength="240"
          aria-describedby="home-theme-help" :disabled="busy" required />
      </label>
      <small id="home-theme-help" class="span">需要加粗的文字可用双星号包住，例如 **源和储**。</small>
      <div class="home-card-fields span">
        <fieldset v-for="(card, index) in draft.cards" :key="index">
          <legend>卡片 {{ index + 1 }}</legend>
          <label>标题<input v-model="card.title" name="homeCardTitle" maxlength="60" :disabled="busy" required /></label>
          <label>说明<textarea v-model="card.description" name="homeCardDescription" rows="3" maxlength="240" :disabled="busy" required /></label>
        </fieldset>
      </div>
      <div class="span home-actions">
        <button type="submit" :disabled="busy || !valid">{{ busy ? '正在保存…' : '保存首页信息' }}</button>
        <span role="status">{{ status }}</span>
      </div>
    </form>
  </details>
</template>

<style scoped>
.home-info-settings :is(button, input, textarea):focus-visible { outline: 2px solid var(--yhc-blue-action); outline-offset: 2px; }
.home-info-settings textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: .65rem; font: inherit; color: inherit; border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.home-card-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .8rem; }
.home-card-fields fieldset { min-width: 0; display: grid; gap: .6rem; border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.home-actions { display: flex; align-items: center; gap: .8rem; }
.home-error { color: var(--yhc-danger); }
</style>
