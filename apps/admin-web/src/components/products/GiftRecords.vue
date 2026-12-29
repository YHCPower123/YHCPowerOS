<script setup lang="ts">
import { onUnmounted, ref, shallowRef } from 'vue';
import { giftRecords, giftTitle, type GiftPage } from '../../api/accountManagement';
import { fen, minute, points } from '../../lib/displayText';
import ListPager from '../ListPager.vue';

const emit = defineEmits<{ find: [login: string] }>();
const PAGE = 20;
const list = shallowRef<GiftPage | null>(null), page = ref(0), loading = ref(false), error = ref('');
let request: AbortController | undefined;

async function load(target = page.value) {
  request?.abort();
  const { signal } = request = new AbortController();
  loading.value = true; error.value = '';
  try {
    const result = await giftRecords(target * PAGE, signal);
    if (!signal.aborted) { list.value = result; page.value = target; }
  } catch (reason) { if (!signal.aborted) error.value = reason instanceof Error ? reason.message : '暂时无法读取赠送记录，请重试。'; }
  finally { if (!signal.aborted) loading.value = false; }
}
onUnmounted(() => request?.abort());
void load(0);
</script>

<template>
  <section class="card" data-gifts>
    <div class="toolbar-line"><h3>赠送记录</h3><button type="button" class="quiet" :disabled="loading" @click="load()">刷新</button></div>
    <p v-if="list" class="muted">赠送金合计 {{ fen(list.totalFen) }}，本月 {{ fen(list.monthFen) }}。赠送金按赠送时的售价记，不算收款，也不给推荐人计推广收益。</p>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load()">重试</button></p>
    <div v-if="list?.items.length" class="table-scroll" tabindex="0" :aria-busy="loading"><table aria-label="赠送记录">
      <thead><tr><th>时间</th><th>用户</th><th>赠送内容</th><th class="number">源力点</th><th class="number">赠送金</th><th>原因</th><th>经办人</th></tr></thead>
      <tbody><tr v-for="row in list.items" :key="row.id">
        <td>{{ minute(row.createdAt) }}</td>
        <td><button v-if="row.loginName" type="button" @click="emit('find', row.loginName)">{{ row.displayName }}</button><template v-else>—</template></td>
        <td>{{ giftTitle(row) }}</td>
        <td class="number">{{ row.points ? points(row.points) : '—' }}</td>
        <td class="number">{{ fen(row.amountFen) }}</td>
        <td class="reason">{{ row.note }}</td><td>{{ row.givenBy || '—' }}</td>
      </tr></tbody>
    </table></div>
    <p v-else-if="loading" class="muted" role="status">正在读取…</p>
    <p v-else-if="list && !error" class="muted">还没有赠送过。在“用户列表”里点用户右边的“赠送”。</p>
    <ListPager v-if="list?.total" :model-value="page" :total="list.total" :page-size="PAGE" unit="次赠送" :disabled="loading" @update:model-value="load" />
  </section>
</template>

<style scoped>
.toolbar-line { align-items: center; }
.toolbar-line h3 { flex: 1; margin: 0; }
.number { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.reason { max-width: 18rem; overflow-wrap: anywhere; }
</style>
