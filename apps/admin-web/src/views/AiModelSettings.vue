<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

type Provider = 'deepseek' | 'qwen';
type ProviderSettings = { model: string; keyConfigured: boolean; workspace?: string };
type Configuration = {
  revision: number;
  chatEnabled: boolean;
  knowledgeEnabled: boolean;
  billEnabled: boolean;
  assistantEnabled: boolean;
  memoryDailyLimit: number;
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
    billEnabled: value.billEnabled, assistantEnabled: value.assistantEnabled, memoryDailyLimit: value.memoryDailyLimit, chatProvider: value.chatProvider,
    deepseek: { model: value.deepseek.model, ...credential('deepseek') },
    qwen: { model: value.qwen.model, workspace: value.qwen.workspace ?? '', ...credential('qwen') },
  });
  keys.value = { deepseek: '', qwen: '' };
  clear.value = { deepseek: false, qwen: false };
  status.value = 'AI 模型设置已保存。';
});

onMounted(() => void load());
</script>

<template>
  <section class="settings-panel" data-ai-model-settings>
    <p>填写 DeepSeek 和阿里云百炼的账号密钥。电费单先由阿里千问识别，数字对不上时再由 DeepSeek 重读一次；只填一家也能用。</p>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></p>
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
        <label class="ai-toggle"><input v-model="config.assistantEnabled" type="checkbox" :disabled="!config.chatEnabled" data-assistant-switch /> 使用新版 AI 对话（试用）</label>
        <small>新版有主对话和项目对话，可以查项目、读测算结果和识别电费单。关闭后仍用原来的对话，已有记录不会删除。新版使用上面选的对话模型。</small>
        <label>每人每天最多自动整理记忆几次
          <input v-model.number="config.memoryDailyLimit" type="number" min="0" max="200" step="1" required :disabled="!config.assistantEnabled" data-memory-limit />
        </label>
        <small>整理记忆不收用户的费用。填 0 就不自动整理，用户自己说“记住”不受影响。</small>
      </fieldset>
      <button type="submit" class="primary" :disabled="busy">保存模型设置</button>
    </form>
  </section>
</template>

<style scoped>
.ai-providers { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
fieldset { display: grid; gap: 10px; min-width: 0; }
legend { padding: 0 4px; }
label { display: grid; gap: 4px; }
.ai-toggle { display: flex; align-items: center; gap: 6px; }
.ai-capabilities { margin: 12px 0; }
input:not([type="checkbox"]), select { width: 100%; }
</style>
