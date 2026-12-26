<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { clientPrograms, reason, type ClientPrograms, type DesktopPackage } from '../api/clientPrograms';
import { size } from '../api/dataSupply';
import { beijing } from '../api/messages';
import DownloadPageSettings from './DownloadPageSettings.vue';

const saved = shallowRef<ClientPrograms | null>(null), busy = ref(false), error = ref(''), followed = ref(false);
const asking = ref<'publish' | 'withdraw' | null>(null), settings = ref(0), notice = ref('');
const desktop = computed(() => saved.value?.desktop), job = computed(() => desktop.value?.job ?? null);
const running = computed(() => job.value?.state === 'RUNNING');
const fresh = computed(() => !!desktop.value?.package && desktop.value.package.id !== desktop.value.published?.id);
const describe = (row: DesktopPackage) => `${row.version}，${size(row.sizeBytes)}，${beijing(row.createdAt)} 生成`;
const progress = computed(() => job.value?.step === 'PACK' ? '正在放入本站的网址、名称和 LOGO，大约一分钟'
  : `正在下载桌面程序${job.value?.percent == null ? '' : ` ${job.value.percent}%`}${job.value?.received ? `，已下载 ${job.value.received}` : ''}`);

let timer: ReturnType<typeof setTimeout> | undefined, open = true;
function take(value: ClientPrograms) {
  saved.value = value; clearTimeout(timer);
  if (running.value) followed.value = true;
  if (open && (running.value || value.checking)) timer = setTimeout(follow, 2000);
}
async function follow() {
  try { take(await clientPrograms.load()); }
  catch { if (open) timer = setTimeout(follow, 5000); }
}
async function run(work: () => Promise<ClientPrograms>, done = '') {
  if (busy.value) return;
  busy.value = true; error.value = notice.value = '';
  try { take(await work()); notice.value = done; if (done) settings.value++; }
  catch (failure) { error.value = failure instanceof Error ? failure.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; asking.value = null; }
}
const confirm = () => asking.value === 'publish' ? run(() => clientPrograms.publish(desktop.value!.package!.id), '已发布到下载页。')
  : run(clientPrograms.withdraw, '已退回，下载页恢复为原来的内容。');
async function download(row: DesktopPackage) {
  busy.value = true; error.value = '';
  try { location.assign(await clientPrograms.link(row.id)); }
  catch (failure) { error.value = failure instanceof Error ? failure.message : '没有下载成功，请稍后重试。'; }
  finally { busy.value = false; }
}
onMounted(() => run(clientPrograms.load));
onBeforeUnmount(() => { open = false; clearTimeout(timer); });
</script>

