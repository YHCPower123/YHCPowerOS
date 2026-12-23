<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import ModelFilePicker, { type PickedModel } from '../../../../packages/ui-components/src/model3d/ModelFilePicker.vue';
import ModelSides from '../../../../packages/ui-components/src/model3d/ModelSides.vue';
import { bytesText, mergeLibrary, modelGroups, sizeText, type LibraryModel, type ModelChange } from '../../../../packages/ui-components/src/model3d/library';
import { fetchModelFile, fetchModelInterior, fetchShippedLibrary, thumbUrl, uploadModelFile, type ModelLibraryRule } from '../api/models3d';
import { productApi } from '../api/products';
import FilterRow from '../components/filters/FilterRow.vue';
import ListPager from '../components/ListPager.vue';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { useCalculationRule } from '../lib/calculationRuleDraft';

const emit = defineEmits<{ guard: [value: boolean] }>();
// Empty fields are left out, so that a change that is undone looks like no change.
const copy = (value: ModelLibraryRule): ModelLibraryRule => ({ models: value.models.map(row =>
  Object.fromEntries(Object.entries(row).filter(([key, item]) => key === 'id' || (item !== null && item !== false))) as unknown as ModelChange) });
const ruleGuard = ref(false), editing = shallowRef<LibraryModel | null>(null), adding = ref(false), working = ref(false);
const rule = useCalculationRule('MODELS_3D', copy, copy, value => { ruleGuard.value = value; },
  { drafted: '发布后用户才能看到。', published: '桌面端和网页端几分钟内更新，只下载有变化的模型。' });
watch([ruleGuard, working], () => emit('guard', ruleGuard.value || working.value));
onUnmounted(() => emit('guard', false));

const shipped = shallowRef<LibraryModel[]>([]), error = ref('');
const changes = computed(() => (rule.form as ModelLibraryRule | null)?.models ?? []);
const models = computed(() => mergeLibrary(shipped.value, changes.value)
  .sort((left, right) => modelGroups.indexOf(left.group as never) - modelGroups.indexOf(right.group as never)));
const changed = computed(() => new Set(changes.value.map(row => row.id)));
const group = ref(''), search = ref(''), page = ref(0);
const groups = computed(() => [{ value: '', label: `全部 ${models.value.length}` }, ...modelGroups.flatMap(name => {
  const count = models.value.filter(model => model.group === name).length;
  return count ? [{ value: name, label: `${name} ${count}` }] : [];
})]);
const matched = computed(() => {
  const text = search.value.trim().toLowerCase();
  return models.value.filter(model => (!group.value || model.group === group.value)
    && (!text || [model.id, model.name, ...model.products].some(value => value.toLowerCase().includes(text))));
});
const shown = computed(() => matched.value.slice(page.value * 24, (page.value + 1) * 24));
watch([group, search], () => { page.value = 0; });
const total = computed(() => models.value.reduce((sum, model) => sum + model.bytes, 0));
onMounted(async () => { try { shipped.value = await fetchShippedLibrary(); } catch (reason) { error.value = (reason as Error).message; } });

const editor = useTemplateRef<HTMLElement>('editor');
watch(editing, value => { if (value) void nextTick(() => editor.value?.scrollIntoView?.({ block: 'start' })); });
const name = ref(''), kind = ref<string>('其他'), products = ref<string[]>([]), picked = shallowRef<PickedModel | null>(null), replacing = ref(false);
function edit(model: LibraryModel) {
  adding.value = false; editing.value = model; replacing.value = false; picked.value = null; error.value = '';
  name.value = model.name; kind.value = model.group; products.value = [...model.products]; found.value = []; productSearch.value = '';
}
function add() {
  adding.value = true; replacing.value = true; picked.value = null; error.value = '';
  editing.value = { id: '', name: '', group: '其他', file: '', bytes: 0, size: [0, 0, 0], floor: 0, products: [] };
  name.value = ''; kind.value = group.value || '其他'; products.value = []; found.value = []; productSearch.value = '';
}
function onPicked(value: PickedModel | null) { picked.value = value; if (value && !name.value.trim()) name.value = value.name; }

const productSearch = ref(''), found = shallowRef<{ productId: string; name: string }[]>([]), names = ref<Record<string, string>>({});
async function findProducts() {
  working.value = true; error.value = '';
  try {
    const result = await productApi('CN').list({ search: productSearch.value.trim(), limit: 20 });
    found.value = result.items.map(row => ({ productId: row.productId, name: row.draft.name }));
    for (const row of found.value) names.value[row.productId] = row.name;
    if (!found.value.length) error.value = '没有找到这个产品。';
  } catch (reason) { error.value = (reason as Error).message; }
  finally { working.value = false; }
}
const otherUser = (product: string) => models.value.find(model => model.id !== editing.value?.id && !model.hidden && model.products.includes(product));

