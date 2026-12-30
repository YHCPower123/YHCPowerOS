<script setup lang="ts">
import { computed, inject, onMounted, reactive, ref, shallowRef, watch, type ShallowRef } from 'vue';
import type { AdminProfile } from '../api/adminStaff';
import { energyMapApi, type MapBatch, type MapBatchDetail, type MapNames, type MapOutcome, type MapOverview, type MapPublication, type MapSettings, type MapView, type SavedMapSettings } from '../api/energyMap';
import FilterRow from '../components/filters/FilterRow.vue';
import ListPager from '../components/ListPager.vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { minute } from '../lib/displayText';
import { useMapPlace } from '../lib/mapPlace';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

const profile = inject<ShallowRef<AdminProfile | null>>('adminProfile', shallowRef(null)), owner = computed(() => profile.value?.owner !== false);
const names = shallowRef<MapNames>(), overview = shallowRef<MapOverview>(), batches = shallowRef<readonly MapBatch[]>([]), publication = shallowRef<MapPublication>(), saved = shallowRef<SavedMapSettings>();
const busy = ref(''), error = ref(''), done = ref('');
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => [
  { key: 'import', title: '导入数据', icon: 'table' , text: '上传表格或整理好的数据包，核对后导入', ...overview.value ? { state: `地图上共 ${amount.value.toLocaleString('zh-CN')} 条` } : {} },
  { key: 'publish', title: '发布地图', icon: 'release' , text: '把导入和修改的内容给用户看', ...overview.value ? { state: overview.value.waiting ? `${overview.value.waiting} 处修改还没发布` : overview.value.published ? `${minute(overview.value.published.at)} 发布` : '还没有发布过', todo: overview.value.waiting > 0 } : {} },
  { key: 'range', title: '展示范围', icon: 'settings' , text: '示例省份，各类用户能看到多少' },
]));
const amount = computed(() => Object.values(overview.value?.counts ?? {}).reduce((sum, n) => sum + n, 0) + (overview.value?.companies ?? 0));

