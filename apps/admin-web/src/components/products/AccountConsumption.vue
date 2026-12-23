<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { catalogFetch } from '../../lib/acceptanceSession';

interface Receipt {
  provider: string;
  requestedModel: string;
  servedModel?: string;
  usage: Record<string, number> | null;
  billable?: boolean;
}
interface Row {
  id: string;
  at: string;
  operation: string;
  ruleRevision: number;
  delivered: boolean;
  modelCalls: Receipt[];
  platformDeliveries: { category: string; version: string; bytes: number; included: boolean }[];
  modelAmountCny: string | null;
  platformAmountCny: string | null;
  platformTransferredBytes?: number;
  platformBillableBytes?: number | null;
  totalAmountCny: string | null;
  estimatedPoints: number | null;
  deductedPoints: number;
  deductedAmountCny: string;
  settlementStatus?: string;
  settlementMode?: string;
}
const props = defineProps<{ userId: string }>();
const rows = ref<Row[]>([]);
const loaded = ref(false);
const busy = ref(false);
const more = ref(false);
const error = ref('');
let request: AbortController | undefined;
onUnmounted(() => request?.abort());
const cost = (value: string | null) => value === null ? '待核对' : `¥${value}`;
function settlementLabel(row: Row) {
  if (row.settlementStatus === 'APPLIED') {
    if (!row.deductedPoints) return '无需扣点';
    return row.settlementMode === 'LIVE' ? '已实际扣点' : '模拟已扣点';
  }
  if (row.settlementStatus === 'INSUFFICIENT') return '余额不足，未扣点';
  if (row.settlementStatus === 'UNPRICED') return '费用待核对，未扣点';
  return row.delivered ? '试算，未扣点' : '未交付';
}

async function load(append = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  const controller = request = new AbortController();
  try {
    const query = new URLSearchParams({ userId: props.userId, offset: String(append ? rows.value.length : 0) });
    const response = await catalogFetch('/api/v2/admin/product-accounts/consumption?' + query, { signal: controller.signal });
    if (!response.ok) throw new Error();
    const page = await response.json() as { items: Row[]; hasMore: boolean };
    if (controller.signal.aborted) return;
    rows.value = append ? [...rows.value, ...page.items] : page.items;
    more.value = page.hasMore;
    loaded.value = true;
  } catch {
    if (!controller.signal.aborted) error.value = '无法读取扣费明细，请重试。';
  } finally {
    if (!controller.signal.aborted) busy.value = false;
  }
}

onMounted(() => { void load(); });
</script>

<template>
  <section class="billing-records" aria-label="扣费明细">
    <p v-if="busy" role="status">正在读取扣费明细…</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="load()">重新读取</button></p>
    <p v-if="loaded && !rows.length">暂无扣费记录。</p>
    <article v-for="row in rows" :key="row.id">
      <h4>{{ new Date(row.at).toLocaleString('zh-CN') }} · 规则 v{{ row.ruleRevision }} · {{ settlementLabel(row) }}</h4>
      <dl>
        <div><dt>模型调用</dt><dd>{{ cost(row.modelAmountCny) }}</dd></div>
        <div><dt>数据／算法费</dt><dd>{{ cost(row.platformAmountCny) }}</dd></div>
        <div><dt>合计计费</dt><dd>{{ cost(row.totalAmountCny) }}<template v-if="row.estimatedPoints !== null"> · {{ row.estimatedPoints }} 点</template></dd></div>
        <div><dt>已扣源力点及折合金额</dt><dd>{{ row.deductedPoints }} 点 · {{ cost(row.deductedAmountCny) }}</dd></div>
      </dl>
      <p v-if="row.platformTransferredBytes !== undefined">
        传输 {{ row.platformTransferredBytes.toLocaleString() }} B ·
        {{ row.platformBillableBytes == null ? '流量费率未配置' : '计费 ' + row.platformBillableBytes.toLocaleString() + ' B' }}
      </p>
      <ul v-if="row.modelCalls.length">
        <li v-for="(call, index) in row.modelCalls" :key="index">
          {{ call.provider }} · {{ call.servedModel ?? call.requestedModel }} ·
          输入 {{ call.usage?.prompt_tokens ?? '未知' }} / 输出 {{ call.usage?.completion_tokens ?? '未知' }} token
          · 缓存命中 {{ call.usage?.prompt_cache_hit_tokens ?? call.usage?.cached_tokens ?? '未知' }}
          <template v-if="call.billable === false"> · 内部调用</template>
        </li>
      </ul>
      <ul v-if="row.platformDeliveries.length">
        <li v-for="(delivery, index) in row.platformDeliveries" :key="index">
          {{ delivery.category }} · {{ delivery.version }} · {{ delivery.bytes }} B
          <template v-if="row.platformTransferredBytes === undefined"> · {{ delivery.included ? '基础权益抵扣' : '未计流量费' }}</template>
        </li>
      </ul>
      <p v-else>该次任务未记录平台数据下发。</p>
    </article>
    <button v-if="more" type="button" :disabled="busy" @click="load(true)">查看更多</button>
  </section>
</template>

<style scoped>
.billing-records, article { border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); padding: .75rem; margin-top: .65rem; }
h4 { margin: 0 0 .7rem; }
dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: .7rem; }
dd { margin: .2rem 0 0; overflow-wrap: anywhere; }
</style>