const put = (change: ModelChange) => {
  const form = rule.form as ModelLibraryRule, rows = form.models.filter(row => row.id !== change.id);
  // A product shows one model: it leaves the model it had before.
  const taken = new Set(change.hidden ? [] : change.products ?? []);
  form.models = [...rows.map(row => row.products?.some(id => taken.has(id)) ? { ...row, products: row.products.filter(id => !taken.has(id)) } : row), change];
};
/** Only what differs from the shipped model is kept. */
function difference(id: string, next: { name: string; group: string; products: string[]; hidden: boolean }, file: Partial<ModelChange>): ModelChange | null {
  const base = shipped.value.find(model => model.id === id);
  const result: ModelChange = { id, ...file };
  if (next.name !== base?.name) result.name = next.name;
  if (next.group !== base?.group) result.group = next.group;
  if (!base || next.products.join('\n') !== base.products.join('\n')) result.products = next.products;
  if (next.hidden) result.hidden = true;
  return Object.keys(result).length > 1 ? result : null;
}
const ownFile = (id: string): Partial<ModelChange> => {
  const row = changes.value.find(item => item.id === id);
  return row?.file ? { file: row.file, thumb: row.thumb!, bytes: row.bytes!, size: row.size!, floor: row.floor! } : {};
};
async function keep() {
  if (!editing.value || !name.value.trim() || (adding.value && !picked.value)) return;
  working.value = true; error.value = '';
  try {
    const id = editing.value.id || `m-${crypto.randomUUID()}`;
    let file = ownFile(id);
    if (picked.value) {
      const [model, thumb] = await Promise.all([uploadModelFile(picked.value.data), uploadModelFile(picked.value.thumb)]);
      file = { ...model, thumb: thumb.file, size: picked.value.size, floor: picked.value.floor };
    }
    const change = difference(id, { name: name.value.trim(), group: kind.value, products: products.value, hidden: !!editing.value.hidden }, file);
    if (change) put(change); else (rule.form as ModelLibraryRule).models = changes.value.filter(row => row.id !== id);
    editing.value = null;
  } catch (reason) { error.value = (reason as Error).message; }
  finally { working.value = false; }
}
function hide(model: LibraryModel, hidden: boolean) {
  const change = difference(model.id, { name: model.name, group: model.group, products: [...model.products], hidden }, ownFile(model.id));
  if (change) put(change); else (rule.form as ModelLibraryRule).models = changes.value.filter(row => row.id !== model.id);
  editing.value = null;
}
const isShipped = (id: string) => shipped.value.some(model => model.id === id);
function undo(id: string) { (rule.form as ModelLibraryRule).models = changes.value.filter(row => row.id !== id); editing.value = null; }
</script>

