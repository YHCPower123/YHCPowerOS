<script setup lang="ts">
import { computed, ref } from "vue";
import { knowledgeVisibilityLabels, type KnowledgeVisibility } from "../../../../packages/domain/src/platformKnowledge";
import { knowledgeWechatSync, wechatSyncError, type WechatSyncSettings } from "../api/knowledgeWechatSync";

const saved = ref<WechatSyncSettings | null>(null);
const account = ref("");
const categoryId = ref("");
const visibility = ref<KnowledgeVisibility>("LOGIN");
const enabled = ref(false);
const busy = ref(false);
const error = ref("");
const message = ref("");
const changed = computed(() => saved.value !== null && (
  account.value !== (saved.value.account ?? "") || categoryId.value !== (saved.value.categoryId ?? "")
  || visibility.value !== saved.value.visibility || enabled.value !== saved.value.enabled
));
const ready = computed(() => !!account.value.trim() && !!categoryId.value);

function adopt(value: WechatSyncSettings) {
  saved.value = value;
  account.value = value.account ?? "";
  categoryId.value = value.categoryId ?? "";
  visibility.value = value.visibility;
  enabled.value = value.enabled;
}

async function perform(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try { await action(); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : "公众号同步操作失败，请重试。"; }
  finally { busy.value = false; }
}

const load = () => perform(async () => adopt(await knowledgeWechatSync.load()));
const save = () => perform(async () => {
  if (!saved.value || !ready.value) return;
  adopt(await knowledgeWechatSync.save({
    expectedRevision: saved.value.revision, account: account.value.trim(),
    categoryId: categoryId.value, visibility: visibility.value, enabled: enabled.value,
  }));
  message.value = "同步设置已保存";
});
const sync = () => perform(async () => {
  if (!saved.value?.credentialsConfigured || !ready.value || changed.value) return;
  await knowledgeWechatSync.run();
  adopt(await knowledgeWechatSync.load());
});

function openSettings(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !saved.value) void load();
}
</script>

<template>
  <details class="settings-panel wechat-sync-settings" data-wechat-sync @toggle="openSettings">
    <summary id="wechat-sync-title">公众号文章同步</summary>
    <section aria-labelledby="wechat-sync-title" :aria-busy="busy">
    <p>同步公众号已发布的文章。新文章先放在“知识库”的公众号文章里，发布后用户才能看到。</p>
    <p v-if="busy && !saved" role="status">正在读取公众号设置…</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" :disabled="busy" @click="load">重新读取</button></p>
    <template v-if="saved">
      <p v-if="saved.credentialsConfigured">公众号已接通。</p>
      <p v-else>公众号还没有接通，请联系技术支持。</p>
      <p v-if="!saved.categories.length">请先在知识库创建可用于收录的分类。</p>
      <form class="editor" @submit.prevent="save">
        <label>公众号名称
          <input v-model.trim="account" maxlength="180" required :disabled="busy" />
        </label>
        <label>新文章默认分类
          <select v-model="categoryId" required :disabled="busy">
            <option value="" disabled>请选择知识分类</option>
            <option v-for="category in saved.categories" :key="category.id" :value="category.id">{{ category.label }}</option>
          </select>
        </label>
        <label>新文章默认权限
          <select v-model="visibility" :disabled="busy">
            <option v-for="(label, value) in knowledgeVisibilityLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label class="wechat-sync-toggle"><input v-model="enabled" type="checkbox" :disabled="busy" /> 每日自动同步</label>
        <div class="span wechat-sync-actions">
          <button type="submit" :disabled="busy || !ready || !changed">保存同步设置</button>
          <button type="button" :disabled="busy || !ready || changed || !saved.credentialsConfigured" @click="sync">立即同步</button>
          <span role="status">{{ message }}</span>
        </div>
      </form>
      <p v-if="saved.lastAttemptAt">最近同步尝试 · {{ new Date(saved.lastAttemptAt).toLocaleString("zh-CN") }}</p>
      <p v-if="saved.lastResult?.state === 'RUNNING'" role="status">同步进行中。<button type="button" :disabled="busy" @click="load">刷新状态</button></p>
      <p v-else-if="saved.lastResult?.state === 'FAILED'" role="alert">{{ wechatSyncError(saved.lastResult.error) }}</p>
      <p v-else-if="saved.lastResult?.state === 'SUCCEEDED'" role="status">
        新增 {{ saved.lastResult.added }} 篇，更新草稿 {{ saved.lastResult.updated }} 篇，
        已收录 {{ saved.lastResult.unchanged }} 篇，需人工核对 {{ saved.lastResult.needsReview }} 篇，
        跳过 {{ saved.lastResult.skipped }} 篇。
      </p>
    </template>
    </section>
  </details>
</template>

<style scoped>
.wechat-sync-settings section { margin-top: .6rem; }
.wechat-sync-settings select { padding: .68rem .75rem; color: var(--yhc-text); background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.wechat-sync-toggle, .wechat-sync-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .65rem; }
.wechat-sync-toggle input { width: auto; }
[role="alert"] { color: var(--yhc-danger); }
</style>
