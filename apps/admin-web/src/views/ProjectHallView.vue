<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import type { AccountAccessRule, Client } from '../api/accountAccess';
import { calculationRuleApi, type CalculationRuleState } from '../api/calculationRules';
import { productApi, type AccountPublicRow } from '../api/products';
import { projectHallApi, type HallGrant } from '../api/projectHall';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

/** Who sees 项目大厅: the general rule, which is the one of 用户权限与云端项目, and single accounts above it. */
const emit = defineEmits<{ guard: [value: boolean] }>();
const module = 'project-hall', clients: readonly [Client, string][] = [['desktop', '桌面端'], ['web', '网页端']];
const access = calculationRuleApi('ACCOUNT_ACCESS');
const state = shallowRef<CalculationRuleState<AccountAccessRule>>(), grants = shallowRef<readonly HallGrant[]>();
const busy = ref(false), error = ref(''), done = ref(''), form = reactive<Record<Client, string>>({ desktop: '', web: '' });
const rules = computed(() => state.value?.published?.rules ?? []), shown = computed(() => state.value?.published?.modules[module]);
const ruleName = (key?: string) => rules.value.find(row => row.key === key)?.name ?? '';
const altered = computed(() => !!shown.value && clients.some(([client]) => form[client] !== shown.value![client]));
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => [
  { key: 'accounts', title: '演示账号', icon: 'account', text: '只给选定的账号打开，用来给客户演示', ...grants.value ? { state: grants.value.some(row => !row.ended) ? `已打开 ${grants.value.filter(row => !row.ended).length} 个账号` : '还没有打开' } : {} },
  { key: 'range', title: '显示范围', icon: 'settings', text: '所有用户在桌面端和网页端能不能看到', ...shown.value ? { state: clients.map(([client, title]) => `${title}：${ruleName(shown.value![client])}`).join('，') } : {} },
]));

function take(next: CalculationRuleState<AccountAccessRule>) { state.value = next; Object.assign(form, next.published?.modules[module]); }
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; } finally { busy.value = false; }
}
onMounted(() => run(async () => { grants.value = await projectHallApi.grants(); take(await access.read()); }));
watch(part, () => { error.value = done.value = ''; });

const search = ref(''), accounts = shallowRef<readonly AccountPublicRow[] | null>(null);
const editing = ref<{ userId: string; name: string; until: string; note: string } | null>(null);
watch([altered, editing, busy], () => emit('guard', altered.value || !!editing.value || busy.value));
const find = () => run(async () => { accounts.value = (await productApi('CN').accounts({ search: search.value.trim(), status: '', brand: '', offset: 0 })).items; });
function edit(userId: string, name: string, old = grants.value?.find(row => row.userId === userId)) { editing.value = { userId, name, until: old?.until ?? '', note: old?.note ?? '' }; }
const give = () => run(async () => {
  const { userId, name, until, note } = editing.value!;
  grants.value = await projectHallApi.give(userId, { until: until || null, note });
  editing.value = null; accounts.value = null; done.value = `已打开。${name}重新打开桌面端或网页端后，左侧会出现“项目大厅”。`;
});
const stop = (row: HallGrant) => run(async () => { grants.value = await projectHallApi.take(row.userId); done.value = `已关闭，${row.name}几分钟内不再看到项目大厅。`; });

/** Saved and published in one step. A draft somebody else is still working on must not go out with it. */
const save = () => run(async () => {
  const wanted = { ...form }, now = await access.read();
  if (now.draft) throw new Error('“用户权限与云端项目”里有还没发布的修改，请先到那里发布或放弃，再回来保存。');
  const content = JSON.parse(JSON.stringify(now.published)) as AccountAccessRule;
  content.modules[module] = wanted;
  const drafted = await access.save(now.revision, content);
  try { take(await access.publish(drafted.revision, '修改项目大厅的显示范围')); }
  catch (reason) { await access.discard(drafted.revision).catch(() => null); throw reason; }
  done.value = '已保存，桌面端和网页端几分钟内按新设置显示。';
});
</script>

<template>
  <div class="rule-panel" data-project-hall>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <PagePart :active="part === 'accounts'">
      <section v-if="!editing" class="card"><h3>查找账号</h3>
        <form class="toolbar-line" @submit.prevent="find"><label>用户名称或账号<input v-model="search" name="account-search" maxlength="120"></label><button class="primary" :disabled="busy">查找</button></form>
        <p v-if="accounts && !accounts.length" class="muted">没有找到这个账号。</p>
        <ul v-if="accounts?.length" class="history"><li v-for="row in accounts" :key="row.userId"><span>{{ row.displayName }}<small v-if="row.phone"> {{ row.phone }}</small></span><button type="button" class="quiet" data-choose @click="edit(row.userId, row.displayName)">选择</button></li></ul></section>
      <form v-else class="card" data-grant @submit.prevent="give"><h3>{{ editing.name }}</h3>
        <div class="fields"><label>到期日（不填表示一直有效）<input v-model="editing.until" name="until" type="date"></label><label>用途<input v-model="editing.note" name="note" maxlength="200" placeholder="例如：给某客户演示"></label></div>
        <div class="actions"><button class="primary" :disabled="busy">打开项目大厅</button><button type="button" class="quiet" :disabled="busy" @click="editing = null">取消</button></div></form>
      <section class="card"><h3>已打开的账号</h3>
        <p v-if="grants && !grants.length" class="muted">还没有给任何账号单独打开。</p>
        <div v-if="grants?.length" class="table-scroll" tabindex="0"><table><thead><tr><th>账号</th><th>到期日</th><th>用途</th><th>操作人</th><th>操作</th></tr></thead>
          <tbody><tr v-for="row in grants" :key="row.userId" data-granted><td>{{ row.name }}</td><td>{{ row.until ?? '一直有效' }}<small v-if="row.ended">已到期</small></td><td>{{ row.note || '—' }}</td><td>{{ row.changedBy }}</td>
            <td><button type="button" class="quiet" :disabled="busy" @click="edit(row.userId, row.name)">修改</button><button type="button" class="danger" data-stop :disabled="busy" @click="stop(row)">关闭</button></td></tr></tbody></table></div></section>
    </PagePart>
    <PagePart :active="part === 'range'">
      <form v-if="shown" class="card" data-range @submit.prevent="save"><h3>显示范围</h3>
        <div class="fields"><label v-for="[client, title] in clients" :key="client">{{ title }}<select v-model="form[client]" :name="client"><option v-for="row in rules" :key="row.key" :value="row.key">{{ row.name }}</option></select></label></div>
        <p class="hint">大厅里现在是示例项目，建议保持不显示，需要演示时在“演示账号”里单独打开。</p>
        <div class="actions"><button class="primary" :disabled="busy || !altered">保存</button><button type="button" class="quiet" :disabled="busy || !altered" @click="take(state!)">撤回未保存的修改</button></div></form>
    </PagePart>
  </div>
</template>
