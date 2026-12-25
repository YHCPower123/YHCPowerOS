<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { catalogFetch } from '../../lib/acceptanceSession';
import { minute, points, yuan } from '../../lib/displayText';

interface Receipt {
  requestedModel: string;
  servedModel?: string;
  usage: Record<string, number> | null;
}
interface Row {
  id: string;
  at: string;
  operation: string;
  delivered: boolean;
  modelCalls: Receipt[];
  modelAmountCny: string | null;
  platformAmountCny: string | null;
  totalAmountCny: string | null;
  deductedPoints: number;
  settlementStatus?: string;
}
const props = defineProps<{ userId: string }>();
const rows = ref<Row[]>([]);
const loaded = ref(false);
const busy = ref(false);
const more = ref(false);
const error = ref('');
let request: AbortController | undefined;
onUnmounted(() => request?.abort());
const titles: Record<string, string> = {
  chat: 'AI 对话', bill: '电费单识别', 'bill-archive-review': '账单复核', load: '负荷数据识别', 'site-recognize': 'AI 底图识别',
  'site-render': 'AI 效果图', 'knowledge-article-export': '知识文章导出', 'project-input-export': '基础数据导出',
  'catalog-data': '数据下载', 'cloud-project-calculation': '云端项目测算',
};
const cost = (value: string | null) => value === null ? '待核对' : yuan(value);
function result(row: Row) {
  if (row.settlementStatus === 'APPLIED') return row.deductedPoints ? `已扣 ${points(row.deductedPoints)}` : '不收费';
  if (row.settlementStatus === 'INSUFFICIENT') return '余额不足，没有扣除';
  if (row.settlementStatus === 'UNPRICED') return '费用待核对，没有扣除';
  return row.delivered ? '没有扣除' : '没有完成，不收费';
}
function usage(call: Receipt) {
  const input = call.usage?.prompt_tokens, output = call.usage?.completion_tokens;
  return `${call.servedModel ?? call.requestedModel}：输入 ${input?.toLocaleString('zh-CN') ?? '未知'}，输出 ${output?.toLocaleString('zh-CN') ?? '未知'}`;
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
    if (!controller.signal.aborted) error.value = '消费记录暂时没有读到。';
  } finally {
    if (!controller.signal.aborted) busy.value = false;
  }
}

onMounted(() => { void load(); });
</script>

<template>
  <section aria-label="消费记录">
    <table v-if="rows.length"><thead><tr><th>时间</th><th>内容</th><th class="number">费用</th><th>结果</th></tr></thead>
      <tbody><tr v-for="row in rows" :key="row.id"><td>{{ minute(row.at) }}</td>
        <td>{{ titles[row.operation] ?? '其他使用' }}<details v-if="row.modelCalls.length"><summary>费用明细</summary>
          AI 模型 {{ cost(row.modelAmountCny) }}，数据与测算 {{ cost(row.platformAmountCny) }}<span v-for="(call, index) in row.modelCalls" :key="index">{{ usage(call) }}</span></details></td>
        <td class="number">{{ cost(row.totalAmountCny) }}</td><td>{{ result(row) }}</td></tr></tbody></table>
    <p v-if="busy" role="status">正在读取…</p>
    <p v-else-if="error" role="alert">{{ error }} <button type="button" class="quiet" @click="load(rows.length > 0)">重试</button></p>
    <p v-else-if="loaded && !rows.length" class="muted">还没有消费记录。</p>
    <button v-else-if="more" type="button" class="quiet" @click="load(true)">查看更多</button>
  </section>
</template>

<style scoped>
details { color: var(--yhc-text-muted); font-size: .85rem; }
summary { color: var(--yhc-blue-action); cursor: pointer; }
details span { display: block; }
</style>
