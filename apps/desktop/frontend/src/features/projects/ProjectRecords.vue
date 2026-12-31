<script setup lang="ts">
import { computed, inject, nextTick, reactive, ref, shallowRef, watch } from 'vue';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import type { ProjectKind } from '../../../../../../packages/ui-components/src/ledger/types';
import { comesLate, placeOf, projectRecordsKey, recordFault, sizeText, stageTitles, type OpenedStage, type ProjectRecord, type ProjectRecords, type Stage } from '../../application/projectRecords';
import { hall, hallPortKey, openHallKey, readHall } from '../../application/projectHall';
import { buildPortKey, daysText, dueKinds, dueTitle } from '../../application/buildRecords';
import BuildRecord from './BuildRecord.vue';
import WorkOrders from './WorkOrders.vue';
import ProjectUpkeep from './ProjectUpkeep.vue';
import ProjectReview from './ProjectReview.vue';
import ProjectGreen from './ProjectGreen.vue';
import ProjectPack from './ProjectPack.vue';
import ProjectSale from './ProjectSale.vue';
import OwnShares from './OwnShares.vue';
import BuildTemplates from './BuildTemplates.vue';
import PlaceForm from '../tools/PlaceForm.vue';
import type { Place } from '../tools/projectPlaces';

/** 项目档案: the own projects and those of the team as cards, each with the four stages of its life. */
const props = defineProps<{ /** Begin a new project here (from 电力地图). */ start?: Place | null }>();
const emit = defineEmits<{ signIn: []; started: [] }>();
const port = inject(projectRecordsKey, null);
const answer = shallowRef<ProjectRecords | null>(null), busy = ref(false), fault = ref(''), done = ref('');
const words = ref(''), whose = ref<'ALL' | 'MINE' | 'TEAM' | 'RETIRED'>('ALL'), shown = ref(30), asking = ref('');
let turn = 0;

async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', tail = '', body?: Record<string, unknown>, said = '') {
  const ask = port?.value;
  if (!ask || busy.value) return false;
  const own = turn;
  busy.value = true; fault.value = done.value = '';
  try {
    const next = await ask(method, tail, body);
    if (own !== turn) return false;
    answer.value = next; done.value = said; asking.value = '';
    return true;
  } catch (reason) {
    if (own === turn) fault.value = recordFault(reason);
    return false;
  } finally { if (own === turn) busy.value = false; }
}
// Another account: nothing of the one before stays on the page.
watch(() => port?.value ?? null, () => { turn++; busy.value = false; answer.value = null; form.value = null; asking.value = ''; building.value = null; investing.value = false; code.value = null; receiving.value = null; void call('GET'); });

const rows = computed(() => {
  const text = words.value.trim().toLowerCase();
  return (answer.value?.projects ?? []).filter(row => !!row.retiredOn === (whose.value === 'RETIRED') && (whose.value === 'ALL' || whose.value === 'RETIRED' || (whose.value === 'MINE' ? row.mine : row.shared)) && (!text || [row.name, row.code, row.place, kindNames[row.kind]].some(value => value?.toLowerCase().includes(text))));
});
watch([words, whose], () => { shown.value = 30; });
const opened = (row: ProjectRecord, stage: Stage): OpenedStage | undefined => row.stages.find(item => item.stage === stage);
const day = (value: string) => new Date(value).toLocaleDateString('zh-CN');
const openStage = (row: ProjectRecord, stage: Stage, title: string) => call('POST', `/${row.id}/stages`, { stage }, `「${row.name}」已开通${title}。`);

// 工程记录 of one project, its work orders, one of them, or the templates, in place of the cards.
const dueWords = { ...dueKinds, BILL: '电费' }, investing = ref(false);
const buildPort = inject(buildPortKey, null), building = shallowRef<{ project: ProjectRecord | null; templates: boolean; orders?: boolean; order?: string | undefined; upkeep?: boolean; sale?: boolean; review?: boolean; pack?: boolean; green?: boolean } | null>(null);
function back() {
  const now = building.value!;
  building.value = now.templates && now.project ? { ...now, templates: false } : now.order ? { ...now, order: undefined } : null;
  if (!building.value) void call('GET');   // Beginning the work opens the building stage.
}

