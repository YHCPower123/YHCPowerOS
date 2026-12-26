<script setup lang="ts">
/** All 3D models to look at: the platform's and the user's own. */
import { computed, ref, watch } from 'vue';
import { modelGroups } from '../../../../../../packages/ui-components/src/model3d/library';
import type { ProductModel } from '../../application/models3d';
import { models3d } from '../../infrastructure/models3dBridge';
import ModelPicture from '../products/ModelPicture.vue';
import ProductModelView from '../products/ProductModelView.vue';

const pageSize = 24, mine = '我的模型';
void models3d.start();
const group = ref(''), search = ref(''), page = ref(0), opened = ref<ProductModel | null>(null);
const all = computed(() => {
  const order = (name: string) => modelGroups.findIndex(item => item === name) >>> 0;
  return [...models3d.own.value.map(model => ({ group: mine, model: models3d.fromOwn(model) })),
    ...models3d.library.value.map(model => ({ group: model.group, model: models3d.fromLibrary(model) })).sort((a, b) => order(a.group) - order(b.group))];
});
const groups = computed(() => {
  const counts = new Map<string, number>();
  for (const row of all.value) counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
  return [...counts];
});
const found = computed(() => {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return all.value.filter(row => (!group.value || row.group === group.value)
    && words.every(word => [row.model.name, row.model.id, ...row.model.products ?? []].some(text => text.toLowerCase().includes(word))));
});
const pages = computed(() => Math.max(1, Math.ceil(found.value.length / pageSize)));
const shown = computed(() => found.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
watch([group, search], () => { page.value = 0; });
watch(pages, count => { page.value = Math.min(page.value, count - 1); });
// The account can change while a model of it is open.
watch(() => models3d.own.value, own => { if (opened.value?.own && !own.some(model => model.id === opened.value!.id)) opened.value = null; });
</script>

<template>
  <section class="assets-page" data-models-3d>
    <template v-if="opened">
      <header><h1>{{ opened.name }}</h1><button type="button" @click="opened = null">返回模型库</button></header>
      <ProductModelView :model="opened" />
      <p v-if="opened.products?.length" class="products">适用产品：{{ opened.products.join('、') }}</p>
    </template>
    <template v-else>
      <header><h1>3D模型库</h1><label>搜索<input v-model="search" type="search" placeholder="名称或型号"></label></header>
      <nav class="groups" aria-label="模型分类">
        <button type="button" :aria-pressed="!group" @click="group = ''">全部 {{ all.length }}</button>
        <button v-for="[name, count] in groups" :key="name" type="button" :aria-pressed="group === name" @click="group = name">{{ name }} {{ count }}</button>
      </nav>
      <ul v-if="shown.length" class="cards">
        <li v-for="row in shown" :key="row.model.key"><button type="button" data-web-allow :data-model="row.model.id" @click="opened = row.model">
          <ModelPicture :model="row.model" /><b>{{ row.model.name }}</b><small>{{ row.group }}</small>
        </button></li>
      </ul>
      <p v-else-if="models3d.ready.value" class="empty">{{ all.length ? '没有找到这样的模型。' : '3D 模型还没有下载到这台电脑，请联网后再试。' }}</p>
      <footer v-if="pages > 1"><span>共 {{ found.length }} 个</span>
        <button type="button" data-web-allow :disabled="page === 0" @click="page--">上一页</button><span>{{ page + 1 }} / {{ pages }}</span>
        <button type="button" data-web-allow :disabled="page + 1 >= pages" @click="page++">下一页</button></footer>
    </template>
  </section>
</template>
<style scoped src="./assets.css"></style>
<style scoped>
.groups { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; }
.groups button { min-height: 34px; padding: .3rem .75rem; }
.groups button[aria-pressed="true"] { color: #fff; background: #155b93; border-color: #155b93; }
.cards { grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); }
.cards :deep(img), .cards :deep(.missing-picture) { display: grid; place-items: center; width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: contain; }
.products { color: var(--approved-muted); overflow-wrap: anywhere; }
footer { display: flex; justify-content: flex-end; align-items: center; gap: .75rem; margin-top: 1rem; color: var(--approved-muted); }
footer span:first-child { margin-right: auto; }
</style>
