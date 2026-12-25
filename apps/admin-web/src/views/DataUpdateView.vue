<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { dataUpdates, placeNames, size, type DataJob, type DataUpdate } from '../api/dataSupply';
import { beijing } from '../api/messages';

type Receiving = Extract<DataUpdate, { issuing: false }>;
const saved = shallowRef<DataUpdate | null>(null), error = ref(''), busy = ref(false), followed = ref(false);
const changing = ref(false), address = ref(''), code = ref(''), restoring = ref<string | null>(null);
const own = computed(() => saved.value && !saved.value.issuing ? saved.value as Receiving : null);
const job = computed(() => own.value?.job ?? null), running = computed(() => job.value?.state === 'RUNNING');
const kinds = computed(() => own.value?.grant ? own.value.kinds.filter(kind => own.value!.grant!.kinds.includes(kind.key)).map(kind => kind.title).join('、') : '');
const places = computed(() => {
  const grant = own.value?.grant, found = new Map<string, string[]>();
  for (const item of grant?.provinces ?? []) {
    const country = grant!.country?.[item], name = grant!.names[country ?? item] ?? item;
    if (country) found.set(name, [...found.get(name) ?? [], grant!.names[item] ?? item]); else found.set(`${name}（全国）`, []);
  }
  return placeNames([...found].map(([name, provinces]) => ({ name, provinces })));
});
const step = (row: DataJob) => row.step === 'CHECK' ? '正在查看有哪些新数据' : row.step === 'DOWNLOAD' ? `正在下载并比对，已完成 ${size(Math.max(0, row.received))}，共 ${size(row.total)}` : `正在装入，第 ${Math.min(row.put + 1, row.parts)} 份，共 ${row.parts} 份`;
function result(row: DataJob) {
  const c = row.counts;
  if (!c || !(c.added + c.changed + c.removed + c.kept)) return '数据已经是最新的，没有需要更新的内容。';
  return '数据已更新：' + [c.added && `新增 ${c.added} 条`, c.changed && `更新 ${c.changed} 条`, c.removed && `停用 ${c.removed} 条`, c.kept && `您改过的 ${c.kept} 条没有动`].filter(Boolean).join('，') + '。';
}

let timer: ReturnType<typeof setTimeout> | undefined, open = true;
function take(value: DataUpdate) {
  saved.value = value; clearTimeout(timer);
  if (running.value) followed.value = true;
  if (open && running.value) timer = setTimeout(follow, 1500);
}
async function follow() {
  try { take(await dataUpdates.load()); }
  catch { if (open) timer = setTimeout(follow, 5000); }
}
async function run(work: () => Promise<DataUpdate>) {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try { take(await work()); changing.value = false; restoring.value = null; } catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = false; }
}
function change() { address.value = own.value!.address; code.value = ''; changing.value = true; error.value = ''; }
const start = (overwrite: string[] = []) => run(async () => { followed.value = true; return dataUpdates.run(overwrite); });
const save = () => run(() => dataUpdates.source(address.value.trim(), code.value.trim() || undefined));
onMounted(() => run(dataUpdates.load));
onBeforeUnmount(() => { open = false; clearTimeout(timer); });
</script>

