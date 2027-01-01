<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue';
import { buildFault, orderKinds, orderStates, overdue, type BuildPort, type BuildTemplate, type OrderKind, type OrderState, type WorkOrder, type WorkOrders } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';

/** 运维工单 of one project. Mounted anew for every project and every account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort; /** Inside the energy pages there is no way back to the cards. */ inside?: boolean; /** Opens the form with this in it. */ start?: { kind: OrderKind; title: string } | undefined }>();
const emit = defineEmits<{ back: []; open: [order: string]; templates: []; started: [] }>();
const answer = shallowRef<WorkOrders | null>(null), templates = shallowRef<readonly BuildTemplate[]>([]);
const busy = ref(false), fault = ref(''), done = ref(''), state = ref<OrderState | ''>(''), shown = ref(50);
interface Form { id: string; kind: OrderKind; title: string; plannedOn: string; assignedTo: string; templateId: string }
const form = ref<Form | null>(null);

async function run(work: () => Promise<WorkOrders>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = '';
  try { answer.value = await work(); done.value = said; return true; }
  catch (reason) { fault.value = buildFault(reason); return false; }
  finally { busy.value = false; }
}
const rows = computed(() => (answer.value?.orders ?? []).filter(row => !state.value || row.state === state.value));
const count = (key: OrderState) => answer.value?.orders.filter(row => row.state === key).length ?? 0;

// The template whose name says the kind comes with it.
const fitting = (kind: OrderKind) => (templates.value.find(row => row.name.includes(orderKinds[kind])) ?? templates.value[0])?.id ?? '';
async function create(from?: { kind: OrderKind; title: string }) {
  fault.value = done.value = '';
  try { templates.value = (await props.port.templates()).templates.filter(row => row.use === 'ORDER'); }
  catch (reason) { fault.value = buildFault(reason); return; }
  form.value = reactive<Form>({ id: '', kind: from?.kind ?? 'INSPECT', title: from?.title.slice(0, 60) ?? '', plannedOn: '', assignedTo: '', templateId: fitting(from?.kind ?? 'INSPECT') });
}
function edit(row: WorkOrder) {
  fault.value = done.value = '';
  form.value = reactive<Form>({ id: row.id, kind: row.kind, title: row.title, plannedOn: row.plannedOn ?? '', assignedTo: row.assignedTo ?? '', templateId: '' });
}
const picked = () => { if (form.value && !form.value.id) form.value.templateId = fitting(form.value.kind); };
async function save() {
  const now = form.value;
  if (!now) return;
  const title = now.title.trim() || `${orderKinds[now.kind]}${now.plannedOn ? ` ${now.plannedOn}` : ''}`;
  const body = { kind: now.kind, title, plannedOn: now.plannedOn || null, assignedTo: now.assignedTo || null };
  if (await run(() => now.id ? props.port.orders(props.project.id, 'PUT', now.id, body) : props.port.orders(props.project.id, 'POST', undefined, { ...body, templateId: now.templateId }),
    now.id ? '已保存。' : '工单已建好，点“打开”填写。')) { form.value = null; state.value = ''; }
}
void run(() => props.port.orders(props.project.id)).then(async ok => { const from = props.start; if (from) emit('started'); if (ok && from && !answer.value?.retired) await create(from); });
</script>