// 进入大厅, for accounts that were let into the hall.
const hallPort = inject(hallPortKey, null), openHall = inject(openHallKey, null);
watch(() => hallPort?.value ?? null, now => { if (now && !(hall.overview && hall.epoch === now.epoch)) void readHall(now); }, { immediate: true });
const inHall = (row: ProjectRecord) => hall.overview?.listings.find(item => item.projectId === row.id && item.state !== 'ENDED' && item.state !== 'WITHDRAWN');

const dues = computed(() => (answer.value?.dues ?? []).flatMap(due => { const project = answer.value!.projects.find(row => row.id === due.project); return project ? [{ ...due, row: project }] : []; }));
const dueCount = (id: string, bill = false) => dues.value.filter(due => due.project === id && (due.kind === 'BILL') === bill).length, allDues = ref(false);

// Giving a project away, receiving one, and taking one out of service. The code is in the answer that made it and nowhere else.
const code = ref<{ project: string; code: string } | null>(null), receiving = ref<{ code: string; found: ProjectRecords['found'] | undefined } | null>(null), closing = ref({ day: '', reason: '' }), copied = ref(false);
function ask(what: string) { asking.value = what; code.value = null; copied.value = false; fault.value = done.value = ''; }
function askRetire(row: ProjectRecord) { closing.value = { day: new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10), reason: '' }; ask(`${row.id}:retire`); }
async function offer(row: ProjectRecord) {
  if (await call('POST', `/${row.id}/transfer`)) { code.value = answer.value?.offer ?? null; asking.value = `${row.id}:transfer`; }
}
async function reopen(row: ProjectRecord) { if (await call('DELETE', `/${row.id}/retired`, undefined, `「${row.name}」已重新启用。`)) whose.value = 'ALL'; }
async function copy() { try { await navigator.clipboard.writeText(code.value!.code); copied.value = true; } catch { /* It can be read and typed. */ } }
async function lookAt() {
  const now = receiving.value;
  if (!now?.code.trim()) return;
  now.found = undefined;
  if (await call('POST', '/transfer/look', { code: now.code.trim() })) now.found = answer.value?.found;
}
async function accept() {
  const now = receiving.value!;
  if (await call('POST', '/transfer/accept', { code: now.code.trim() }, `「${now.found!.name}」已转到您名下。`)) { receiving.value = null; whose.value = 'ALL'; }
}

type Size = 'pvKw' | 'windKw' | 'storageKwh';
const sizes: readonly [Size, string][] = [['pvKw', '光伏容量（kW）'], ['windKw', '风电容量（kW）'], ['storageKwh', '储能容量（kWh）']];
interface Form { row: ProjectRecord | null; name: string; kind: ProjectKind; stage: Stage | ''; place: string; at: Place | undefined; shared: boolean; fromMap: boolean; size: Record<Size, number | ''> }
const form = ref<Form | null>(null), placeForm = ref<InstanceType<typeof PlaceForm>>(), wrong = ref(''), nameBox = ref<HTMLInputElement>();
function edit(row: ProjectRecord | null, start?: Place) {
  wrong.value = fault.value = done.value = asking.value = '';
  form.value = reactive<Form>({ row, name: row?.name ?? '', kind: row?.kind ?? 'CI', stage: '', place: row?.place ?? '', at: row ? placeOf(row) : start, shared: row?.shared ?? false, fromMap: !!start,
    size: { pvKw: row?.pvKw || '', windKw: row?.windKw || '', storageKwh: row?.storageKwh || '' } });
  void nextTick(() => nameBox.value?.focus());
}
watch([answer, () => props.start], () => { if (answer.value && props.start) { edit(null, props.start); emit('started'); } });
async function save() {
  const now = form.value;
  if (!now || busy.value) return;
  const name = now.name.trim(), amounts = sizes.map(([key]) => [key, Math.round(Number(now.size[key] || 0) * 1000) / 1000] as const);
  wrong.value = !name ? '请填写项目名称。' : !now.row && !now.stage ? '请选择项目现在处于哪个阶段。' : placeForm.value?.wrong ? '请先改好具体位置的经度和纬度，或者清空。'
    : amounts.some(([, value]) => !(value >= 0 && value <= 99999999999)) ? '容量请填写 0 或更大的数字。' : '';
  if (wrong.value) return;
  // A record may have a spot without a region; it is kept until somebody chooses a region.
  const spot = now.at ? now.at.at : now.row && !now.row.regionCode && now.row.longitude !== null ? [now.row.longitude, now.row.latitude!] as const : undefined;
  const body = { name, kind: now.kind, place: now.place.trim(), regionCode: now.at?.code ?? null, longitude: spot ? Number(spot[0].toFixed(6)) : null, latitude: spot ? Number(spot[1].toFixed(6)) : null,
    ...Object.fromEntries(amounts), shared: now.shared, ...(now.row ? {} : { stage: now.stage }) };
  if (await call(now.row ? 'PUT' : 'POST', now.row ? `/${now.row.id}` : '', body, now.row ? '已保存。' : '项目档案已建立。')) form.value = null;
}
void call('GET');
</script>

