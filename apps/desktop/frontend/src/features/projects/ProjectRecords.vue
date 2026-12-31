<script setup lang="ts">
import { computed, inject, nextTick, reactive, ref, shallowRef, watch } from 'vue';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import type { ProjectKind } from '../../../../../../packages/ui-components/src/ledger/types';
import { comesLate, placeOf, projectRecordsKey, recordFault, sizeText, stageTitles, type OpenedStage, type ProjectRecord, type ProjectRecords, type Stage } from '../../application/projectRecords';
import PlaceForm from '../tools/PlaceForm.vue';
import type { Place } from '../tools/projectPlaces';

/** 项目档案: the own projects and those of the team as cards, each with the four stages of its life. */
const props = defineProps<{ /** Begin a new project here (from 电力地图). */ start?: Place | null }>();
const emit = defineEmits<{ signIn: []; started: [] }>();
const port = inject(projectRecordsKey, null);
const answer = shallowRef<ProjectRecords | null>(null), busy = ref(false), fault = ref(''), done = ref('');
const words = ref(''), whose = ref<'ALL' | 'MINE' | 'TEAM'>('ALL'), shown = ref(30), asking = ref('');
let turn = 0;

async function call(method: 'GET' | 'POST' | 'PUT', tail = '', body?: Record<string, unknown>, said = '') {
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
watch(() => port?.value ?? null, () => { turn++; busy.value = false; answer.value = null; form.value = null; asking.value = ''; void call('GET'); });

const rows = computed(() => {
  const text = words.value.trim().toLowerCase();
  return (answer.value?.projects ?? []).filter(row => (whose.value === 'ALL' || (whose.value === 'MINE' ? row.mine : row.shared)) && (!text || [row.name, row.code, row.place, kindNames[row.kind]].some(value => value?.toLowerCase().includes(text))));
});
watch([words, whose], () => { shown.value = 30; });
const opened = (row: ProjectRecord, stage: Stage): OpenedStage | undefined => row.stages.find(item => item.stage === stage);
const day = (value: string) => new Date(value).toLocaleDateString('zh-CN');
const openStage = (row: ProjectRecord, stage: Stage, title: string) => call('POST', `/${row.id}/stages`, { stage }, `「${row.name}」已开通${title}。`);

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
  <div class="records" data-project-records data-web-allow>
    <header class="library-heading">
      <div><h1>项目档案</h1><p>一个项目一份档案，从规划到投运都记在这里。可以从任一阶段开始，再补前后的阶段。</p></div>
      <button v-if="answer && !form" type="button" class="library-primary" data-record-new @click="edit(null)">新建项目档案</button>
    </header>
    <div v-if="!port" class="library-guest-access"><p>登录后可以建立项目档案，并查看团队共享的项目。</p><button type="button" class="library-primary" data-record-sign-in @click="emit('signIn')">登录</button></div>
    <p v-else-if="!answer && !fault" role="status">正在读取…</p>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="call('GET')">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>

    <form v-if="form" class="card form" data-record-form novalidate @submit.prevent="save">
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
      <div v-if="answer.projects.length" class="project-library-toolbar">
        <div class="project-scope-tabs" role="group" aria-label="查看范围"><button v-for="[key, title] in ([['ALL', '全部'], ['MINE', '我建的'], ['TEAM', '共享给团队的']] as const)" v-show="key !== 'TEAM' || answer.team" :key="key" type="button" :aria-pressed="whose === key" @click="whose = key">{{ title }}</button></div>
        <label class="project-search-label">查找<input v-model="words" type="search" maxlength="40" placeholder="名称、编号或地址" data-record-search></label>
      </div>
      <p v-if="!answer.projects.length" class="card" data-record-empty>还没有项目档案。点“新建项目档案”开始，也可以在电力地图上点一个位置，在那里建项目。</p>
      <p v-else-if="!rows.length" class="card">没有符合条件的项目。</p>
      <ul class="cards">
        <li v-for="row in rows.slice(0, shown)" :key="row.id" class="card" :data-record="row.id">
          <header><h2>{{ row.name }}</h2><span v-if="row.shared" class="tag" data-record-shared>共享给团队</span><span v-if="!row.mine" class="tag plain">同事的项目</span><button v-if="row.canChange" type="button" data-record-edit @click="edit(row)">修改</button></header>
          <p class="soft">{{ row.code }}　{{ kindNames[row.kind] }}</p>
          <dl><div><dt>地址</dt><dd>{{ row.place || '未填写' }}{{ row.longitude === null ? '（还没有在地图上选位置）' : '' }}</dd></div><div><dt>容量</dt><dd>{{ sizeText(row) || '未填写' }}</dd></div></dl>
          <ol class="stages" :aria-label="`${row.name}的阶段`"><li v-for="(item, i) in stageTitles" :key="item.key" :class="{ open: opened(row, item.key) }" :data-stage="item.key">
            <b>{{ i + 1 }} {{ item.title }}</b>
            <span v-if="opened(row, item.key)">{{ day(opened(row, item.key)!.openedAt) }}<em v-if="opened(row, item.key)!.late">后补</em></span>
            <button v-else-if="row.canChange" type="button" :disabled="busy" :aria-label="`开通${item.title}`" @click="asking = `${row.id}:${item.key}`">开通</button><span v-else>未开通</span></li></ol>
          <template v-for="item in stageTitles" :key="item.key"><p v-if="asking === `${row.id}:${item.key}`" class="ask" data-record-asking>开通「{{ item.title }}」吗？开通后不能取消。{{ comesLate(item.key, row.stages) ? '后面的阶段已经开通，这一步会标为“后补”。' : '' }}
            <button type="button" class="library-primary" :disabled="busy" data-record-sure @click="openStage(row, item.key, item.title)">开通</button><button type="button" @click="asking = ''">取消</button></p></template>
        </li>
      </ul>
      <button v-if="rows.length > shown" type="button" @click="shown += 30">再显示 {{ Math.min(30, rows.length - shown) }} 个</button>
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
