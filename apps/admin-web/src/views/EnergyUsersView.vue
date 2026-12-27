<script setup lang="ts">
import { onMounted, ref, shallowRef, watch } from 'vue';
import { fetchEnergyUsers, type EnergyUsers } from '../api/adminStaff';
import ListPager from '../components/ListPager.vue';

const search = ref(''), page = ref(0), busy = ref(false), error = ref('');
const found = shallowRef<EnergyUsers | null>(null);
let ticket = 0, asked = '';
async function load() {
  const current = ++ticket;
  busy.value = true; error.value = '';
  try {
    const value = await fetchEnergyUsers(asked, page.value * 20);
    if (current === ticket) found.value = value;
  } catch (reason) { if (current === ticket) error.value = reason instanceof Error ? reason.message : '暂时无法读取。'; }
  finally { if (current === ticket) busy.value = false; }
}
function find() { asked = search.value.trim(); if (page.value) page.value = 0; else void load(); }
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
watch(page, load);
onMounted(load);
</script>

<template>
  <div class="rule-panel" data-energy-users>
    <div class="filter-card"><form class="filter-fields" @submit.prevent="find"><label>用户名称<input v-model="search" name="energy-user-search" maxlength="40"></label><button class="primary" :disabled="busy">查询</button></form></div>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <section class="card">
      <div class="toolbar-line"><h3>用户的企业</h3></div>
      <template v-if="found">
        <p v-if="found.users" class="status-line"><span>{{ found.users }} 个用户</span><span>{{ found.companies }} 个项目</span><span>{{ found.parks }} 个园区</span></p>
        <div v-if="found.items.length" class="table-scroll" tabindex="0"><table>
          <thead><tr><th>用户</th><th>项目</th><th>园区</th><th>最近修改</th></tr></thead>
          <tbody><tr v-for="row in found.items" :key="row.userId"><td>{{ row.displayName }}</td><td>{{ row.companies }}</td><td>{{ row.parks }}</td><td>{{ time(row.updatedAt) }}</td></tr></tbody>
        </table></div>
        <p v-else class="muted">{{ asked ? '没有找到这个用户的能碳管理。' : '还没有用户建立自己的项目。' }}</p>
        <ListPager v-if="found.users" v-model="page" :total="found.users" unit="个用户" :disabled="busy" />
      </template>
    </section>
  </div>
</template>