<template>
  <div class="orders" data-work-orders>
    <header class="library-heading"><div><h1>运维工单</h1><p>{{ project.name }}　{{ project.code }}　巡检、清洗、维修都在这里留下记录和照片。</p></div>
      <div class="actions"><button v-if="!inside" type="button" data-orders-back @click="emit('back')">返回项目档案</button><button v-if="answer && !form && !answer.retired" type="button" class="library-primary" data-order-new @click="create()">新建工单</button></div></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="run(() => port.orders(project.id))">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <p v-if="!answer && busy" role="status">正在读取…</p>

    <p v-if="answer?.retired" class="card" data-retired>项目已经退役，工单只能查看。</p>
    <form v-if="form" class="card" data-order-form novalidate @submit.prevent="save">
      <h2>{{ form.id ? '修改工单' : '新建工单' }}</h2>
      <div class="pair">
        <label>做什么<select v-model="form.kind" data-order-kind @change="picked"><option v-for="(title, key) in orderKinds" :key="key" :value="key">{{ title }}</option></select></label>
        <label>标题<input v-model="form.title" maxlength="60" placeholder="例如：东侧屋面清洗" data-order-title></label>
        <label>计划哪天做<input v-model="form.plannedOn" type="date" data-order-day><small>可以不填</small></label>
        <label v-if="answer?.people.length">交给谁<select v-model="form.assignedTo" data-order-person><option value="">先不指定</option>
          <option v-if="form.assignedTo && !answer.people.some(row => row.id === form!.assignedTo)" :value="form.assignedTo">原来的人（已不在团队）</option>
          <option v-for="row in answer.people" :key="row.id" :value="row.id">{{ row.name }}{{ row.me ? '（我）' : '' }}</option></select></label>
      </div>
      <fieldset v-if="!form.id"><legend>用哪套模板</legend>
        <div class="choices"><label v-for="row in templates" :key="row.id" class="choice" :class="{ chosen: form.templateId === row.id }"><input v-model="form.templateId" type="radio" name="order-template" :value="row.id"><span><b>{{ row.name }}</b><em v-if="row.own" class="tag">团队的模板</em><small>{{ row.steps.map(step => step.name).join(' → ') }}</small></span></label></div>
        <button type="button" class="plain" data-order-templates @click="emit('templates')">查看和修改模板</button></fieldset>
      <div class="actions"><button type="submit" class="library-primary" :disabled="busy || (!form.id && !form.templateId)">{{ busy ? '正在保存…' : '保存' }}</button><button type="button" :disabled="busy" @click="form = null">取消</button></div>
    </form>

    <template v-else-if="answer">
      <div v-if="answer.orders.length" class="project-library-toolbar"><div class="project-scope-tabs" role="group" aria-label="按进展查看">
        <button type="button" :aria-pressed="!state" @click="state = ''">全部 {{ answer.orders.length }}</button>
        <button v-for="(title, key) in orderStates" :key="key" type="button" :aria-pressed="state === key" :data-order-filter="key" @click="state = key">{{ title }} {{ count(key) }}</button></div></div>
      <p v-if="!answer.orders.length && !answer.retired" class="card">还没有工单。点“新建工单”，选好做什么、哪天做、交给谁；现场人员可以在小程序里拍照填写。</p>
      <p v-else-if="!rows.length && state" class="card">没有{{ orderStates[state as OrderState] }}的工单。</p>
      <ul class="cards"><li v-for="row in rows.slice(0, shown)" :key="row.id" class="card" :data-order="row.id">
        <header><h2>{{ row.title }}</h2><span class="tag" :class="row.state.toLowerCase()">{{ orderStates[row.state] }}</span><span v-if="overdue(row)" class="tag late">已过计划日期</span></header>
        <p class="soft">{{ orderKinds[row.kind] }}{{ row.plannedOn ? `，计划 ${row.plannedOn}` : '' }}{{ row.assignedTo ? `，交给 ${row.person || '已离开的成员'}${row.mine ? '（我）' : ''}` : '，还没有指定人' }}</p>
        <p class="soft">{{ row.done }} / {{ row.steps }} 个环节已完成{{ row.by ? `，${row.by} ${new Date(row.createdAt).toLocaleDateString('zh-CN')} 新建` : '' }}</p>
        <div class="actions"><button type="button" class="library-primary" data-order-open @click="emit('open', row.id)">打开</button><button v-if="row.canChange" type="button" data-order-edit @click="edit(row)">修改</button></div></li></ul>
      <button v-if="rows.length > shown" type="button" @click="shown += 50">再显示 {{ Math.min(50, rows.length - shown) }} 个</button>
    </template>
  </div>
</template>

<style scoped>
.library-heading { flex-wrap: wrap; } .library-heading button { white-space: nowrap; } .project-scope-tabs { flex-wrap: wrap; } .project-scope-tabs button { white-space: nowrap; }
.orders { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; } .library-heading, .project-library-toolbar, p, h2 { margin: 0; } h2 { min-width: 0; font-size: 1.05rem; overflow-wrap: anywhere; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; align-content: start; padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 12px; background: #fff; }
.card header, .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tag { padding: 1px 8px; font-size: 12px; font-style: normal; color: #1b6b3a; background: #e6f4ea; border-radius: 6px; } .tag.todo { color: #42566b; background: #eef3f7; } .tag.doing { color: #7a4a05; background: #fdeecf; } .tag.confirmed { color: #1d4c8f; background: #e5effb; } .tag.late { color: #a13c00; background: #fde8dc; }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: 10px; } .pair label { display: grid; gap: 4px; align-content: start; color: #2b465f; }
input:not([type=radio]), select { box-sizing: border-box; width: 100%; min-width: 0; min-height: 36px; padding: 0 10px; font: inherit; color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; }
fieldset { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 0; border: 0; } legend { margin-bottom: 6px; padding: 0; color: #2b465f; } .plain { justify-self: start; }
.choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 8px; } .choice { display: flex; gap: 8px; padding: 10px 12px; border: 1px solid #c9dbee; border-radius: 10px; cursor: pointer; } .choice.chosen { border-color: #245ba7; background: #eaf3fc; } .choice small { display: block; }
.soft, small { color: #5a6b7f; } small { font-size: 12px; } .fault { color: #b42318; } p.done { color: #1b6b3a; }
</style>
