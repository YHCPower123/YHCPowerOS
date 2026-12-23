<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { fetchPublications, type Publication } from '../api/adminStaff';

const rows = shallowRef<readonly Publication[]>([]), minutes = ref(5), busy = ref(false), error = ref('');
const groups = computed(() => {
  const named = new Map<string, Publication[]>();
  for (const row of rows.value) named.set(row.group, [...(named.get(row.group) ?? []), row]);
  return [...named];
});
const waiting = computed(() => rows.value.reduce((sum, row) => sum + row.drafts, 0));
async function load() {
  busy.value = true; error.value = '';
  try {
    const value = await fetchPublications();
    rows.value = value.items; minutes.value = Math.max(1, Math.round(value.checkAfterSeconds / 60));
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '暂时无法读取。'; }
  finally { busy.value = false; }
}
const time = (value: string | null) => value
  ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }) : '';
onMounted(() => void load());
</script>

<template>
  <div class="rule-panel" data-publications>
    <section class="card">
      <p>内容发布后，正在使用的桌面端约 {{ minutes }} 分钟内自动更新，网页端下次打开就是新内容。已保存的项目保持原来的结果。</p>
      <p v-if="waiting" class="notice">有 {{ waiting }} 份草稿还没有发布，用户看到的仍是原来的内容。</p>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <button type="button" class="quiet" :disabled="busy" @click="load()">刷新</button>
    </section>
    <section v-for="[group, items] in groups" :key="group" class="card">
      <h3>{{ group }}</h3>
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>内容</th><th>已发布</th><th>待发布草稿</th><th>最近更新</th><th>用户端</th></tr></thead>
        <tbody><tr v-for="row in items" :key="row.key">
          <td><a :href="`#/${row.page}`">{{ row.title }}</a></td>
          <td>{{ row.published ? `${row.published} 条` : '还没有' }}</td>
          <td>{{ row.drafts ? `${row.drafts} 份` : '' }}</td>
          <td>{{ time(row.lastChangedAt) }}</td>
          <td>{{ row.delivery === 'COPY' ? '发布后自动同步' : '使用时读取最新内容' }}</td>
        </tr></tbody>
      </table></div>
    </section>
  </div>
</template>