<template>
  <div v-if="building && buildPort" data-project-records data-web-allow>
    <BuildTemplates v-if="building.templates" :key="buildPort.epoch" :port="buildPort" @back="back" />
    <ProjectSale v-else-if="building.sale" :key="`${buildPort.epoch}:${building.project!.id}:sale`" :project="building.project!" :port="buildPort" @back="back" />
    <ProjectPack v-else-if="building.pack" :key="`${buildPort.epoch}:${building.project!.id}:pack`" :project="building.project!" :port="buildPort" @back="back" />
    <ProjectGreen v-else-if="building.green" :key="`${buildPort.epoch}:${building.project!.id}:green`" :project="building.project!" :port="buildPort" @back="back" />
    <ProjectReview v-else-if="building.review" :key="`${buildPort.epoch}:${building.project!.id}:review`" :project="building.project!" :port="buildPort" @back="back" />
    <ProjectUpkeep v-else-if="building.upkeep" :key="`${buildPort.epoch}:${building.project!.id}:upkeep`" :project="building.project!" :port="buildPort" @back="back" />
    <WorkOrders v-else-if="building.orders && !building.order" :key="`${buildPort.epoch}:${building.project!.id}:orders`" :project="building.project!" :port="buildPort" @back="back" @open="building = { ...building, order: $event }" @templates="building = { ...building, templates: true }" />
    <BuildRecord v-else :key="`${buildPort.epoch}:${building.project!.id}:${building.order ?? ''}`" :order="building.order" :project="building.project!" :port="buildPort" @back="back" @templates="building = { ...building, templates: true }" />
  </div>
  <div v-else-if="investing && buildPort" data-project-records data-web-allow><OwnShares :key="buildPort.epoch" :port="buildPort" @back="investing = false" /></div>
  <div v-else class="records" data-project-records data-web-allow>
    <header class="library-heading">
      <div><h1>项目档案</h1><p>一个项目一份档案，从规划到投运都记在这里。可以从任一阶段开始，再补前后的阶段。</p></div>
      <div v-if="answer && !form && !receiving" class="actions"><button type="button" data-record-receive @click="receiving = { code: '', found: undefined }; done = fault = ''">接收项目</button><button v-if="buildPort" type="button" data-record-invested @click="investing = true">我出资的项目</button><button v-if="buildPort && answer.team" type="button" data-record-templates @click="building = { project: null, templates: true }">工程模板</button><button type="button" class="library-primary" data-record-new @click="edit(null)">新建项目档案</button></div>
    </header>
    <div v-if="!port" class="library-guest-access"><p>登录后可以建立项目档案，并查看团队共享的项目。</p><button type="button" class="library-primary" data-record-sign-in @click="emit('signIn')">登录</button></div>
    <p v-else-if="!answer && !fault" role="status">正在读取…</p>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="call('GET')">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>

    <form v-if="receiving" class="card form" data-receive-form novalidate @submit.prevent="lookAt">
      <h2>接收别人转让的项目</h2>
      <label>转让码<input v-model="receiving.code" maxlength="20" autocomplete="off" placeholder="对方发给您的 10 位转让码" data-receive-code @input="receiving.found = undefined"></label>
      <p v-if="receiving.found" class="ask" data-receive-found><span>项目：<b>{{ receiving.found.name }}</b>（{{ kindNames[receiving.found.kind] }}），地址：{{ receiving.found.place || '未填写' }}。<br>接收后，全部记录、设备清单和云端还保存着的文件都归您，文件占用您的空间。确定接收吗？</span>
        <button type="button" class="library-primary" :disabled="busy" data-receive-sure @click="accept">确定接收</button></p>
      <div class="actions"><button v-if="!receiving.found" type="submit" class="library-primary" :disabled="busy || receiving.code.trim().length < 8">{{ busy ? '正在查找…' : '查看项目' }}</button><button type="button" :disabled="busy" @click="receiving = null">取消</button></div>
    </form>
    <form v-else-if="form" class="card form" data-record-form novalidate @submit.prevent="save">
      <h2>{{ form.row ? `修改「${form.row.name}」` : '新建项目档案' }}</h2>
      <label>项目名称<input ref="nameBox" v-model="form.name" maxlength="60" data-record-name></label>
      <label>项目类型<select v-model="form.kind" data-record-kind><option v-for="(title, key) in kindNames" :key="key" :value="key">{{ title }}</option></select></label>
      <fieldset v-if="!form.row"><legend>项目现在处于哪个阶段</legend>
        <div class="choices"><label v-for="item in stageTitles" :key="item.key" class="choice" :class="{ chosen: form.stage === item.key }"><input v-model="form.stage" type="radio" name="record-stage" :value="item.key"><span><b>{{ item.title }}</b><small>{{ item.about }}</small></span></label></div>
        <small>前面或后面的阶段，建好以后随时可以再开通。</small></fieldset>
      <label>详细地址<input v-model="form.place" maxlength="80" placeholder="例如：某某路 1 号，某某厂区" data-record-address></label>
      <p v-if="form.fromMap" class="check" data-record-check>地区是按您在地图上点的位置推算的，靠近边界时可能不对，请核对。</p>
      <PlaceForm ref="placeForm" v-model="form.at" />
      <div class="sizes"><label v-for="[key, title] in sizes" :key="key">{{ title }}<input v-model="form.size[key]" type="number" min="0" step="any" inputmode="decimal" placeholder="没有就不填" :data-record-size="key"></label></div>
      <label v-if="answer?.team && (!form.row || form.row.mine)" class="tick"><input v-model="form.shared" type="checkbox" data-record-share><span>共享给团队「{{ answer.team.name }}」<small>团队成员都能看到。您退出团队后，共享的项目留在团队，由负责人接手。</small></span></label>
      <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
      <div class="actions"><button type="submit" class="library-primary" :disabled="busy">{{ busy ? '正在保存…' : '保存' }}</button><button type="button" :disabled="busy" @click="form = null">取消</button></div>
    </form>

    <template v-else-if="answer">
      <section v-if="buildPort && dues.length" class="card" data-dues><h2>即将到期 <em class="count">{{ dues.length }}</em></h2>
        <ul class="dues"><li v-for="due in allDues ? dues : dues.slice(0, 5)" :key="due.id"><button type="button" @click="building = { project: due.row, templates: false, [due.kind === 'BILL' ? 'sale' : 'upkeep']: true }"><b>{{ dueTitle(dueWords[due.kind], due.title) }}</b><span>{{ due.row.name }}</span><span>{{ due.dueOn }}</span><em class="left" :class="{ over: due.days <= 0 }">{{ daysText(due.days) }}</em></button></li></ul>
        <button v-if="dues.length > 5" type="button" class="more" @click="allDues = !allDues">{{ allDues ? '只看前 5 项' : `查看全部 ${dues.length} 项` }}</button></section>
      <div v-if="answer.projects.length" class="project-library-toolbar">
        <div class="project-scope-tabs" role="group" aria-label="查看范围"><button v-for="[key, title] in ([['ALL', '全部'], ['MINE', '我建的'], ['TEAM', '共享给团队的'], ['RETIRED', '已退役']] as const)" v-show="key === 'TEAM' ? answer.team : key !== 'RETIRED' || answer.projects.some(row => row.retiredOn)" :key="key" type="button" :aria-pressed="whose === key" @click="whose = key">{{ title }}</button></div>
        <label class="project-search-label">查找<input v-model="words" type="search" maxlength="40" placeholder="名称、编号或地址" data-record-search></label>
      </div>
      <p v-if="!answer.projects.length" class="card" data-record-empty>还没有项目档案。点“新建项目档案”开始，也可以在电力地图上点一个位置，在那里建项目。</p>
      <p v-else-if="!rows.length" class="card">没有符合条件的项目。</p>
      <ul class="cards">
        <li v-for="row in rows.slice(0, shown)" :key="row.id" class="card" :data-record="row.id">
          <header><h2>{{ row.name }}</h2><span v-if="row.shared" class="tag" data-record-shared>共享给团队</span><span v-if="!row.mine" class="tag plain">同事的项目</span><span v-if="row.retiredOn" class="tag plain" data-record-retired>已退役</span><button v-if="row.canChange" type="button" data-record-edit @click="edit(row)">修改</button></header>
          <p class="soft">{{ row.code }}　{{ kindNames[row.kind] }}</p>
          <p v-if="row.retiredOn" class="soft">{{ row.retiredOn }} 退役{{ row.retiredReason ? `：${row.retiredReason}` : '' }}。只能查看，不能修改。</p>
          <dl><div><dt>地址</dt><dd>{{ row.place || '未填写' }}{{ row.longitude === null ? '（还没有在地图上选位置）' : '' }}</dd></div><div><dt>容量</dt><dd>{{ sizeText(row) || '未填写' }}</dd></div></dl>
          <ol class="stages" :aria-label="`${row.name}的阶段`"><li v-for="(item, i) in stageTitles" :key="item.key" :class="{ open: opened(row, item.key) }" :data-stage="item.key">
            <b>{{ i + 1 }} {{ item.title }}</b>
            <span v-if="opened(row, item.key)">{{ day(opened(row, item.key)!.openedAt) }}<em v-if="opened(row, item.key)!.late">后补</em></span>
            <button v-else-if="row.canChange" type="button" :disabled="busy" :aria-label="`开通${item.title}`" @click="asking = `${row.id}:${item.key}`">开通</button><span v-else>未开通</span></li></ol>
          <div v-if="buildPort" class="actions"><button v-if="openHall && hall.overview && (inHall(row) || row.canChange && !row.retiredOn)" type="button" data-record-hall @click="inHall(row) ? openHall({ listing: inHall(row)!.id }) : openHall({ project: { id: row.id, name: row.name } })">{{ inHall(row) ? '在大厅里' : '进入大厅' }}</button><button type="button" data-record-build @click="building = { project: row, templates: false }">工程记录</button><button type="button" data-record-orders @click="building = { project: row, templates: false, orders: true }">运维工单<em v-if="row.openOrders && !row.retiredOn" class="count" :aria-label="`${row.openOrders} 个没有完成`">{{ row.openOrders }}</em></button><button type="button" data-record-upkeep @click="building = { project: row, templates: false, upkeep: true }">设备和到期<em v-if="dueCount(row.id)" class="count" :aria-label="`${dueCount(row.id)} 项即将到期`">{{ dueCount(row.id) }}</em></button><button type="button" data-record-sale @click="building = { project: row, templates: false, sale: true }">电费结算<em v-if="dueCount(row.id, true)" class="count" :aria-label="`${dueCount(row.id, true)} 张电费单没有收齐`">{{ dueCount(row.id, true) }}</em></button><button type="button" data-record-review @click="building = { project: row, templates: false, review: true }">后评估</button><template v-if="row.canChange || row.mine"><button type="button" data-record-green @click="building = { project: row, templates: false, green: true }">绿证</button><button type="button" data-record-pack @click="building = { project: row, templates: false, pack: true }">融资资料</button></template></div>
          <div v-if="row.mine" class="actions quiet"><template v-if="row.retiredOn"><button type="button" data-reopen @click="ask(`${row.id}:reopen`)">重新启用</button></template>
            <template v-else><button type="button" data-transfer @click="ask(`${row.id}:transfer`)">转让</button><button type="button" data-retire @click="askRetire(row)">退役</button></template>
            <small v-if="row.transferUntil">转让码有效到 {{ day(row.transferUntil) }}</small></div>
          <div v-if="asking === `${row.id}:transfer`" class="ask" data-transfer-asking>
            <template v-if="code?.project === row.id"><span>转让码：<b class="code" data-transfer-code>{{ code.code }}</b><br>只显示这一次，请现在复制发给对方。对方在“项目档案 → 接收项目”里填写，7 天内有效，只能用一次。</span><button type="button" class="library-primary" @click="copy">{{ copied ? '已复制' : '复制' }}</button><button type="button" @click="asking = ''; code = null">好了</button></template>
            <template v-else><span>对方接收后，这个项目的全部记录、设备清单和云端还保存着的文件都归对方，您{{ row.shared ? '和团队' : '' }}不能再查看。云端已经清理的文件只在您自己的电脑上，请另外交给对方。{{ row.transferUntil ? '重新生成后，原来的转让码作废。' : '' }}</span>
              <button type="button" class="library-primary" :disabled="busy" data-transfer-sure @click="offer(row)">{{ row.transferUntil ? '重新生成转让码' : '生成转让码' }}</button><button v-if="row.transferUntil" type="button" :disabled="busy" data-transfer-withdraw @click="call('DELETE', `/${row.id}/transfer`, undefined, '转让码已撤回，不能再用。')">撤回转让码</button><button type="button" @click="asking = ''">取消</button></template></div>
          <form v-if="asking === `${row.id}:retire`" class="ask" data-retire-asking @submit.prevent="call('PUT', `/${row.id}/retired`, { retiredOn: closing.day, reason: closing.reason.trim() }, `「${row.name}」已退役，可以在“已退役”里查看。`)">
            <span>退役后只能查看：不能新建工单、上传文件，也不再提醒。记录都会保留，以后可以重新启用。</span><label>退役日期<input v-model="closing.day" type="date" required data-retire-day></label><label>原因<input v-model="closing.reason" maxlength="200" placeholder="可以不填" data-retire-reason></label>
            <button type="submit" class="library-primary" :disabled="busy || !closing.day" data-retire-sure>确定退役</button><button type="button" @click="asking = ''">取消</button></form>
          <p v-if="asking === `${row.id}:reopen`" class="ask">重新启用「{{ row.name }}」吗？启用后可以继续修改和上传，也会继续提醒。<button type="button" class="library-primary" :disabled="busy" data-reopen-sure @click="reopen(row)">重新启用</button><button type="button" @click="asking = ''">取消</button></p>
          <template v-for="item in stageTitles" :key="item.key"><p v-if="asking === `${row.id}:${item.key}`" class="ask" data-record-asking>开通「{{ item.title }}」吗？开通后不能取消。{{ comesLate(item.key, row.stages) ? '后面的阶段已经开通，这一步会标为“后补”。' : '' }}
            <button type="button" class="library-primary" :disabled="busy" data-record-sure @click="openStage(row, item.key, item.title)">开通</button><button type="button" @click="asking = ''">取消</button></p></template>
        </li>
      </ul>
      <button v-if="rows.length > shown" type="button" @click="shown += 30">再显示 {{ Math.min(30, rows.length - shown) }} 个</button>
      <section v-if="answer.transfers?.length" class="card" data-transfers><h2>转让记录</h2><ul class="log"><li v-for="row in answer.transfers" :key="row.id"><b>{{ row.project }}</b><span>{{ row.code }}</span><span>{{ row.given ? '您' : row.from || '已注销的用户' }} 转给 {{ row.given ? row.to || '已注销的用户' : '您' }}</span><span>{{ day(row.at) }}</span></li></ul></section>
    </template>
  </div>
