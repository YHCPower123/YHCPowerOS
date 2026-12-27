<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { customerApi, reminderText, type WaitingCustomer } from '../api/customers';
import CustomerDrawer from '../components/customers/CustomerDrawer.vue';
import { useCustomerPage } from '../lib/customerPage';
import { day } from '../lib/displayText';

const rows = shallowRef<readonly WaitingCustomer[] | null>(null), total = ref(0);
const { options, opened, busy, error, load, closed } = useCustomerPage(async () => { const value = await customerApi.today(); rows.value = value.items; total.value = value.total; });
</script>

<template>
  <div class="rule-panel" data-customer-today>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load">重试</button></p>
    <section class="card">
      <div class="toolbar-line"><h3>{{ total ? `${total} 位客户等待联系` : '今天要跟进' }}</h3><button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></div>
      <div v-if="rows?.length && options" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
        <thead><tr><th>客户</th><th>为什么联系</th><th>上次跟进</th><th>负责人</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id" :data-customer="row.id">
          <td class="person"><strong>{{ row.name || '未填写称呼' }}</strong><small>{{ [row.company, row.region].filter(Boolean).join('，') }}</small></td>
          <td class="why"><span v-if="row.due">约好 {{ row.nextContactOn }} 联系</span><span v-for="item in row.reminders" :key="item.kind + item.at" :class="{ asked: item.kind === 'ENQUIRY' }">{{ reminderText(options, item) }}</span></td>
          <td class="last"><template v-if="row.lastNote">{{ row.lastNote }}<small>{{ day(row.notedAt) }}</small></template><span v-else class="muted">还没有跟进过</span></td>
          <td>{{ row.ownerName || '还没有' }}</td>
          <td><button type="button" aria-haspopup="dialog" @click="opened = row.id">{{ row.mine ? '跟进' : '查看并领取' }}</button></td>
        </tr></tbody>
      </table></div>
      <p v-else-if="busy" class="muted" role="status">正在读取…</p>
      <p v-else-if="rows" class="muted">今天没有需要联系的客户。</p>
      <p v-if="rows && total > rows.length" class="muted">先显示最急的 {{ rows.length }} 位。</p>
    </section>
    <CustomerDrawer v-if="opened && options" :id="opened" :key="opened" :options="options" @closed="closed" />
  </div>
</template>

<style scoped>
.table-scroll table { min-width: 48rem; }
:is(.person, .last) { max-width: 18rem; overflow-wrap: anywhere; }
.last { white-space: pre-line; }
.why span { display: block; }
.why .asked { font-weight: 700; }
</style>
