<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue';
import { customerApi, stageTitle, tierTitle, type CustomerFilter, type ListedCustomer } from '../api/customers';
import CustomerDrawer from '../components/customers/CustomerDrawer.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import ListPager from '../components/ListPager.vue';
import { useCustomerPage } from '../lib/customerPage';
import { day } from '../lib/displayText';

const empty = (): { -readonly [key in keyof CustomerFilter]: CustomerFilter[key] } => ({ search: '', owner: '', tier: '', stage: '', region: '', tag: '' });
const filter = ref(empty()), page = ref(0), total = ref(0), rows = shallowRef<readonly ListedCustomer[] | null>(null);
let submitted: CustomerFilter = empty();
const { options, opened, busy, error, load, closed, newest } = useCustomerPage(async () => {
  const still = newest(), value = await customerApi.list(submitted, page.value + 1);
  if (still()) { rows.value = value.items; total.value = value.total; }
});
const all = { value: '', label: '全部' };
const owners = computed(() => [all, { value: 'ME', label: '我负责的' }, { value: 'NONE', label: '还没有负责人' },
  ...options.value?.owner ? options.value.staff.filter(person => person.id !== options.value!.me).map(person => ({ value: person.id, label: person.name })) : []]);
const stages = computed(() => [all, ...options.value?.content.steps.map(step => ({ value: step.key, label: step.title })) ?? [],
  ...Object.entries(options.value?.closed ?? {}).map(([value, label]) => ({ value, label }))]);
const tiers = [all, { value: 'REGISTERED', label: '免费版' }, { value: 'OEM', label: 'OEM' }, { value: 'TEAM_OEM', label: '团队 OEM' }, { value: 'NONE', label: '未注册' }];
const tags = computed(() => [all, ...options.value?.content.tags.map(tag => ({ value: tag, label: tag })) ?? []]);
const narrowed = ref(false);

function query() { submitted = { ...filter.value, search: filter.value.search.trim() }; narrowed.value = Object.values(submitted).some(Boolean); page.value = 0; void load(); }
function pick(key: keyof CustomerFilter, value: string) { filter.value[key] = value; query(); }
function reset() { filter.value = empty(); query(); }
function turn(to: number) { page.value = to; void load(); }

const exporting = ref(false);
async function exportAll() {
  exporting.value = true; error.value = '';
  try { await customerApi.export(submitted); } catch (reason) { error.value = reason instanceof Error ? reason.message : '暂时不能导出。'; } finally { exporting.value = false; }
}

const dialog = ref<HTMLDialogElement | null>(null), adding = ref<{ name: string; company: string; region: string; phone: string; source: string } | null>(null);
const saving = ref(false), refused = ref('');
async function startAdding() { adding.value = { name: '', company: '', region: '', phone: '', source: 'PHONE' }; refused.value = ''; await nextTick(); dialog.value?.showModal(); }
async function add() {
  if (saving.value) return;
  saving.value = true; refused.value = '';
  try { const { id } = await customerApi.create(adding.value!); dialog.value?.close(); opened.value = id; void load(); }
  catch (reason) { refused.value = reason instanceof Error ? reason.message : '没有保存，请重试。'; }
  finally { saving.value = false; }
}
</script>

