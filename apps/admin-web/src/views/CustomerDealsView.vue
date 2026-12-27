<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { customerApi, stageTitle, type Customer, type Deal } from '../api/customers';
import CustomerDrawer from '../components/customers/CustomerDrawer.vue';
import FilterRow from '../components/filters/FilterRow.vue';
import ListPager from '../components/ListPager.vue';
import { useCustomerPage } from '../lib/customerPage';
import { day, fen } from '../lib/displayText';

const stage = ref('OPEN'), owner = ref(''), page = ref(0), total = ref(0);
const rows = shallowRef<readonly (Deal & { customer: Customer })[] | null>(null), sums = shallowRef<Readonly<Record<string, { count: number; amountFen: number }>>>({});
const { options, opened, busy, error, load, closed, newest } = useCustomerPage(async () => {
  const still = newest(), value = await customerApi.deals(stage.value, owner.value, page.value + 1);
  if (still()) { rows.value = value.items; total.value = value.total; sums.value = value.stages; }
});
const steps = computed(() => [...options.value?.content.steps ?? [], ...Object.entries(options.value?.closed ?? {}).map(([key, title]) => ({ key, title }))]);
const stages = computed(() => [{ value: 'OPEN', label: '正在谈' }, ...steps.value.map(step => ({ value: step.key, label: step.title })), { value: '', label: '全部' }]);
const owners = computed(() => [{ value: '', label: '全部' }, { value: 'ME', label: '我负责的' }, { value: 'NONE', label: '还没有负责人' },
  ...options.value?.owner ? options.value.staff.filter(person => person.id !== options.value!.me).map(person => ({ value: person.id, label: person.name })) : []]);
function pick(field: 'stage' | 'owner', value: string) { (field === 'stage' ? stage : owner).value = value; page.value = 0; void load(); }
function turn(to: number) { page.value = to; void load(); }
</script>

<template>
  <div class="rule-panel" data-customer-deals>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load">重试</button></p>
    <div v-if="options" class="figures">
      <section v-for="step in steps" :key="step.key" class="card" :data-sum="step.key"><h3>{{ step.title }}</h3><b class="figure">{{ sums[step.key]?.count ?? 0 }} 个</b><p>{{ fen(sums[step.key]?.amountFen ?? 0) }}</p></section>
    </div>
    <div v-if="options" class="filter-card">
      <FilterRow label="进展" :options="stages" :model-value="stage" @update:model-value="pick('stage', $event)" />
      <FilterRow label="负责人" :options="owners" :model-value="owner" @update:model-value="pick('owner', $event)" />
    </div>
    <section class="card">
      <div v-if="rows?.length && options" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
        <thead><tr><th>客户</th><th>想要什么</th><th>进展</th><th class="number">预计金额</th><th>负责人</th><th>更新时间</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id"><td class="person"><strong>{{ row.customer.name || '未填写称呼' }}</strong><small>{{ row.customer.company }}</small></td>
          <td class="wants">{{ options.wants[row.wants] }}<small>{{ row.detail }}</small></td><td>{{ stageTitle(options, row.stage) }}<small v-if="row.lostReason">{{ row.lostReason }}</small></td>
          <td class="number">{{ fen(row.amountFen) }}</td><td>{{ row.customer.ownerName || '还没有' }}</td><td>{{ day(row.updatedAt) }}</td>
          <td><button type="button" aria-haspopup="dialog" @click="opened = row.customer.id">查看客户</button></td></tr></tbody>
      </table></div>
      <p v-else-if="busy" class="muted" role="status">正在读取…</p>
      <p v-else-if="rows" class="muted">没有符合条件的商机。用户提交咨询后自动产生，也可以在客户页面里新增。</p>
      <ListPager v-if="total" :model-value="page" :total="total" unit="个商机" :disabled="busy" @update:model-value="turn" />
    </section>
    <CustomerDrawer v-if="opened && options" :id="opened" :key="opened" :options="options" @closed="closed" />
  </div>
</template>

<style scoped>
.figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 1rem; }
.figures h3 { margin: 0 0 .35rem; }
.figures p { margin: .35rem 0 0; color: var(--yhc-text-muted); }
.figure { font-size: var(--yhc-text-figure); font-weight: 700; }
.table-scroll table { min-width: 52rem; }
[aria-busy=true] tbody { opacity: .55; }
:is(.person, .wants) { max-width: 16rem; overflow-wrap: anywhere; }
.number { text-align: right; white-space: nowrap; }
</style>
