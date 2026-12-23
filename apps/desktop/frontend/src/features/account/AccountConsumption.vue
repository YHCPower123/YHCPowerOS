<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';

interface Row {
  id: string;
  at: string;
  operation: string;
  estimatedPoints: number | null;
  totalAmountCny: string | null;
  deductedPoints: number;
  deductedAmountCny: string;
  settlementStatus?: 'SIMULATED_DEBIT' | 'DEBITED' | 'INCLUDED';
}
const props = defineProps<{ epoch: number; connected: boolean }>();
const rows = ref<Row[]>([]);
const more = ref(false);
const busy = ref(false);
const loaded = ref(false);
const error = ref('');
let generation = 0;
onUnmounted(() => { generation++; });
const titles: Record<string, string> = {
  chat: 'AI 对话', bill: '电费单识别', 'bill-archive-review': '账单复核', load: '负荷数据识别',
  'site-recognize': 'AI 底图识别', 'site-render': 'AI 效果图美化', 'knowledge-article-export': '\u77e5\u8bc6\u6587\u7ae0\u5bfc\u51fa', 'project-input-export': '基础数据导出',
};

async function load(append = false) {
  if (!props.connected || busy.value) return;
  const current = generation;
  busy.value = true;
  error.value = '';
  try {
    const page = await invokeDesktopCommand<{ items: Row[]; hasMore: boolean }>('read_account_consumption', {
      accountEpoch: props.epoch, offset: append ? rows.value.length : 0,
    });
    if (current !== generation) return;
    rows.value = append ? [...rows.value, ...page.items] : page.items;
    more.value = page.hasMore;
    loaded.value = true;
  } catch {
    if (current === generation) error.value = '暂时无法读取消费记录，请重试。';
  } finally {
    if (current === generation) busy.value = false;
  }
}

watch(() => [props.epoch, props.connected], () => {
  generation++;
  rows.value = [];
  busy.value = loaded.value = more.value = false;
  error.value = '';
  void load();
}, { immediate: true });
</script>

<template>
  <p v-if="!connected">登录账号后查看消费记录。</p>
  <template v-else>
    <p v-if="busy" role="status">正在读取消费记录…</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="load()">重新读取</button></p>
    <p v-if="loaded && !rows.length">暂无消费记录。</p>
    <div v-if="rows.length" class="consumption-table">
      <table aria-label="消费记录">
        <thead><tr><th scope="col">时间</th><th scope="col">事项</th><th scope="col">合计源力点</th>
          <th scope="col">金额（折合）</th><th scope="col">状态</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>{{ new Date(row.at).toLocaleString('zh-CN') }}</td><td>{{ titles[row.operation] ?? '平台服务' }}</td>
            <td>{{ row.settlementStatus ? `${row.deductedPoints} 点` : row.estimatedPoints === null ? '待核对' : `${row.estimatedPoints} 点` }}</td>
            <td>{{ row.settlementStatus ? `¥${row.deductedAmountCny}` : row.totalAmountCny === null ? '待核对' : `¥${row.totalAmountCny}` }}</td>
            <td>{{ row.settlementStatus === 'DEBITED' ? '已扣点' : row.settlementStatus === 'SIMULATED_DEBIT' ? '模拟已扣' : row.settlementStatus === 'INCLUDED' ? '无需扣点' : '试算，未扣点' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="more" type="button" :disabled="busy" @click="load(true)">查看更多</button>
  </template>
</template>

<style scoped>
.consumption-table { overflow-x: auto; margin-bottom: 1rem; }
table { width: 100%; border-collapse: collapse; text-align: left; }
th, td { padding: .65rem; border-bottom: 1px solid var(--approved-line); white-space: nowrap; }
th { background: var(--approved-paper, #eff5fa); }
button { color: var(--approved-ink); background: white; border: 1px solid var(--approved-line); border-radius: 8px; padding: .55rem .8rem; cursor: pointer; }
</style>
