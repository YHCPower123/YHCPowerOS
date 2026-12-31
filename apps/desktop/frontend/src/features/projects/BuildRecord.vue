<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef } from 'vue';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import { buildFault, bytesText, orderKinds, daysLeft, endingSoon, fieldsFrom, fileKinds, photoKinds, prepare, remindDays, stateText, whereText, type BuildFile, type BuildPort, type BuildRecord, type BuildStep, type BuildTemplate, type StepState, type WaitingFile } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';
import { desktopDownloadUrl } from '../../application/webEdition';
import BuildSpaceCard from '../account/BuildSpaceCard.vue';
import ProductPayment, { type Offer, type PaymentView } from '../account/ProductPayment.vue';

/** 工程记录 of one project, or one work order of it. Mounted anew for every project, order and account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort; /** The id of a work order. */ order?: string | undefined }>();
const emit = defineEmits<{ back: []; templates: [] }>();
const id = props.project.id, local = props.port.local;
const record = shallowRef<BuildRecord | null>(null), templates = shallowRef<readonly BuildTemplate[]>([]), chosen = ref('');
const busy = ref(''), fault = ref(''), done = ref('');
const here = shallowRef<ReadonlySet<string>>(new Set()), waiting = shallowRef<readonly WaitingFile[]>([]), saving = ref(''), unsaved = ref(0);
const openId = ref(''), draft = reactive<{ answers: Record<string, string>; note: string }>({ answers: {}, note: '' }), asking = ref(''), showVoid = ref(true);
let gone = false;

const step = computed(() => record.value?.steps.find(row => row.id === openId.value));
const finished = computed(() => record.value?.steps.filter(row => row.state === 'DONE').length ?? 0);
const every = computed(() => record.value?.steps.flatMap(row => row.files) ?? []);
const ending = computed(() => record.value ? endingSoon(record.value, local ? here.value : null) : []);
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });

async function run(what: string, work: () => Promise<BuildRecord>, said = ''): Promise<boolean> {
  if (busy.value) return false;
  busy.value = what; fault.value = done.value = '';
  try {
    const next = await work();
    if (gone) return false;
    record.value = next; done.value = said; asking.value = '';
    return true;
  } catch (reason) { if (!gone) fault.value = buildFault(reason); return false; }
  finally { busy.value = ''; }
}
async function load() {
  if (!await run('正在读取…', () => props.port.record(id, props.order))) return;
  if (props.order) { const next = record.value!.steps.find(row => row.state !== 'DONE'); if (next && !openId.value) show(next); }
  if (!record.value!.started && props.project.canChange) {
    try {
      const { templates: rows } = await props.port.templates();
      templates.value = rows.filter(row => row.use === 'BUILD').sort((a, b) => Number(b.kind === props.project.kind) - Number(a.kind === props.project.kind));
      chosen.value = templates.value[0]?.id ?? '';
    } catch (reason) { fault.value = buildFault(reason); }
  }
  void saveAll();
}
const start = async () => { if (await run('正在开工…', () => props.port.change(id, 'POST', '', { templateId: chosen.value }), '已开工，环节都在下面。')) show(record.value!.steps[0]!); };

// This computer is the final place: whatever is on the server and not here is fetched, one after another.
async function look() {
  if (!local) return;
  const list = await local.list(id, [...new Set(every.value.map(file => file.sha256))]);
  if (!gone) { here.value = new Set(list.here); waiting.value = list.waiting; }
}
let round: Promise<void> | null = null;
const saveAll = () => round ??= saveMissing().finally(() => { round = null; });
async function saveMissing() {
  if (!local) return;
  try {
    await look();
    const missing = [...new Map(every.value.filter(file => file.onServer && !here.value.has(file.sha256)).map(file => [file.sha256, file])).values()];
    let failed = 0;
    for (const [index, file] of missing.entries()) {
      if (gone) return;
      saving.value = `正在把文件保存到本机（${index + 1}／${missing.length}）…`;
      try { await local.keep(id, file); here.value = new Set([...here.value, file.sha256]); } catch { failed++; }
    }
    unsaved.value = failed;
  } catch (reason) { if (!gone) fault.value = buildFault(reason); }
  finally { saving.value = ''; }
}

