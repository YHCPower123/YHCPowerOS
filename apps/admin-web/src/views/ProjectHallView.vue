<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { productApi, type AccountPublicRow } from '../api/products';
import { projectHallApi, type HallGrant } from '../api/projectHall';
import HallRuleForm from '../components/hall/HallRuleForm.vue';
import ModuleSwitch from '../components/ModuleSwitch.vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts, type PagePart as PagePartInfo } from '../lib/pageParts';

/** Who sees 项目大厅: the switch for everybody and single accounts above it. */
const emit = defineEmits<{ guard: [value: boolean] }>();
const grants = shallowRef<readonly HallGrant[]>(), shown = ref(''), switching = ref(false), ruling = ref(false), ruleState = ref(''), ruleTodo = ref(false);
const busy = ref(false), error = ref(''), done = ref('');
const { part, parts, openPart } = usePageParts(computed<PagePartInfo[]>(() => [
  { key: 'switch', title: '显示开关', icon: 'settings', text: '在桌面端和网页端的导航栏里打开或关闭项目大厅', ...shown.value ? { state: shown.value } : {} },
  { key: 'accounts', title: '演示账号', icon: 'account', text: '开关关闭时，只给选定的账号打开，用来给客户演示', ...grants.value ? { state: grants.value.some(row => !row.ended) ? `已打开 ${grants.value.filter(row => !row.ended).length} 个账号` : '还没有打开' } : {} },
  { key: 'rule', title: '大厅规则', icon: 'finance', text: '角色和分配比例、技术服务费、收款账户，以及示例项目', ...ruleState.value ? { state: ruleState.value, todo: ruleTodo.value } : {} },
]));

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; } finally { busy.value = false; }
}
onMounted(() => run(async () => { grants.value = await projectHallApi.grants(); }));
watch(part, () => { error.value = done.value = ''; });

const search = ref(''), accounts = shallowRef<readonly AccountPublicRow[] | null>(null);
const editing = ref<{ userId: string; name: string; until: string; note: string } | null>(null);
watch([switching, ruling, editing, busy], () => emit('guard', switching.value || ruling.value || !!editing.value || busy.value));
const find = () => run(async () => { accounts.value = (await productApi('CN').accounts({ search: search.value.trim(), status: '', brand: '', offset: 0 })).items; });
function edit(userId: string, name: string, old = grants.value?.find(row => row.userId === userId)) { editing.value = { userId, name, until: old?.until ?? '', note: old?.note ?? '' }; }
const give = () => run(async () => {
  const { userId, name, until, note } = editing.value!;
  grants.value = await projectHallApi.give(userId, { until: until || null, note });
  editing.value = null; accounts.value = null; done.value = `已打开。${name}重新打开桌面端或网页端后，左侧会出现“项目大厅”。`;
});
const stop = (row: HallGrant) => run(async () => { grants.value = await projectHallApi.take(row.userId); done.value = `已关闭，${row.name}几分钟内不再看到项目大厅。`; });
</script>

<template>
  <div class="rule-panel" data-project-hall>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <!-- Always there: its card says what is set. -->
    <ModuleSwitch v-show="part === 'switch'" module="project-hall" name="项目大厅" @guard="switching = $event" @state="shown = $event">点了马上生效。打开后固定显示在左侧导航栏，关闭后没有入口。打开后，没有单独开通的用户看到的是示例介绍，不能发布和报价。</ModuleSwitch>
    <div v-show="part === 'rule'" class="rule-panel"><HallRuleForm @guard="ruling = $event" @state="(text, todo) => { ruleState = text; ruleTodo = todo; }" /></div>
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
  </div>
</template>
