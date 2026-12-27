<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { typeIcons, type DeviceTemplate, type DeviceTemplateRule, type StandardReading, type TemplatePoint } from '../api/deviceTemplates';
import PageCards from '../components/PageCards.vue';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { useCalculationRule } from '../lib/calculationRuleDraft';
import { usePageParts } from '../lib/pageParts';

const emit = defineEmits<{ guard: [value: boolean] }>();
const copy = (value: DeviceTemplateRule): DeviceTemplateRule => JSON.parse(JSON.stringify(value));
const rule = useCalculationRule('DEVICE_TEMPLATES', copy, copy, value => emit('guard', value),
  { drafted: '发布后用户才能选用。', published: '桌面端会自动更新，已接入的设备不变。' });
const form = computed(() => rule.form as DeviceTemplateRule | null);
const brands = (type: string) => form.value?.templates.filter(item => item.type === type && !item.id.startsWith('general-')) ?? [];
const { part, parts, openPart } = usePageParts(() => (form.value?.types ?? []).map(type => ({
  key: type.id.toLowerCase(), title: type.name, icon: typeIcons[type.id],
  text: type.readings.slice(0, 4).map(row => row.name).join('、'),
  state: brands(type.id).length ? `${brands(type.id).length} 个品牌型号` : '只有通用模板' })));
const type = computed(() => form.value?.types.find(row => row.id.toLowerCase() === part.value));
const templates = computed(() => form.value?.templates.filter(item => item.type === type.value?.id) ?? []);
const open = ref('');
const editing = computed(() => templates.value.find(item => item.id === open.value));
watch(part, () => { open.value = ''; });

const modes = { rate: '瞬时值', counter: '累计值', gauge: '状态值' };
const formats = [['int16', '16 位有符号'], ['uint16', '16 位无符号'], ['int32', '32 位有符号'], ['uint32', '32 位无符号'], ['float32', '32 位小数']] as const;
const orders = (point: TemplatePoint) => point.format.endsWith('16') ? [['ABCD', 'AB'], ['BADC', 'BA']] : [['ABCD', 'ABCD'], ['CDAB', 'CDAB'], ['BADC', 'BADC'], ['DCBA', 'DCBA']];
const pointOf = (item: DeviceTemplate, reading: StandardReading) => item.points.find(point => point.code === reading.code);
function toggle(item: DeviceTemplate, reading: StandardReading) {
  const at = item.points.findIndex(point => point.code === reading.code);
  if (at >= 0) { item.points.splice(at, 1); return; }
  const next = Math.max(-1, ...item.points.map(point => point.address + (point.format.endsWith('16') ? 0 : 1))) + 1;
  item.points.push({ code: reading.code, address: next, fc: 3, format: 'uint16', order: 'ABCD', scale: 1, offset: 0 });
}
function reformat(point: TemplatePoint) { if (point.format.endsWith('16') && !['ABCD', 'BADC'].includes(point.order)) point.order = 'ABCD'; }
function add(from?: DeviceTemplate) {
  const id = `${type.value!.id.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}`;
  form.value!.templates.push({ id, type: type.value!.id, brand: from?.brand ?? '新品牌', model: from ? `${from.model} 副本`.slice(0, 48) : '新型号', protocol: 'Modbus TCP',
    note: from?.note ?? '', hidden: false, points: from ? from.points.map(point => ({ ...point })) : [] });
  open.value = id;
}
function remove(item: DeviceTemplate) { form.value!.templates.splice(form.value!.templates.indexOf(item), 1); open.value = ''; }
</script>

<template>
  <div class="rule-panel" data-device-templates>
    <RuleStatus :rule="rule" />
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <template v-if="type && form && rule.state">
      <section v-if="!editing" class="card">
        <div class="toolbar-line"><h3>品牌和型号</h3><button type="button" class="quiet" data-add-template :disabled="rule.busy" @click="add()">新增品牌型号</button></div>
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>品牌</th><th>型号</th><th>已填的读数</th><th>给用户选用</th><th /></tr></thead>
          <tbody><tr v-for="item in templates" :key="item.id" :data-template="item.id">
            <td>{{ item.brand }}</td><td>{{ item.model }}</td><td>{{ item.points.length }} / {{ type.readings.length }}</td><td>{{ item.hidden ? '不显示' : '显示' }}</td>
            <td><button type="button" class="quiet" :disabled="rule.busy" @click="open = item.id">编辑</button>
              <button type="button" class="quiet" :disabled="rule.busy" @click="add(item)">复制</button></td></tr></tbody>
        </table></div>
      </section>
      <section v-else class="card">
        <div class="toolbar-line"><h3>{{ editing.brand }} {{ editing.model }}</h3><button type="button" class="quiet" @click="open = ''">返回列表</button></div>
        <div class="fields">
          <label>品牌<input v-model.trim="editing.brand" maxlength="32" required></label>
          <label>型号<input v-model.trim="editing.model" maxlength="48" required></label>
          <label class="wide">说明<input v-model.trim="editing.note" maxlength="200" placeholder="资料来源和注意事项，用户选用时能看到"></label>
          <label class="check"><input type="checkbox" :checked="!editing.hidden" @change="editing.hidden = !($event.target as HTMLInputElement).checked">给用户选用</label>
        </div>
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>读数</th><th>类型</th><th>地址</th><th>读取方式</th><th>数据格式</th><th>字节顺序</th><th>倍率</th><th>偏移</th></tr></thead>
          <tbody><tr v-for="reading in type.readings" :key="reading.code" :data-reading="reading.code">
            <td><label class="check"><input type="checkbox" :checked="!!pointOf(editing, reading)" @change="toggle(editing!, reading)">{{ reading.name }}{{ reading.unit === '状态' ? '' : `（${reading.unit}）` }}</label></td>
            <td>{{ modes[reading.mode] }}</td>
            <template v-for="point in [pointOf(editing, reading)]" :key="reading.code"><template v-if="point">
              <td><input v-model.number="point.address" type="number" min="0" max="65535" :aria-label="`${reading.name}的地址`"></td>
              <td><select v-model="point.fc" :aria-label="`${reading.name}的读取方式`"><option :value="3">保持寄存器（03）</option><option :value="4">输入寄存器（04）</option></select></td>
              <td><select v-model="point.format" :aria-label="`${reading.name}的数据格式`" @change="reformat(point)"><option v-for="[value, label] in formats" :key="value" :value="value">{{ label }}</option></select></td>
              <td><select v-model="point.order" :aria-label="`${reading.name}的字节顺序`"><option v-for="[value, label] in orders(point)" :key="value" :value="value">{{ label }}</option></select></td>
              <td><input v-model.number="point.scale" type="number" step="any" :aria-label="`${reading.name}的倍率`"></td>
              <td><input v-model.number="point.offset" type="number" step="any" :aria-label="`${reading.name}的偏移`"></td>
            </template><td v-else colspan="6" class="muted">没有填，用户接入时自己填写</td></template></tr></tbody>
        </table></div>
        <div v-if="!editing.id.startsWith('general-')" class="actions"><button type="button" class="danger" data-remove-template @click="remove(editing)">删除这个型号</button></div>
      </section>
    </template>
    <RuleActions v-if="rule.state && form" :rule="rule" effect="发布后，用户新增设备时可以选用。已接入的设备不变。" />
  </div>
</template>

<style scoped>
td input[type='number'] { width: 7rem; }
td .check { white-space: nowrap; }
</style>