// One step is open at a time.
function show(row: BuildStep) {
  forget(); asking.value = ''; openId.value = row.id;
  Object.assign(draft, { answers: Object.fromEntries(row.fields.map(field => [field.label, row.answers[field.label] ?? ''])), note: row.note });
  void pictures();
}
const locked = computed(() => !!step.value?.confirmedAt || !!record.value?.retired);
const written = () => ({ answers: Object.fromEntries(Object.entries(draft.answers).map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value)), note: draft.note.trim() });
function save(state: StepState, said: string, confirmed?: boolean) {
  const row = step.value!;
  return run('正在保存…', () => props.port.change(id, 'PUT', `/steps/${row.id}`, { ...written(), state, ...(confirmed === undefined ? {} : { confirmed }) }), said);
}

// What was typed is kept when the user goes on to something else.
const typed = () => {
  const row = step.value, now = written();
  return !!row && !row.confirmedAt && (now.note !== row.note || row.fields.some(({ label }) => (now.answers[label] ?? '') !== (row.answers[label] ?? '')));
};
const leave = async () => !typed() || await save(step.value!.state === 'TODO' ? 'DOING' : step.value!.state, '填写的内容已保存。');
async function toggle(row: BuildStep) {
  if (!await leave()) return;
  if (openId.value === row.id) { openId.value = ''; forget(); } else show(record.value!.steps.find(item => item.id === row.id)!);
}
const back = async () => { if (await leave()) emit('back'); };

// Thumbnails, only for the open step.
const seen = reactive(new Map<string, string>()), large = ref<BuildFile | null>(null), dialog = ref<HTMLDialogElement>();
const isPhoto = (file: BuildFile) => file.mime.startsWith('image/');
const readable = (file: BuildFile) => file.onServer || here.value.has(file.sha256);
function forget() { for (const url of seen.values()) URL.revokeObjectURL(url); seen.clear(); }
async function pictures() {
  const own = openId.value;
  for (const file of step.value?.files ?? []) {
    if (gone || own !== openId.value) return;
    if (!isPhoto(file) || seen.has(file.id) || !readable(file)) continue;
    try {
      const bytes = await props.port.read(id, file);
      if (!gone && own === openId.value) seen.set(file.id, URL.createObjectURL(new Blob([bytes], { type: file.mime })));
    } catch { /* The entry stays without a picture; opening it says why. */ }
  }
}
async function openFile(file: BuildFile) {
  if (isPhoto(file) && seen.has(file.id)) { large.value = file; await nextTick(); dialog.value?.showModal?.(); return; }
  await download(file);
}
async function download(file: BuildFile) {
  fault.value = '';
  try {
    const url = URL.createObjectURL(new Blob([await props.port.read(id, file)], { type: file.mime })), link = document.createElement('a');
    link.href = url; link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (local) here.value = new Set([...here.value, file.sha256]);
  } catch (reason) { fault.value = buildFault(reason); }
}

async function choose(event: Event, signed = false) {
  const input = event.target as HTMLInputElement, files = Array.from(input.files ?? []), row = step.value;
  input.value = '';
  if (!row || !files.length || busy.value) return;
  const failed: string[] = [];
  let sent = 0;
  for (const [index, file] of files.entries()) {
    const ok = await run(`正在上传（${index + 1}／${files.length}）…`, async () => {
      const ready = await prepare(file, signed);
      if (ready.data.size > record.value!.mostFileBytes) throw Error('BUILD_FILE_TOO_LARGE');
      return props.port.add(id, row.id, ready);
    });
    if (gone) return;
    if (ok) sent++; else failed.push(`「${file.name}」${fault.value}`);
  }
  try { await look(); } catch { /* Shown at the next opening. */ }
  done.value = sent ? `已上传 ${sent} 个。` : '';
  fault.value = failed.join(' ');
  void pictures();
}
async function sendAgain(file: WaitingFile) { if (await run('正在发送…', () => local!.send(id, file.id), '已发送。')) { await look().catch(() => {}); void pictures(); } }
async function dropWaiting(file: WaitingFile) {
  try { await local!.drop(id, file.id); await look(); } catch (reason) { fault.value = buildFault(reason); }
}
const drop = (file: BuildFile) => run('正在保存…', () => props.port.change(id, 'DELETE', `/files/${file.id}`), '已标为作废，记录仍然保留。');

