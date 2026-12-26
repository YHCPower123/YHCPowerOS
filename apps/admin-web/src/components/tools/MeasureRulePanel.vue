<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from 'vue';
import PageCards from '../PageCards.vue';
import PagePart from '../PagePart.vue';
import { usePageParts } from '../../lib/pageParts';
import { fetchStorageThresholdSettings, saveStorageThresholdSettings, type StorageThresholdSettings } from '../../api/systemSettings';

const emit = defineEmits<{ guard: [value: boolean] }>();
const open = inject<(key: string) => void>('openAdminPage', () => undefined);
const { part, parts, openPart } = usePageParts([
  { key: 'storage-spread', title: '储能最低价差', icon: 'storage', text: '充放电价差低于多少时，储能不为赚差价而充放电' },
  { key: 'fixed', title: '固定规则', icon: 'table', text: '容量档位、所得税分档等写在软件里的规则，供查看' },
]);
const storageSettings = ref<StorageThresholdSettings | null>(null);
const storagePercent = ref('');
const storageBusy = ref(false);
const storageMessage = ref('');
const storageError = ref('');
const invalidStoragePercent = computed(() => !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(storagePercent.value)
  || storagePercent.value.length > 160);

// Decimal shifting preserves the API's exact decimal value, without floating-point conversion.
function shiftDecimal(value: string, places: number): string {
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const digits = `${whole}${fraction}`;
  const point = whole!.length + places;
  const padded = point <= 0 ? `0.${'0'.repeat(-point)}${digits}`
    : point >= digits.length ? `${digits}${'0'.repeat(point - digits.length)}`
      : `${digits.slice(0, point)}.${digits.slice(point)}`;
  const [integer, decimal = ''] = padded.split('.');
  const normalized = `${integer!.replace(/^0+(?=\d)/, '')}${decimal.replace(/0+$/, '') ? `.${decimal.replace(/0+$/, '')}` : ''}`;
  return negative && normalized !== '0' ? `-${normalized}` : normalized;
}

function adoptStorage(value: StorageThresholdSettings) {
  storageSettings.value = value;
  storagePercent.value = shiftDecimal(value.defaultRatio, 2);
}
async function loadStorage() {
  storageBusy.value = true; storageError.value = ''; storageMessage.value = '';
  try { adoptStorage(await fetchStorageThresholdSettings()); }
  catch (reason) { storageError.value = reason instanceof Error ? reason.message : '无法读取储能设置，请重试。'; }
  finally { storageBusy.value = false; }
}
async function saveStorage() {
  if (!storageSettings.value || storageBusy.value || invalidStoragePercent.value) return;
  storageBusy.value = true; storageError.value = ''; storageMessage.value = '';
  try {
    adoptStorage(await saveStorageThresholdSettings({ revision: storageSettings.value.revision,
      defaultRatio: shiftDecimal(storagePercent.value, -2) }));
    storageMessage.value = '已保存';
  } catch (reason) { storageError.value = reason instanceof Error ? reason.message : '储能设置保存失败，请重试。'; }
  finally { storageBusy.value = false; }
}
const changed = computed(() => !!storageSettings.value && storagePercent.value !== shiftDecimal(storageSettings.value.defaultRatio, 2));
watch([changed, storageBusy], () => emit('guard', changed.value || storageBusy.value), { flush: 'sync' });

/** Rules built into the calculation itself: shown so that nobody has to guess them, changed only with a software update. */
const fixed = [
  { name: '光伏、风电容量档位', value: '按自用比例 90%、80%、70%、60%、50% 各推荐一档，另加变压器容量档' },
  { name: '小微企业所得税分档', value: '年利润不超过 100 万元、100 万至 300 万元、300 万元以上，共三档', page: 'finance', link: '税率在“财务税率”里修改' },
  { name: '电费单核对', value: '电费单电量与负荷电量之比在 0.95 至 1.05 之间算正常，超出时提醒核对' },
  { name: '逆变器台数', value: '装机容量除以单台额定功率，四舍五入取整，最少 1 台' },
  { name: '光伏发电量修正', value: '有当地实际发电小时数时，按它修正辐射数据；没有时不修正', page: 'weather', link: '参考小时数在“风光资源”里修改' },
];
onMounted(loadStorage);
</script>

<template>
  <div class="rule-panel" data-measure-rules>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <PagePart :active="part === 'storage-spread'"><section class="card" :aria-busy="storageBusy">
      <p class="formula"><b>计算方法</b>默认的最低价差 =（峰段电价 − 谷段电价）× 下面的比例。充放电价差低于它时，储能不为赚差价而充放电。用户可以修改。</p>
      <p v-if="storageBusy && !storageSettings" role="status">正在读取…</p>
      <p v-if="storageError" class="notice error" role="alert">{{ storageError }} <button type="button" class="quiet" :disabled="storageBusy" @click="loadStorage">重新读取</button></p>
      <form v-if="storageSettings" class="toolbar-line" data-storage-settings @submit.prevent="saveStorage">
        <label for="storage-default-percent">最低价差比例（%）
          <input id="storage-default-percent" v-model="storagePercent" name="storageDefaultPercent" type="text" inputmode="decimal"
            :disabled="storageBusy" :aria-invalid="invalidStoragePercent"
            :aria-describedby="invalidStoragePercent ? 'storage-percent-error' : undefined" />
          <span v-if="invalidStoragePercent" id="storage-percent-error" class="field-error">请输入数字，最多保留两位小数。</span>
        </label>
        <button type="submit" :disabled="storageBusy || invalidStoragePercent || !changed">{{ storageBusy ? '正在保存…' : '保存' }}</button>
          <span role="status">{{ storageMessage }}</span>
      </form>
      <p class="muted">保存后立即用于新的测算，已保存的项目不变。</p>
    </section></PagePart>
    <PagePart :active="part === 'fixed'"><section class="card">
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>规则</th><th>内容</th><th>在哪里修改</th></tr></thead>
        <tbody><tr v-for="row in fixed" :key="row.name"><td>{{ row.name }}</td><td>{{ row.value }}</td>
          <td><button v-if="row.page" type="button" class="quiet" @click="open(row.page)">{{ row.link }}</button><span v-else class="muted">随软件更新调整</span></td></tr></tbody>
      </table></div>
    </section></PagePart>
  </div>
</template>

<style scoped>
td { white-space: normal; }
.field-error { color: var(--yhc-danger); }
</style>
