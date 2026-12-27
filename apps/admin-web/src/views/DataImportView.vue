<script setup lang="ts">
import { computed, inject, onMounted, reactive, ref, shallowRef } from 'vue';
import { fetchAdminProfile } from '../api/adminStaff';
import { downloadImportWorkbook, fetchImportBatch, fetchImportBatches, fetchImportKinds, prepareImportRevert, previewImport,
  publishImport, submitImport, withdrawImport, type ImportBatch, type ImportKind, type ImportRow } from '../api/dataImports';

const from = inject('importForPage', ref(''));
const kinds = shallowRef<readonly ImportKind[]>([]), records = shallowRef<readonly ImportBatch[]>([]);
const chosen = ref(''), values = reactive<Record<string, string>>({}), owner = ref(false);
const batch = shallowRef<ImportBatch | null>(null), busy = ref(''), error = ref(''), done = ref(''), showSame = ref(false);
const kind = computed(() => kinds.value.find(item => item.key === chosen.value));
const ready = computed(() => Boolean(kind.value?.parameters.every(parameter => values[parameter.name]?.trim())));
const parameters = computed(() => Object.fromEntries((kind.value?.parameters ?? []).map(p => [p.name, values[p.name]!.trim()])));
const waiting = computed(() => records.value.filter(item => item.status === 'WAITING'));
const shown = computed(() => (batch.value?.rows ?? []).filter(row => showSame.value || row.status !== 'SAME'));
const canSend = computed(() => batch.value !== null && ['PREVIEW', 'WAITING'].includes(batch.value.status)
  && batch.value.counts.errors === 0 && batch.value.counts.added + batch.value.counts.changed > 0);
const statusText = { NEW: '新增', CHANGED: '修改', SAME: '不变', ERROR: '需要修改' } as const;
const batchText = { PREVIEW: '未提交', WAITING: '等待负责人发布', PUBLISHED: '已发布', WITHDRAWN: '已撤回' } as const;
const time = (value: string | null) => value
  ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }) : '';
const scope = (item: ImportBatch) => Object.values(item.parameters).join(' ');
const summary = (item: ImportBatch) => [item.counts.added && `新增 ${item.counts.added} 行`, item.counts.changed && `修改 ${item.counts.changed} 行`]
  .filter(Boolean).join('，') || '没有变化';
const detail = (row: ImportRow) => row.status === 'ERROR' ? row.message
  : row.changes.map(change => `${change.label}：${change.before || '空'} → ${change.after || '空'}`).join('；');