async function run(name: string, action: () => Promise<void>) {
  busy.value = name; error.value = ''; done.value = '';
  try { await action(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; } finally { busy.value = ''; }
}
async function reload() { [overview.value, batches.value, publication.value] = await Promise.all([energyMapApi.overview(), energyMapApi.batches(), energyMapApi.publication()]); }
onMounted(() => void run('load', async () => { names.value = await energyMapApi.names(); await reload(); take(await energyMapApi.settings()); }));
watch(part, () => { error.value = done.value = ''; });

// Importing.
const batch = shallowRef<MapBatchDetail>(), outcome = ref(''), page = ref(0), withNear = ref(false);
const outcomes: Readonly<Record<MapOutcome, string>> = { PROBLEM: '有问题', NEAR: '可能重复', CHANGED: '有变化', NEW: '新增', KEPT: '保留后台的修改', SAME: '没有变化' };
const count = (key: MapOutcome) => batch.value?.counts[key] ?? 0;
const tabs = computed(() => [{ value: '', label: '全部' }, ...(Object.keys(outcomes) as MapOutcome[]).filter(count).map(key => ({ value: key, label: `${outcomes[key]} ${count(key)}` }))]);
const taken = computed(() => count('NEW') + count('CHANGED') + (withNear.value ? count('NEAR') : 0));
const shownTotal = computed(() => outcome.value ? count(outcome.value as MapOutcome) : Object.values(batch.value?.counts ?? {}).reduce((sum, n) => sum + n, 0));
const kindTitle = (key: string) => names.value ? Object.assign({}, ...Object.values(names.value.kinds), names.value.categories, names.value.figures)[key] as string ?? key : key;
const templates = [['points', '电站、变电站、储能和负荷'], ['figures', '地区合计'], ['companies', '产业链公司']] as const;
const download = (kind: 'points' | 'figures' | 'companies', title: string) => run('download', () => energyMapApi.template(kind, title));
function upload(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (file) void run('upload', async () => { batch.value = undefined; outcome.value = ''; page.value = 0; withNear.value = false; batch.value = await energyMapApi.upload(file); });
}
const look = () => run('look', async () => { batch.value = await energyMapApi.batch(batch.value!.id, outcome.value, page.value + 1); });
const apply = () => run('apply', async () => {
  const n = taken.value;
  await energyMapApi.apply(batch.value!.id, withNear.value);
  batch.value = undefined; await reload();
  done.value = `已导入 ${n.toLocaleString('zh-CN')} 条。发布后用户才能看到。`;
});
const withdraw = () => run('apply', async () => { await energyMapApi.withdraw(batch.value!.id); batch.value = undefined; await reload(); done.value = '已撤回，地图内容没有变化。'; });

// Publishing.
const publish = () => run('publish', async () => { publication.value = await energyMapApi.publish(); await reload(); done.value = '已发布。用户下次打开地图时看到新内容。'; });

// What each kind of user sees.
const place = useMapPlace(), form = reactive({ exampleProvince: '', backboneKv: 500, localNuclear: true, levels: { VISITOR: 'TOTALS', REGISTERED: 'BACKBONE', OEM: 'FULL', TEAM_OEM: 'FULL' } as Record<keyof MapSettings['levels'], MapView> });
const tiers = { VISITOR: '没有登录的访客', REGISTERED: '注册用户', OEM: 'OEM', TEAM_OEM: '团队 OEM' } as const;
const views: Readonly<Record<MapView, string>> = { TOTALS: '只看各省合计', BACKBONE: '主干电网、公司和一个示例省', FULL: '全国详细内容' };
function take(value: SavedMapSettings) { saved.value = value; Object.assign(form, { localNuclear: true, ...value.content, levels: { ...value.content.levels } }); }
const altered = computed(() => !!saved.value && JSON.stringify([form.exampleProvince, form.backboneKv, form.localNuclear, form.levels]) !== JSON.stringify([saved.value.content.exampleProvince, saved.value.content.backboneKv, saved.value.content.localNuclear ?? true, form.levels && saved.value.content.levels]));
const save = () => run('save', async () => { take(await energyMapApi.saveSettings(saved.value!.revision, { exampleProvince: form.exampleProvince, backboneKv: form.backboneKv, localNuclear: form.localNuclear, levels: form.levels })); await reload(); done.value = '已保存。发布地图后生效。'; });
</script>

<template>
  <div class="rule-panel" data-map-release>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <PagePart :active="part === 'import'">
      <section class="card"><h3>第一步：准备表格</h3>
        <div class="actions"><button v-for="[kind, title] in templates" :key="kind" type="button" class="quiet" :data-template="kind" :disabled="!!busy" @click="download(kind, title)">下载表格：{{ title }}</button></div>
        <p class="hint">也可以直接上传整理好的数据包（.json 或 .gz）。</p></section>
      <section class="card"><h3>第二步：上传并核对</h3>
        <label class="actions">选择文件 <input type="file" accept=".xlsx,.json,.gz" data-upload :disabled="!!busy" @change="upload"></label>
        <p v-if="busy === 'upload'" role="status">正在核对，全国数据大约需要几秒。</p>
        <template v-if="batch">
          <p data-summary><strong>{{ batch.fileName }}</strong>：新增 {{ count('NEW') }} 条，变化 {{ count('CHANGED') }} 条，没有变化 {{ count('SAME') }} 条<template v-if="count('NEAR')">，可能重复 {{ count('NEAR') }} 条</template><template v-if="count('KEPT')">，保留后台修改 {{ count('KEPT') }} 条</template><template v-if="count('PROBLEM')">，有问题 {{ count('PROBLEM') }} 条</template>。</p>
          <p v-if="count('PROBLEM')" class="hint">有问题的不会导入，其余的可以照常导入。</p>
          <FilterRow label="查看" :options="tabs" :model-value="outcome" :disabled="!!busy" @update:model-value="outcome = $event; page = 0; look()" />
          <div v-if="batch.rows.length" class="table-scroll" tabindex="0"><table><thead><tr><th>名称</th><th>类型</th><th>地区</th><th>结果</th><th>说明</th></tr></thead>
            <tbody><tr v-for="(row, index) in batch.rows" :key="index" :data-outcome="row.outcome"><td>{{ row.name || '没有名称' }}</td><td>{{ kindTitle(row.kind) }}<small v-if="row.voltageKv">{{ row.voltageKv }} kV</small></td><td>{{ row.place }}</td><td>{{ outcomes[row.outcome] }}</td><td class="told">{{ row.message || (row.value !== undefined ? row.value.toLocaleString('zh-CN') : row.source) }}</td></tr></tbody></table></div>
          <ListPager :model-value="page" :total="shownTotal" :disabled="!!busy" @update:model-value="page = $event; look()" />
          <label v-if="count('NEAR')" class="check"><input v-model="withNear" type="checkbox">可能重复的 {{ count('NEAR') }} 条也导入（附近已有同类内容，请先核对）</label>
          <div class="actions"><button type="button" class="primary" data-apply :disabled="!!busy || !taken" @click="apply">{{ busy === 'apply' ? '正在导入…' : `导入 ${taken.toLocaleString('zh-CN')} 条` }}</button><button type="button" class="quiet" :disabled="!!busy" @click="withdraw">撤回这次上传</button></div>
        </template></section>
      <section v-if="batches.length" class="card"><h3>导入记录</h3><div class="table-scroll" tabindex="0"><table><thead><tr><th>文件</th><th>新增</th><th>变化</th><th>有问题</th><th>操作人</th><th>时间</th><th>状态</th></tr></thead>
        <tbody><tr v-for="row in batches" :key="row.id"><td>{{ row.fileName }}</td><td>{{ row.counts.NEW ?? 0 }}</td><td>{{ row.counts.CHANGED ?? 0 }}</td><td>{{ row.counts.PROBLEM ?? 0 }}</td><td>{{ row.by }}</td><td>{{ minute(row.appliedAt ?? row.createdAt) }}</td><td>{{ row.status === 'APPLIED' ? '已导入' : '还没导入' }}</td></tr></tbody></table></div></section>
    </PagePart>
    <PagePart :active="part === 'publish'">
      <section class="card"><h3>还没发布的修改</h3>
        <p v-if="publication && !publication.provinces.length && !publication.settingsChanged" class="muted">没有新的修改，用户看到的就是最新内容。</p>
        <p v-if="publication?.settingsChanged && publication.history.length">展示范围有修改。</p>
        <ul v-if="publication?.provinces.length" class="provinces"><li v-for="row in publication.provinces" :key="row.code">{{ row.name }} <span class="muted">{{ row.changes.toLocaleString('zh-CN') }} 处</span></li></ul>
        <div class="actions"><button type="button" class="primary" data-publish :disabled="!!busy || !owner || !publication || (!publication.provinces.length && !publication.settingsChanged)" @click="publish">{{ busy === 'publish' ? '正在发布…' : '发布地图' }}</button><span v-if="!owner" class="muted">由负责人发布。</span></div></section>
      <section v-if="publication?.history.length" class="card"><h3>发布记录</h3><div class="table-scroll" tabindex="0"><table><thead><tr><th>时间</th><th>操作人</th><th>地图内容</th><th>用户要重新下载</th></tr></thead>
        <tbody><tr v-for="row in publication.history" :key="row.version"><td>{{ minute(row.at) }}</td><td>{{ row.by }}</td><td>{{ row.items.toLocaleString('zh-CN') }} 条</td><td>{{ row.changedKb ? `最多 ${row.changedKb.toLocaleString('zh-CN')} KB` : '不需要' }}</td></tr></tbody></table></div></section>
    </PagePart>
    <PagePart :active="part === 'range'">
      <form v-if="saved" class="card" data-range @submit.prevent="save"><h3>展示范围</h3>
        <div class="fields">
          <label>示例省份<select v-model="form.exampleProvince" name="example" :disabled="!owner"><option v-for="row in place.provinces.value" :key="row.value" :value="row.value">{{ row.label }}</option></select></label>
          <label>主干电网从多少千伏算起<select v-model.number="form.backboneKv" name="backbone" :disabled="!owner"><option :value="330">330 kV</option><option :value="500">500 kV</option><option :value="750">750 kV</option></select></label>
        </div>
        <div class="table-scroll"><table><thead><tr><th>用户</th><th>能看到</th></tr></thead><tbody><tr v-for="(title, tier) in tiers" :key="tier"><td>{{ title }}</td>
          <td><select v-model="form.levels[tier]" :name="`level-${tier}`" :aria-label="title" :disabled="!owner"><option v-for="(text, view) in views" :key="view" :value="view">{{ text }}</option></select></td></tr></tbody></table></div>
        <label class="check"><input v-model="form.localNuclear" type="checkbox" name="local-nuclear" :disabled="!owner">左侧栏写出市、区县的核电装机</label>
        <p class="hint">关掉后只写全国和各省的核电装机。地图上始终不标核电站的位置。</p>
        <p class="hint">主干电网不显示变电站名称。没有权限的内容不会发给用户。</p>
        <div class="actions"><button class="primary" :disabled="!!busy || !owner || !altered">保存</button><span v-if="!owner" class="muted">由负责人设置。</span></div></form>
    </PagePart>
  </div>
</template>

<style scoped>
[data-range] td select { width: 18rem; }
.provinces { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: .4rem 1rem; margin: 0; padding: 0; list-style: none; }
.told { max-width: 22rem; white-space: normal; overflow-wrap: anywhere; }
</style>
