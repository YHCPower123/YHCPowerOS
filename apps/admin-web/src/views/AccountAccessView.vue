<script setup lang="ts">
import { computed, inject, onMounted, ref, shallowRef, watch, type Ref } from 'vue';
import type { AdminProfile } from '../api/adminStaff';
import { fetchAccessCatalog, fetchProjectUsage, saveProjectLimit, unsuitable, type AccessCatalog, type AccountAccessRule, type Client, type Level, type ProjectUsage, type SavingTier } from '../api/accountAccess';
import PageCards from '../components/PageCards.vue';
import ListPager from '../components/ListPager.vue';
import RuleActions from '../components/tools/RuleActions.vue';
import RuleStatus from '../components/tools/RuleStatus.vue';
import { usePageParts } from '../lib/pageParts';
import { useCalculationRule } from '../lib/calculationRuleDraft';

const emit = defineEmits<{ guard: [value: boolean] }>();
const levels: readonly [Level, string][] = [['USE', '可以使用'], ['VIEW', '只能查看'], ['HIDE', '不显示']];
const saving: readonly [SavingTier, string][] = [['REGISTERED', '注册用户（免费）'], ['OEM', 'OEM 用户'], ['TEAM_OEM', '团队 OEM 用户']];
// Versions before add-ons existed have none; the server reads them the same way.
const copy = (value: AccountAccessRule): AccountAccessRule => ({ addOn: { projects: 100, yearlyPriceFen: 9900 },
  buildFiles: { fileMb: 6, spaceMb: { REGISTERED: 100, OEM: 1024, TEAM_OEM: 5120 }, addOn: { gb: 10, yearlyPriceFen: 9900 } }, ...JSON.parse(JSON.stringify(value)) });
const rule = useCalculationRule('ACCOUNT_ACCESS', copy, copy, value => emit('guard', value),
  { drafted: '发布后才生效。', published: '桌面端和网页端几分钟内按新规则显示。' });
const form = computed(() => rule.form as AccountAccessRule | null);
const profile = inject<Ref<AdminProfile | null> | null>('adminProfile', null);
const owner = computed(() => profile?.value?.owner ?? true);

const { part: tab, parts, openPart } = usePageParts([
  { key: 'modules', title: '各模块权限', icon: 'coupling', text: '每个模块在桌面端和网页端各用哪条规则' },
  { key: 'rules', title: '共用规则', icon: 'settings', text: '访客、注册用户和 OEM 用户能打开还是能操作' },
  { key: 'projects', title: '云端项目', icon: 'proposal', text: '各类用户能保存多少个项目、保存多久，加购价格' },
  { key: 'files', title: '工程文件', icon: 'proposal', text: '工程记录的照片和文件：单个多大、各类用户有多少空间，加购价格' },
]);
const catalog = shallowRef<AccessCatalog | null>(null), error = ref('');
const groups = computed(() => {
  const found = new Map<string, AccessCatalog['modules'][number][]>();
  for (const module of catalog.value?.modules ?? []) found.set(module.group, [...found.get(module.group) ?? [], module]);
  return [...found];
});
const uses = (key: string) => Object.values(form.value?.modules ?? {}).reduce((sum, row) => sum + Number(row.desktop === key) + Number(row.web === key), 0);
function choose(module: string, client: Client, event: Event) { form.value!.modules[module]![client] = (event.target as HTMLSelectElement).value; }
function addRule() {
  const rules = form.value!.rules, numbers = rules.map(row => Number(/^custom-(\d+)$/.exec(row.key)?.[1] ?? 0));
  rules.push({ key: `custom-${Math.max(0, ...numbers) + 1}`, name: '', levels: { VISITOR: 'VIEW', REGISTERED: 'VIEW', OEM: 'USE', TEAM_OEM: 'USE' } });
}
function keepLong(tier: SavingTier, event: Event) { form.value!.tiers[tier].keepDays = (event.target as HTMLSelectElement).value === 'long' ? null : 15; }

