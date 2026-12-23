<script setup lang="ts">
/** The user's own 3D models, and the platform's as a starting point. */
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import ModelFilePicker, { type PickedModel } from '../../../../../../packages/ui-components/src/model3d/ModelFilePicker.vue';
import { bytesText, modelGroups, sizeText } from '../../../../../../packages/ui-components/src/model3d/library';
import { modelProblem, toBase64, type ProductModel } from '../../application/models3d';
import type { ProductRecord } from '../../application/productCatalog';
import type { ProductWorkflow } from '../../application/productWorkflow';
import { models3d } from '../../infrastructure/models3dBridge';
import ModelPicture from './ModelPicture.vue';
import ProductModelView from './ProductModelView.vue';

const props = defineProps<{ workflow: ProductWorkflow }>();
const emit = defineEmits<{ busy: [value: boolean] }>();
const { own, library, account } = models3d;
const mode = ref<'own' | 'platform'>('own'), working = ref(false), message = ref('');
const group = ref(''), search = ref(''), page = ref(0);
interface Draft { id: string | null; name: string; products: string[]; picked: PickedModel | null; current: ProductModel | null; replacing: boolean }
const draft = ref<Draft | null>(null), looking = shallowRef<ProductModel | null>(null);
watch([draft, working], () => emit('busy', !!draft.value || working.value));
onMounted(() => void models3d.refreshOwn());

const mine = shallowRef<ProductRecord[]>([]), productsRead = ref(false);
async function readProducts() {
  if (productsRead.value) return;
  try { mine.value = (await props.workflow.port.list({ source: 'PERSONAL', limit: 200, offset: 0 })).items; productsRead.value = true; }
  catch { message.value = '暂时无法读取您的产品，可以先保存模型，以后再关联。'; }
}
const productName = (id: string) => mine.value.find(row => row.productId === id)?.draft.name ?? (/^[0-9a-f-]{36}$/.test(id) ? '已删除的产品' : id);

const groups = computed(() => modelGroups.filter(name => library.value.some(model => model.group === name)));
const matched = computed(() => {
  const text = search.value.trim().toLowerCase();
  return library.value.filter(model => (!group.value || model.group === group.value)
    && (!text || [model.name, ...model.products].some(value => value.toLowerCase().includes(text))));
});
const shown = computed(() => matched.value.slice(page.value * 24, page.value * 24 + 24).map(model => ({ ...models3d.fromLibrary(model), bytes: model.bytes })));
watch([group, search], () => { page.value = 0; });

function open(value: Partial<Draft>) {
  message.value = ''; looking.value = null;
  draft.value = { id: null, name: '', products: [], picked: null, current: null, replacing: false, ...value };
  void readProducts();
}
const add = () => open({ replacing: true });
const edit = (id: string) => { const model = own.value.find(row => row.id === id)!; open({ id, name: model.name, products: [...model.products], current: models3d.fromOwn(model) }); };
/** A platform model becomes the user's own copy, bound to the user's products. */
function use(model: ProductModel) { mode.value = 'own'; open({ name: model.name, current: model }); }
function picked(value: PickedModel | null) {
  if (!draft.value) return;
  draft.value.picked = value;
  if (value && !draft.value.name.trim()) draft.value.name = value.name;
}
async function pictureOf(model: ProductModel) { return new Uint8Array(await (await fetch(await models3d.picture(model))).arrayBuffer()); }
async function save() {
  const value = draft.value;
  if (!value || !value.name.trim() || working.value || (value.replacing && !value.picked)) return;
  working.value = true; message.value = '';
  try {
    let file;
    if (value.picked) file = { model: toBase64(value.picked.data), thumb: toBase64(value.picked.thumb), size: value.picked.size, floor: value.picked.floor };
    else if (value.current && !value.current.own) {
      const [data, thumb] = await Promise.all([models3d.load(value.current), pictureOf(value.current)]);
      file = { model: toBase64(new Uint8Array(data)), thumb: toBase64(thumb), size: [...value.current.size], floor: value.current.floor };
    }
    await models3d.saveOwn(value.id, { name: value.name.trim(), products: [...value.products], ...(file && { file }) });
    draft.value = null; message.value = '已保存。产品详情和 AI效果图 都会用它。';
  } catch (error) { message.value = modelProblem(error); }
  finally { working.value = false; }
}
const removing = ref('');
async function remove(id: string) {
  if (working.value) return;
  working.value = true; message.value = '';
  try { await models3d.removeOwn(id); draft.value = null; removing.value = ''; message.value = '已删除。相关产品改用平台模型。'; }
  catch (error) { message.value = modelProblem(error).replace('没有保存成功', '没有删除成功'); }
  finally { working.value = false; }
}
</script>

