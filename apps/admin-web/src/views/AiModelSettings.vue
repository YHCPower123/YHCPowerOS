<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

type Provider = 'deepseek' | 'qwen';
type ProviderSettings = { model: string; keyConfigured: boolean; workspace?: string };
type Configuration = {
  revision: number;
  chatEnabled: boolean;
  knowledgeEnabled: boolean;
  billEnabled: boolean;
  chatProvider: Provider;
  deepseek: ProviderSettings;
  qwen: ProviderSettings;
};

const providers = [
  { id: 'deepseek', label: 'DeepSeek', models: ['deepseek-flash', 'deepseek-v4-pro'] },
  { id: 'qwen', label: '阿里千问（百炼）', models: ['qwen3.8-flash', 'qwen3.8-max', 'qwen3.8-max-0902', 'qwen3.8-27b'] },
] as const;
const config = ref<Configuration>();
const keys = ref<Record<Provider, string>>({ deepseek: '', qwen: '' });
const clear = ref<Record<Provider, boolean>>({ deepseek: false, qwen: false });
const busy = shallowRef(false);
const error = shallowRef('');
const status = shallowRef('');
const endpoint = '/api/v2/admin/system/ai-models';

async function request(method: 'GET' | 'PUT', body?: object): Promise<Configuration> {
  const response = await catalogFetch(endpoint, body ? {
    method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  } : { method });
  if (response.ok) return await response.json() as Configuration;
  const messages: Record<number, string> = {
    401: '请先登录总后台。', 403: '只有平台管理员可以维护 AI 模型设置。',
    409: '设置已在其他窗口更新，请重新读取后保存。',
    422: '请核对密钥、模型和业务空间编号。',
    503: '模型设置存储暂不可用，请联系部署负责人。',
  };
  throw new Error(messages[response.status] ?? '模型设置未能保存，请稍后重试。');
}

async function perform(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  status.value = '';
  try { await action(); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '模型设置暂不可用。'; }
  finally { busy.value = false; }
}

const load = () => perform(async () => {
  config.value = await request('GET');
  keys.value = { deepseek: '', qwen: '' };
  clear.value = { deepseek: false, qwen: false };
});
const save = () => perform(async () => {
  const value = config.value;
  if (!value) return;
  const credential = (id: Provider) => clear.value[id] ? { apiKey: '' }
    : keys.value[id].trim() ? { apiKey: keys.value[id].trim() } : {};
  config.value = await request('PUT', {
    expectedRevision: value.revision, chatEnabled: value.chatEnabled, knowledgeEnabled: value.knowledgeEnabled,
    billEnabled: value.billEnabled, chatProvider: value.chatProvider,
    deepseek: { model: value.deepseek.model, ...credential('deepseek') },
    qwen: { model: value.qwen.model, workspace: value.qwen.workspace ?? '', ...credential('qwen') },
  });
  keys.value = { deepseek: '', qwen: '' };
  clear.value = { deepseek: false, qwen: false };
  status.value = 'AI 模型设置已保存。';
});

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !config.value) void load();
}
</script>

<template>
  <details class="settings-panel" data-ai-model-settings @toggle="open">
    <summary>AI 模型设置</summary>
    <p>填写 DeepSeek 和阿里云百炼的账号密钥。电费单图片用 DeepSeek 识别，PDF 用阿里千问识别。</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" :disabled="busy" @click="load">重新读取</button></p>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="busy && !config" role="status">正在读取模型设置…</p>
    <form v-if="config" autocomplete="off" @submit.prevent="save">
      <div class="ai-providers">
        <fieldset v-for="provider in providers" :key="provider.id" :disabled="busy">
          <legend>{{ provider.label }}</legend>
          <label>模型
            <select v-model="config[provider.id].model">
              <option v-for="model in provider.models" :key="model">{{ model }}</option>
            </select>
          </label>
          <label v-if="provider.id === 'qwen'">北京业务空间编号（可选）
            <input v-model.trim="config.qwen.workspace" pattern="[A-Za-z0-9\-]{0,63}" maxlength="63" />
          </label>
          <label>API Key
            <input v-model="keys[provider.id]" type="password" autocomplete="new-password" maxlength="256"
              :disabled="clear[provider.id]" :placeholder="config[provider.id].keyConfigured ? '已配置 · 留空保留' : '尚未配置'" />
          </label>
          <label v-if="config[provider.id].keyConfigured" class="ai-toggle"><input v-model="clear[provider.id]" type="checkbox" /> 清除已保存的 Key</label>
        </fieldset>
      </div>
      <fieldset class="ai-capabilities" :disabled="busy">
        <legend>启用范围</legend>
        <label>工作台对话模型
          <select v-model="config.chatProvider"><option value="deepseek">DeepSeek</option><option value="qwen">阿里千问</option></select>
        </label>
        <label class="ai-toggle"><input v-model="config.chatEnabled" type="checkbox" /> 启用工作台对话</label>
        <label class="ai-toggle"><input v-model="config.knowledgeEnabled" type="checkbox" :disabled="!config.chatEnabled" /> 允许 AI 使用已发布的知识库内容</label>
        <label class="ai-toggle"><input v-model="config.billEnabled" type="checkbox" /> 启用电费单识别</label>
      </fieldset>
      <button type="submit" :disabled="busy">保存模型设置</button>
    </form>
  </details>
</template>

<style scoped>
.ai-providers { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
fieldset { display: grid; gap: 10px; min-width: 0; border: 1px solid #d9e6ee; border-radius: 8px; padding: 12px; }
legend { font-weight: 700; padding: 0 4px; }
label { display: grid; gap: 4px; }
.ai-toggle { display: flex; align-items: center; gap: 6px; }
.ai-capabilities { margin: 12px 0; }
input:not([type="checkbox"]), select { width: 100%; box-sizing: border-box; }
[role="alert"] { color: #963422; }
</style>
