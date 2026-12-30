<script setup lang="ts">
import { nextTick, reactive, ref, shallowRef } from 'vue';
import { energyMapApi, type MapFigureRow, type MapNames } from '../../api/energyMap';
import { useMapPlace } from '../../lib/mapPlace';
import RegionFilter from '../filters/RegionFilter.vue';

/** Totals of regions: the provinces, or what lies below the chosen one. */
const props = defineProps<{ figures: readonly string[]; names: MapNames }>();
const rows = shallowRef<readonly MapFigureRow[]>(), busy = ref(false), error = ref(''), dialog = ref<HTMLDialogElement>(), saving = ref(false), refused = ref('');
const place = useMapPlace(() => void load());
const { province, city, provinces, cities } = place;
let turn = 0;
async function load() {
  const own = ++turn;
  busy.value = true; error.value = '';
  try { const found = await energyMapApi.figures(place.code.value); if (own === turn) rows.value = found; }
  catch (reason) { if (own === turn) error.value = reason instanceof Error ? reason.message : '暂时不能读取。'; }
  finally { if (own === turn) busy.value = false; }
}
void load();
const form = reactive({ region: '', name: '', figure: '', value: '' as string | number, asOf: '', source: '', licence: 'PUBLIC', known: false });
async function edit(row: MapFigureRow, figure: string) {
  const old = row.figures[figure];
  Object.assign(form, { region: row.region, name: row.name, figure, value: old?.value ?? '', asOf: old?.asOf ?? form.asOf, source: old?.source ?? form.source, licence: old?.licence ?? 'PUBLIC', known: !!old });
  refused.value = '';
  await nextTick();
  dialog.value?.showModal();
}
async function finish(action: () => Promise<unknown>) {
  saving.value = true; refused.value = '';
  try { await action(); dialog.value?.close(); await load(); } catch (reason) { refused.value = reason instanceof Error ? reason.message : '没有保存，请重试。'; } finally { saving.value = false; }
}
const save = () => finish(() => energyMapApi.saveFigure({ region: form.region, figure: form.figure, value: Number(form.value), asOf: form.asOf, source: form.source, licence: form.licence }));
const remove = () => finish(() => energyMapApi.removeFigure(form.region, form.figure));
const perHead = (row: MapFigureRow) => { const use = row.figures.HOME_USE_KWH?.value, people = row.figures.POPULATION?.value; return use && people ? Math.round(use / people).toLocaleString('zh-CN') : '—'; };
</script>

<template>
  <RegionFilter depth="city" city-placeholder="全省" :provinces="provinces" :province="province" :cities="cities" :city="city" @province="place.pickProvince" @city="place.pickCity" />
  <section class="card">
    <div class="toolbar-line"><h3>地区合计</h3><button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></div>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p class="hint">点数字可以填写或修改。一次更新很多地区时，在“数据更新和展示范围”里用表格导入。</p>
    <div v-if="rows" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
      <thead><tr><th>地区</th><th v-for="key in figures" :key="key">{{ names.figures[key] }}</th><th v-if="figures.includes('HOME_USE_KWH')">人均居民用电（kWh）</th></tr></thead>
      <tbody><tr v-for="row in rows" :key="row.region" :data-region="row.region"><td>{{ row.name }}</td>
        <td v-for="key in figures" :key="key"><button type="button" :aria-label="`${row.name}${names.figures[key]}`" @click="edit(row, key)">{{ row.figures[key]?.value.toLocaleString('zh-CN') ?? '填写' }}</button><small v-if="row.figures[key]">{{ row.figures[key]!.asOf }}</small></td>
        <td v-if="figures.includes('HOME_USE_KWH')">{{ perHead(row) }}</td></tr></tbody>
    </table></div>
    <p v-else-if="busy" class="muted" role="status">正在读取…</p>
  </section>
  <dialog ref="dialog" class="card" aria-labelledby="figure-title" @cancel="saving && $event.preventDefault()">
    <form class="stack" data-figure-form @submit.prevent="save">
      <h3 id="figure-title">{{ form.name }}</h3>
      <label>{{ names.figures[form.figure] }}<input v-model="form.value" name="value" type="number" step="any" min="0" required></label>
      <label>资料日期<input v-model="form.asOf" name="as-of" type="date" required></label>
      <label>资料来源<input v-model.trim="form.source" name="source" maxlength="120" required></label>
      <p v-if="refused" class="notice error" role="alert">{{ refused }}</p>
      <div class="actions"><button class="primary" :disabled="saving">保存</button><button v-if="form.known" type="button" class="danger" :disabled="saving" @click="remove">删除这个数字</button><button type="button" class="quiet" :disabled="saving" @click="dialog?.close()">取消</button></div>
    </form>
  </dialog>
</template>

<style scoped>
dialog.card { width: min(26rem, calc(100% - 2rem)); margin: auto; }
.stack { display: grid; gap: 1rem; }
.stack > * { margin: 0; }
[aria-busy=true] tbody { opacity: .55; }
</style>
