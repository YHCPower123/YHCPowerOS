<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

type ChannelId = 'baidu' | 'quark' | 'wework' | 'feishu';
interface DownloadPage {
  revision: number;
  version: string;
  sizeBytes: number;
  sha256: string;
  serverUrl: string;
  /** What else lies on the net disks. */
  note?: string;
  channels: { id: ChannelId; url: string; code: string; version?: string; enabled: boolean }[];
}

const emit = defineEmits<{ saved: [] }>();
const path = '/api/v2/admin/system/download-channels';
const names: Record<ChannelId, string> = { baidu: '百度网盘', quark: '夸克网盘', wework: '企业微信', feishu: '飞书' };
const draft = ref<DownloadPage | null>(null);
const busy = ref(false);
const error = ref('');
const status = ref('');
const size = computed(() => draft.value?.sizeBytes ? `${Math.round(draft.value.sizeBytes / 1024 / 1024)} MB` : '未填写');
const older = (left: string, right: string) => {
  const [a, b] = [left, right].map(text => text.split('.').map(Number)) as [number[], number[]], index = a.findIndex((part, position) => part !== b[position]);
  return index >= 0 && a[index]! < b[index]!;
};
/** Shown on the download page, but not known to hold the newest installer. */
const behind = computed(() => draft.value?.version ? draft.value.channels.filter(channel => channel.enabled && channel.url && (!channel.version || older(channel.version, draft.value!.version))) : []);
const missing = computed(() => draft.value?.channels.find(channel => channel.enabled && !channel.url.trim()));

async function request(init?: RequestInit) {
  busy.value = true;
  error.value = status.value = '';
  try {
    const response = await catalogFetch(path, init);
    if (response.status === 409) throw new Error('下载页设置已被别人改过，请重新读取后再保存。');
    if (response.status === 422) throw new Error('有内容填得不对。链接要从对应网盘的分享里复制，以 https 开头；版本号写成 0.2.21 这样。');
    if (!response.ok) throw new Error(init ? '无法保存，请重试。' : '无法读取下载页设置，请重试。');
    const value = await response.json() as DownloadPage | null;
    if (!Array.isArray(value?.channels)) throw new Error('无法读取下载页设置，请重试。');
    draft.value = value;
    if (init) { status.value = '已保存，下载页立即更新。'; emit('saved'); }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '操作失败，请重试。';
  } finally {
    busy.value = false;
  }
}

onMounted(() => request());

async function uploaded() {
  for (const channel of behind.value) channel.version = draft.value!.version;
  await save();
}

/** Size and checksum come from the installer itself. The file stays on this computer. */
async function readInstaller(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !draft.value) return;
  busy.value = true;
  error.value = '';
  status.value = '正在读取安装包…';
  try {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    draft.value.sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    draft.value.sizeBytes = file.size;
    status.value = '已读取大小和校验码，保存后生效。';
  } catch {
    status.value = '';
    error.value = '无法读取这个文件，请重试。';
  } finally {
    busy.value = false;
  }
}

async function save() {
  if (!draft.value || busy.value || missing.value) return;
  const { revision, ...settings } = draft.value;
  await request({ method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevision: revision, ...settings }) });
}
</script>

<template>
  <section class="settings-panel" data-download-page>
    <p>小安装程序会自动下载新版本，不用在这里填写。网盘放完整安装包：先把新的传到网盘，再在这里更新版本号。分享整个文件夹时，以后只要把新安装包放进去，链接不用改。</p>
    <p v-if="busy && !draft" role="status">正在读取…</p>
    <p v-if="error" class="notice error" role="alert">{{ error }}
      <button type="button" class="quiet" :disabled="busy" @click="request()">重新读取</button>
    </p>
    <div v-if="draft && behind.length" class="notice" role="status" data-behind>
      <p>最新版本是 {{ draft.version }}，还需要传到：{{ behind.map(channel => `${names[channel.id]}（${channel.version ? `现在是 ${channel.version}` : '没有填写版本'}）`).join('、') }}。先在“桌面端程序”下载完整安装包，传到网盘，核对链接，再点下面的按钮。</p>
      <button type="button" class="quiet" :disabled="busy || !!missing" data-uploaded @click="uploaded">网盘里都已换成 {{ draft.version }}</button>
    </div>
    <form v-if="draft" class="editor" :aria-busy="busy" @submit.prevent="save">
      <label>版本号
        <input v-model.trim="draft.version" name="downloadVersion" maxlength="20" placeholder="例如 0.2.21" :disabled="busy" />
        <small>换成更新的版本号后，旧版软件启动时会自动提示更新。安装包上传好再填。</small>
      </label>
      <label>选择安装包，自动填写大小和校验码
        <input type="file" accept=".zip,.exe" :disabled="busy" @change="readInstaller" />
        <small>大小：{{ size }}。文件只在您的电脑上读取，不会上传。</small>
      </label>
      <label class="span">文件校验码
        <input v-model.trim="draft.sha256" name="downloadChecksum" maxlength="64" :disabled="busy" />
      </label>
      <fieldset v-for="channel in draft.channels" :key="channel.id" class="span download-channel">
        <legend>{{ names[channel.id] }}</legend>
        <label class="download-toggle"><input v-model="channel.enabled" type="checkbox" :disabled="busy" /> 在下载页显示</label>
        <label>分享链接<input v-model.trim="channel.url" type="url" maxlength="2048" :required="channel.enabled" :disabled="busy" /></label>
        <label>网盘里的版本<input v-model.trim="channel.version" maxlength="20" placeholder="例如 0.2.21" :disabled="busy" /></label>
        <label>提取码（没有就留空）<input v-model.trim="channel.code" maxlength="16" :disabled="busy" /></label>
      </fieldset>
      <label class="span">网盘说明（可以不填）
        <input v-model.trim="draft.note" name="downloadNote" maxlength="40" placeholder="例如 内有新能源学习资料" :disabled="busy" />
        <small>显示在下载页的百度网盘和夸克网盘旁边。</small>
      </label>
      <label class="span">备用下载地址（可以不填）
        <input v-model.trim="draft.serverUrl" name="downloadServerUrl" type="url" maxlength="2048" :disabled="busy" />
        <small>没有用总后台生成安装包时才需要。填写对象存储里安装包的地址，用户扫码验证后才能下载。</small>
      </label>
      <div class="span actions">
        <button type="submit" class="primary" :disabled="busy || !!missing">{{ busy ? '请稍候…' : '保存下载页' }}</button>
        <a href="/download" target="_blank" rel="noopener">打开下载页</a>
        <span role="status">{{ status }}</span>
      </div>
    </form>
  </section>
</template>

<style scoped>
.download-channel { min-width: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .8rem; align-items: end; border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.download-toggle { display: flex; align-items: center; gap: .5rem; }
.download-toggle input { width: auto; }
.notice { margin-bottom: 1rem; }
.download-error { color: var(--yhc-danger); }
</style>
