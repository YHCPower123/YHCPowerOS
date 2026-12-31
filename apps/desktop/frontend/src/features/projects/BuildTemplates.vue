<script setup lang="ts">
import { reactive, ref, shallowRef } from 'vue';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import { buildFault, fieldsFrom, type BuildField, type BuildPort, type BuildTemplate, type BuildTemplates, type TemplateStep, type TemplateUse } from '../../application/buildRecords';

/** The templates of the platform to look at and to copy, and those of the own team to change. */
const props = defineProps<{ port: BuildPort }>();
const groups: readonly { use: TemplateUse; title: string; about: string }[] = [{ use: 'BUILD', title: '工程记录用的模板', about: '项目开工时选一套' }, { use: 'ORDER', title: '运维工单用的模板', about: '新建工单时选一套' }];
defineEmits<{ back: [] }>();
type Row = { name: string; hint: string; mark: '' | 'SIGN' | 'GRID'; photos: boolean; fields: string; before: readonly BuildField[] };
const answer = shallowRef<BuildTemplates | null>(null), busy = ref(false), fault = ref(''), done = ref(''), dropping = ref('');
const form = ref<{ id: string; use: TemplateUse; name: string; kind: BuildTemplate['kind']; steps: Row[] } | null>(null);

async function run(work: () => Promise<BuildTemplates>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = '';
  try { answer.value = await work(); done.value = said; return true; }
  catch (reason) { fault.value = buildFault(reason); return false; }
  finally { busy.value = false; }
}
const blank = (): Row => ({ name: '', hint: '', mark: '', photos: true, fields: '完成日期、现场负责人、情况说明', before: [] });
function open(from: BuildTemplate, copy: boolean) {
  fault.value = done.value = dropping.value = '';
  form.value = reactive({ id: copy ? '' : from.id, use: from.use, name: copy ? `我们的${from.name}`.slice(0, 40) : from.name, kind: from.kind,
    steps: from.steps.map(step => ({ name: step.name, hint: step.hint, mark: step.mark ?? '', photos: step.photos, fields: step.fields.map(field => field.label).join('、'), before: step.fields } satisfies Row)) });
}
const move = (rows: Row[], index: number, by: number) => { const [row] = rows.splice(index, 1); rows.splice(index + by, 0, row!); };
async function save() {
  const now = form.value;
  if (!now) return;
  const name = now.name.trim(), steps = now.steps.map((row): TemplateStep => ({ name: row.name.trim(), hint: row.hint.trim(), mark: row.mark || null, photos: row.photos, fields: fieldsFrom(row.fields, row.before) }));
  if (!name || steps.some(step => !step.name)) { fault.value = '请填写模板名称和每个环节的名称。'; return; }
  if (await run(() => props.port.templates(now.id ? 'PUT' : 'POST', now.id || undefined, { name, kind: now.kind, use: now.use, steps }), '已保存。已经在用的项目和工单不受影响，新的可以选它。')) form.value = null;
}
void run(() => props.port.templates());
</script>