// A step that the template did not have.
const extra = ref<{ name: string; hint: string; fields: string; after: number } | null>(null);
async function addStep() {
  const now = extra.value!;
  if (!now.name.trim()) { fault.value = '请填写环节名称。'; return; }
  if (await run('正在保存…', () => props.port.change(id, 'POST', '/steps', { name: now.name.trim(), hint: now.hint.trim(), after: now.after, fields: fieldsFrom(now.fields) }), '已加上这个环节。')) extra.value = null;
}

// More room, with the checkout of the account page.
const buying = ref(false), money = shallowRef<PaymentView | null>(null), payment = ref<InstanceType<typeof ProductPayment>>();
function paid(view: PaymentView | null) {
  const before = money.value?.buildSpace?.mostBytes;
  money.value = view;
  if (before !== undefined && view?.buildSpace && view.buildSpace.mostBytes !== before) void run('正在读取…', () => props.port.record(id, props.order));
}
const buy = (offer: Offer) => payment.value?.openOemCheckout(offer);

onBeforeUnmount(() => { gone = true; forget(); });
void load();
</script>

<template>
  <div class="build" data-build-record>
    <header class="library-heading"><div><h1>{{ order ? record?.order?.title ?? '运维工单' : '工程记录' }}</h1><p>{{ project.name }}　{{ project.code }}　{{ record?.order ? `${orderKinds[record.order.kind]}${record.order.plannedOn ? `，计划 ${record.order.plannedOn}` : ''}${record.order.person ? `，交给 ${record.order.person}` : ''}` : kindNames[project.kind] }}</p></div><button type="button" data-build-back @click="back">{{ order ? '返回工单列表' : '返回项目档案' }}</button></header>
    <p v-if="busy" role="status">{{ busy }}</p>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!record" type="button" @click="load">重试</button></p>
    <p v-if="done && !busy" class="done" role="status">{{ done }}</p>

    <template v-if="record && !record.started">
      <section v-if="project.canChange" class="card" data-build-start>
        <h2>选一套模板，开工</h2><p class="soft">环节会复制到这个项目，以后改模板不影响它。模板里没有的环节，开工后可以再加。</p>
        <div class="choices"><label v-for="row in templates" :key="row.id" class="choice" :class="{ chosen: chosen === row.id }"><input v-model="chosen" type="radio" name="build-template" :value="row.id"><span><b>{{ row.name }}</b><em v-if="row.own" class="tag">团队的模板</em><small>{{ row.steps.map(item => item.name).join(' → ') }}</small></span></label></div>
        <div class="actions"><button type="button" class="library-primary" :disabled="!chosen || !!busy" data-build-begin @click="start">开工</button><button type="button" data-build-templates-open @click="$emit('templates')">查看和修改模板</button></div>
      </section>
      <p v-else class="card">还没有开工。项目创建人、团队负责人或管理员选好模板开工后，就可以在这里填写和上传。</p>
    </template>

    <p v-if="record?.retired" class="card" data-retired>项目已经退役，只能查看和下载。</p>
    <template v-if="record?.started">
      <section class="card overview">
        <div><b>已完成 {{ finished }} / {{ record.steps.length }} 个环节</b><progress :value="finished" :max="record.steps.length" /></div>
        <div data-build-room><b>文件空间 {{ bytesText(record.usedBytes) }} / {{ bytesText(record.mostBytes) }}</b><progress :value="record.usedBytes" :max="record.mostBytes" :class="{ full: record.usedBytes >= record.mostBytes * .9 }" />
          <button v-if="record.ownRoom" type="button" data-build-buy @click="buying = !buying">购买空间</button><small v-else>空间属于{{ project.shared ? '团队负责人' : '项目创建人' }}，不够时请其购买。</small></div>
        <p v-if="record.keepDays !== null" class="note" data-build-keep>云端只临时保存 {{ record.keepDays }} 天，到期后只留下记录。{{ local ? '在电脑上打开项目时，文件会自动保存到本机。' : '请在电脑上打开项目，文件会自动保存到本机。' }}<a v-if="!local" :href="desktopDownloadUrl">下载电脑程序</a></p>
        <p v-if="ending.length" class="warn" role="alert" data-build-ending>有 {{ ending.length }} 个文件将在 {{ remindDays }} 天内从云端清理{{ local ? '，还没有保存到本机' : '' }}：{{ ending.slice(0, 3).map(file => file.name).join('、') }}{{ ending.length > 3 ? ' 等' : '' }}。{{ local ? '请保持联网，等待保存完成。' : '请在电脑程序里打开这个项目，或者现在逐个下载。' }}</p>
        <p v-if="saving" role="status" data-build-saving>{{ saving }}</p>
        <p v-else-if="unsaved" class="warn">有 {{ unsaved }} 个文件没能保存到本机。<button type="button" @click="saveAll">再试一次</button></p>
      </section>
      <template v-if="buying">
        <BuildSpaceCard v-if="money?.buildSpace" :space="money.buildSpace" :offers="money.offers" :can-pay="money.enabled" @buy="buy" />
        <p v-if="money && !money.offers.some(offer => offer.kind === 'SPACE_PACK')" class="card">现在不能在线购买空间，请联系管理员。</p><p v-else-if="!money" role="status">正在读取价格…</p>
        <ProductPayment ref="payment" :epoch="port.epoch" connected @loaded="paid" @load-failed="fault = '暂时读不到价格，请稍后再试。'" />
      </template>

      <ol class="steps"><li v-for="row in record.steps" :key="row.id" class="card" :class="[row.confirmedAt ? 'sure' : row.state.toLowerCase(), { open: row.id === openId }]" :data-step="row.name">
        <button type="button" class="line" :aria-expanded="row.id === openId" @click="toggle(row)"><span class="number">{{ row.position }}</span><b>{{ row.name }}</b><span class="tag state">{{ stateText(row) }}</span>
          <small v-if="row.files.length">{{ row.files.filter(file => !file.void).length }} 个文件</small><small v-if="row.doneAt">{{ row.doneBy }} {{ time(row.doneAt) }} 完成</small></button>
        <div v-if="row.id === openId" class="inside">
          <p v-if="row.hint" class="note">{{ row.hint }}</p>
          <p v-if="row.confirmedAt" class="done">{{ row.confirmedBy }} 已于 {{ time(row.confirmedAt) }} 确认{{ record.canConfirm ? '，取消确认后才能修改。' : '。' }}</p>
          <fieldset :disabled="locked || !!busy"><div class="pair">
            <label v-for="field in row.fields" :key="field.label">{{ field.label }}<input v-model="draft.answers[field.label]" :type="field.type === 'DATE' ? 'date' : field.type === 'NUMBER' ? 'number' : 'text'" step="any" maxlength="300" :data-answer="field.label"></label>
            <label class="wide">备注<textarea v-model="draft.note" maxlength="1000" rows="2" data-note /></label></div></fieldset>

          <div class="files"><h3>照片和文件</h3>
            <p v-if="!row.files.length && !waiting.some(file => file.step === row.id)" class="soft">还没有上传。</p>
            <ul><li v-for="file in row.files" :key="file.id" :class="{ void: file.void }" :data-file="file.name">
              <button type="button" class="picture" :disabled="!readable(file)" :aria-label="`打开${file.name}`" @click="openFile(file)"><img v-if="seen.has(file.id)" :src="seen.get(file.id)" :alt="file.name"><span v-else>{{ isPhoto(file) ? '照片' : file.name.split('.').pop()?.toUpperCase() }}</span></button>
              <div><b>{{ file.name }}</b><span v-if="file.kind === 'SIGNED'" class="tag">签署件</span><span v-if="file.void" class="tag plain">已作废</span>
                <small>{{ bytesText(file.bytes) }}，{{ file.by }} {{ time(file.uploadedAt) }} 上传{{ file.takenAt ? `，拍摄于 ${time(file.takenAt)}` : '' }}{{ file.latitude !== null ? '，有拍摄位置' : '' }}</small>
                <small :class="{ soon: file.onServer && daysLeft(file) <= remindDays && !here.has(file.sha256) }" data-where>{{ whereText(file, local ? here.has(file.sha256) : null) }}</small>
                <div class="actions"><button v-if="readable(file)" type="button" data-download @click="download(file)">下载</button>
                  <template v-if="!file.void && !locked"><template v-if="asking === file.id">确定作废吗？记录会保留，不能恢复。<button type="button" :disabled="!!busy" data-void-sure @click="drop(file)">作废</button><button type="button" @click="asking = ''">取消</button></template>
                    <button v-else type="button" data-void @click="asking = file.id">标为作废</button></template></div></div></li>
              <li v-for="file in waiting.filter(item => item.step === row.id)" :key="file.id" data-waiting><span class="picture"><span>待发送</span></span><div><b>{{ file.name }}</b><small>已保存到本机，还没有传到云端</small>
                <div class="actions"><button type="button" :disabled="!!busy" @click="sendAgain(file)">重新发送</button><button type="button" :disabled="!!busy" @click="dropWaiting(file)">不发送了</button></div></div></li></ul>
            <div v-if="!locked" class="actions">
              <label class="pick" :class="{ off: !!busy }">上传照片<input type="file" multiple :accept="photoKinds" :disabled="!!busy" data-pick-photo @change="choose($event)"></label>
              <label class="pick" :class="{ off: !!busy }">上传文件<input type="file" multiple :accept="fileKinds" :disabled="!!busy" data-pick-file @change="choose($event)"></label>
              <label v-if="row.mark === 'SIGN'" class="pick strong" :class="{ off: !!busy }">上传签署件<input type="file" multiple :accept="`${fileKinds},${photoKinds}`" :disabled="!!busy" data-pick-signed @change="choose($event, true)"></label>
              <small>可以一次选多个，也可以上传您自己的表格（Word、Excel、PDF）。单个最大 {{ bytesText(record.mostFileBytes) }}，照片会自动压缩。</small></div></div>

          <div class="actions foot">
            <template v-if="!locked"><button type="button" :disabled="!!busy" data-save @click="save(row.state === 'TODO' ? 'DOING' : row.state, '已保存。')">保存</button>
              <button v-if="row.state !== 'DONE'" type="button" class="library-primary" :disabled="!!busy" data-done @click="save('DONE', '已标为完成。')">标为完成</button>
              <template v-else><button type="button" :disabled="!!busy" @click="save('DOING', '已改回进行中。')">改回进行中</button><button v-if="record.canConfirm" type="button" class="library-primary" :disabled="!!busy" data-confirm @click="save('DONE', '已确认。', true)">确认</button></template></template>
            <button v-else-if="record.canConfirm" type="button" :disabled="!!busy" data-unconfirm @click="save('DONE', '已取消确认。', false)">取消确认</button></div>
        </div></li></ol>

      <form v-if="extra" class="card" data-extra-form novalidate @submit.prevent="addStep"><h2>加一个环节</h2>
        <div class="pair"><label>环节名称<input v-model="extra.name" maxlength="40" data-extra-name></label><label>放在<select v-model.number="extra.after"><option :value="0">最前面</option><option v-for="row in record.steps" :key="row.id" :value="row.position">“{{ row.name }}”后面</option></select></label>
          <label>给现场人员的提示<input v-model="extra.hint" maxlength="200" placeholder="可以不填"></label><label>要填的内容<input v-model="extra.fields" maxlength="400"><small>用顿号隔开</small></label></div>
        <div class="actions"><button type="submit" class="library-primary" :disabled="!!busy">加上</button><button type="button" @click="extra = null">取消</button></div></form>
      <button v-else-if="record.canConfirm && !order" type="button" class="self" data-extra @click="extra = { name: '', hint: '', fields: '完成日期、现场负责人、情况说明', after: record.steps.length }">加一个环节</button>
    </template>
    <dialog ref="dialog" class="large" @close="large = null"><template v-if="large"><img :src="seen.get(large.id)" :alt="large.name"><div class="actions"><b>{{ large.name }}</b><button type="button" @click="download(large)">下载</button><button type="button" @click="dialog?.close()">关闭</button></div></template></dialog>
  </div>