<template>
  <div class="rule-panel" data-models-3d>
    <p v-if="error && !editing" class="notice error" role="alert">{{ error }}</p>
    <RuleStatus :rule="rule" />
    <template v-if="rule.state && rule.form && shipped.length">
      <section v-if="editing" ref="editor" class="card" data-model-editor>
        <h3>{{ adding ? '新增模型' : editing.name }}</h3>
        <div class="editor-columns">
          <div>
            <ModelFilePicker v-if="replacing" :busy="working" @picked="onPicked" />
            <ModelSides v-else :load="() => fetchModelFile(editing!)" :model-key="editing.file" :label="editing.name" :interior="editing.interior" :load-interior="fetchModelInterior" :topology="editing.topology" :section="editing.section" />
            <p v-if="!replacing" class="muted">{{ sizeText(editing.size) }}，{{ bytesText(editing.bytes) }}</p>
            <button v-if="!adding" type="button" class="quiet" :disabled="working" @click="replacing = !replacing; picked = null">{{ replacing ? '保留原来的模型' : '换一个模型文件' }}</button>
          </div>
          <form class="fields-column" @submit.prevent="keep">
            <label>名称<input v-model="name" maxlength="60" required data-model-name></label>
            <label>类别<select v-model="kind"><option v-for="item in modelGroups" :key="item">{{ item }}</option></select></label>
            <div>
              <strong>哪些产品用它</strong>
              <ul v-if="products.length" class="bound"><li v-for="(id, index) in products" :key="id">{{ names[id] ? `${names[id]}（${id}）` : id }}<button type="button" class="quiet" @click="products.splice(index, 1)">移除</button></li></ul>
              <p v-else class="muted">还没有产品用它。</p>
              <div class="find"><input v-model="productSearch" maxlength="80" placeholder="产品名称或编号" aria-label="查找产品" @keydown.enter.prevent="findProducts"><button type="button" class="quiet" :disabled="working || !productSearch.trim()" @click="findProducts">查找</button></div>
              <ul v-if="found.length" class="bound"><li v-for="row in found" :key="row.productId"><span>{{ row.name }}（{{ row.productId }}）<small v-if="otherUser(row.productId)">现在用的是：{{ otherUser(row.productId)!.name }}</small></span>
                <button type="button" class="quiet" :disabled="products.includes(row.productId)" @click="products.push(row.productId)">{{ products.includes(row.productId) ? '已添加' : '添加' }}</button></li></ul>
            </div>
            <p v-if="error" class="notice error" role="alert">{{ error }}</p>
            <div class="actions"><button :disabled="working || !name.trim() || (adding && !picked) || (replacing && !picked)" data-keep-model>{{ working ? '正在上传…' : '确定' }}</button>
              <button type="button" class="quiet" :disabled="working" @click="editing = null">取消</button>
              <button v-if="!adding" type="button" class="quiet" :disabled="working" data-hide-model @click="hide(editing, !editing.hidden)">{{ editing.hidden ? '重新启用' : '停用' }}</button>
              <button v-if="!adding && changed.has(editing.id)" type="button" class="quiet" :disabled="working" @click="undo(editing.id)">{{ isShipped(editing.id) ? '恢复成系统自带的' : '删除' }}</button></div>
            <p class="muted">点“确定”后还要保存草稿，再发布。</p>
          </form>
        </div>
      </section>

      <RuleActions :rule="rule" effect="发布后，桌面端和网页端几分钟内换成新的模型，只下载有变化的部分。已保存的效果图不变。" />

      <section class="card">
        <form class="list-toolbar" @submit.prevent><label>查找模型<input v-model="search" type="search" maxlength="80" placeholder="名称、产品编号" data-model-search></label>
          <button type="button" class="list-toolbar-end" data-add-model :disabled="working" @click="add">新增模型</button></form>
        <FilterRow label="类别" :options="groups" :model-value="group" @update:model-value="group = $event" />
        <ul class="models">
          <li v-for="model in shown" :key="model.id"><button type="button" :class="{ off: model.hidden }" :data-model="model.id" :disabled="working" @click="edit(model)">
            <img :src="thumbUrl(model)" alt="" width="160" height="120" loading="lazy">
            <strong>{{ model.name }}</strong><small>{{ sizeText(model.size) }}</small><small>{{ model.products.length ? `${model.products.length} 个产品在用` : '没有产品在用' }}，{{ bytesText(model.bytes) }}</small>
            <span v-if="model.hidden" class="tag">已停用</span><span v-else-if="changed.has(model.id)" class="tag">改过</span></button></li>
        </ul>
        <p v-if="!shown.length" class="muted">没有符合条件的模型。</p>
        <ListPager v-model="page" :total="matched.length" :page-size="24" unit="个模型" />
        <p class="muted">全部模型共 {{ bytesText(total) }}。</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.models { display: grid; grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr)); gap: .75rem; margin: 1rem 0; padding: 0; list-style: none; }
.rule-panel .models button { position: relative; display: grid; gap: .2rem; width: 100%; height: 100%; min-height: 0; padding: .6rem; color: var(--yhc-text); text-align: left; background: var(--yhc-surface); border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); }
.rule-panel .models button:hover { border-color: var(--yhc-blue-700); }
.models img { width: 100%; height: auto; background: #eef3f5; border-radius: 8px; }
.models .off img, .models .off strong { opacity: .45; }
.models small { color: var(--yhc-text-muted); }
.models .tag { position: absolute; top: .9rem; right: .9rem; }
.editor-columns { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 1.25rem; }
.fields-column { display: grid; gap: .9rem; align-content: start; }
.fields-column label { display: grid; gap: .35rem; font-size: .9rem; }
.bound { display: grid; gap: .3rem; max-height: 14rem; margin: .5rem 0; padding: 0; overflow: auto; list-style: none; }
.bound li { display: flex; gap: .6rem; align-items: center; justify-content: space-between; }
.bound small { display: block; color: var(--yhc-text-muted); }
.rule-panel .bound button { min-height: 0; padding: .2rem .6rem; }
.find { display: flex; gap: .5rem; }
@media (max-width: 60rem) { .editor-columns { grid-template-columns: 1fr; } }
</style>
