<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue';
import { bytesText, fileKinds, prepare, type BuildPort } from '../../application/buildRecords';
import { financingFault, greenAbout, greenCounts, greenKinds, type GreenFile, type GreenItem, type GreenKind, type ProjectGreen } from '../../application/financing';
import type { ProjectRecord } from '../../application/projectRecords';
import { monthBefore, monthText } from '../../application/projectSale';
import { energyText } from '../../../../../../packages/ui-components/src/ledger/format';

/** 绿证 of one project: a register without prices. Mounted anew for every project and every account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort }>();
const emit = defineEmits<{ back: [] }>();
const answer = shallowRef<ProjectGreen | null>(null), busy = ref(false), fault = ref(''), done = ref(''), wrong = ref(''), voiding = ref(''), old = ref(false);
async function run(work: () => Promise<ProjectGreen>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = wrong.value = '';
  try { answer.value = await work(); done.value = said; voiding.value = ''; return true; }
  catch (reason) { fault.value = financingFault(reason); return false; }
  finally { busy.value = false; }
}
const ask = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', tail = '', body?: Record<string, unknown>, said = '') => run(() => props.port.green(props.project.id, method, tail, body), said);

const adding = ref(false), form = reactive({ kind: 'CERT_ISSUED' as GreenKind, month: '', document: '', count: '' as number | '', day: '', validUntil: '' });
function begin() { Object.assign(form, { kind: 'CERT_ISSUED', month: monthBefore(answer.value!.today), document: '', count: '', day: answer.value!.today, validUntil: '' }); wrong.value = fault.value = done.value = ''; adding.value = true; }
const months = computed(() => { const list: string[] = []; for (let month = monthBefore(answer.value?.today ?? '2026-01-01'); list.length < 60; month = monthBefore(month)) list.push(month); return list; });
/** What the ledger has of the chosen month. */
const known = computed(() => answer.value?.months.find(row => row.month === form.month) ?? null);
const renews = (kind: GreenKind, month: string) => greenCounts(kind) ? answer.value?.months.find(row => row.month === month)?.revision ?? 0 : 0;
async function save() {
  const document = form.document.trim().toUpperCase(), count = Number(form.count), ends = form.kind === 'CERT_ISSUED' && form.validUntil || null;
  wrong.value = !/^[0-9A-Z-]{4,60}$/.test(document) ? '编号请填写 4 到 60 位的字母、数字或横线。' : form.count === '' || !Number.isInteger(count) || count < 1 || count > 9_000_000 ? '数量请填写 1 或更大的整数，1 个绿证是 1 兆瓦时（1000 度）。'
    : !form.day || form.day > answer.value!.today ? '办理日期不能晚于今天。' : ends && ends < form.day ? '有效期不能早于核发日期。' : '';
  if (wrong.value) return;
  if (await ask('POST', '', { kind: form.kind, month: form.month, document, count, day: form.day, validUntil: ends }, '已登记。可以在下面添加证明文件。')) adding.value = false;
}

