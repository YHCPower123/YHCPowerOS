<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { fetchLogs, type LogEntry, type LogKind } from '../api/adminStaff';

const kind = ref<LogKind>('CHANGE'), search = ref(''), busy = ref(false), error = ref('');
const rows = shallowRef<readonly LogEntry[]>([]), next = ref<number | null>(null);
let ticket = 0;
async function load(more = false) {
  const current = ++ticket;
  busy.value = true; error.value = '';
  try {
    const page = await fetchLogs(kind.value, search.value.trim(), more ? next.value ?? undefined : undefined);
    if (current !== ticket) return;
    rows.value = more ? [...rows.value, ...page.items] : page.items; next.value = page.next;
  } catch (reason) { if (current === ticket) error.value = reason instanceof Error ? reason.message : '暂时无法读取。'; }
  finally { if (current === ticket) busy.value = false; }
}
function choose(value: LogKind) { kind.value = value; rows.value = []; next.value = null; void load(); }
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
onMounted(() => void load());
</script>

<template>
  <div class="rule-panel" data-logs>
    <div class="classes" role="tablist" aria-label="日志类型">
      <button type="button" role="tab" :aria-selected="kind === 'CHANGE'" @click="choose('CHANGE')">操作日志</button>
      <button type="button" role="tab" :aria-selected="kind === 'LOGIN'" @click="choose('LOGIN')">登录日志</button>
    </div>
    <section class="card">
      <form class="toolbar-line" @submit.prevent="load()"><label>人员、内容或操作<input v-model="search" name="log-search" maxlength="40"></label><button :disabled="busy">查询</button></form>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>时间</th><th>人员</th><template v-if="kind === 'CHANGE'"><th>内容</th><th>操作</th></template><th>结果</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id"><td>{{ time(row.at) }}</td><td>{{ row.person }}</td>
          <template v-if="kind === 'CHANGE'"><td>{{ row.module }}</td><td>{{ row.action }}</td></template><td>{{ row.succeeded ? '成功' : '没有成功' }}</td></tr></tbody>
      </table></div>
      <p v-if="!busy && !error && !rows.length" class="muted">还没有记录。</p>
      <button v-if="next" type="button" class="quiet" :disabled="busy" @click="load(true)">查看更早的记录</button>
    </section>
  </div>
</template>