</template>

<style scoped>
.library-heading { flex-wrap: wrap; } .library-heading button { white-space: nowrap; }
.build { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; } .library-heading, p, h2, h3 { margin: 0; } h2 { font-size: 1.05rem; } h3 { font-size: 1rem; }
.card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 12px; background: #fff; }
.overview { grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); } .overview > div { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; align-content: flex-start; } .overview > p { grid-column: 1 / -1; }
progress { flex: 1 1 100%; height: 8px; accent-color: #2f8f5b; } progress.full { accent-color: #c2410c; }
.choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: 8px; } .choice { display: flex; gap: 8px; padding: 10px 12px; border: 1px solid #c9dbee; border-radius: 10px; cursor: pointer; } .choice.chosen { border-color: #245ba7; background: #eaf3fc; } .choice small { display: block; }
.steps, .files ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin: 0; padding: 0; list-style: none; } .steps > .card { padding: 0; border-left: 4px solid #d3deea; } .steps > .doing { border-left-color: #d99a2b; } .steps > .done { border-left-color: #2f8f5b; color: inherit; } .steps > .sure { border-left-color: #245ba7; }
.line { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; width: 100%; padding: 12px 14px; font: inherit; text-align: left; color: inherit; background: none; border: 0; cursor: pointer; }
.number { display: grid; place-items: center; width: 26px; height: 26px; font-size: 13px; color: #42566b; background: #eef3f7; border-radius: 50%; }
.tag { padding: 1px 8px; font-size: 12px; font-style: normal; color: #1b6b3a; background: #e6f4ea; border-radius: 6px; } .tag.plain, .todo .state { color: #42566b; background: #eef3f7; } .doing .state { color: #7a4a05; background: #fdeecf; } .sure .state { color: #1d4c8f; background: #e5effb; }
.inside { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; padding: 4px 14px 14px; border-top: 1px solid var(--approved-line); } .inside > .note:first-child, .inside > .done:first-child { margin-top: 10px; }
fieldset { min-width: 0; margin: 0; padding: 0; border: 0; } .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: 10px; padding-top: 10px; } .pair label { display: grid; gap: 4px; align-content: start; color: #2b465f; } .wide { grid-column: 1 / -1; }
input:not([type=radio], [type=file]), select, textarea { box-sizing: border-box; width: 100%; min-width: 0; min-height: 36px; padding: 6px 10px; font: inherit; color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; }
.files { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; } .files ul { grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); } .files li { display: flex; flex-wrap: wrap; gap: 10px; min-width: 0; padding: 8px; border: 1px solid #e1e9f1; border-radius: 10px; } .files li > div { display: grid; flex: 1 1 8rem; gap: 3px; align-content: start; justify-items: start; min-width: 0; } .files b { overflow-wrap: anywhere; } .files .void { opacity: .6; } .files .void b { text-decoration: line-through; }
.picture { display: grid; flex: none; place-items: center; width: 84px; height: 84px; padding: 0; overflow: hidden; font-size: 12px; color: #42566b; background: #eef3f7; border: 0; border-radius: 8px; } .picture img { width: 100%; height: 100%; object-fit: cover; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; } .foot { padding-top: 10px; border-top: 1px solid #e1e9f1; } .self { justify-self: start; }
.pick { position: relative; display: inline-flex; align-items: center; min-height: 36px; padding: 0 14px; color: #155b93; border: 1px solid #155b93; border-radius: 8px; cursor: pointer; } .pick.strong { color: #fff; background: #155b93; } .pick.off { opacity: .55; } .pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; } .pick:focus-within { outline: 3px solid #278acb; outline-offset: 2px; }
.soft, small { color: #5a6b7f; } small { font-size: 12px; } .note { padding: 8px 10px; color: #2b465f; background: #f0f5fa; border-radius: 8px; } .warn { padding: 8px 10px; color: #6b4a00; background: #fff8e6; border-radius: 8px; } .soon { color: #a13c00; font-weight: 600; } .fault { color: #b42318; } p.done { color: #1b6b3a; }
.large { max-width: min(96vw, 1100px); padding: 12px; border: 0; border-radius: 12px; } .large img { display: block; max-width: 100%; max-height: 78vh; margin: 0 auto 10px; }
</style>
