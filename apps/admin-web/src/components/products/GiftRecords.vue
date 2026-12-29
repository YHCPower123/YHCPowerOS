<script setup lang="ts">
import { computed, inject, onUnmounted, ref, shallowRef, type Ref } from 'vue';
import { giftRecords, giftTitle, type GiftPage, type GiftRecord } from '../../api/accountManagement';
import type { AdminProfile } from '../../api/adminStaff';
import { day, fen, minute, points } from '../../lib/displayText';
import ListPager from '../ListPager.vue';
import GiftRevokeDialog from './GiftRevokeDialog.vue';

const emit = defineEmits<{ find: [login: string]; busy: [busy: boolean] }>();
const PAGE = 20;
const list = shallowRef<GiftPage | null>(null), page = ref(0), loading = ref(false), error = ref('');
let request: AbortController | undefined;
const profile = inject<Ref<AdminProfile | null>>('adminProfile', ref(null));
const mayRevoke = computed(() => profile.value?.owner !== false);
const chosen = shallowRef<GiftRecord | null>(null), message = ref('');
const states: Readonly<Record<GiftRecord['state'], string>> = { ACTIVE: '有效', USED: '已用完', ENDED: '已到期', REVOKED: '已撤回' };
function revoked(text: string) { chosen.value = null; message.value = text; void load(); }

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
    <p v-if="list" class="muted">赠送金合计 {{ fen(list.totalFen) }}，本月 {{ fen(list.monthFen) }}。赠送金按赠送时的售价记，不算收款，也不给推荐人计推广收益；撤回时按收回的部分减少。</p>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load()">重试</button></p>
    <div v-if="list?.items.length" class="table-scroll" tabindex="0" :aria-busy="loading"><table aria-label="赠送记录">
      <thead><tr><th>时间</th><th>用户</th><th>赠送内容</th><th>有效期到</th><th>状态</th><th class="number">赠送金</th><th>原因</th><th>经办人</th><th v-if="mayRevoke">操作</th></tr></thead>
      <tbody><tr v-for="row in list.items" :key="row.id">
        <td>{{ minute(row.createdAt) }}</td>
        <td><button v-if="row.loginName" type="button" @click="emit('find', row.loginName)">{{ row.displayName }}</button><template v-else>—</template></td>
        <td>{{ giftTitle(row.kind) }}<small v-if="row.points">{{ row.kind === 'POINTS' ? '' : '含 ' }}{{ points(row.points) }}</small></td>
        <td>{{ row.endsAt ? day(row.endsAt) : '长期' }}</td>
        <td>{{ states[row.state] }}<small v-if="row.revokedAt">{{ minute(row.revokedAt) }}</small><small v-else-if="row.state === 'ACTIVE' && row.points">源力点还剩 {{ points(row.pointsLeft) }}</small></td>
        <td class="number">{{ fen(row.amountFen - row.returnedFen) }}<small v-if="row.returnedFen">原 {{ fen(row.amountFen) }}</small></td>
        <td class="reason">{{ row.note }}<small v-if="row.revokeNote">撤回：{{ row.revokeNote }}</small></td>
        <td>{{ row.givenBy || '—' }}<small v-if="row.revokedBy && row.revokedBy !== row.givenBy">撤回：{{ row.revokedBy }}</small></td>
        <td v-if="mayRevoke"><button v-if="row.state === 'ACTIVE'" type="button" class="danger" aria-haspopup="dialog" :aria-label="`撤回送给${row.displayName ?? '这位用户'}的${giftTitle(row.kind)}`" @click="message = ''; chosen = row">撤回</button><template v-else>—</template></td>
      </tr></tbody>
    </table></div>
    <p v-else-if="loading" class="muted" role="status">正在读取…</p>
    <p v-else-if="list && !error" class="muted">还没有赠送过。在“用户列表”里点用户右边的“赠送”。</p>
    <ListPager v-if="list?.total" :model-value="page" :total="list.total" :page-size="PAGE" unit="次赠送" :disabled="loading" @update:model-value="load" />
  </section>
  <GiftRevokeDialog v-if="chosen" :key="chosen.id" :gift="chosen" @close="chosen = null" @done="revoked" @busy="emit('busy', $event)" />
</template>

<style scoped>
.toolbar-line { align-items: center; }
.toolbar-line h3 { flex: 1; margin: 0; }
.number { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
td small { display: block; margin-top: .2rem; color: var(--yhc-text-muted); }
.reason { max-width: 14rem; overflow-wrap: anywhere; }
</style>
