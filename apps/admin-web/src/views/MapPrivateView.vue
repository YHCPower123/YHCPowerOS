<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { energyMapApi, type PrivateEntry, type PrivateGrant, type PrivateOverview, type PrivateTopic } from '../api/energyMap';
import { productApi, type AccountPublicRow } from '../api/products';
import FilterRow from '../components/filters/FilterRow.vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { minute } from '../lib/displayText';
import { useMapPlace } from '../lib/mapPlace';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

/** Data that is not public: what is there, and which single accounts may read it. */
const overview = shallowRef<PrivateOverview>(), busy = ref(false), error = ref(''), done = ref('');
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => [
  { key: 'grants', title: '开通账号', icon: 'account', text: '选择哪些账号能看，能看哪几类', ...overview.value ? { state: overview.value.grants.length ? `已开通 ${overview.value.grants.filter(row => !row.ended).length} 个账号` : '还没有开通' } : {} },
  { key: 'data', title: '资料', icon: 'table', text: '导入、查看和删除节点电价、断面、主变容量', ...overview.value ? { state: `共 ${overview.value.topics.reduce((n, row) => n + row.count, 0).toLocaleString('zh-CN')} 条` } : {} },
]));
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; } finally { busy.value = false; }
}
onMounted(() => run(async () => { overview.value = await energyMapApi.private(); }));
watch(part, () => { error.value = done.value = ''; editing.value = null; removing.value = ''; if (part.value === 'grants') void run(async () => { overview.value = await energyMapApi.private(); }); });
const titleOf = (topic: PrivateTopic) => overview.value?.topics.find(row => row.topic === topic)?.title ?? '';

// Accounts.
const search = ref(''), accounts = shallowRef<readonly AccountPublicRow[] | null>(null);
const editing = ref<{ userId: string; name: string; topics: PrivateTopic[]; until: string; note: string } | null>(null);
const find = () => run(async () => { accounts.value = (await productApi('CN').accounts({ search: search.value.trim(), status: '', brand: '', offset: 0 })).items; });
function edit(userId: string, name: string, old = overview.value?.grants.find(row => row.userId === userId)) { editing.value = { userId, name, topics: [...old?.topics ?? []], until: old?.until ?? '', note: old?.note ?? '' }; }
const save = () => run(async () => {
  const { userId, name, topics, until, note } = editing.value!;
  overview.value = await energyMapApi.give(userId, { topics, until: until || null, note });
  editing.value = null; accounts.value = null; done.value = `已保存。${name}重新打开电力地图后生效。`;
});
const stop = (row: PrivateGrant) => run(async () => { overview.value = await energyMapApi.take(row.userId); done.value = `已停止，${row.name}不能再查看内部资料。`; });

// Data.
const place = useMapPlace(), topic = ref<PrivateTopic>('NODE_PRICE'), province = ref(''), entries = shallowRef<readonly PrivateEntry[] | null>(null), removing = ref('');
const options = computed(() => overview.value?.topics.map(row => ({ value: row.topic, label: `${row.title} ${row.count.toLocaleString('zh-CN')}` })) ?? []);
const count = computed(() => overview.value?.topics.find(row => row.topic === topic.value)?.count ?? 0);
const look = () => run(async () => { entries.value = province.value ? await energyMapApi.privateEntries(topic.value, province.value) : null; });
function upload(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (file) void run(async () => { const found = await energyMapApi.importPrivate(file); overview.value = found; entries.value = null; province.value = ''; done.value = `已导入 ${found.taken!.toLocaleString('zh-CN')} 条，只有开通的账号能看到。`; });
}
const clear = () => run(async () => { overview.value = await energyMapApi.clearPrivate(topic.value); entries.value = null; removing.value = ''; done.value = `${titleOf(topic.value)}已全部删除。`; });
</script>

