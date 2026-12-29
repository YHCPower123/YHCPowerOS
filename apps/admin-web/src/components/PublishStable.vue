<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { beijing } from '../api/messages';
import { stablePublish, type PublishBlock, type PublishRun, type StablePublish } from '../api/stablePublish';

const openPage = inject<(key: string, part?: string) => void>('openAdminPage', () => {});
const saved = shallowRef<StablePublish | null>(null), busy = ref(false), asking = ref(false), error = ref('');
const on = computed(() => saved.value?.state === 'ON' ? saved.value : null);
const reasons: Readonly<Record<PublishBlock, string>> = {
  UPDATER: '服务器上的更新助手没有运行，暂时不能发布。',
  BUSY: '测试服正在更新或生成安装包，完成后再发布。',
  RUNNING: '正在发布，请等它完成。',
  PUBLISHED: '测试服现在的版本已经发布，正式服可以更新。',
  OLDER: '正式服可以更新到的版本比测试服新。请先把测试服更新到新版本。',
  DESKTOP_UNTRIED: '这一版的桌面端还没有在测试服试过。请先到“多端生成管理”生成桌面端，装上看看。',
  DESKTOP_BUILDING: '这一版的桌面端正在制作和测试，一般在网站更新后半小时左右完成。',
  DESKTOP_FAILED: '这一版的桌面端没有通过制作或安装测试，不能发布。',
  DESKTOP_GONE: '发布记录里已经没有这一版的桌面端，不能再发布。请把测试服更新到最新版本，生成桌面端试过以后，发布最新的那一版。',
  DESKTOP_MISSING: '还没有找到这一版的桌面端。请到“多端生成管理”看看，稍后再试。',
};
const stages = { START: '正在准备', SIGN: '正在签名并发布', MIRROR: 'GitHub 已发布，正在同步到 Gitee' } as const;
const result = (run: PublishRun) => run.state === 'RUNNING' ? stages[run.step ?? 'START'] : run.state === 'DONE' ? '发布成功'
  : run.state === 'GITHUB_ONLY' ? 'GitHub 已发布，Gitee 没有同步成功。正式服可以从 GitHub 更新，也可以在 Gitee 仓库页面点同步按钮' : '没有发布成功，正式服不受影响，可以再发布一次';
const name = (row: { version: string; release: string }) => `${row.version}（${row.release}）`;

let timer: ReturnType<typeof setTimeout> | undefined, open = true;
function next() {
  clearTimeout(timer);
  const wait = on.value?.run?.state === 'RUNNING' ? 5000 : on.value || error.value ? 60_000 : 0;
  if (open && wait) timer = setTimeout(load, wait);
}
async function load() {
  try { saved.value = await stablePublish.load(); error.value = ''; } catch (reason) { error.value = (reason as Error).message; }
  next();
}
async function publish() {
  busy.value = true; error.value = '';
  try { saved.value = await stablePublish.start(on.value!.current!.release); } catch (reason) { error.value = (reason as Error).message; }
  finally { busy.value = asking.value = false; }
  next();
}
onMounted(load);
onBeforeUnmount(() => { open = false; clearTimeout(timer); });
</script>

<template>
  <section v-if="saved ? saved.state !== 'OFF' : error" class="card" data-publish>
    <h3>发布到正式服</h3>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <template v-if="saved?.state === 'NO_TOKEN'">
      <p>在测试服试好以后，可以从这里把同一版发布给正式服。第一次使用前，要填写一次 GitHub 的发布令牌。</p>
      <div class="actions"><button type="button" class="quiet" data-settings @click="openPage('site-config', 'publish')">去系统配置填写</button></div>
    </template>
    <template v-else-if="on">
      <p>正式服可以更新到：<b>{{ on.stable ? name(on.stable) : '还没有发布过' }}</b><span v-if="on.stable?.publishedAt" class="muted"> {{ beijing(on.stable.publishedAt) }} 发布</span></p>
      <p v-if="on.run" :class="{ 'notice error': on.run.state === 'FAILED' }" role="status" data-run>{{ beijing(on.run.startedAt) }} 发布 {{ on.run.version }}：{{ result(on.run) }}。
        <a :href="on.run.address" target="_blank" rel="noopener noreferrer">在 GitHub 查看</a></p>
      <p v-if="on.blocked && on.blocked !== 'RUNNING'" class="muted" data-blocked>{{ reasons[on.blocked] }}</p>
      <div v-if="asking && !on.blocked" class="confirm" role="group" aria-label="确认发布">
        <p>把测试服正在运行的 {{ name(on.current!) }} 发布给正式服，网站和桌面端一起。发布后，正式服和其他使用这个系统的网站都能看到这个版本，各自点“更新”才会换上。发布以后不能撤回。</p>
        <div class="actions"><button type="button" :disabled="busy" data-publish-confirm @click="publish">{{ busy ? '正在提交…' : '确认发布' }}</button>
          <button type="button" class="quiet" :disabled="busy" @click="asking = false">取消</button></div>
      </div>
      <div v-else class="actions"><button type="button" :disabled="busy || !!on.blocked || !on.current" data-publish-start @click="asking = true">
        {{ on.blocked === 'RUNNING' ? '正在发布…' : on.current && on.blocked !== 'PUBLISHED' ? `把 ${on.current.version} 发布到正式服` : '发布到正式服' }}</button></div>
    </template>
  </section>
</template>

<style scoped>
.actions, .confirm { margin-top: 1rem; }
</style>