<template>
  <div class="rule-panel" data-multi-client>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved" type="button" class="quiet" @click="run(clientPrograms.load)">重新读取</button></p>
    <template v-if="saved && desktop">
      <section class="card" data-desktop>
        <h3>桌面端</h3>
        <p>安装包使用本站的名称“{{ saved.site.name }}”和 LOGO，装好后连接 {{ saved.site.origin }}。</p>
        <p v-if="saved.updater !== 'READY'" class="notice error" role="alert">{{ saved.updater === 'MISSING' ? '服务器还没有安装更新助手，不能下载新的桌面程序。' : reason('UPDATER_NOT_RUNNING') }}</p>
        <dl>
          <dt>最新版本</dt><dd>{{ desktop.available ? desktop.available.version : '还没有查到' }}</dd>
          <dt>已生成</dt><dd data-package>{{ desktop.package ? describe(desktop.package) : '还没有生成' }}</dd>
          <dt>下载页</dt><dd data-published>{{ desktop.published ? describe(desktop.published) : '没有使用本站生成的安装包' }}</dd>
        </dl>
        <p v-if="running" role="status" data-running>{{ progress }}。可以离开这个页面，不影响生成。</p>
        <progress v-if="running" :value="job!.percent ?? undefined" max="100" aria-label="生成进度"></progress>
        <p v-else-if="job && (followed || job.state === 'FAILED')" class="notice" :class="{ error: job.state === 'FAILED' }" role="status" data-result>
          {{ job.state === 'FAILED' ? reason(job.message ?? '') : '安装包已生成。请先下载，在电脑上装一次，没有问题再发布。' }}</p>
        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p v-if="desktop.outdated && !running">{{ desktop.outdated === 'VERSION' ? '桌面程序有新版本，可以重新生成。' : '本站的名称、LOGO 或网址已经改过，重新生成后才会用在安装包里。' }}</p>

        <div v-if="asking" class="confirm" role="group" :aria-label="asking === 'publish' ? '确认发布' : '确认退回'">
          <p v-if="asking === 'publish'">发布后，用户登录网站就能从本站服务器下载 {{ desktop.package!.version }}，已经装了旧版的用户启动软件时会收到更新公告。网盘里的安装包不会自动更换，需要您另外上传。</p>
          <p v-else>{{ desktop.previous ? `下载页换回 ${describe(desktop.previous)}。` : '下载页不再提供本站生成的安装包，版本号恢复为原来填写的。' }}已经装好的软件不受影响。</p>
          <div class="actions"><button type="button" :disabled="busy" data-confirm @click="confirm">{{ asking === 'publish' ? '发布' : '退回' }}</button>
            <button type="button" class="quiet" :disabled="busy" @click="asking = null">取消</button></div>
        </div>
        <div v-else class="actions">
          <button type="button" :class="{ quiet: desktop.package && !desktop.outdated }" :disabled="busy || running || !desktop.available" data-generate @click="run(clientPrograms.generate)">{{ desktop.package ? '重新生成安装包' : '生成安装包' }}</button>
          <button v-if="desktop.package" type="button" class="quiet" :disabled="busy || running" data-download @click="download(desktop.package)">下载试装</button>
          <button v-if="fresh" type="button" :class="{ quiet: desktop.outdated }" :disabled="busy || running" data-publish @click="asking = 'publish'">发布到下载页</button>
          <button v-if="desktop.published" type="button" class="quiet" :disabled="busy || running" data-withdraw @click="asking = 'withdraw'">{{ desktop.previous ? '退回上一版' : '不再提供' }}</button>
          <button type="button" class="quiet" :disabled="busy || running || saved.checking || saved.updater !== 'READY'" data-check @click="run(clientPrograms.check)">{{ saved.checking ? '正在检查…' : '检查新版本' }}</button>
        </div>
        <label class="automatic"><input type="checkbox" :checked="desktop.automatic !== 'OFF'" :disabled="busy" data-automatic @change="run(() => clientPrograms.automatic(($event.target as HTMLInputElement).checked))">有新版本时，自动生成安装包并更新下载页</label>
        <p v-if="desktop.automatic === 'WAITING'" class="muted" data-automatic-waiting>先由您试装并发布一次，之后的新版本才会自动更新。</p>
        <p v-if="desktop.published" class="muted">从本站下载会占用服务器带宽。下载的人多时，请把安装包传到网盘，在下面填写分享链接。</p>
      </section>
      <section class="catalog-view settings-view"><DownloadPageSettings :key="settings" /></section>

      <section class="card" data-web>
        <h3>网页端</h3>
        <dl><dt>网址</dt><dd><a :href="saved.site.origin" target="_blank" rel="noopener">{{ saved.site.origin }}</a></dd>
          <dt>当前版本</dt><dd>{{ saved.site.current?.version ?? '没有读取到' }}</dd></dl>
        <p>{{ saved.site.available ? `可以更新到 ${saved.site.available.version}。` : '' }}网页端随网站程序一起更新，不用单独生成。</p>
        <div class="actions"><a href="#/system-update">打开系统更新</a></div>
      </section>

      <section class="card" data-mini>
        <h3>小程序</h3>
        <p>在这里生成和上传小程序的功能还在制作，完成后随系统更新提供。小程序的 AppID 和密钥现在就可以在<a href="#/site-config">系统配置</a>里填写。</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.actions, .confirm, .automatic, .actions + .muted { margin-top: 1rem; }
.automatic { display: flex; align-items: center; gap: .5rem; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
progress { width: 100%; max-width: 34rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0 0 .75rem; }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
.settings-view :deep(.settings-panel) { margin: 0; }
</style>