<template>
  <section class="own-models" data-own-models>
    <p v-if="message" role="status">{{ message }}</p>
    <form v-if="draft" class="panel" data-own-model-editor @submit.prevent="save">
      <h2>{{ draft.id ? '修改我的模型' : draft.current ? '用平台模型做一份我的' : '新增我的模型' }}</h2>
      <div class="columns">
        <div>
          <ModelFilePicker v-if="draft.replacing" :busy="working" @picked="picked" />
          <ProductModelView v-else-if="draft.current" :model="draft.current" />
          <button v-if="draft.current" type="button" :disabled="working" @click="draft.replacing = !draft.replacing; draft.picked = null">{{ draft.replacing ? '保留原来的模型' : '换一个模型文件' }}</button>
        </div>
        <div class="fields">
          <label>名称<input v-model="draft.name" maxlength="60" required data-own-model-name></label>
          <fieldset><legend>我的哪些产品用它</legend>
            <label v-for="row in mine" :key="row.productId" class="check"><input v-model="draft.products" type="checkbox" :value="row.productId">{{ row.draft.name }}</label>
            <label v-for="id in draft.products.filter(id => !mine.some(row => row.productId === id))" :key="id" class="check"><input v-model="draft.products" type="checkbox" :value="id">{{ productName(id) }}</label>
            <p v-if="productsRead && !mine.length" class="hint">您还没有自己的产品。先在“我的产品”里新增，或把平台产品另存为我的产品。</p>
          </fieldset>
          <footer><button class="primary" :disabled="working || !draft.name.trim() || (draft.replacing && !draft.picked)" data-save-own-model>{{ working ? '正在保存…' : '保存' }}</button>
            <button type="button" :disabled="working" @click="draft = null">取消</button>
            <template v-if="draft.id"><button v-if="removing !== draft.id" type="button" :disabled="working" @click="removing = draft.id!">删除</button>
              <button v-else type="button" class="danger" :disabled="working" data-remove-own-model @click="remove(draft.id!)">确认删除</button></template></footer>
        </div>
      </div>
    </form>
    <section v-else-if="looking" class="panel"><h2>{{ looking.name }}</h2><ProductModelView :model="looking" />
      <footer><button class="primary" type="button" data-use-model :disabled="!account" @click="use(looking!)">用作我的产品外观</button><button type="button" @click="looking = null">关闭</button></footer></section>

    <div class="bar">
      <button type="button" :aria-pressed="mode === 'own'" @click="mode = 'own'">我的模型 {{ own.length }}</button>
      <button type="button" :aria-pressed="mode === 'platform'" @click="mode = 'platform'">平台模型 {{ library.length }}</button>
      <button v-if="mode === 'own' && account && !draft" type="button" class="primary" data-add-own-model @click="add">新增模型</button>
      <template v-if="mode === 'platform'"><select v-model="group" aria-label="模型类别"><option value="">全部类别</option><option v-for="name in groups" :key="name">{{ name }}</option></select>
        <input v-model="search" type="search" placeholder="名称或型号" aria-label="查找平台模型"></template>
    </div>
    <template v-if="mode === 'own'">
      <p v-if="!account" class="hint">登录后可以上传自己产品的 3D 模型。</p>
      <p v-else-if="!own.length" class="hint">还没有自己的模型。可以上传厂家给的 GLB 文件，也可以从平台模型里挑一个相近的。</p>
      <ul class="grid"><li v-for="model in own" :key="model.id"><button type="button" :data-own-model="model.id" :disabled="working || !!draft" @click="edit(model.id)">
        <ModelPicture :model="models3d.fromOwn(model)" /><b>{{ model.name }}</b><small>{{ sizeText(model.size) }}</small><small>{{ model.products.length ? `${model.products.length} 个产品在用` : '还没有产品用它' }}，{{ bytesText(model.bytes) }}</small></button></li></ul>
    </template>
    <template v-else>
      <ul class="grid"><li v-for="model in shown" :key="model.id"><button type="button" :data-platform-model="model.id" :disabled="!!draft" @click="looking = model">
        <ModelPicture :model="model" /><b>{{ model.name }}</b><small>{{ sizeText(model.size) }}</small></button></li></ul>
      <footer class="pages"><span>{{ matched.length }} 个模型</span><button type="button" :disabled="!page" @click="page--">上一页</button><button type="button" :disabled="(page + 1) * 24 >= matched.length" @click="page++">下一页</button></footer>
    </template>
  </section>
</template>

<style scoped>
.own-models { display: grid; gap: 1rem; }
.own-models p { margin: 0; }
.panel { display: grid; gap: 1rem; padding: 18px; background: #fff; border: 1px solid var(--approved-line); border-radius: 13px; }
.panel h2 { margin: 0; font-size: var(--desktop-font-subheading); }
.columns { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 1.25rem; }
.fields { display: grid; gap: 1rem; align-content: start; }
.fields > label { display: grid; gap: .35rem; }
.fields fieldset { display: grid; gap: .4rem; max-height: 15rem; margin: 0; padding: 12px; overflow: auto; border: 1px solid var(--approved-line); border-radius: 10px; }
.check { display: flex; gap: .5rem; align-items: center; }
.bar, .panel footer, .pages { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
button { padding: 8px 14px; color: #17597d; font: inherit; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; cursor: pointer; }
button:disabled { opacity: .55; cursor: default; }
button.primary, .bar button[aria-pressed=true] { color: #fff; background: #155b93; }
button.danger { color: #fff; background: #a4291f; }
input:not([type=checkbox]), select { min-height: 40px; padding: 8px; color: inherit; font: inherit; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.grid button { display: grid; gap: 4px; width: 100%; height: 100%; padding: 10px; color: var(--approved-ink); text-align: left; }
.grid button:hover:not(:disabled) { border-color: #7fa6b8; }
.grid :deep(img) { width: 100%; height: auto; background: #eef3f5; border-radius: 8px; }
small, .hint { color: var(--approved-muted); }
@media (max-width: 900px) { .columns { grid-template-columns: 1fr; } }
</style>
