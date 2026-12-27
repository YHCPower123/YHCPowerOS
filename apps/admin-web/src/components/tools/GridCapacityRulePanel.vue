<script setup lang="ts">
import { computed, ref } from 'vue';
import { energyCapacity, stationCapacity, type GridCapacityRule, type GridProjectType, type StationLine } from '@yhcpower/domain/grid-capacity';
import { usePageParts } from '../../lib/pageParts';
import { useCalculationRule } from '../../lib/calculationRuleDraft';
import PageCards from '../PageCards.vue';
import RuleActions from './RuleActions.vue';
import RuleStatus from './RuleStatus.vue';

const emit = defineEmits<{ guard: [value: boolean] }>();
const classes = [
  { key: 'COMMERCIAL_INDUSTRIAL', part: 'transformer', icon: 'coupling', text: '按年用电量推算变压器容量，可选档位和安全比例', label: '工商业变压器', unit: 'kVA', size: '变压器容量', ratio: '变压器安全比例' },
  { key: 'RESIDENTIAL', part: 'household', icon: 'home', text: '按年用电量推算户用的受电上限', label: '户用受电上限', unit: 'kW', size: '受电上限', ratio: '受电上限可用比例' },
  { key: 'UTILITY_SCALE', part: 'station', icon: 'geo', text: '按装机容量确定接入电压和升压站容量', label: '集中式升压站', unit: 'kVA', size: '升压站容量', ratio: '升压站安全比例' },
] as const;
type Entered = { enabled: boolean; percent: string; factor: string; tiers: string; step: string };
type EnteredLine = Omit<StationLine, 'tiers' | 'upperMw' | 'alternativeVoltageKv'> & { tiers: string; upperMw: string; alternativeVoltageKv: string };
type Form = Record<Exclude<GridProjectType, 'UTILITY_SCALE'>, Entered> & { UTILITY_SCALE: { enabled: boolean; percent: string; lines: EnteredLine[] } };

const { part, parts, openPart } = usePageParts(classes.map(row => ({ key: row.part, title: row.label, icon: row.icon, text: row.text })));
const selected = computed<GridProjectType>(() => classes.find(row => row.part === part.value)?.key ?? 'COMMERCIAL_INDUSTRIAL'), annual = ref('400'), installed = ref('60');
const current = computed(() => classes.find(row => row.key === selected.value)!);

const list = (tiers: readonly string[]) => tiers.join('，');
const percent = (ratio: string) => String(Number((Number(ratio) * 100).toFixed(2)));
function toForm(rule: GridCapacityRule): Form {
  const rated = (row: GridCapacityRule['RESIDENTIAL']): Entered =>
    ({ enabled: row.enabled, percent: percent(row.safetyRatio), factor: row.factor, tiers: list(row.tiers), step: row.step });
  return { COMMERCIAL_INDUSTRIAL: rated(rule.COMMERCIAL_INDUSTRIAL), RESIDENTIAL: rated(rule.RESIDENTIAL),
    UTILITY_SCALE: { enabled: rule.UTILITY_SCALE.enabled, percent: percent(rule.UTILITY_SCALE.safetyRatio),
      lines: rule.UTILITY_SCALE.lines.map(line => ({ ...line, tiers: list(line.tiers), upperMw: line.upperMw ?? '', alternativeVoltageKv: line.alternativeVoltageKv ?? '' })) } };
}
function number(value: string, label: string): string {
  const text = value.trim();
  if (!/^\d{1,9}(?:\.\d{1,4})?$/.test(text)) throw new Error(`请核对“${label}”：填写数字，最多 4 位小数。`);
  return text.replace(/^0+(?=\d)/, '');
}
function sizes(value: string, label: string): string[] {
  const values = value.split(/[\s,，、;；]+/).filter(Boolean).map(size => number(size, label));
  if (!values.length) throw new Error(`请填写“${label}”。`);
  return values;
}
function toRule(value: Form): GridCapacityRule {
  const ratio = (text: string, label: string) => String(Number((Number(number(text, label)) / 100).toFixed(4)));
  const rated = (row: Entered, name: string, label: string) => ({ enabled: row.enabled, safetyRatio: ratio(row.percent, label),
    factor: number(row.factor, name + '系数'), tiers: sizes(row.tiers, name + '档位'), step: number(row.step, name + '超出档位后的递增值') });
  return { COMMERCIAL_INDUSTRIAL: rated(value.COMMERCIAL_INDUSTRIAL, '工商业', '变压器安全比例'),
    RESIDENTIAL: rated(value.RESIDENTIAL, '户用', '受电上限可用比例'),
    UTILITY_SCALE: { enabled: value.UTILITY_SCALE.enabled, safetyRatio: ratio(value.UTILITY_SCALE.percent, '升压站安全比例'),
      lines: value.UTILITY_SCALE.lines.map((line, index) => ({ upperMw: line.upperMw.trim() ? number(line.upperMw, `第 ${index + 1} 行装机上限`) : null,
        upperIncluded: line.upperIncluded, voltageKv: number(line.voltageKv, `第 ${index + 1} 行电压`),
        alternativeVoltageKv: line.alternativeVoltageKv.trim() ? number(line.alternativeVoltageKv, `第 ${index + 1} 行可选电压`) : null,
        tiers: sizes(line.tiers, `第 ${index + 1} 行档位`), step: number(line.step, `第 ${index + 1} 行递增值`) })) } };
}

const rule = useCalculationRule('GRID_CAPACITY', toForm, toRule, value => emit('guard', value));
const form = computed(() => rule.form as Form | null);

