<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import LedgerProject from '../../../../packages/ui-components/src/ledger/LedgerProject.vue';
import { capacity, dayOf, endOf, energyText, kindNames } from '../../../../packages/ui-components/src/ledger/format';
import type { LedgerListed } from '../../../../packages/ui-components/src/ledger/types';
import { addCompany, fetchCompanies, fetchLedgerProjects, ledgerPort, type Company } from '../api/powerLedger';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import LedgerRegister from '../components/LedgerRegister.vue';
import { usePageParts } from '../lib/pageParts';

const projects = shallowRef<LedgerListed[] | null>(null), companies = shallowRef<Company[] | null>(null);
const error = ref(''), message = ref(''), busy = ref(false);
const real = computed(() => projects.value?.filter(p => !p.sample).length ?? 0);
const { part, parts, openPart } = usePageParts(() => [
  { key: 'projects', title: '项目台账', icon: 'iot' as const, text: '每个项目的编号、电表、权属和每 15 分钟一笔的电量记录，以及每月的碳量', state: projects.value ? `${real.value} 个项目，${projects.value.length - real.value} 个示例` : '' },
  { key: 'companies', title: '权属公司', icon: 'company' as const, text: '拥有电站或用电的公司，和新能源地图共用一份' }]);

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; }
}
const readProjects = async () => { projects.value = await fetchLedgerProjects(); };
const load = () => run(readProjects);
const opened = ref<string | null>(null), registering = ref<LedgerListed | 'new' | null>(null);
const saved = (id: string) => run(async () => { await readProjects(); registering.value = projects.value!.find(p => p.id === id) ?? null; message.value = '已保存。'; });
const state = (p: LedgerListed) => p.until ? `已记到 ${dayOf(p.until - 1)} ${endOf(p.until)}` : !p.meters ? '待登记电表' : !p.hasRight ? '待登记权属' : '等待电表接入';

const search = ref(''), adding = ref<{ name: string; creditCode: string; checked: boolean } | null>(null);
const find = () => run(async () => { companies.value = await fetchCompanies(search.value.trim()); });
const keep = () => run(async () => { await addCompany(adding.value!); adding.value = null; companies.value = await fetchCompanies(); message.value = '已保存。'; });
onMounted(async () => { await load(); if (!error.value) void find(); });
</script>

<template>
  <div class="rule-panel" data-power-ledger>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <PagePart :active="part === 'projects'">
      <template v-if="opened"><div><button type="button" class="quiet" data-ledger-back @click="opened = null">返回项目列表</button></div></template>
      <LedgerRegister v-else-if="registering" :key="registering === 'new' ? 'new' : registering.id" :project="registering === 'new' ? null : registering" @saved="saved" @close="registering = null" />
      <section v-else class="card">
        <div class="toolbar-line"><h3>项目</h3><button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button><button type="button" class="primary" data-ledger-new @click="registering = 'new'">登记项目</button></div>
        <div v-if="projects?.length" class="table-scroll" tabindex="0"><table>
          <thead><tr><th>项目编号</th><th>名称</th><th>类型和容量</th><th>所属用户</th><th>累计发电</th><th>累计用电</th><th>状态</th><th /></tr></thead>
          <tbody><tr v-for="p in projects" :key="p.id"><td>{{ p.code }}</td><td>{{ p.name }} <span v-if="p.sample" class="tag">示例</span></td><td>{{ kindNames[p.kind] }}　{{ capacity(p) }}</td><td>{{ p.owner ?? '—' }}</td>
            <td>{{ p.days ? energyText(p.pvWh) : '—' }}</td><td>{{ p.days ? energyText(p.loadWh) : '—' }}</td><td>{{ state(p) }}</td>
            <td class="actions"><button type="button" class="quiet" :data-ledger-open="p.code" @click="opened = p.id">查看台账</button><button v-if="!p.sample" type="button" class="quiet" :data-ledger-edit="p.code" @click="registering = p">登记资料</button></td></tr></tbody></table></div>
        <p v-else-if="projects" class="muted">还没有项目。</p>
      </section>
    </PagePart>
    <PagePart :active="part === 'companies'">
      <div class="filter-card"><form class="filter-fields" @submit.prevent="find"><label>公司名称或统一社会信用代码<input v-model="search" name="company-search" maxlength="60"></label><button class="primary" :disabled="busy">查询</button></form></div>
      <section class="card">
        <div class="toolbar-line"><h3>权属公司</h3><button type="button" class="primary" data-company-new :disabled="!!adding" @click="adding = { name: '', creditCode: '', checked: false }">新增公司</button></div>
        <form v-if="adding" @submit.prevent="keep"><div class="fields"><label>公司全称<input v-model="adding.name" name="company-name" maxlength="120" required></label>
          <label>统一社会信用代码<input v-model="adding.creditCode" name="company-code" maxlength="18" placeholder="18 位，暂时没有可以不填"></label>
          <label class="check"><input v-model="adding.checked" type="checkbox">已经看过营业执照，名称和代码一致</label></div>
          <div class="actions"><button :disabled="busy || !adding.name.trim()">保存</button><button type="button" class="quiet" @click="adding = null">取消</button></div></form>
        <div v-if="companies?.length" class="table-scroll" tabindex="0"><table><thead><tr><th>公司</th><th>统一社会信用代码</th><th>资料</th></tr></thead>
          <tbody><tr v-for="c in companies" :key="c.id"><td>{{ c.name }}</td><td>{{ c.creditCode ?? '未填写' }}</td><td>{{ c.checked ? '已核对' : '未核对' }}</td></tr></tbody></table></div>
        <p v-else-if="companies" class="muted">没有找到公司。</p>
      </section>
    </PagePart>
  </div>
  <LedgerProject v-if="opened && part === 'projects'" :id="opened" class="opened" :port="ledgerPort" />
</template>

<style scoped>
form + .table-scroll { margin-top: 1rem; }
.opened { margin-top: 1rem; }
</style>