<template>
  <div class="rule-panel" data-map-private>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <PagePart :active="part === 'grants'">
      <section v-if="!editing" class="card"><h3>查找账号</h3>
        <form class="toolbar-line" @submit.prevent="find"><label>用户名称或账号<input v-model="search" name="account-search" maxlength="120"></label><button class="primary" :disabled="busy">查找</button></form>
        <p v-if="accounts && !accounts.length" class="muted">没有找到这个账号。</p>
        <ul v-if="accounts?.length" class="history"><li v-for="row in accounts" :key="row.userId"><span>{{ row.displayName }}<small v-if="row.phone"> {{ row.phone }}</small></span><button type="button" class="quiet" data-choose @click="edit(row.userId, row.displayName)">选择</button></li></ul></section>
      <form v-else class="card" data-grant @submit.prevent="save"><h3>{{ editing.name }}</h3>
        <fieldset><legend>可以查看</legend><label v-for="row in overview?.topics" :key="row.topic" class="check"><input v-model="editing.topics" type="checkbox" :value="row.topic">{{ row.title }}</label></fieldset>
        <div class="fields"><label>到期日（不填表示一直有效）<input v-model="editing.until" name="until" type="date"></label><label>开通原因<input v-model="editing.note" name="note" maxlength="200"></label></div>
        <div class="actions"><button class="primary" :disabled="busy || !editing.topics.length">保存</button><button type="button" class="quiet" :disabled="busy" @click="editing = null">取消</button></div></form>
      <section class="card"><h3>已开通的账号</h3>
        <p v-if="overview && !overview.grants.length" class="muted">还没有开通任何账号，现在谁都看不到这些资料。</p>
        <div v-if="overview?.grants.length" class="table-scroll" tabindex="0"><table><thead><tr><th>账号</th><th>可以查看</th><th>到期日</th><th>原因</th><th>查看次数</th><th>最近查看</th><th>操作</th></tr></thead>
          <tbody><tr v-for="row in overview.grants" :key="row.userId" data-granted><td>{{ row.name }}</td><td>{{ row.topics.map(titleOf).join('、') }}</td><td>{{ row.until ?? '一直有效' }}<small v-if="row.ended">已到期</small></td><td>{{ row.note || '—' }}</td><td>{{ row.looks }}</td><td>{{ row.lookedAt ? minute(row.lookedAt) : '还没有看过' }}</td>
            <td><button type="button" class="quiet" :disabled="busy" @click="edit(row.userId, row.name)">修改</button><button type="button" class="danger" data-stop :disabled="busy" @click="stop(row)">停止</button></td></tr></tbody></table></div></section>
    </PagePart>
    <PagePart :active="part === 'data'">
      <section class="card"><h3>导入</h3><label class="actions">选择资料包 <input type="file" accept=".json" data-private-upload :disabled="busy" @change="upload"></label>
        <p class="hint">同一条再次导入会更新。</p></section>
      <section class="card"><h3>查看</h3>
        <FilterRow label="类别" :options="options" :model-value="topic" :disabled="busy" @update:model-value="topic = $event as PrivateTopic; removing = ''; look()" />
        <div class="toolbar-line"><label>省份<select v-model="province" name="private-province" :disabled="busy" @change="look"><option value="">请选择</option><option v-for="row in place.provinces.value" :key="row.value" :value="row.value">{{ row.label }}</option></select></label>
          <button v-if="count && removing !== topic" type="button" class="danger" :disabled="busy" @click="removing = topic">全部删除{{ titleOf(topic) }}</button></div>
        <p v-if="removing === topic" class="notice error">要删除全部 {{ count.toLocaleString('zh-CN') }} 条{{ titleOf(topic) }}，删除后不能恢复，需要时要重新导入。 <button type="button" class="danger" data-clear :disabled="busy" @click="clear">确认删除</button><button type="button" class="quiet" @click="removing = ''">取消</button></p>
        <p v-if="entries && !entries.length" class="muted">这个省还没有{{ titleOf(topic) }}。</p>
        <div v-if="entries?.length" class="table-scroll" tabindex="0"><table><thead><tr><th>名称</th><th>内容</th><th>来源</th><th>资料日期</th></tr></thead>
          <tbody><tr v-for="(row, i) in entries" :key="i"><td>{{ row.title }}</td><td class="told">{{ row.rows.map(([label, value]) => `${label} ${value}`).join('；') }}</td><td class="told">{{ row.source }}</td><td>{{ row.asOf }}</td></tr></tbody></table></div></section>
    </PagePart>
  </div>
</template>

<style scoped>
.told { max-width: 28rem; white-space: normal; overflow-wrap: anywhere; }
</style>