</template>

<style scoped>
.records { display: grid; gap: 12px; }
.records .library-heading, .records p, .records h2, .records .project-library-toolbar, .records .library-guest-access { margin: 0; }
h2 { min-width: 0; font-size: 1.05rem; overflow-wrap: anywhere; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 26rem), 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.card { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 12px; background: #fff; }
.card header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; } .card header button { margin-left: auto; }
.tag { padding: 1px 8px; font-size: 12px; color: #1b6b3a; background: #e6f4ea; border-radius: 6px; } .tag.plain { color: #42566b; background: #eef3f7; }
.soft, small, dt { color: #5a6b7f; } small { font-size: 12px; }
dl { display: grid; gap: 4px; margin: 0; } dl div { display: flex; gap: 10px; } dt { flex: none; } dd { margin: 0; overflow-wrap: anywhere; }
.stages { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 0; padding: 0; list-style: none; }
.stages li { display: grid; gap: 4px; align-content: start; padding: 8px; font-size: 12px; color: #5a6b7f; border-top: 3px solid #d3deea; background: #f6f9fc; border-radius: 0 0 8px 8px; }
.stages .open { color: #14472a; border-top-color: #2f8f5b; background: #eef8f1; } .stages b { font-size: 13px; }
.stages button { justify-self: start; } .stages em { display: inline-block; margin-left: 6px; white-space: nowrap; padding: 0 5px; font-style: normal; color: #7a4a05; background: #fdeecf; border-radius: 4px; }
.count { display: inline-block; min-width: 20px; margin-left: 6px; padding: 0 5px; font-size: 12px; font-style: normal; text-align: center; color: #7a4a05; background: #fdeecf; border-radius: 10px; }
.dues { display: grid; margin: 0; padding: 0; list-style: none; } .dues button { display: flex; flex-wrap: wrap; gap: 2px 14px; align-items: center; width: 100%; min-height: 36px; padding: 4px 0; font: inherit; color: #5a6b7f; text-align: left; background: none; border: 0; border-bottom: 1px solid #e6edf4; border-radius: 0; cursor: pointer; } .dues b { color: #16263a; } .dues button:hover b { color: #245ba7; text-decoration: underline; } .more { justify-self: start; }
.left { margin-left: auto; font-style: normal; color: #7a4a05; } .left.over { color: #b42318; }
.quiet button { color: #5a6b7f; } .ask span { flex: 1 1 100%; } .ask label { display: flex; gap: 6px; align-items: center; color: #2b465f; } .ask input { min-width: 0; min-height: 34px; padding: 0 10px; font: inherit; color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; } .code { font-size: 1.2rem; letter-spacing: .12em; user-select: all; }
.log { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; } .log li { display: flex; flex-wrap: wrap; gap: 2px 14px; color: #5a6b7f; } .log b { color: #16263a; }
.ask, .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; } .ask { padding: 8px 10px; background: #f0f5fa; border-radius: 8px; }
.form { gap: 14px; } .form > label:not(.tick) { display: grid; grid-template-columns: 9em minmax(0, 28em); gap: .5em; align-items: center; color: #2b465f; }
.form :is(input:not([type=radio], [type=checkbox]), select) { min-height: 36px; padding: 0 10px; font: inherit; color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; }
.form .place { margin: 0; }
fieldset { margin: 0; padding: 0; border: 0; } legend { margin-bottom: 6px; padding: 0; color: #2b465f; }
.choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 8px; margin-bottom: 6px; }
.choice, .tick { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; } .choice { padding: 10px 12px; border: 1px solid #c9dbee; border-radius: 10px; } .choice.chosen { border-color: #245ba7; background: #eaf3fc; }
.choice small, .tick small { display: block; }
.sizes { display: flex; flex-wrap: wrap; gap: 12px; } .sizes label { display: grid; gap: 4px; color: #2b465f; }
.check { padding: 8px 10px; color: #6b4a00; background: #fff8e6; border-radius: 8px; } .fault { color: #b42318; } .done { color: #1b6b3a; }
@media (max-width: 640px) { .form > label:not(.tick) { grid-template-columns: 1fr; } .stages { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