function result(numbers: GridCapacityRule | null): string {
  if (!numbers) return '—';
  try {
    if (selected.value === 'UTILITY_SCALE') {
      const found = stationCapacity(numbers.UTILITY_SCALE, shift(installed.value, 3));
      if (!found) return '不推算';
      const { voltageKv, alternativeVoltageKv } = found.line;
      return `${voltageKv} kV${alternativeVoltageKv ? `（也可用 ${alternativeVoltageKv} kV）` : ''}，${found.size} kVA`;
    }
    const size = energyCapacity(numbers[selected.value], shift(annual.value, 4));
    return size === null ? '不推算' : `${size} ${current.value.unit}`;
  } catch { return '请核对输入'; }
}
/** Move the decimal point, so that no amount passes through a floating number. */
function shift(value: string, places: number): string {
  const [whole = '', fraction = ''] = number(value, '试算数值').split('.');
  const digits = whole + fraction.padEnd(places, '0'), point = whole.length + places;
  return digits.slice(0, point) + (digits.length > point ? '.' + digits.slice(point) : '');
}
const before = computed(() => result(rule.state?.published ?? null));
const after = computed(() => { try { return form.value ? result(toRule(form.value)) : '—'; } catch { return '请核对输入'; } });

function addLine() {
  const lines = form.value!.UTILITY_SCALE.lines, last = lines.at(-1)!;
  lines.splice(lines.length - 1, 0, { ...last, upperMw: '', alternativeVoltageKv: '' });
}
</script>

<template>
  <section class="rule-panel" data-grid-capacity-rule>
    <RuleStatus :rule="rule" />
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <template v-else-if="rule.state && form">
      <fieldset :disabled="rule.busy" class="card">
        <template v-for="row in classes.slice(0, 2)" :key="row.key">
          <div v-if="selected === row.key && row.key !== 'UTILITY_SCALE'">
            <p class="formula"><b>计算方法</b>年用电量（万度）× 系数，取不小于结果的最小档位。超出最大档位后，按递增值向上取整。用户填写了{{ row.size }}时，以用户填写的为准。</p>
            <div class="fields">
              <label>系数（{{ row.unit }}／万度）<input v-model="form[row.key].factor" data-factor inputmode="decimal"></label>
              <label>{{ row.ratio }}（%）<input v-model="form[row.key].percent" data-ratio inputmode="decimal"></label>
              <label>超出最大档位后每次增加（{{ row.unit }}）<input v-model="form[row.key].step" inputmode="decimal"></label>
              <label class="wide">可选档位（{{ row.unit }}，从小到大，用逗号隔开）<textarea v-model="form[row.key].tiers" data-tiers rows="2" /></label>
              <label class="check"><input v-model="form[row.key].enabled" type="checkbox">启用自动推算。停用后由用户自己填写{{ row.size }}</label>
            </div>
          </div>
        </template>
        <div v-if="selected === 'UTILITY_SCALE'">
          <p class="formula"><b>计算方法</b>先按装机容量确定接入电压，再用装机容量 ÷ 安全比例，取这条线路上不小于结果的最小档位。装机容量是光伏加风电，储能功率更大时取储能功率。</p>
          <div class="fields">
            <label>升压站安全比例（%）<input v-model="form.UTILITY_SCALE.percent" data-ratio inputmode="decimal"></label>
            <label class="check"><input v-model="form.UTILITY_SCALE.enabled" type="checkbox">启用自动推算。停用后由用户自己填写升压站容量</label>
          </div>
          <div class="table-scroll" tabindex="0">
            <table>
              <thead><tr><th>装机容量上限（MW）</th><th>默认电压（kV）</th><th>也可用电压（kV）</th><th>升压站档位（kVA）</th><th>超出后每次增加</th><th /></tr></thead>
              <tbody>
                <tr v-for="(line, index) in form.UTILITY_SCALE.lines" :key="index" data-station-line>
                  <td v-if="index < form.UTILITY_SCALE.lines.length - 1">
                    <input v-model="line.upperMw" :aria-label="`第 ${index + 1} 行装机上限`" inputmode="decimal">
                    <label class="check"><input v-model="line.upperIncluded" type="checkbox">含上限</label>
                  </td>
                  <td v-else>以上全部</td>
                  <td><input v-model="line.voltageKv" :aria-label="`第 ${index + 1} 行默认电压`" inputmode="decimal"></td>
                  <td><input v-model="line.alternativeVoltageKv" :aria-label="`第 ${index + 1} 行可选电压`" inputmode="decimal" placeholder="无"></td>
                  <td class="tiers"><textarea v-model="line.tiers" :aria-label="`第 ${index + 1} 行档位`" rows="3" /></td>
                  <td><input v-model="line.step" :aria-label="`第 ${index + 1} 行递增值`" inputmode="decimal"></td>
                  <td><button v-if="index < form.UTILITY_SCALE.lines.length - 1" type="button" class="danger" @click="form.UTILITY_SCALE.lines.splice(index, 1)">删除</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <button type="button" class="quiet" @click="addLine">增加一段装机范围</button>
        </div>
      </fieldset>

      <section class="card" aria-label="试算">
        <h3>试算</h3>
        <div class="trial">
          <label v-if="selected === 'UTILITY_SCALE'">装机容量（MW）<input v-model="installed" data-trial inputmode="decimal"></label>
          <label v-else>年用电量（万度）<input v-model="annual" data-trial inputmode="decimal"></label>
          <dl><div><dt>按已发布规则</dt><dd data-before>{{ before }}</dd></div><div :class="{ changed: before !== after }"><dt>按当前修改</dt><dd data-after>{{ after }}</dd></div></dl>
        </div>
      </section>

      <RuleActions :rule="rule" />
    </template>
  </section>
</template>