<template>
  <div class="rule-panel" data-customers>
    <form v-if="options" class="filter-card" @submit.prevent="query">
      <FilterRow label="负责人" :options="owners" :model-value="filter.owner" @update:model-value="pick('owner', $event)" />
      <FilterRow label="商机进展" :options="stages" :model-value="filter.stage" @update:model-value="pick('stage', $event)" />
      <FilterRow label="版本权益" :options="tiers" :model-value="filter.tier" @update:model-value="pick('tier', $event)" />
      <FilterRow v-if="tags.length > 1" label="标签" :options="tags" :model-value="filter.tag" @update:model-value="pick('tag', $event)" />
      <div class="filter-row"><strong>查找客户</strong><div class="search">
        <input v-model="filter.search" name="customer-search" maxlength="80" aria-label="称呼、公司、账号或电话后四位" placeholder="称呼、公司、账号或电话后四位">
        <select v-if="options.regions.length" name="region" aria-label="地区" :value="filter.region" @change="pick('region', ($event.target as HTMLSelectElement).value)"><option value="">全部地区</option><option v-for="region in options.regions" :key="region">{{ region }}</option></select>
        <button class="primary">查询</button><button type="button" class="quiet" data-reset @click="reset">重置</button>
      </div></div>
    </form>
    <section class="card">
      <div class="toolbar-line"><h3>客户列表</h3><button v-if="options" type="button" class="primary" data-add @click="startAdding">添加客户</button>
        <button v-if="options?.owner" type="button" class="quiet" data-export :disabled="exporting || !total" @click="exportAll">{{ exporting ? '正在导出…' : '导出表格' }}</button>
        <button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></div>
      <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load">重试</button></p>
      <div v-if="rows?.length && options" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
        <thead><tr><th>客户</th><th>电话</th><th>版本权益</th><th>商机进展</th><th>负责人</th><th>下次联系</th><th>最近使用</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id" :data-customer="row.id">
          <td class="person"><strong>{{ row.name || '未填写称呼' }}</strong><small>{{ [row.company, row.region, ...row.tags].filter(Boolean).join('，') }}</small></td>
          <td :class="{ muted: !row.phone }">{{ row.phone || '没有留下' }}</td>
          <td>{{ tierTitle(row) }}<small v-if="row.expiresAt">{{ day(row.expiresAt) }} 到期</small></td>
          <td>{{ stageTitle(options, row.stage) }}</td><td>{{ row.ownerName || '还没有' }}</td>
          <td>{{ row.doNotContact ? '不再联系' : row.nextContactOn ?? '—' }}</td><td>{{ row.lastUsedOn ?? '—' }}</td>
          <td><button type="button" aria-haspopup="dialog" :aria-label="`查看${row.name}`" @click="opened = row.id">查看</button></td>
        </tr></tbody>
      </table></div>
      <p v-else-if="busy" class="muted" role="status">正在读取…</p>
      <p v-else-if="rows" class="muted">{{ narrowed ? '没有符合条件的客户。' : '还没有客户。' }}</p>
      <ListPager v-if="total" :model-value="page" :total="total" unit="位客户" :disabled="busy" @update:model-value="turn" />
    </section>
    <dialog v-if="adding" ref="dialog" class="card" aria-labelledby="add-title" @close="adding = null" @cancel="saving && $event.preventDefault()">
      <form class="stack" data-add-form @submit.prevent="add">
        <h3 id="add-title">添加客户</h3>
        <label>称呼<input v-model.trim="adding.name" name="new-name" maxlength="40" required></label>
        <label>公司<input v-model.trim="adding.company" name="new-company" maxlength="80"></label>
        <label>地区<input v-model.trim="adding.region" name="new-region" maxlength="40" placeholder="例如：江苏苏州"></label>
        <label>电话<input v-model.trim="adding.phone" name="new-phone" type="tel" maxlength="40" autocomplete="off"></label>
        <label>怎么认识的<select v-model="adding.source" name="source"><option v-for="[key, title] in Object.entries(options!.sources).filter(([key]) => key !== 'REGISTERED')" :key="key" :value="key">{{ title }}</option></select></label>
        <p v-if="refused" class="notice error" role="alert">{{ refused }}</p>
        <div class="actions"><button :disabled="saving">保存</button><button type="button" class="quiet" :disabled="saving" @click="dialog?.close()">取消</button></div>
      </form>
    </dialog>
    <CustomerDrawer v-if="opened && options" :id="opened" :key="opened" :options="options" @closed="closed" />
  </div>
</template>

<style scoped>
.search { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding-block: .25rem; }
.search input { width: 17rem; }
.table-scroll table { min-width: 56rem; }
[aria-busy=true] tbody { opacity: .55; }
.person { max-width: 16rem; overflow-wrap: anywhere; }
dialog.card { width: min(28rem, calc(100% - 2rem)); margin: auto; }
.stack { display: grid; gap: 1rem; }
.stack > * { margin: 0; }
</style>