const priceYuan = (event: Event) => { form.value!.addOn.yearlyPriceFen = Math.round(Number((event.target as HTMLInputElement).value) * 100); };

// Room is kept in MB; from 1 GB on it is easier to read in GB.
const inGb = (mb: number) => mb >= 1024;
const spaceShown = (tier: SavingTier) => { const mb = form.value!.buildFiles.spaceMb[tier]; return inGb(mb) ? Math.round(mb / 1024 * 100) / 100 : mb; };
function setSpace(tier: SavingTier, value: number, gb: boolean) { form.value!.buildFiles.spaceMb[tier] = Math.max(1, Math.round(value * (gb ? 1024 : 1))); }
const spacePriceYuan = (event: Event) => { form.value!.buildFiles.addOn.yearlyPriceFen = Math.round(Number((event.target as HTMLInputElement).value) * 100); };

const users = shallowRef<readonly ProjectUsage[]>([]), total = ref(0), page = ref(0), search = ref(''), reading = ref(false), message = ref('');
const editing = ref<{ user: ProjectUsage; own: boolean; projects: number } | null>(null);
async function read(next = page.value) {
  reading.value = true; error.value = '';
  try { const found = await fetchProjectUsage(search.value.trim(), next + 1); users.value = found.items; total.value = found.total; page.value = next; }
  catch (reason) { error.value = (reason as Error).message; }
  finally { reading.value = false; }
}
async function saveLimit() {
  const { user, own, projects } = editing.value!;
  reading.value = true; error.value = ''; message.value = '';
  try { await saveProjectLimit(user.userId, own ? projects : null); editing.value = null; message.value = `已保存，${user.displayName}马上按新数量计算。`; await read(); }
  catch (reason) { error.value = (reason as Error).message; }
  finally { reading.value = false; }
}
const tierName = (tier: SavingTier) => saving.find(([key]) => key === tier)![1];
watch(tab, now => { error.value = ''; if (now === 'projects' && !users.value.length) void read(0); }, { immediate: true });
onMounted(async () => { try { catalog.value = await fetchAccessCatalog(); } catch (reason) { error.value = (reason as Error).message; } });
</script>

