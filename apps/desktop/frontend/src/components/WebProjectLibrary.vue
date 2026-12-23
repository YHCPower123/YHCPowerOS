<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { CloudProjectLoadState, CloudProjectState } from '../infrastructure/projectFiles';
import { saveWebProject, webProjectFileLimit, webProjectFileUrl, type WebProject } from '../infrastructure/webBridge';
import { expiryText, keepText } from '../application/webProjects';

const props = defineProps<{ state: CloudProjectState | null; projects: readonly WebProject[]; incomplete: boolean; loadState: CloudProjectLoadState; loginRequired: boolean; createRequest?: number }>();
const emit = defineEmits<{ login: []; refresh: []; guide: [feature: string] }>();

const creating = ref(false), saving = ref(''), message = ref('');
const name = ref(''), files = shallowRef<File[]>([]);
let projectId: string | null = null;
const elapsed = ref(0);
let received = performance.now();
const timer = window.setInterval(() => { elapsed.value = performance.now() - received; }, 60_000);
onBeforeUnmount(() => window.clearInterval(timer));

const temporary = computed(() => new Map((props.state?.temporaryProjects ?? []).map(entry => [entry.projectId, entry])));
const longTerm = computed(() => props.state?.temporaryRelayEnabled === true && props.state.retentionDays === null);
const full = computed(() => !!props.state && props.state.used >= props.state.limit);
const beijing = (value: string) => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('zh-CN',
  { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : '';

watch(() => props.state, () => { received = performance.now(); elapsed.value = 0; });
watch(() => props.createRequest, value => { if (value) openCreate(); }, { immediate: true });
watch(() => props.loginRequired, required => { if (required) { creating.value = false; message.value = ''; name.value = ''; files.value = []; } });

function openCreate() {
  if (props.loginRequired) return emit('login');
  creating.value = true; message.value = '';
}
const failures: Record<string, string> = {
  WEB_PROJECT_FILE_COUNT: `一次最多添加 ${webProjectFileLimit.count} 个附件。`,
  WEB_PROJECT_FILE_SIZE: '附件不能为空，单个不超过 5 MiB。更大的资料请在桌面端添加。',
  CLOUD_PROJECT_QUOTA_REACHED: '云端项目数量已满，请先在桌面端领取保存，或在账户的「专属版本」里增加数量。',
  CLOUD_PROJECT_VERSION_CHANGED: '项目已有新版本，请刷新后重试。',
};
const reason = (error: unknown) => failures[error instanceof Error ? error.message : ''] ?? '保存失败，内容已保留，请重试。';

async function create() {
  const title = name.value.trim();
  if (!title || saving.value) return;
  saving.value = 'new'; message.value = '';
  projectId ??= crypto.randomUUID();
  try {
    await saveWebProject({ projectId, name: title, files: files.value, temporaryTransfer: props.state?.temporaryRelayEnabled === true });
    projectId = null; name.value = ''; files.value = []; creating.value = false;
    message.value = '项目已保存到云端。';
    emit('refresh');
  } catch (error) { message.value = reason(error); }
  finally { saving.value = ''; }
}
async function attach(project: WebProject, event: Event) {
  const input = event.target as HTMLInputElement, added = Array.from(input.files ?? []);
  input.value = '';
  if (!added.length || saving.value) return;
  saving.value = project.projectId; message.value = '';
  try {
    await saveWebProject({ projectId: project.projectId, name: project.name, revision: project.revision, files: added, temporaryTransfer: props.state?.temporaryRelayEnabled === true });
    message.value = '附件已保存。';
    emit('refresh');
  } catch (error) { message.value = reason(error); }
  finally { saving.value = ''; }
}
function choose(event: Event) { files.value = Array.from((event.target as HTMLInputElement).files ?? []); }
</script>

<template>
  <section class="web-projects" aria-labelledby="web-projects-title">
    <header>
      <div><h1 id="web-projects-title">项目库</h1><p v-if="state && !loginRequired">云端项目 {{ state.used }} / {{ state.limit }}</p></div>
      <button type="button" class="primary" data-web-new-project :disabled="full" @click="openCreate">新建项目</button>
    </header>
    <div class="keep" role="note" data-web-expiry-note>
      <div v-if="longTerm"><strong>项目长期保存在云端</strong>
        <p>需要在项目里测算或出方案，请在桌面端打开。</p></div>
      <div v-else><strong>网页端项目只临时{{ keepText(state) }}，到期后从云端清除</strong>
        <p>需要长期保存、在项目里测算或出方案，请在到期前用桌面端保存到电脑。</p></div>
      <button type="button" @click="emit('guide', '长期保存项目')">下载桌面端或定制专属版本</button>
    </div>
    <p v-for="notice in loginRequired ? [] : state?.temporaryNotices ?? []" :key="notice.noticeId" class="soon" role="status">
      到期提醒：{{ notice.count }} 个项目，最早在 {{ beijing(notice.earliestDeadline) }}（北京时间）清除。{{ notice.saveInstruction }}
    </p>

    <form v-if="creating" class="create" aria-label="新建项目" @submit.prevent="create">
      <label>项目名称<input v-model="name" maxlength="120" required placeholder="例如：惠州某园区光储项目" /></label>
      <label>附件（选填，最多 {{ webProjectFileLimit.count }} 个，单个不超过 5 MiB）<input type="file" multiple @change="choose" /></label>
      <div class="row"><button type="submit" class="primary" :disabled="!!saving || !name.trim()">{{ saving === 'new' ? '正在保存…' : '保存到云端' }}</button>
        <button type="button" :disabled="!!saving" @click="creating = false">取消</button></div>
    </form>
    <p v-if="message" role="status">{{ message }}</p>

    <div v-if="loginRequired" class="empty"><p>登录后查看和保存项目。</p><button type="button" class="primary" @click="emit('login')">微信登录</button></div>
    <p v-else-if="loadState === 'error'" role="alert">云端项目读取失败。<button type="button" @click="emit('refresh')">重试</button></p>
    <p v-else-if="loadState !== 'ready'" role="status">正在读取云端项目…</p>
    <template v-else>
      <p v-if="incomplete" role="alert">部分项目暂时无法读取。<button type="button" @click="emit('refresh')">重试</button></p>
      <p v-if="!projects.length && !incomplete" class="empty">还没有项目。</p>
      <ul>
        <li v-for="project in projects" :key="project.projectId">
          <div class="row title"><strong>{{ project.name || '未命名项目' }}</strong>
            <span data-web-expiry>{{ expiryText(temporary.get(project.projectId), state, elapsed) }}</span></div>
          <p v-if="!project.attachments.length" class="quiet">暂无附件</p>
          <ul v-else class="files"><li v-for="file in project.attachments" :key="file.sha256">
            <a :href="webProjectFileUrl(project.projectId, file.sha256)" :download="file.name">{{ file.name }}</a></li></ul>
          <div class="row">
            <label v-if="project.source === 'H5'" class="attach" :aria-disabled="!!saving">{{ saving === project.projectId ? '正在保存…' : '添加附件' }}
              <input type="file" multiple :disabled="!!saving" @change="attach(project, $event)" /></label>
            <button type="button" @click="emit('guide', '项目测算和方案')">测算和出方案</button>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.web-projects { display: grid; gap: 1rem; max-width: 64rem; margin: 0 auto; padding: 1.5rem; color: var(--approved-ink, #14283d); }
header, .keep, .row { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; }
header, .keep, .title { justify-content: space-between; }
h1 { margin: 0; font-size: 1.4rem; } p { margin: .3rem 0 0; }
ul { display: grid; gap: .75rem; margin: 0; padding: 0; list-style: none; }
.web-projects > ul > li, .create { display: grid; gap: .75rem; padding: 1rem 1.25rem; border: 1px solid var(--approved-line, #dce6ee); border-radius: .9rem; background: #fff; }
.files { gap: .3rem; } .files a { overflow-wrap: anywhere; color: var(--yhc-blue-action, #155b93); }
.keep { padding: 1rem 1.25rem; border: 1px solid #bfd8f3; border-radius: .9rem; background: #f2f8ff; }
.soon { margin: 0; padding: .75rem 1.25rem; border: 1px solid #ecd1a0; border-radius: .9rem; background: #fff8ea; }
.quiet, [data-web-expiry], header p { color: #56697a; }
.empty { text-align: center; padding: 1.5rem 0; }
label { display: grid; gap: .35rem; }
input:not([type=file]) { min-height: 44px; padding: 0 .75rem; border: 1px solid #b4c7d7; border-radius: .6rem; font: inherit; }
button, .attach { display: inline-flex; align-items: center; min-height: 44px; padding: 0 1rem; border: 1px solid #b4c7d7; border-radius: .6rem; background: #fff; color: var(--yhc-blue-action, #155b93); font: inherit; cursor: pointer; }
.primary { border-color: var(--yhc-blue-action, #155b93); background: var(--yhc-blue-action, #155b93); color: #fff; }
button:disabled { opacity: .55; cursor: default; }
.attach { position: relative; } .attach input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
button:focus-visible, .attach:focus-within, input:focus-visible { outline: 3px solid #2581af; outline-offset: 2px; }
</style>
