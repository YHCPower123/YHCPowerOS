<script setup lang="ts">
/** 居民电价: every place's one price in one table, changed by form or by workbook. */
import { computed, inject, onMounted, ref, shallowRef, watch, type Ref } from 'vue';
import type { AdminProfile } from '../api/adminStaff';
import { bandNames, bands, comparePrices, discardPriceDraft, downloadPrices, readPriceBook, savePrice, stopPrice, type ImportRow, type PriceBook, type PriceItem, type PriceSeason, type ResidentialPrice } from '../api/residentialPrices';
import ResidentialPriceDrawer from '../components/ResidentialPriceDrawer.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import RegionFilter from '../components/filters/RegionFilter.vue';
import { errorText } from '../lib/errorText';

const emit = defineEmits<{ guard: [blocked: boolean] }>();
const profile = inject<Ref<AdminProfile | null>>('adminProfile', ref(null));
const owner = computed(() => profile.value?.owner ?? false);
const book = shallowRef<PriceBook | null>(null), busy = ref(''), message = ref(''), failed = ref(false);
const province = ref(''), status = ref(''), tou = ref('');
const editing = shallowRef<{ item: PriceItem | null } | null>(null);
const incoming = shallowRef<readonly ImportRow[] | null>(null), done = ref(0), refused = ref<string[]>([]);
const statusNames = { PUBLISHED: '已发布', DRAFT: '草稿', INACTIVE: '已停用' } as const;
const touNames = { YES: '有', NONE: '没有', UNKNOWN: '暂未收录' } as const;
const all = { value: '', label: '全部' };
const provinces = computed(() => [...book.value?.provinces ?? []].sort((a, b) => a.code.localeCompare(b.code)).map(row => ({ value: row.id, label: row.name })));
const areas = computed(() => new Map(book.value?.areas.map(row => [row.id, row])));
const regions = computed(() => new Map(book.value?.regions.map(row => [row.id, row.name])));
/** Hebei's northern grid belongs beside Hebei, whatever its own code is. */
const order = (item: PriceItem) => { const area = areas.value.get(item.price.priceAreaObjectId); const home = book.value?.provinces.find(row => row.id === area?.provinces[0]);
  return `${home?.code}|${area?.code}|${item.price.regionObjectIds.length ? 1 : 0}|${item.price.name}|${item.price.fromMonth}`; };
const rows = computed(() => (book.value?.items ?? []).filter(item => (!province.value || areas.value.get(item.price.priceAreaObjectId)?.provinces.includes(province.value))
  && (!status.value || item.status === status.value) && (!tou.value || item.price.timeOfUse === tou.value)).sort((a, b) => order(a).localeCompare(order(b))));
const missing = computed(() => (book.value?.areas ?? []).filter(area => (!province.value || area.provinces.includes(province.value))
  && !book.value!.items.some(item => item.status === 'PUBLISHED' && item.price.priceAreaObjectId === area.id && !item.price.regionObjectIds.length)));
const tierCount = computed(() => Math.max(3, ...rows.value.flatMap(item => item.price.seasons.map(season => season.tiers.length))));
const placeText = (price: ResidentialPrice) => price.regionObjectIds.length ? price.regionObjectIds.map(id => regions.value.get(id)).join('、') : areas.value.get(price.priceAreaObjectId)?.name ?? '';
const monthsText = (season: PriceSeason) => {
  if (season.months.length === 12) return '全年';
  // Runs of months, joined over the year's end: 11、12、1、2、3 reads 11–3 月.
  const runs: number[][] = [];
  for (const month of season.months) { const last = runs.at(-1); if (last?.at(-1) === month - 1) last.push(month); else runs.push([month]); }
  if (runs.length > 1 && runs[0]![0] === 1 && runs.at(-1)!.at(-1) === 12) runs[0] = [...runs.pop()!, ...runs[0]!];
  return runs.map(run => run.length > 1 ? `${run[0]}–${run.at(-1)}` : run[0]).join('、') + ' 月';
};
const limitText = (price: ResidentialPrice, season: PriceSeason, index: number) => {
  if (season.tiers.length === 1) return '不分档';
  const each = price.tierBasis === 'YEAR' ? '年' : '月', low = season.tiers[index - 1]?.upTo, high = season.tiers[index]!.upTo;
  return !high ? `${low} 度以上/${each}` : low ? `${low}–${high} 度/${each}` : `${high} 度以内/${each}`;
};
const bandText = (season: PriceSeason) => bands.filter(band => season.hours[band]).map(band => `${bandNames[band]} ${season.tiers[0]![band] ?? '待补'}`);
const actionable = computed(() => incoming.value?.filter(row => row.change === 'NEW' || row.change === 'CHANGED') ?? []);
const problems = computed(() => incoming.value?.filter(row => row.change === 'PROBLEM') ?? []);
const same = computed(() => incoming.value?.filter(row => row.change === 'SAME').length ?? 0);
watch(() => !!editing.value || !!busy.value && busy.value !== 'read', value => emit('guard', value));

