<script setup lang="ts">
import { computed, inject, ref, shallowRef } from 'vue';
import type { BuildPort } from '../../application/buildRecords';
import { financingFault, gather, makePack, mixText, packPage, partNames, type Pack, type PackList } from '../../application/financing';
import { projectRecordsKey, type ProjectRecord } from '../../application/projectRecords';
import { monthText } from '../../application/projectSale';
import { isWebEdition } from '../../application/webEdition';
import { monthsBetween } from '../../../../../../packages/domain/src/financingPack';
import { powerLedgerKey } from '../tools/powerLedgerPort';

/** 融资资料 of one project. Mounted anew for every project and every account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort }>();
const emit = defineEmits<{ back: [] }>();
const records = inject(projectRecordsKey, null), ledger = inject(powerLedgerKey, null);
const answer = shallowRef<PackList | null>(null), pack = shallowRef<Pack | null>(null), busy = ref(false), fault = ref(''), done = ref(''), revoking = ref(''), leaving = ref(false), saved = ref<string[]>([]);
const from = ref(''), to = ref('');

async function run(work: () => Promise<PackList>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = ''; revoking.value = '';
  try { answer.value = await work(); done.value = said; return true; }
  catch (reason) { fault.value = financingFault(reason); return false; }
  finally { busy.value = false; }
}
const back12 = (month: string) => `${Number(month.slice(0, 4)) - (month.endsWith('12') ? 0 : 1)}-${String(Number(month.slice(5)) % 12 + 1).padStart(2, '0')}`;
async function read() { if (await run(() => props.port.packs(props.project.id)) && !to.value) { to.value = answer.value!.lastMonth; from.value = back12(to.value); } }
const months = computed(() => { const last = answer.value?.lastMonth; return last ? monthsBetween(`${Number(last.slice(0, 4)) - 9}-01`, last).reverse() : []; });
const count = computed(() => monthsBetween(from.value, to.value).length);
const wrong = computed(() => !answer.value ? '' : from.value > to.value ? '开始月份不能晚于结束月份。' : count.value > answer.value.mostMonths ? `一份资料最多 ${answer.value.mostMonths} 个月，现在选了 ${count.value} 个月。` : '');
async function make() {
  if (wrong.value || !records?.value) return;
  let differs: readonly string[] = [];
  pack.value = null; saved.value = []; leaving.value = false;
  await run(async () => {
    const made = await makePack(await gather(props.project, records.value!, props.port, ledger?.value ?? null), from.value, to.value, props.port, props.project.id);
    if ('pack' in made) pack.value = made.pack; else differs = made.differs;
    return made.list;
  });
  if (differs.length) fault.value = `没有生成：${differs[0] === 'all' ? '资料' : differs.map(name => partNames[name] ?? name).join('、')}和平台现在的记录不一样，可能刚刚有人修改过。请再点一次“生成资料”；还是不行，请更新软件后再试。`;
}
const site = isWebEdition() ? `${location.origin}/workspace/check` : '';
function save(what: 'page' | 'data') {
  const made = pack.value!, name = `${props.project.name.replace(/[\\/:*?"<>|]/g, '')}-融资资料-${made.from}至${made.to}`, data = what === 'page' ? packPage(made, site) : made.text;
  const url = URL.createObjectURL(new Blob([data], { type: what === 'page' ? 'text/html;charset=utf-8' : 'application/json' })), link = document.createElement('a');
  link.href = url; link.download = `${name}.${what === 'page' ? 'html' : 'json'}`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  saved.value = [...new Set([...saved.value, what])]; leaving.value = false;
}
function leave() { if (pack.value && saved.value.length < 2 && !leaving.value) leaving.value = true; else emit('back'); }
const when = (moment: string) => new Date(moment).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });
void read();
</script>

<template>
  <div class="sale" data-pack>
    <header class="library-heading"><div><h1>融资资料</h1><p>{{ project.name }}　{{ project.code }}</p></div><button type="button" data-pack-back @click="leave">{{ leaving ? '仍然返回' : '返回项目档案' }}</button></header>
    <p v-if="leaving" class="note" role="alert">还没有保存{{ saved.includes('page') ? '数据文件' : saved.includes('data') ? '打印版' : '打印版和数据文件' }}。离开后不能再取得这一份，只能重新生成。</p>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="read">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <p v-if="!answer && busy" role="status">正在读取…</p>
    <template v-if="answer">
      <section class="card" data-section="make"><h2>生成资料</h2>
        <p v-if="answer.retired">项目已经退役，不能再生成新的资料。</p>
        <template v-else><p class="soft">把项目信息、工程记录、设备、电费单和收款、出资比例、后评估、电量台账和绿证整理成一份资料，交给银行、融资租赁公司等。每个数字都注明来自电表、电费单还是手工填写。</p>
          <p class="soft">出资方、扣除项和文件的名称会原样写进资料。其中有个人姓名、又不想给对方看的，请先改名再生成。</p>
          <form class="ask" data-pack-form novalidate @submit.prevent="make"><label>从<select v-model="from" data-pack-from><option v-for="month in months" :key="month" :value="month">{{ monthText(month) }}</option></select></label><label>到<select v-model="to" data-pack-to><option v-for="month in months" :key="month" :value="month">{{ monthText(month) }}</option></select></label>
            <button type="submit" class="library-primary" :disabled="busy || !!wrong" data-pack-make>{{ busy ? '正在整理…' : '生成资料' }}</button></form>
          <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
          <p v-if="!project.mine" class="soft">电量台账只有项目业主能看，您生成的资料里不会有这一部分。需要时请业主来生成。</p></template></section>

      <section v-if="pack" class="card" data-section="made"><h2>资料已生成，请保存</h2>
        <p>核对码　<b class="code" data-pack-code>{{ pack.code }}</b></p>
        <p>期间 {{ monthText(pack.from) }}至{{ monthText(pack.to) }}。发电量来自：{{ mixText(pack.sections.sources) }}。</p>
        <div class="actions"><button type="button" class="library-primary" data-pack-page @click="save('page')">{{ saved.includes('page') ? '再保存一次打印版' : '保存打印版' }}</button><button type="button" class="library-primary" data-pack-data @click="save('data')">{{ saved.includes('data') ? '再保存一次数据文件' : '保存数据文件' }}</button></div>
        <p class="note">两个文件要一起交给对方：打印版给人看，数据文件用来核对，不要改动。资料只在这台电脑上，网站不保存内容；离开这一页后不能再取得，只能重新生成。</p></section>

      <section class="card" data-section="packs"><h2>生成过的资料</h2>
        <p class="soft">对方在网站的“核对融资资料”页面<template v-if="site">（{{ site }}）</template>填写核对码、选择数据文件，就能知道资料有没有被改动。{{ answer.open ? '对方不用登录。' : '现在对方要先登录才能核对。' }}核对页面不会透露项目信息。</p>
        <p v-if="!answer.packs.length">还没有。</p>
        <ul v-else class="list"><li v-for="row in answer.packs" :key="row.id" :data-pack-row="row.id"><span class="what"><b>{{ monthText(row.from) }}至{{ monthText(row.to) }}</b>　核对码末 4 位 {{ row.codeEnd }}<br><small>{{ when(row.createdAt) }} 生成。{{ mixText(row.sources) }}</small></span>
          <span class="tag" :class="{ good: row.checks && !row.different && !row.revokedAt, near: row.different }">{{ row.checks ? `核对过 ${row.checks} 次${row.different ? `，${row.different} 次不一致` : ''}，最近 ${when(row.checkedAt!)}` : '还没有人核对' }}</span>
          <span v-if="row.revokedAt" class="tag">{{ when(row.revokedAt) }} 已作废</span>
          <span v-else-if="revoking === row.id" class="actions">作废后，对方核对时会看到“已失效”，不能恢复。<button type="button" class="danger" :disabled="busy" data-pack-revoke-sure @click="run(() => port.packs(project.id, 'DELETE', `/${row.id}`), '核对码已作废。')">作废</button><button type="button" @click="revoking = ''">取消</button></span>
          <button v-else type="button" data-pack-revoke @click="revoking = row.id">作废核对码</button></li></ul></section>
    </template>
  </div>
</template>

<style scoped src="./sale.css"></style>
<style scoped>select { width: auto; max-width: 100%; } p { overflow-wrap: anywhere; }</style>
