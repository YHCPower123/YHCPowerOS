<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import { fetchLogs, type LogEntry, type LogKind } from '../api/adminStaff';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts } from '../lib/pageParts';

const { part, parts, openPart } = usePageParts([
  { key: 'changes', title: '操作日志', icon: 'table', text: '谁在什么时候修改、发布或停用过内容' },
  { key: 'logins', title: '登录日志', icon: 'account', text: '谁在什么时候登录过总后台' },
]);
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
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
watch(part, now => {
  if (!now) return;
  kind.value = now === 'logins' ? 'LOGIN' : 'CHANGE'; search.value = ''; rows.value = []; next.value = null; void load();
}, { immediate: true });
</script>

<template>
  <div class="rule-panel" data-logs>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <template v-else>
    <div class="filter-card"><form class="filter-fields" @submit.prevent="load()"><label>人员、内容或操作<input v-model="search" name="log-search" maxlength="40"></label><button class="primary" :disabled="busy">查询</button></form></div>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <section class="card">
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>时间</th><th>人员</th><template v-if="kind === 'CHANGE'"><th>内容</th><th>操作</th></template><th>结果</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id"><td>{{ time(row.at) }}</td><td>{{ row.person }}</td>
          <template v-if="kind === 'CHANGE'"><td>{{ row.module }}</td><td>{{ row.action }}</td></template><td>{{ row.succeeded ? '成功' : '没有成功' }}</td></tr></tbody>
      </table></div>
      <p v-if="!busy && !error && !rows.length" class="muted">还没有记录。</p>
      <button v-if="next" type="button" class="quiet" :disabled="busy" @click="load(true)">查看更早的记录</button>
    </section>
    </template>
  </div>
</template>