async function run(kind: string, action: () => Promise<string | void>) {
  if (busy.value) return;
  busy.value = kind; message.value = ''; failed.value = false;
  try { const text = await action(); if (text) message.value = text; }
  catch (error) { failed.value = true; message.value = errorText(error); }
  finally { busy.value = ''; }
}
const reload = async () => { book.value = await readPriceBook(); };
async function saved(text: string) { editing.value = null; await run('read', async () => { await reload(); return text; }); }
const publish = (item: PriceItem) => run('save', async () => { await savePrice(item.price, true); await reload(); return `“${item.price.name}”已发布，桌面端和网页端会随后更新。`; });
function stop(item: PriceItem) {
  if (!window.confirm(`停用“${item.price.name}”的居民电价吗？停用后新的户用测算查不到这个价格，已保存的项目不受影响。之后可以重新启用。`)) return;
  void run('save', async () => { await stopPrice(item.objectId); await reload(); return `“${item.price.name}”已停用。`; });
}
function discard(item: PriceItem) {
  if (!window.confirm(`撤回“${item.price.name}”的草稿吗？`)) return;
  void run('save', async () => { await discardPriceDraft(item.id); await reload(); return '草稿已撤回。'; });
}
const download = () => run('file', async () => {
  const url = URL.createObjectURL(await downloadPrices()), link = document.createElement('a');
  link.href = url; link.download = '居民电价.xlsx'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
function upload(event: Event) {
  const field = event.target as HTMLInputElement, file = field.files?.[0]; field.value = '';
  if (file) void run('file', async () => { incoming.value = null; refused.value = []; done.value = 0; incoming.value = await comparePrices(file); });
}
const confirmImport = () => run('import', async () => {
  const list = actionable.value; refused.value = []; done.value = 0;
  for (const row of list) {
    try { await savePrice(row.price!, owner.value); } catch (error) { refused.value.push(`${row.name}：${errorText(error)}`); }
    done.value++;
  }
  await reload(); incoming.value = null;
  return `${owner.value ? '已发布' : '已保存草稿'} ${list.length - refused.value.length} 条${refused.value.length ? `，${refused.value.length} 条没有成功` : ''}。`;
});
onMounted(() => run('read', reload));
</script>

<template>
  <div class="rule-panel" data-residential-prices>
    <RegionFilter depth="province" :provinces="provinces" :province="province" :disabled="!book" @province="province = $event">
      <FilterRow v-model="status" label="状态" :options="[all, ...Object.entries(statusNames).map(([value, label]) => ({ value, label }))]" />
      <FilterRow v-model="tou" label="峰谷电价" :options="[all, ...Object.entries(touNames).map(([value, label]) => ({ value, label }))]" />
    </RegionFilter>
    <section class="card">
      <div class="list-toolbar actions">
        <button type="button" data-price-new :disabled="!book || !!busy" @click="editing = { item: null }">新增地区电价</button>
        <button type="button" class="quiet" data-price-download :disabled="!book || !!busy" @click="download">下载表格</button>
        <label class="upload" :aria-disabled="!book || !!busy">上传表格<input type="file" accept=".xlsx" data-price-upload :disabled="!book || !!busy" @change="upload" /></label>
        <span v-if="busy" role="status" class="muted">{{ busy === 'import' ? `正在保存 ${done}/${actionable.length}` : '正在处理…' }}</span>
      </div>
      <p v-if="message" class="notice" :class="{ error: failed }" :role="failed ? 'alert' : 'status'">{{ message }}</p>
      <ul v-if="refused.length" class="problems"><li v-for="line in refused" :key="line">{{ line }}</li></ul>
      <section v-if="incoming" class="import" aria-label="上传核对" data-price-import>
        <p><strong>核对结果：</strong>新增 {{ incoming.filter(row => row.change === 'NEW').length }} 条，修改 {{ incoming.filter(row => row.change === 'CHANGED').length }} 条，没有变化 {{ same }} 条，有问题 {{ problems.length }} 条。</p>
        <ul v-if="problems.length" class="problems"><li v-for="row in problems" :key="row.lines[0]">第 {{ row.lines.join('、') }} 行 {{ row.name }}：{{ row.problem }}</li></ul>
        <p v-if="problems.length && actionable.length" class="muted">有问题的行不会保存，改好后可以再上传一次。</p>
        <div class="actions"><button type="button" data-price-confirm :disabled="!actionable.length || !!busy" @click="confirmImport">{{ owner ? '发布' : '保存草稿' }} {{ actionable.length }} 条</button><button type="button" class="quiet" :disabled="!!busy" @click="incoming = null">取消</button></div>
      </section>
      <p v-if="book?.earlier" class="notice" data-price-earlier>还有 {{ book.earlier }} 条以前格式的记录在使用。上传新的居民电价表格后，对应地区会自动换成新的。</p>
      <p v-if="book && missing.length" class="muted" data-price-missing>还没有居民电价的电价区域：{{ missing.map(row => row.name).join('、') }}</p>
      <div class="table-scroll"><table>
        <thead><tr><th>地区</th><th>执行月份</th><th>适用月份</th><th v-for="n in tierCount" :key="n">第{{ '一二三四'[n - 1] }}档</th><th>峰谷电价</th><th>状态</th><th>操作</th></tr></thead>
        <tbody v-for="item in rows" :key="item.id" :data-price-row="item.price.name"><tr v-for="(season, index) in item.price.seasons" :key="index">
          <template v-if="!index"><td data-place :rowspan="item.price.seasons.length"><strong>{{ item.price.name }}</strong><small>{{ placeText(item.price) }}</small><small v-if="item.price.note" :title="item.price.note" class="note">{{ item.price.note }}</small></td>
            <td :rowspan="item.price.seasons.length">{{ item.price.fromMonth }} 起<small v-if="item.price.toMonth">到 {{ item.price.toMonth }}</small></td></template>
          <td>{{ monthsText(season) }}</td>
          <td v-for="n in tierCount" :key="n"><template v-if="season.tiers[n - 1]">{{ season.tiers[n - 1]!.price ?? '待补' }}<small>{{ limitText(item.price, season, n - 1) }}</small></template></td>
          <td class="bands"><template v-if="item.price.timeOfUse === 'YES'"><span v-for="text in bandText(season)" :key="text">{{ text }}</span></template><template v-else>{{ touNames[item.price.timeOfUse] }}</template></td>
          <template v-if="!index"><td :rowspan="item.price.seasons.length">{{ statusNames[item.status] }}</td>
            <td data-actions :rowspan="item.price.seasons.length">
              <button type="button" data-price-edit :disabled="!!busy" @click="editing = { item }">{{ item.status === 'INACTIVE' ? '修改并启用' : '修改' }}</button>
              <button v-if="owner && item.status === 'DRAFT'" type="button" :disabled="!!busy" @click="publish(item)">发布</button>
              <button v-if="item.status === 'DRAFT'" type="button" class="danger" :disabled="!!busy" @click="discard(item)">撤回</button>
              <button v-if="owner && item.status === 'PUBLISHED'" type="button" class="danger" data-price-stop :disabled="!!busy" @click="stop(item)">停用</button></td></template>
        </tr></tbody>
        <tbody v-if="book && !rows.length"><tr><td :colspan="tierCount + 6">没有符合条件的居民电价。</td></tr></tbody>
      </table></div>
      <p v-if="book" class="muted">共 {{ rows.length }} 条。单位：元/度，含税。峰谷一列显示第一档的价格，其他档在“修改”里查看。</p>
    </section>
    <ResidentialPriceDrawer v-if="editing && book" :key="editing.item?.id ?? 'new'" :book="book" :item="editing.item" :province="province" :owner="owner" @close="editing = null" @saved="saved" />
  </div>
</template>

<style scoped>
td small { display: block; color: var(--yhc-text-muted); } td .note { max-width: 13rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
td { font-size: .85rem; white-space: nowrap; }
/* A place may cover many cities; its name wraps so that the actions stay in view. */
td[data-place] { width: 13rem; min-width: 11rem; max-width: 13rem; white-space: normal; }
td[data-actions] { position: sticky; right: 0; background: var(--yhc-surface, #fff); } .bands span { display: block; }
tbody { border-bottom: 1px solid var(--yhc-line); }
.upload { display: inline-flex; align-items: center; min-height: var(--yhc-control-height); padding: .5rem 1rem; color: var(--yhc-blue-action); font-size: inherit; cursor: pointer; border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); } .rule-panel .upload { font-size: .78rem; } .upload input { position: absolute; width: 1px; height: 1px; opacity: 0; } .upload[aria-disabled=true] { opacity: .5; }
.import { margin: 0 0 1rem; padding: 1rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.problems { max-height: 14rem; margin: 0 0 1rem; overflow: auto; color: var(--yhc-danger); }
.notice { margin-bottom: 1rem; }
</style>