<template>
  <div class="rule-panel" data-account-access>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <RuleStatus :rule="rule" />
    <PageCards v-if="!tab" :parts="parts" @open="openPart" />
    <template v-if="tab && rule.state && form">
      <fieldset v-if="tab === 'modules' && catalog" class="card" :disabled="rule.busy">
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>模块</th><th v-for="client in catalog.clients" :key="client.key">{{ client.title }}</th></tr></thead>
          <tbody v-for="[group, modules] in groups" :key="group">
            <tr class="group"><th colspan="3" scope="rowgroup">{{ group }}</th></tr>
            <tr v-for="module in modules" :key="module.key"><td>{{ module.title }}</td>
              <td v-for="client in catalog.clients" :key="client.key">
                <select :value="form.modules[module.key]?.[client.key]" :data-access="`${module.key}:${client.key}`" :aria-label="`${module.title}，${client.title}`" @change="choose(module.key, client.key, $event)">
                  <option v-for="row in form.rules" :key="row.key" :value="row.key" :disabled="!!unsuitable(module, client.key, row)">{{ row.name || '未命名规则' }}{{ unsuitable(module, client.key, row) && `（${unsuitable(module, client.key, row)}）` }}</option>
                </select></td></tr>
          </tbody>
        </table></div>
      </fieldset>

      <fieldset v-if="tab === 'rules' && catalog" class="card" :disabled="rule.busy">
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>规则</th><th v-for="tier in catalog.tiers" :key="tier.key">{{ tier.title }}</th><th>使用处</th><th /></tr></thead>
          <tbody><tr v-for="(row, index) in form.rules" :key="row.key" :data-rule="row.key">
            <td><input v-model="row.name" maxlength="20" required :aria-label="`第 ${index + 1} 条规则的名称`" placeholder="规则名称"></td>
            <td v-for="tier in catalog.tiers" :key="tier.key"><select v-model="row.levels[tier.key]" :aria-label="`${row.name}，${tier.title}`"><option v-for="[value, label] in levels" :key="value" :value="value">{{ label }}</option></select></td>
            <td>{{ uses(row.key) }} 处</td>
            <td><button type="button" class="danger" :disabled="uses(row.key) > 0" :title="uses(row.key) ? '还有模块在用，先给它们换一条规则' : undefined" @click="form.rules.splice(index, 1)">删除</button></td></tr></tbody>
        </table></div>
        <div class="actions"><button type="button" class="quiet" data-add-rule :disabled="form.rules.length >= 20" @click="addRule">新增规则</button></div>
      </fieldset>

      <fieldset v-if="tab === 'projects'" class="card" :disabled="rule.busy">
        <h3>数量和保存时间</h3>
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>用户</th><th>最多保存</th><th>保存时间</th></tr></thead>
          <tbody><tr v-for="[tier, title] in saving" :key="tier" :data-tier="tier"><td>{{ title }}</td>
            <td><span class="number"><input v-model.number="form.tiers[tier].projects" type="number" min="0" max="10000" :aria-label="`${title}最多保存的项目数`"> 个项目</span></td>
            <td><span class="number"><select :value="form.tiers[tier].keepDays === null ? 'long' : 'days'" :aria-label="`${title}的保存时间`" @change="keepLong(tier, $event)"><option value="days">临时保存</option><option value="long">长期保存</option></select>
              <template v-if="form.tiers[tier].keepDays !== null"><input v-model.number="form.tiers[tier].keepDays" type="number" min="1" max="365" :aria-label="`${title}保存的天数`"> 天</template></span></td></tr></tbody>
        </table></div>
        <h3>超出后加购</h3>
        <p class="add-on" data-add-on>每增加 <input v-model.number="form.addOn.projects" type="number" min="1" max="10000" aria-label="每份加购的项目数"> 个项目，每年
          <input :value="form.addOn.yearlyPriceFen / 100" type="number" min="0.01" max="100000" step="0.01" aria-label="每份加购的年费（元）" @change="priceYuan"> 元</p>
        <p class="muted">OEM 用户和团队 OEM 用户可以购买，可以买多份。到期后已保存的项目保留，不能再新增。</p>
      </fieldset>
      <fieldset v-if="tab === 'files'" class="card" :disabled="rule.busy" data-build-files>
        <h3>空间大小</h3>
        <div class="table-scroll" tabindex="0"><table>
          <thead><tr><th>用户</th><th>云端空间</th><th>保存时间</th></tr></thead>
          <tbody><tr v-for="[tier, title] in saving" :key="tier" :data-space="tier"><td>{{ title }}</td>
            <td><span class="number"><input :value="spaceShown(tier)" type="number" min="0.01" step="any" :aria-label="`${title}的空间`" @change="setSpace(tier, Number(($event.target as HTMLInputElement).value), inGb(form.buildFiles.spaceMb[tier]))">
              <select :value="inGb(form.buildFiles.spaceMb[tier]) ? 'GB' : 'MB'" :aria-label="`${title}的空间单位`" @change="setSpace(tier, spaceShown(tier), ($event.target as HTMLSelectElement).value === 'GB')"><option>MB</option><option>GB</option></select></span></td>
            <td>{{ form.tiers[tier].keepDays === null ? '长期保存' : `临时保存 ${form.tiers[tier].keepDays} 天，购买空间后长期保存` }}</td></tr></tbody>
        </table></div>
        <p class="add-on">单个照片或文件最大 <input v-model.number="form.buildFiles.fileMb" type="number" min="1" max="20" aria-label="单个文件最大（MB）" data-file-mb> MB</p>
        <p class="muted">团队共享的项目，占用的是团队负责人的空间。保存时间和云端项目用同一条规则，在“云端项目”里修改。</p>
        <h3>超出后购买空间</h3>
        <p class="add-on" data-space-add-on>每增加 <input v-model.number="form.buildFiles.addOn.gb" type="number" min="1" max="1000" aria-label="每份空间的大小（GB）"> GB，每年
          <input :value="form.buildFiles.addOn.yearlyPriceFen / 100" type="number" min="0.01" max="100000" step="0.01" aria-label="每份空间的年费（元）" @change="spacePriceYuan"> 元</p>
        <p class="muted">所有登录用户都可以购买，可以买多份。到期后已保存的文件保留，超出时不能再上传。没有配置对象存储时，文件存在服务器硬盘上，空间有限，不会出售。</p>
      </fieldset>
      <RuleActions :rule="rule" effect="发布后，桌面端和网页端几分钟内按新规则显示。云端已保存的项目到期时间不变，改为长期保存的除外。" />
    </template>

    <section v-if="tab === 'projects'" class="card" data-project-usage>
      <h3>用户的云端项目</h3>
      <form class="list-toolbar" @submit.prevent="read(0)"><label>用户名称或账号<input v-model="search" maxlength="80"></label><button class="quiet" :disabled="reading">查找</button></form>
      <p v-if="message" class="notice" role="status">{{ message }}</p>
      <form v-if="editing" class="limit" data-limit-editor @submit.prevent="saveLimit">
        <b>{{ editing.user.displayName }}</b>
        <label class="check"><input v-model="editing.own" type="checkbox">单独设置数量</label>
        <label v-if="editing.own" class="number">最多 <input v-model.number="editing.projects" type="number" min="0" max="10000" required aria-label="最多保存的项目数"> 个项目{{ editing.user.added ? `，另加已购买的 ${editing.user.added} 个` : '' }}</label>
        <button :disabled="reading">保存</button><button type="button" class="quiet" :disabled="reading" @click="editing = null">取消</button>
      </form>
      <div v-if="users.length" class="table-scroll" tabindex="0"><table>
        <thead><tr><th>用户</th><th>身份</th><th>已保存</th><th>临时保存</th><th>3 天内到期</th><th /></tr></thead>
        <tbody><tr v-for="row in users" :key="row.userId"><td>{{ row.displayName }}<small>{{ row.loginName }}</small></td><td>{{ tierName(row.tier) }}</td>
          <td>{{ row.used }} / {{ row.limit }}{{ [row.ownLimit === null ? '' : '单独设置', row.added ? `含加购 ${row.added}` : ''].filter(Boolean).map(text => `（${text}）`).join('') }}</td><td>{{ row.temporary }}</td><td>{{ row.ending }}</td>
          <td><button v-if="owner" type="button" :data-limit="row.userId" :disabled="reading" @click="editing = { user: row, own: row.ownLimit !== null, projects: row.limit - row.added }">修改数量</button></td></tr></tbody>
      </table></div>
      <p v-else-if="!reading" class="muted">{{ search ? '没有找到这个用户。' : '还没有用户把项目保存到云端。' }}</p>
      <ListPager v-if="total" :model-value="page" :total="total" unit="位用户" :disabled="reading" @update:model-value="read" />
    </section>
  </div>
</template>

<style scoped>
td select { min-width: 9rem; }
td select[data-access] { width: 14rem; }
td small { display: block; }
tr.group th { padding-top: 1.1rem; }
.number { display: inline-flex; gap: .5rem; align-items: center; white-space: nowrap; }
.rule-panel .card .number input { width: 6rem; }
.add-on { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.rule-panel .card .add-on input { width: 7rem; }
.limit { display: flex; flex-wrap: wrap; gap: .75rem 1.25rem; align-items: center; margin-bottom: 1rem; padding: .75rem 1rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
</style>
