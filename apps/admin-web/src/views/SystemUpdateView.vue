<script setup lang="ts">
import { shownVersion } from '@yhcpower/domain/version';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { beijing } from '../api/messages';
import UpdateFileList from '../components/UpdateFileList.vue';
import { SiteAway, systemUpdate, type LineKey, type SystemUpdate, type UpdateJob, type UpdateLine, type UpdateStep } from '../api/systemUpdate';

const steps: readonly { key: UpdateStep; title: string }[] = [
  { key: 'DOWNLOAD', title: '下载' }, { key: 'VERIFY', title: '比对文件' }, { key: 'BACKUP', title: '备份数据' }, { key: 'SWITCH', title: '更换版本' }, { key: 'CHECK', title: '检查新版本' },
];
const saved = shallowRef<SystemUpdate | null>(null), busy = ref(false), away = ref(false), error = ref('');
const asking = ref<'update' | 'rollback' | null>(null), followed = ref(false);
const job = computed(() => saved.value?.job ?? null);
const working = computed(() => !!saved.value?.waiting || !!saved.value?.checking || job.value?.state === 'RUNNING');
const at = computed(() => steps.findIndex(row => row.key === job.value?.step));
const routes: readonly { key: 'auto' | LineKey; title: string }[] = [{ key: 'auto', title: '自动选快的' }, { key: 'gitee', title: 'Gitee' }, { key: 'github', title: 'GitHub' }];
const speed = (row: UpdateLine) => row.state === 'DOWN' ? '连不上' : row.speed === null ? (row.state === 'READY' ? '能连上，还没有测速' : '还没有检查')
  : row.speed === 0 ? '能连上，但是很慢' : row.speed >= 1048576 ? `每秒 ${(row.speed / 1048576).toFixed(1)} MB` : `每秒 ${Math.max(1, Math.round(row.speed / 1024))} KB`;
const lineName = (key: LineKey | null | undefined) => saved.value?.lines?.find(row => row.key === key)?.name;
const name = (row: { version: string | null; release: string }) => `${shownVersion(row.version)}（${row.release.slice(0, 7)}）`;
const compared = computed(() => followed.value && !saved.value?.waiting && job.value && job.value.state !== 'RUNNING' ? job.value.files ?? null : null);
const result = (row: UpdateJob) => row.state === 'DONE' ? row.files?.checked ? `已完成，${row.files.checked} 个文件比对一致` : '已完成' : row.state === 'FAILED' ? row.message ?? '没有完成' : '进行中';

let timer: ReturnType<typeof setTimeout> | undefined, open = true;
async function follow() {
  clearTimeout(timer);
  try {
    saved.value = await systemUpdate.load();
    away.value = false;
    if (job.value?.state === 'RUNNING') followed.value = true;
  } catch (reason) {
    // The site itself is exchanged during an update, so not answering for a while is expected then.
    if (reason instanceof SiteAway && working.value) away.value = true;
    else { error.value = reason instanceof Error ? reason.message : '没有读取到更新情况。'; return; }
  }
  if (open) timer = setTimeout(follow, working.value ? 2000 : 15000);
}
async function ask(work: () => Promise<SystemUpdate>) {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try { saved.value = await work(); followed.value = !!asking.value; } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; asking.value = null; }
  clearTimeout(timer);
  if (open) timer = setTimeout(follow, 2000);
}
const confirm = () => ask(() => asking.value === 'update' ? systemUpdate.update(saved.value!.available!.release) : systemUpdate.rollback(saved.value!.previous!.release));
const reload = () => location.reload();
onMounted(follow);
onBeforeUnmount(() => { open = false; clearTimeout(timer); });
</script>