<template>
  <div class="rule-panel" data-data-update>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!saved" type="button" class="quiet" @click="run(dataUpdates.load)">重新读取</button></p>
    <section v-if="saved?.issuing" class="card"><h3>这个网站的数据由您自己维护</h3><p>给其他网站开通数据，请到“数据授权”。</p></section>
    <template v-else-if="own">
      <section class="card">
        <h3>更新数据</h3>
        <p v-if="running" role="status" data-running>{{ step(job!) }}。可以离开这个页面，不影响更新。</p>
        <p v-else-if="job && (followed || job.state === 'FAILED')" class="notice" :class="{ error: job.state === 'FAILED' }" role="status" data-result>{{ job.state === 'FAILED' ? job.message : result(job) }}</p>
        <progress v-if="running && job!.step !== 'CHECK'" :value="job!.step === 'PUT' ? job!.put : job!.received" :max="(job!.step === 'PUT' ? job!.parts : job!.total) || 1" aria-label="更新进度"></progress>
        <p v-if="!own.succeededAt && !running">第一次更新后，网站才有电价、气候和产品。没有授权码也可以更新，会装入一个省的示例数据，先试用全部功能。</p>
        <p v-else-if="own.succeededAt" class="muted">上次更新成功：{{ beijing(own.succeededAt) }}</p>
        <div class="actions"><button type="button" :disabled="busy || running" data-run @click="start()">{{ own.succeededAt ? '检查并更新' : '开始更新' }}</button>
          <label v-if="own.succeededAt" class="choice"><input type="checkbox" :checked="own.auto" :disabled="busy" data-auto @change="run(() => dataUpdates.auto(!own!.auto))">每天自动更新</label></div>
      </section>

      <section class="card">
        <h3>数据授权</h3>
        <dl v-if="!changing">
          <dt>授权码</dt><dd>{{ own.hint ? `末四位 ${own.hint}` : '没有填写，使用示例数据' }}</dd>
          <template v-if="own.grant"><dt>可以下载</dt><dd>{{ kinds }}</dd><dt>国家和地区</dt><dd>{{ places }}</dd>
            <template v-if="!own.grant.sample"><dt>更新服务到期日</dt><dd>{{ own.grant.expiresOn ? `${own.grant.expiresOn}，到期后已有数据照常使用` : '长期有效' }}</dd></template></template>
          <dt>数据来源</dt><dd>{{ own.address }}</dd>
        </dl>
        <p v-if="!changing && !own.hint">需要其他国家、省份和每月的新电价时，请联系数据提供方开通，再填写对方给的授权码。</p>
        <form v-if="changing" data-source @submit.prevent="save">
          <label class="field">授权码<input v-model="code" autocomplete="off" spellcheck="false" :placeholder="own.hint ? '不填就保留原来的' : 'YHC-'"></label>
          <label class="field">数据来源<input v-model="address" type="url" required pattern="https://.+"><small>一般不用改</small></label>
          <div class="actions"><button :disabled="busy">保存</button><button type="button" class="quiet" @click="changing = false">取消</button>
            <button v-if="own.hint" type="button" class="quiet" :disabled="busy" @click="run(() => dataUpdates.source(address.trim(), ''))">删除授权码</button></div>
        </form>
        <div v-else class="actions"><button type="button" class="quiet" :disabled="busy || running" data-change @click="change">{{ own.hint ? '修改' : '填写授权码' }}</button></div>
      </section>

      <section v-if="own.received.length" class="card">
        <h3>已经装入的数据</h3>
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>数据</th><th>国家和地区</th><th>更新时间</th><th>您改过的</th></tr></thead>
          <tbody><tr v-for="row in own.received" :key="row.key"><td>{{ row.title }}</td><td class="places">{{ placeNames(row.places, 5) || '各国通用' }}</td><td class="when">{{ beijing(row.receivedAt) }}</td>
            <td>{{ row.kept ? `${row.kept} 条` : '没有' }} <button v-if="row.kept" type="button" class="quiet" :disabled="busy || running" :data-restore="row.key" @click="restoring = row.key">恢复</button></td></tr></tbody>
        </table></div>
        <div v-if="restoring" role="group" aria-label="确认恢复"><p>“{{ own.received.find(row => row.key === restoring)?.title }}”里您改过的内容会换成发放的数据，不能撤回。您自己新增的内容保留。</p>
          <div class="actions"><button type="button" :disabled="busy" data-restore-confirm @click="start([restoring!])">换成发放的数据</button><button type="button" class="quiet" @click="restoring = null">取消</button></div></div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-top: 1rem; }
.field { display: grid; gap: .3rem; max-width: 34rem; margin-bottom: 1rem; }
small { color: var(--yhc-text-muted); }
.choice { display: flex; align-items: center; gap: .4rem; }
.choice input { width: auto; min-height: 0; }
progress { width: 100%; max-width: 34rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0 0 .5rem; }
dt { color: var(--yhc-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
.when { white-space: nowrap; }
.places { white-space: normal; }
</style>
