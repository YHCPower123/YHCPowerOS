<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue';
import { energyMapApi, type MapContent, type MapItemDetail, type MapItemForm, type MapNames } from '../../api/energyMap';
import { minute } from '../../lib/displayText';
import { fromGcj02 } from '../../../../../packages/ui-components/src/map/coordinates';
import PlaceFields from './PlaceFields.vue';

/** One thing of the map: `no` is null for a new one. */
const props = defineProps<{ no: number | null; content: MapContent; names: MapNames }>();
const emit = defineEmits<{ closed: [changed: boolean] }>();
const dialog = ref<HTMLDialogElement>(), row = shallowRef<MapItemDetail>(), busy = ref(false), error = ref(''), changed = ref(false), removing = ref(false);
const blank = (): MapItemForm => ({ content: props.content, kind: Object.keys(props.names.kinds[props.content])[0]!, name: '', region: '', alsoIn: [], x: null, y: null, shape: null, exact: true, voltageKv: null, powerKw: null,
  energyKwh: null, status: 'RUNNING', startYear: null, remark: '', source: '', sourceDate: null, licence: 'PUBLIC', reliability: 'CHECKED', shown: true });
const form = reactive<{ -readonly [key in keyof MapItemForm]: MapItemForm[key] }>(blank());
const at = reactive({ x: '' as number | string, y: '' as number | string, system: 'WGS' });
const line = computed(() => props.content === 'LINE'), sized = computed(() => props.content === 'STORAGE' || props.content === 'LOAD' || form.kind === 'CI_SOLAR');
const number = (value: unknown) => value === '' || value === null || value === undefined ? null : Number(value);
function take(value: MapItemDetail) {
  row.value = value;
  for (const key of Object.keys(blank()) as (keyof MapItemForm)[]) Object.assign(form, { [key]: value[key] });
  Object.assign(at, value.exact && value.x !== null ? { x: value.x / 1000, y: value.y! / 1000, system: 'WGS' } : { x: '', y: '', system: 'WGS' });
}
async function run(action: () => Promise<void>) {
  busy.value = true; error.value = '';
  try { await action(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; } finally { busy.value = false; }
}
const load = () => run(async () => take(await energyMapApi.item(props.no!)));
const save = () => run(async () => {
  if ((at.x === '') !== (at.y === '')) throw new Error('经度和纬度要一起填写。');
  const point = at.x === '' ? null : at.system === 'GCJ' ? fromGcj02([Number(at.x), Number(at.y)]) : [Number(at.x), Number(at.y)] as const;
  const where = line.value ? {} : { x: point && Math.round(point[0] * 1000), y: point && Math.round(point[1] * 1000), exact: true };
  await energyMapApi.saveItem(props.no, { ...form, ...where, sourceDate: form.sourceDate || null, voltageKv: number(form.voltageKv), startYear: number(form.startYear),
    powerKw: sized.value ? number(form.powerKw) : null, energyKwh: sized.value ? number(form.energyKwh) : null });
  changed.value = true; dialog.value?.close();
});
const remove = () => run(async () => { await energyMapApi.removeItem(props.no!); changed.value = true; dialog.value?.close(); });
onMounted(() => { dialog.value?.showModal(); if (props.no !== null) void load(); });
</script>

<template>
  <dialog ref="dialog" class="drawer" aria-labelledby="map-item-title" @close="emit('closed', changed)" @cancel="busy && $event.preventDefault()">
    <div role="dialog" aria-labelledby="map-item-title" data-map-item>
      <header><h2 id="map-item-title">{{ no === null ? `添加${names.contents[content]}` : row ? row.name || `${names.kinds[content][row.kind]}（没有名称）` : names.contents[content] }}</h2>
        <button type="button" class="quiet" :disabled="busy" @click="dialog?.close()">关闭</button></header>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <p v-if="busy && !row && no !== null" role="status">正在读取…</p>
      <form v-if="row || no === null" @submit.prevent="save">
        <div class="fields">
          <label>名称<input v-model="form.name" name="name" maxlength="80"></label>
          <label v-if="Object.keys(names.kinds[content]).length > 1">类型<select v-model="form.kind" name="kind"><option v-for="(title, key) in names.kinds[content]" :key="key" :value="key">{{ title }}</option></select></label>
          <label v-if="line || content === 'STATION'">电压等级（kV）<input v-model="form.voltageKv" name="voltage" type="number" min="1" max="1200" required></label>
          <PlaceFields v-if="!line" v-model="form.region" />
          <template v-if="!line">
            <label>经度<input v-model="at.x" name="longitude" type="number" step="any" min="70" max="140" placeholder="不知道可以不填"></label>
            <label>纬度<input v-model="at.y" name="latitude" type="number" step="any" min="3" max="56" placeholder="不知道可以不填"></label>
            <label>坐标来自<select v-model="at.system" name="system"><option value="WGS">天地图或 GPS</option><option value="GCJ">高德或腾讯地图</option></select></label>
          </template>
          <template v-if="sized"><label>功率（kW）<input v-model="form.powerKw" name="power" type="number" step="any" min="0"></label>
            <label v-if="content === 'STORAGE'">容量（kWh）<input v-model="form.energyKwh" name="energy" type="number" step="any" min="0"></label></template>
          <label>状态<select v-model="form.status" name="status"><option v-for="(title, key) in names.statuses" :key="key" :value="key">{{ title }}</option></select></label>
          <label>投运年份<input v-model="form.startYear" name="year" type="number" min="1880" max="2100"></label>
          <label>资料来源<input v-model="form.source" name="source" maxlength="120" required placeholder="网站、文件名称或提供单位"></label>
          <label>资料日期<input v-model="form.sourceDate" name="source-date" type="date"></label>
          <label>许可类别<select v-model="form.licence" name="licence"><option v-for="(title, key) in names.licences" :key="key" :value="key">{{ title }}</option></select></label>
          <label>可信程度<select v-model="form.reliability" name="reliability"><option v-for="(title, key) in names.reliabilities" :key="key" :value="key">{{ title }}</option></select></label>
          <label class="wide">备注（只有后台能看到）<input v-model="form.remark" name="remark" maxlength="200"></label>
          <label class="check"><input v-model="form.shown" name="shown" type="checkbox">在地图上显示</label>
          <p v-if="!line" class="hint">位置只保存到大约 100 米。不填经纬度时，显示在所选地区的中心，并标明位置不准。</p>
        </div>
        <div class="actions"><button class="primary" :disabled="busy || (!line && !form.region)">保存</button>
          <button v-if="no !== null && !removing" type="button" class="danger" :disabled="busy" @click="removing = true">删除</button></div>
        <p v-if="removing" class="confirmation"><span>删除后，下次发布时从地图上去掉。只是暂时不给用户看，可以取消“在地图上显示”。</span>
          <button type="button" class="danger" data-remove :disabled="busy" @click="remove">确认删除</button><button type="button" class="quiet" @click="removing = false">取消</button></p>
      </form>
      <section v-if="row?.history.length" class="history"><h3>修改记录</h3><div class="table-scroll"><table><thead><tr><th>时间</th><th>修改人</th><th>修改前</th></tr></thead>
        <tbody><tr v-for="entry in row.history" :key="entry.at"><td>{{ minute(entry.at) }}</td><td>{{ entry.by }}</td>
          <td>{{ [entry.before.name || '没有名称', entry.before.voltage_kv && `${entry.before.voltage_kv} kV`, names.statuses[entry.before.status], entry.before.source].filter(Boolean).join('，') }}</td></tr></tbody></table></div></section>
    </div>
  </dialog>
</template>

<style scoped>
form { margin-bottom: 1.5rem; }
.confirmation { margin-top: 1rem; }
</style>