async function addFile(row: GreenItem, event: Event) {
  const input = event.target as HTMLInputElement, chosen = input.files?.[0];
  if (chosen) await run(async () => props.port.addGreen(props.project.id, row.id, await prepare(chosen, false)), '文件已添加。');
  input.value = '';
}
async function open(file: GreenFile) {
  fault.value = '';
  try {
    const url = URL.createObjectURL(new Blob([await props.port.readGreen(props.project.id, file)], { type: file.mime })), link = document.createElement('a');
    link.href = url; link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (reason) { fault.value = financingFault(reason); }
}
const live = computed(() => answer.value?.items.filter(row => !row.void) ?? []), gone = computed(() => answer.value?.items.filter(row => row.void) ?? []);
const total = (...kinds: GreenKind[]) => live.value.filter(row => kinds.includes(row.kind)).reduce((sum, row) => sum + row.wh, 0) / 1e6;
const left = computed(() => new Set(live.value.filter(row => row.kind === 'CERT_SOLD' || row.kind === 'CERT_KEPT').map(row => row.document)));
void ask();
</script>

<template>
  <div class="sale" data-green>
    <header class="library-heading"><div><h1>绿证</h1><p>{{ project.name }}　{{ project.code }}</p></div><button type="button" data-green-back @click="emit('back')">返回项目档案</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="ask()">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <p v-if="!answer && busy" role="status">正在读取…</p>
    <template v-if="answer">
      <p v-if="answer.retired" class="card">项目已经退役，只能查看。</p>
      <section class="card" data-section="list"><header><h2>已登记的绿证</h2><button v-if="answer.canChange && !adding" type="button" class="library-primary" data-green-new @click="begin">登记绿证</button></header>
        <p class="soft">绿证在国家平台核发和交易，这里只登记结果，不能买卖。1 个绿证是 1 兆瓦时（1000 度）。</p>
        <dl v-if="live.length" class="tiles"><div><dt>核发</dt><dd>{{ total('CERT_ISSUED') }} 个</dd></div><div><dt>卖出或转出</dt><dd>{{ total('CERT_SOLD') }} 个</dd></div><div><dt>自己用掉</dt><dd>{{ total('CERT_KEPT') }} 个</dd></div><div><dt>买入并已使用</dt><dd>{{ total('CERT_USED') }} 个</dd></div></dl>
        <form v-if="adding" class="form" data-green-form novalidate @submit.prevent="save">
          <fieldset><legend>登记什么</legend><div class="choices"><label v-for="(name, key) in greenKinds" :key="key" class="choice" :class="{ chosen: form.kind === key }"><input v-model="form.kind" type="radio" :value="key" :data-green-kind="key"><span>{{ name }}<small>{{ greenAbout[key] }}</small></span></label></div></fieldset>
          <div class="pair"><label>哪个月的电量<select v-model="form.month" data-green-month><option v-for="month in months" :key="month" :value="month">{{ monthText(month) }}</option></select></label>
            <label>绿证编号<input v-model="form.document" maxlength="60" autocomplete="off" data-green-document></label><label>数量（个）<input v-model.number="form.count" type="number" min="1" step="1" data-green-count></label>
            <label>{{ form.kind === 'CERT_ISSUED' ? '核发日期' : form.kind === 'CERT_SOLD' ? '卖出日期' : '使用日期' }}<input v-model="form.day" type="date" :max="answer.today" data-green-day></label><label v-if="form.kind === 'CERT_ISSUED'">有效期到（可不填）<input v-model="form.validUntil" type="date" data-green-until><small>到期前 30 天提醒，卖出或用掉后不再提醒</small></label></div>
          <p v-if="known" class="soft">这个月电量台账：发电 {{ energyText(known.pvWh) }}，光伏上网 {{ energyText(known.outWh) }}，从电网买 {{ energyText(known.boughtWh) }}。</p><p v-else class="soft">这个月没有电表自动记录的数据，平台不能核对数量，请自行核对。</p>
          <p v-if="renews(form.kind, form.month)" class="note" data-green-renews>这个月的碳核算已经记账（第 {{ renews(form.kind, form.month) }} 版）。保存后会另出一个新版本，原来的版本保留，可以查到。</p>
          <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p><div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存</button><button type="button" @click="adding = false">取消</button></div></form>
        <p v-if="!live.length && !gone.length">还没有登记。</p>
        <ul class="list"><li v-for="row in old ? [...live, ...gone] : live" :key="row.id" :data-green-row="row.id"><span class="what" :class="{ gone: row.void }"><b>{{ greenKinds[row.kind] }}　{{ row.wh / 1e6 }} 个</b>　{{ monthText(row.month) }}<br><small>编号 {{ row.document }}<template v-if="row.day">，{{ row.day }}</template><template v-if="row.validUntil">，有效期到 {{ row.validUntil }}</template></small></span>
          <span v-if="row.void" class="tag">已撤销</span><span v-else-if="!row.byOwner" class="tag">平台登记</span><span v-else-if="row.kind === 'CERT_ISSUED' && left.has(row.document)" class="tag good">已卖出或用掉</span>
          <span v-if="row.files.length" class="actions"><button v-for="file in row.files" :key="file.id" type="button" class="plain" data-green-file @click="open(file)">{{ file.name }}<small>　{{ bytesText(file.bytes) }}{{ file.onServer ? '' : '，云端已清理' }}</small></button></span>
          <span v-if="answer.canChange && row.byOwner && !row.void" class="actions"><template v-if="voiding === row.id"><span>{{ renews(row.kind, row.month) ? '撤销后，这个月的碳核算会另出一个新版本。' : '' }}确定撤销吗？</span><button type="button" class="danger" :disabled="busy" data-green-void-sure @click="ask('DELETE', `/${row.id}`, undefined, '已撤销，这个编号可以重新登记。')">撤销</button><button type="button" @click="voiding = ''">取消</button></template>
            <template v-else><label v-if="row.files.length < 5" class="pick">添加证明文件<input type="file" :accept="fileKinds" :disabled="busy" :aria-label="`给 ${row.document} 添加证明文件`" data-green-add @change="addFile(row, $event)"></label>
              <button v-if="row.kind === 'CERT_ISSUED' && row.validUntil && !left.has(row.document)" type="button" :disabled="busy" data-green-handled @click="ask('PUT', `/${row.id}`, { handled: !row.handledOn }, row.handledOn ? '已恢复到期提醒。' : '不再提醒到期。')">{{ row.handledOn ? '恢复到期提醒' : '不再提醒到期' }}</button>
              <button type="button" data-green-void @click="voiding = row.id">登记错了</button></template></span></li></ul>
        <button v-if="gone.length" type="button" class="plain" @click="old = !old">{{ old ? '收起已撤销的' : `查看已撤销的 ${gone.length} 条` }}</button></section>
      <section class="card"><h2>和碳核算的关系</h2><p class="soft">卖出或转出的绿证，从业主的上网绿电里扣除，不能再算作业主的减排；买入并已使用的绿证，从外购电的市场法排放里扣除。核发和自己用掉只作登记，不改变碳核算。</p></section>
    </template>
  </div>
</template>

<style scoped src="./sale.css"></style>
<style scoped>.pick { display: inline-flex; align-items: center; min-height: 34px; padding: 0 12px; color: #245ba7; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; cursor: pointer; } .pick:focus-within { outline: 2px solid #245ba7; outline-offset: 2px; } .pick input { position: absolute; width: 1px; height: 1px; padding: 0; opacity: 0; } .what small { display: inline; } .actions > span { flex: 1 1 12rem; }</style>
