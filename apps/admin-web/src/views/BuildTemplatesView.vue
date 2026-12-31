<script setup lang="ts">
import { onMounted, reactive, ref, shallowRef } from 'vue';
import { buildTemplates, projectKinds, type BuildTemplate, type TemplateStep, type TemplateUse } from '../api/buildTemplates';
import { day } from '../lib/displayText';

/** The platform's templates for 工程记录. A project copies the steps when its work begins; later changes here do not touch it. */
type Row = { name: string; hint: string; mark: '' | 'SIGN' | 'GRID'; photos: boolean; fields: string };
const groups: readonly { use: TemplateUse; title: string; about: string }[] = [
  { use: 'BUILD', title: '工程记录', about: '项目开工时，用户从这里选一套，环节会复制到项目里。' },
  { use: 'ORDER', title: '运维工单', about: '用户新建巡检、清洗、维修等工单时，从这里选一套。' }];
const saved = shallowRef<BuildTemplate[] | null>(null), error = ref(''), done = ref(''), busy = ref(false), dropping = ref('');
const form = reactive({ id: '', name: '', kind: 'CI', use: 'BUILD' as TemplateUse, steps: [] as Row[] }), editing = ref(false);

async function run(work: () => Promise<BuildTemplate[]>, said = '') {
  if (busy.value) return false;
  busy.value = true; error.value = ''; done.value = '';
  try { saved.value = await work(); done.value = said; return true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; return false; }
  finally { busy.value = false; }
}
const blank = (): Row => ({ name: '', hint: '', mark: '', photos: true, fields: '完成日期、现场负责人、情况说明' });
function open(use: TemplateUse, template?: BuildTemplate) {
  Object.assign(form, { id: template?.id ?? '', name: template?.name ?? '', kind: template?.kind ?? (use === 'ORDER' ? 'MIXED' : 'CI'), use,
    steps: template ? template.steps.map(step => ({ name: step.name, hint: step.hint, mark: step.mark ?? '', photos: step.photos, fields: step.fields.map(field => field.label).join('、') })) : [blank()] });
  editing.value = true; done.value = error.value = '';
}
const move = (index: number, by: number) => { const [row] = form.steps.splice(index, 1); form.steps.splice(index + by, 0, row!); };
// A label with 日期 in it is a date, everything else plain text: enough for forms that are filled in on site.
const steps = (): TemplateStep[] => form.steps.map(row => ({ name: row.name.trim(), hint: row.hint.trim(), mark: row.mark || null, photos: row.photos,
  fields: [...new Set(row.fields.split(/[、，,]/).map(label => label.trim()).filter(Boolean))].slice(0, 20).map(label => ({ label, type: label.includes('日期') ? 'DATE' as const : 'TEXT' as const })) }));
async function save() {
  const input = { name: form.name.trim(), kind: form.kind, use: form.use, steps: steps() };
  if (await run(() => form.id ? buildTemplates.save(form.id, input) : buildTemplates.add(input), '已保存。已经开工的项目不受影响，新的项目和工单用新的环节。')) editing.value = false;
}
const drop = async (id: string) => { if (await run(() => buildTemplates.drop(id), '已删除。已经开工的项目不受影响。')) dropping.value = ''; };
onMounted(() => run(buildTemplates.load));
</script>

<template>
  <div class="rule-panel" data-build-templates>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <form v-if="editing" class="card" data-template-form @submit.prevent="save">
      <h3>{{ form.id ? '修改模板' : '新增模板' }}</h3>
      <div class="fields"><label>模板名称<input v-model="form.name" required maxlength="40"></label>
        <label v-if="form.use === 'BUILD'">项目类型<select v-model="form.kind"><option v-for="(title, key) in projectKinds" :key="key" :value="key">{{ title }}</option></select></label></div>
      <h4>环节（按先后排列）</h4>
      <ol class="steps">
        <li v-for="(row, index) in form.steps" :key="index" data-step>
          <div class="fields"><label>环节名称<input v-model="row.name" required maxlength="40"></label>
            <label>给现场人员的提示<input v-model="row.hint" maxlength="200" placeholder="可以不填"></label>
            <label>表格里要填的内容<input v-model="row.fields" maxlength="400"><small>用顿号隔开；名称里有“日期”的按日期填</small></label>
            <label>这个环节是<select v-model="row.mark"><option value="">普通环节</option><option value="SIGN">合同签署（上传签字盖章件）</option><option value="GRID">并网验收</option></select></label>
            <label class="check"><input v-model="row.photos" type="checkbox">需要现场照片</label></div>
          <div class="actions"><button type="button" class="quiet" :disabled="index === 0" @click="move(index, -1)">上移</button>
            <button type="button" class="quiet" :disabled="index === form.steps.length - 1" @click="move(index, 1)">下移</button>
            <button type="button" class="quiet" :disabled="form.steps.length === 1" @click="form.steps.splice(index, 1)">去掉这个环节</button></div>
        </li>
      </ol>
      <div class="actions"><button type="button" class="quiet" :disabled="form.steps.length >= 40" data-add-step @click="form.steps.push(blank())">加一个环节</button></div>
      <div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" :disabled="busy" @click="editing = false">取消</button></div>
    </form>
    <template v-else-if="saved">
      <section class="card">
        <p class="muted">团队可以在桌面端把模板改成自己的，也可以上传自己的表格。</p>
      </section>
      <template v-for="group in groups" :key="group.use">
      <section class="card" :data-group="group.use"><div class="toolbar-line"><h2>{{ group.title }}</h2><button type="button" class="primary" data-new @click="open(group.use)">新增模板</button></div><p class="muted">{{ group.about }}</p></section>
      <section v-for="template in saved.filter(row => row.use === group.use)" :key="template.id" class="card" data-template>
        <div class="toolbar-line"><h3>{{ template.name }}</h3><span class="muted">{{ template.use === 'BUILD' ? `${projectKinds[template.kind] ?? template.kind} · ` : '' }}{{ template.steps.length }} 个环节 · {{ day(template.updatedAt) }} 修改</span></div>
        <p>{{ template.steps.map(step => step.name).join(' → ') }}</p>
        <div class="actions"><button type="button" class="quiet" data-edit @click="open(template.use, template)">修改</button>
          <template v-if="dropping === template.id">确定删除吗？<button type="button" class="quiet" :disabled="busy" data-sure @click="drop(template.id)">确定</button><button type="button" class="quiet" @click="dropping = ''">取消</button></template>
          <button v-else type="button" class="quiet" @click="dropping = template.id">删除</button></div>
      </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; margin-top: .8rem; }
.steps { display: grid; gap: .8rem; margin: 0; padding-left: 1.4rem; }
.steps li { padding: .6rem .8rem; border: 1px solid var(--yhc-border, #dde5ea); border-radius: 8px; }
.check { display: flex; align-items: center; gap: .4rem; }
small { display: block; color: var(--yhc-text-muted); }
h4 { margin: 1rem 0 .5rem; }
</style>