async function run(name: string, action: () => Promise<void>) {
  busy.value = name; error.value = ''; done.value = '';
  try { await action(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '暂时无法完成，请稍后重试。'; }
  finally { busy.value = ''; }
}
const reload = async () => { records.value = await fetchImportBatches(); };
function choose() {
  batch.value = null;
  for (const parameter of kind.value?.parameters ?? []) if (!values[parameter.name]) values[parameter.name] = parameter.value ?? '';
}
const download = (filled: boolean) => run('download', () => downloadImportWorkbook(chosen.value, parameters.value, filled));
function upload(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (file) void run('upload', async () => { batch.value = null; showSame.value = false; batch.value = await previewImport(chosen.value, parameters.value, file); });
}
const open = (id: string) => run('open', async () => { batch.value = await fetchImportBatch(id); });
const submit = () => run('send', async () => {
  batch.value = await submitImport(batch.value!.batchId); done.value = '已提交。负责人发布后才会生效。'; await reload(); });
const publish = () => run('send', async () => {
  batch.value = await publishImport(batch.value!.batchId); done.value = '已发布。桌面端会在几分钟内自动更新。'; await reload(); });
const withdraw = () => run('send', async () => {
  await withdrawImport(batch.value!.batchId); batch.value = null; done.value = '已撤回，数据没有变化。'; await reload(); });
const revert = (id: string) => run('open', async () => { batch.value = await prepareImportRevert(id); });

onMounted(() => void run('load', async () => {
  const [list, profile] = await Promise.all([fetchImportKinds(), fetchAdminProfile().catch(() => null), reload()]);
  kinds.value = list; chosen.value = (list.find(item => item.page === from.value) ?? list[0])?.key ?? ''; owner.value = profile?.owner ?? false; choose();
}));
</script>

<template>
  <div class="rule-panel" data-imports>
    <section class="card">
      <h3>第一步：下载表格</h3>
      <div class="actions">
        <label>数据类型 <select v-model="chosen" data-kind @change="choose()"><option v-for="item in kinds" :key="item.key" :value="item.key">{{ item.title }}</option></select></label>
        <label v-for="parameter in kind?.parameters ?? []" :key="parameter.name">{{ parameter.label }}
          <input v-model="values[parameter.name]" :type="parameter.name === 'month' ? 'month' : 'text'" :placeholder="parameter.example" :data-parameter="parameter.name">
        </label>
        <button type="button" :disabled="!ready || busy !== ''" data-download-filled @click="download(true)">下载当前数据</button>
        <button type="button" class="quiet" :disabled="!ready || busy !== ''" @click="download(false)">下载空白表格</button>
      </div>
      <p>在下载的表格里直接修改或添加行。表里没有的数据保持原样，不会被删除。</p>
    </section>
    <section class="card">
      <h3>第二步：上传并核对</h3>
      <label class="actions">选择填好的表格 <input type="file" accept=".xlsx" :disabled="!ready || busy !== ''" data-upload @change="upload"></label>
      <p v-if="kind && !ready" class="muted" data-upload-hint>先在第一步填好{{ kind.parameters.map(p => p.label).join('、') }}，再选择表格。已经有填好的表格时，不用先下载。</p>
      <p v-if="busy === 'upload'">正在核对，请稍候。</p>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <p v-if="done" class="notice" role="status">{{ done }}</p>
      <template v-if="batch">
        <p data-summary><strong>{{ batch.kindTitle }} {{ scope(batch) }}</strong>（{{ batch.fileName }}，{{ batchText[batch.status] }}）：
          新增 {{ batch.counts.added }} 行，修改 {{ batch.counts.changed }} 行，不变 {{ batch.counts.same }} 行<template v-if="batch.counts.errors">，
          <strong class="error">{{ batch.counts.errors }} 行需要修改</strong></template>。</p>
        <p v-if="batch.counts.errors" class="notice error">请按下面的提示改好表格，再重新上传。有问题的行改好之前不能提交。</p>
        <div v-if="shown.length" class="table-scroll" tabindex="0"><table>
          <thead><tr><th>表格行号</th><th>数据</th><th>结果</th><th>说明</th></tr></thead>
          <tbody><tr v-for="row in shown" :key="row.line" :data-status="row.status">
            <td>{{ row.line }}</td><td>{{ row.label }}</td><td>{{ statusText[row.status] }}</td><td>{{ detail(row) }}</td>
          </tr></tbody>
        </table></div>
        <p v-if="batch.moreRows">还有 {{ batch.moreRows }} 行没有列出。</p>
        <div class="actions">
          <button v-if="batch.counts.same" type="button" class="quiet" @click="showSame = !showSame">{{ showSame ? '隐藏不变的行' : '显示不变的行' }}</button>
          <button v-if="canSend && owner" type="button" :disabled="busy !== ''" data-publish @click="publish()">发布</button>
          <button v-if="canSend && !owner && batch.status === 'PREVIEW'" type="button" :disabled="busy !== ''" data-submit @click="submit()">提交给负责人</button>
          <button v-if="batch.status === 'WAITING'" type="button" class="quiet" :disabled="busy !== ''" @click="withdraw()">撤回这次导入</button>
        </div>
      </template>
    </section>
    <section v-if="waiting.length" class="card">
      <h3>等待负责人发布</h3>
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>数据</th><th>文件</th><th>变化</th><th>提交人</th><th>上传时间</th><th></th></tr></thead>
        <tbody><tr v-for="item in waiting" :key="item.batchId">
          <td>{{ item.kindTitle }} {{ scope(item) }}</td><td>{{ item.fileName }}</td><td>{{ summary(item) }}</td>
          <td>{{ item.uploadedByName }}</td><td>{{ time(item.uploadedAt) }}</td>
          <td><button type="button" class="quiet" :disabled="busy !== ''" @click="open(item.batchId)">查看</button></td>
        </tr></tbody>
      </table></div>
    </section>
    <section class="card">
      <h3>导入记录</h3>
      <p v-if="!records.length">还没有导入记录。</p>
      <div v-else class="table-scroll" tabindex="0"><table>
        <thead><tr><th>数据</th><th>文件</th><th>变化</th><th>状态</th><th>上传</th><th>发布</th><th></th></tr></thead>
        <tbody><tr v-for="item in records" :key="item.batchId">
          <td>{{ item.kindTitle }} {{ scope(item) }}</td><td>{{ item.fileName }}</td><td>{{ summary(item) }}</td><td>{{ batchText[item.status] }}</td>
          <td>{{ item.uploadedByName }} {{ time(item.uploadedAt) }}</td><td>{{ item.publishedByName }} {{ time(item.publishedAt) }}</td>
          <td><button type="button" class="quiet" :disabled="busy !== ''" @click="open(item.batchId)">查看</button>
            <button v-if="owner && item.status === 'PUBLISHED' && item.counts.changed && !item.revertOf" type="button" class="quiet" :disabled="busy !== ''" data-revert @click="revert(item.batchId)">恢复修改前的数值</button></td>
        </tr></tbody>
      </table></div>
    </section>
  </div>
</template>

<style scoped>
td:nth-child(2) { min-width: 11rem; }
</style>