<template>
  <div class="rule-panel" data-system-update>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <section v-if="saved?.state === 'MISSING'" class="card">
      <h3>还不能在线更新</h3>
      <p>这台服务器还没有安装更新助手。安装一次以后，就可以在这里更新。</p>
    </section>
    <template v-else-if="saved">
      <p v-if="saved.state === 'SILENT' && !away" class="notice error" role="alert">服务器上的更新助手没有运行，请联系维护人员。网站不受影响。</p>

      <section v-if="job?.state === 'RUNNING'" class="card" data-running>
        <h3>{{ job.action === 'update' ? '正在更新到' : '正在退回到' }} {{ name(job) }}</h3>
        <ol v-if="job.action === 'update'" class="steps"><li v-for="(row, index) in steps" :key="row.key" :class="{ done: index < at, now: index === at }" :aria-current="index === at ? 'step' : undefined">
          {{ row.title }}<template v-if="row.key === 'DOWNLOAD' && lineName(saved.using)">（{{ lineName(saved.using) }}）</template><template v-if="index === at && job.percent !== null"> {{ job.percent }}%</template></li></ol>
        <p v-if="job.received" class="muted">已下载 {{ job.received }}</p>
        <UpdateFileList v-if="job.files" :files="job.files" />
        <p role="status">{{ job.step === 'RESTORE' ? '新版本检查没有通过，正在换回原来的版本。' : away ? '网站正在更换版本，会自动恢复，请不要关闭服务器。' : '更换版本时网站会停几分钟，可以关闭这个页面，不影响更新。' }}</p>
      </section>
      <p v-else-if="job && followed && !saved.waiting" class="notice" :class="{ error: job.state === 'FAILED' }" role="status" data-result>
        <template v-if="job.state === 'DONE'">{{ job.action === 'update' ? '已更新到' : '已退回到' }} {{ name(job) }}。<button type="button" class="quiet" @click="reload">刷新页面</button></template>
        <template v-else>{{ job.message }}</template>
      </p>
      <section v-if="compared" class="card" data-compared><h3>文件比对结果</h3><UpdateFileList :files="compared" /></section>

      <section class="card">
        <h3>当前版本</h3>
        <p v-if="saved.current"><b>{{ name(saved.current) }}</b><span v-if="saved.current.builtAt" class="muted"> {{ beijing(saved.current.builtAt) }} 制作</span></p>
        <template v-if="saved.available">
          <h3>可以更新到 {{ name(saved.available) }}</h3>
          <ul v-if="saved.available.notes.length"><li v-for="line in saved.available.notes" :key="line">{{ line }}</li></ul>
          <p class="muted">{{ beijing(saved.available.publishedAt) }} 发布，只下载有变化的文件</p>
          <UpdateFileList v-if="saved.available.files && !compared && job?.state !== 'RUNNING'" :files="saved.available.files" />
        </template>
        <p v-else-if="saved.checkedAt && !saved.checkError">已经是最新版本。</p>
        <p v-if="saved.checkError" class="muted">{{ saved.checkError }}</p>
        <p v-if="saved.checkedAt" class="muted">上次检查：{{ beijing(saved.checkedAt) }}</p>
        <div v-if="asking" class="confirm" role="group" :aria-label="asking === 'update' ? '确认更新' : '确认退回'">
          <p v-if="asking === 'update'">先下载全部文件并逐个比对，有一个没下载完或对不上，就不更新，网站不受影响。比对通过后自动备份数据。更换版本时网站会停几分钟，如果新版本检查不通过，会自动换回现在的版本。</p>
          <p v-else>网站会停一两分钟，换回 {{ name(saved.previous!) }}。只换程序，这段时间录入的数据都保留。</p>
          <div class="actions"><button :disabled="busy" data-confirm @click="confirm">{{ asking === 'update' ? '开始更新' : '开始退回' }}</button>
            <button type="button" class="quiet" :disabled="busy" @click="asking = null">取消</button></div>
        </div>
        <div v-else class="actions">
          <button v-if="saved.available" :disabled="busy || working || saved.state !== 'READY'" data-update @click="asking = 'update'">更新</button>
          <button type="button" class="quiet" :disabled="busy || working || saved.state !== 'READY'" data-check @click="ask(systemUpdate.check)">检查新版本</button>
          <button v-if="saved.previous" type="button" class="quiet" :disabled="busy || working || saved.state !== 'READY'" data-rollback @click="asking = 'rollback'">退回上一个版本</button>
        </div>
      </section>

      <section v-if="saved.lines?.length" class="card" data-lines>
        <h3>下载线路</h3>
        <ul class="lines"><li v-for="row in saved.lines" :key="row.key"><b>{{ row.name }}</b> <span :class="{ muted: row.state !== 'DOWN' }">{{ speed(row) }}</span></li></ul>
        <div class="actions" role="group" aria-label="选择线路">
          <button v-for="row in routes" :key="row.key" type="button" class="quiet" :aria-pressed="saved.route === row.key" :disabled="busy || working || saved.state !== 'READY'"
            :data-route="row.key" @click="saved.route === row.key || ask(() => systemUpdate.route(row.key))">{{ row.title }}</button>
          <button type="button" class="quiet" :disabled="busy || working || saved.state !== 'READY'" data-measure @click="ask(systemUpdate.check)">{{ saved.checking ? '正在检测…' : '检测线路' }}</button>
        </div>
        <p class="muted">选中的线路连不上时，会自动换另一条。</p>
      </section>

      <section class="card">
        <h3>更新记录</h3>
        <div v-if="saved.history?.length" class="table-scroll" tabindex="0"><table>
          <thead><tr><th>时间</th><th>操作</th><th>操作人</th><th>结果</th></tr></thead>
          <tbody><tr v-for="row in saved.history" :key="row.id"><td class="when">{{ beijing(row.startedAt) }}</td>
            <td>{{ row.action === 'update' ? '更新到' : '退回到' }} {{ name(row) }}</td><td>{{ row.by }}</td><td class="result">{{ result(row) }}</td></tr></tbody>
        </table></div>
        <p v-else class="muted">还没有在这里更新过。</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.steps { display: flex; flex-wrap: wrap; gap: .5rem; margin: 0 0 1rem; padding: 0; list-style: none; }
.steps li { padding: .4rem .8rem; color: var(--yhc-text-muted); background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.steps .done { color: var(--yhc-text); }
.steps .now { color: var(--yhc-text); font-weight: 600; outline: 1px solid var(--yhc-control-line); }
.lines { margin: 0; padding: 0; list-style: none; }
.lines li { padding: .3rem 0; }
[aria-pressed='true'] { font-weight: 600; outline: 2px solid var(--yhc-control-line); }
.actions, .confirm { margin-top: 1rem; }
.when { white-space: nowrap; }
.result { min-width: 16rem; white-space: normal; }
</style>
