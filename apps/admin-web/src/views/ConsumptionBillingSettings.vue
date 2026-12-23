<script setup lang="ts">
import { ref } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

const endpoint = '/api/v2/admin/system/consumption-billing';
const fields = [
  ['cacheHitCnyPerMillion', '缓存命中输入'],
  ['cacheMissCnyPerMillion', '缓存未命中输入'],
  ['outputCnyPerMillion', '输出'],
  ['multiplier', '计费倍数'],
] as const;
type PriceField = typeof fields[number][0];
type Rule = Record<PriceField, string> & { revision: number; pointsPerYuan: number; settlementMode?: 'LOCAL_SIMULATION' | 'TRIAL' | 'LIVE';
  dataCnyPerGiB?: string | null; includedDataMiB?: number | null };
const rule = ref<Rule>();
const dataPrice = ref('');
const allowance = ref('');
const busy = ref(false);
const status = ref('');
const error = ref('');

async function request(save = false) {
  if (busy.value || (save && !rule.value)) return;
  busy.value = true;
  error.value = status.value = '';
  try {
    const body = save && rule.value
      ? { ...Object.fromEntries(fields.map(([key]) => [key, rule.value![key]])), expectedRevision: rule.value.revision,
          dataCnyPerGiB: dataPrice.value || null, includedDataMiB: allowance.value === '' ? null : Number(allowance.value) }
      : undefined;
    const response = await catalogFetch(endpoint, body ? {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : undefined);
    if (response.status === 409) {
      error.value = '规则已更新，请重新读取后再编辑。';
      return;
    }
    if (!response.ok) throw new Error();
    rule.value = await response.json() as Rule;
    dataPrice.value = rule.value.dataCnyPerGiB ?? '';
    allowance.value = rule.value.includedDataMiB?.toString() ?? '';
    if (save) status.value = '已保存扣费规则。';
  } catch {
    error.value = save ? '保存失败，请核对单价和倍数后重试。' : '无法读取扣费规则，请重试。';
  } finally {
    busy.value = false;
  }
}

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !rule.value) void request();
}
</script>

<template>
  <details open class="settings-panel" @toggle="open">
    <summary>扣费规则</summary>
    <p v-if="error" role="alert">{{ error }} <button type="button" :disabled="busy" @click="request()">重新读取</button></p>
    <p v-if="busy && !rule" role="status">正在读取扣费规则…</p>
    <template v-if="rule">
      <p>{{ rule.settlementMode === 'LIVE' ? '联网 AI 对话从个人源力点余额扣点，单次上限见支付设置。' : rule.settlementMode === 'LOCAL_SIMULATION' ? '试用账号只扣模拟的源力点，不扣现金。' : '当前为试算，实际扣点和扣款均为零。' }}</p>
      <h2>模型调用</h2>
      <p>以 DeepSeek V4 Pro 高峰牌价为基准，每 {{ rule.pointsPerYuan }} 源力点折合 1 元。</p>
      <form class="editor" :aria-busy="busy" @submit.prevent="request(true)">
        <label v-for="[key, title] in fields" :key="key">
          {{ title }}{{ key === 'multiplier' ? '' : '（元／百万 token）' }}
          <input v-model.trim="rule[key]" type="text" inputmode="decimal" pattern="[0-9]+(\.[0-9]{1,6})?"
            maxlength="12" required :disabled="busy">
        </label>
        <div class="span">
          <h2>数据／算法费</h2>
          <p>只有在云端暂存项目时按用量计费，超出套餐的部分按下面的单价扣源力点。查询和桌面端测算免费。</p>
          <p v-if="rule.dataCnyPerGiB == null">流量费率尚未配置。</p>
        </div>
        <label>超额流量单价（元／GiB）
          <input v-model.trim="dataPrice" inputmode="decimal" pattern="[0-9]+(\.[0-9]{1,6})?" maxlength="12"
            :required="allowance !== ''" :disabled="busy">
        </label>
        <label>每项目基础额度（MiB）
          <input :value="allowance" type="number" min="0" max="1048576" step="1"
            :required="dataPrice !== ''" :disabled="busy" @input="allowance = ($event.target as HTMLInputElement).value">
        </label>
        <div class="span">
          <button type="submit" :disabled="busy">保存扣费规则</button>
          <span role="status">{{ status }}</span>
        </div>
      </form>
    </template>
  </details>
</template>