<template>
  <div class="templates" data-build-templates>
    <header class="library-heading"><div><h1>工程模板</h1><p>开工或新建工单时选一套模板，环节会复制过去。每个环节都可以上传您自己的表格文件（Word、Excel、PDF），不必改模板。</p></div>
      <button type="button" data-templates-back @click="form ? form = null : $emit('back')">返回</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }}</p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <form v-if="form" class="card" data-template-form novalidate @submit.prevent="save">
      <h2>{{ form.id ? '修改团队模板' : '新增团队模板' }}</h2>
      <div class="pair"><label>模板名称<input v-model="form.name" maxlength="40" data-template-name></label>
        <label v-if="form.use === 'BUILD'">项目类型<select v-model="form.kind"><option v-for="(title, key) in kindNames" :key="key" :value="key">{{ title }}</option></select></label></div>
      <h3>环节（按先后排列）</h3>
      <ol class="steps"><li v-for="(row, index) in form.steps" :key="index" data-template-step>
        <div class="pair"><label>环节名称<input v-model="row.name" maxlength="40"></label>
          <label>给现场人员的提示<input v-model="row.hint" maxlength="200" placeholder="可以不填"></label>
          <label>表格里要填的内容<input v-model="row.fields" maxlength="400"><small>用顿号隔开；名称里有“日期”的按日期填</small></label>
          <label>这个环节是<select v-model="row.mark"><option value="">普通环节</option><option value="SIGN">合同签署（上传签字盖章件）</option><option value="GRID">并网验收</option></select></label>
          <label class="tick"><input v-model="row.photos" type="checkbox">需要现场照片</label></div>
        <div class="actions"><button type="button" :disabled="index === 0" @click="move(form.steps, index, -1)">上移</button><button type="button" :disabled="index === form.steps.length - 1" @click="move(form.steps, index, 1)">下移</button>
          <button type="button" :disabled="form.steps.length === 1" @click="form.steps.splice(index, 1)">去掉这个环节</button></div></li></ol>
      <div class="actions"><button type="button" :disabled="form.steps.length >= 40" data-template-add-step @click="form.steps.push(blank())">加一个环节</button></div>
      <div class="actions"><button type="submit" class="library-primary" :disabled="busy">{{ busy ? '正在保存…' : '保存' }}</button><button type="button" :disabled="busy" @click="form = null">取消</button></div>
    </form>
    <p v-else-if="!answer && busy" role="status">正在读取…</p>
    <template v-else-if="answer">
      <p v-if="!answer.canKeepOwn" class="soft">团队负责人和管理员可以复制一套，改成团队自己的模板。</p>
      <section v-for="group in groups" :key="group.use" class="group" :data-template-group="group.use"><h2>{{ group.title }}<small>{{ group.about }}</small></h2>
      <ul class="cards"><li v-for="row in answer.templates.filter(item => item.use === group.use)" :key="row.id" class="card" :data-template="row.id">
        <header><h3>{{ row.name }}</h3><span class="tag" :class="{ plain: !row.own }">{{ row.own ? '团队的模板' : '平台模板' }}</span></header>
        <p class="soft">{{ row.use === 'BUILD' ? `${kindNames[row.kind]}，` : '' }}{{ row.steps.length }} 个环节</p>
        <p>{{ row.steps.map(step => step.name).join(' → ') }}</p>
        <div v-if="answer.canKeepOwn" class="actions"><button type="button" data-template-copy @click="open(row, true)">复制成团队的</button>
          <template v-if="row.own"><button type="button" data-template-edit @click="open(row, false)">修改</button>
            <template v-if="dropping === row.id">确定删除吗？<button type="button" :disabled="busy" data-template-sure @click="run(() => port.templates('DELETE', row.id), '已删除。已经在用的项目和工单不受影响。')">删除</button><button type="button" @click="dropping = ''">取消</button></template>
            <button v-else type="button" @click="dropping = row.id">删除</button></template></div></li></ul></section>
    </template>
  </div>
</template>

<style scoped>
.templates { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; } .library-heading, p, h2, h3 { margin: 0; } h2 { font-size: 1.05rem; } h3 { font-size: 1rem; }
.cards, .steps { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; } .cards { grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); }
.card, .steps li { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 12px; background: #fff; } .steps li { background: #f8fafc; }
.card header, .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tag { padding: 1px 8px; font-size: 12px; color: #1b6b3a; background: #e6f4ea; border-radius: 6px; } .tag.plain { color: #42566b; background: #eef3f7; }
.group { display: grid; gap: 8px; } .group h2 small { margin-left: 10px; font-weight: 400; }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: 10px; align-items: start; } .pair label { display: grid; gap: 4px; color: #2b465f; } .pair .tick { display: flex; align-items: center; gap: 8px; }
input:not([type=checkbox]), select { box-sizing: border-box; width: 100%; min-width: 0; min-height: 36px; padding: 0 10px; font: inherit; color: #16263a; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; }
.soft, small { color: #5a6b7f; } .fault { color: #b42318; } .done { color: #1b6b3a; }
</style>
