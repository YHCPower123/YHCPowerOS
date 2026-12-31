<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import type { AccessRule, AccountAccessRule, Client } from '../api/accountAccess';
import { calculationRuleApi, type CalculationRuleState } from '../api/calculationRules';
import FilterRow from './filters/FilterRow.vue';

/**
 * Opens and closes one module for everybody, on the desktop and on the web. It writes the shared rule of
 * 用户权限与云端项目 and publishes it at once. `state` tells the page's card what is set.
 */
const props = defineProps<{ module: string; name: string }>();
const emit = defineEmits<{ guard: [busy: boolean]; state: [text: string] }>();
const clients: readonly [Client, string][] = [['desktop', '桌面端'], ['web', '网页端']];
const switches = [{ value: 'closed', label: '关闭' }, { value: 'open', label: '打开' }];
const api = calculationRuleApi('ACCOUNT_ACCESS');
const state = shallowRef<CalculationRuleState<AccountAccessRule>>(), busy = ref(false), error = ref(''), done = ref('');
const rules = computed(() => state.value?.published?.rules ?? []), chosen = computed(() => state.value?.published?.modules[props.module]);
const closes = (rule?: AccessRule) => !!rule && Object.values(rule.levels).every(level => level === 'HIDE');
const ruleOf = (client: Client) => rules.value.find(row => row.key === chosen.value?.[client]);
const openRules = computed(() => rules.value.filter(row => !closes(row)));
const told = (client: Client) => closes(ruleOf(client)) ? '已关闭' : ruleOf(client)?.key === 'everyone' ? '已打开' : `已打开（${ruleOf(client)?.name ?? ''}）`;
watch([busy], () => emit('guard', busy.value));
watch(state, () => { if (chosen.value) emit('state', clients.map(([client, title]) => `${title}${told(client)}`).join('，')); });

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; } finally { busy.value = false; }
}
const load = () => run(async () => { state.value = await api.read(); });
onMounted(load);

/** `pick` finds the rule in the content, or adds one. A draft somebody else is still working on must not go out with it. */
const change = (client: Client, title: string, pick: (content: AccountAccessRule) => string) => run(async () => {
  const now = await api.read();
  if (now.draft) throw new Error('“用户权限与云端项目”里有还没发布的修改，请先到那里发布或放弃，再回来操作。');
  const content = JSON.parse(JSON.stringify(now.published)) as AccountAccessRule;
  content.modules[props.module]![client] = pick(content);
  const drafted = await api.save(now.revision, content);
  try { state.value = await api.publish(drafted.revision, `${title}${props.name}：${closes(content.rules.find(row => row.key === content.modules[props.module]![client])) ? '关闭' : '打开'}`); }
  catch (reason) { await api.discard(drafted.revision).catch(() => null); throw reason; }
  done.value = closes(ruleOf(client)) ? `已关闭，${title}几分钟内不再显示${props.name}。` : `已打开，${title}几分钟内在左侧导航栏显示${props.name}。`;
});
function turn(client: Client, title: string, to: string) {
  if ((to === 'closed') === closes(ruleOf(client))) return;
  void change(client, title, content => {
    if (to === 'open') return (content.rules.find(row => row.key === 'everyone' && !closes(row)) ?? content.rules.find(row => !closes(row)))!.key;
    const found = content.rules.find(closes);
    if (found) return found.key;
    const own = { key: 'closed', name: '已关闭', levels: { VISITOR: 'HIDE', REGISTERED: 'HIDE', OEM: 'HIDE', TEAM_OEM: 'HIDE' } } as AccessRule;
    content.rules.push(own);
    return own.key;
  });
}
</script>

<template>
  <section class="card" :data-module-switch="module"><h3>显示开关</h3>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!state && !busy" type="button" class="quiet" @click="load">重新读取</button></p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <template v-if="chosen"><div v-for="[client, title] in clients" :key="client" class="switch" :data-switch="client">
      <FilterRow :label="title" :options="switches" :model-value="closes(ruleOf(client)) ? 'closed' : 'open'" :disabled="busy" @update:model-value="turn(client, title, $event)" />
      <label v-if="!closes(ruleOf(client))">给谁用<select :value="chosen[client]" :name="`who-${client}`" :disabled="busy" @change="change(client, title, () => ($event.target as HTMLSelectElement).value)"><option v-for="row in openRules" :key="row.key" :value="row.key">{{ row.name }}</option></select></label>
    </div></template>
    <p class="hint"><slot>点了马上生效。打开后固定显示在左侧导航栏，关闭后没有入口。</slot></p>
  </section>
</template>

<style scoped>
.switch { display: flex; flex-wrap: wrap; gap: .5rem 2rem; align-items: center; margin-bottom: .75rem; }
.switch label { display: inline-flex; gap: .6rem; align-items: center; white-space: nowrap; }
.switch :deep(.filter-row) { border: 0; }
</style>
