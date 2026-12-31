<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import { loadRegions, pathTo } from '../../../../../../packages/ui-components/src/map/regions';
import { hall, hallFault, hallStates, readHall, roleText, soughtNames, type HallCard, type HallDetail, type HallPort, type HallTerms as Terms } from '../../application/projectHall';
import { percent, yuan } from '../../application/projectSale';
import HallListing from './HallListing.vue';
import HallTerms from './HallTerms.vue';

/** 项目大厅 with real listings: find one, the own ones, the own quotes and the own roles. Mounted anew for every account. */
const props = defineProps<{ port: HallPort }>();
const busy = ref(false), fault = ref(''), code = ref(''), province = ref(''), kind = ref(''), sought = ref(''), regions = ref(false), first = shallowRef<HallDetail | null>(null);
onMounted(async () => { await loadRegions(); regions.value = true; });
const listings = computed(() => hall.overview?.listings ?? []), byId = computed(() => new Map(listings.value.map(row => [row.id, row])));
const provinceOf = (row: HallCard) => regions.value ? pathTo(row.regionCode)[1] : undefined;
const market = computed(() => listings.value.filter(row => !['DRAFT', 'CHECKING', 'WITHDRAWN'].includes(row.state)));
const provinces = computed(() => [...new Map(market.value.flatMap(row => { const at = provinceOf(row); return at ? [[at.code, at.name] as const] : []; }))]);
const kinds = computed(() => [...new Set(market.value.map(row => row.kind))]);
const shown = computed(() => hall.page === 'own' ? listings.value.filter(row => row.who === 'OWNER' || row.who === 'TEAM')
  : market.value.filter(row => (!province.value || provinceOf(row)?.code === province.value) && (!kind.value || row.kind === kind.value) && (!sought.value || row.sought === sought.value)));
const titles = { market: ['找项目', '没交保证金、也没被邀请时，只显示地区、类型和容量。'], own: ['我发布的项目', '自己和团队放进大厅的项目。要发布新的，请到“项目库 → 项目档案”，点项目卡片上的“进入大厅”。'], quotes: ['我的报价', '您报过价的项目。'], roles: ['我参与的项目', '您担任的角色、应得的份额和付款日期。'], story: ['', ''] } as const;
watch(() => [hall.page, hall.listing, hall.project], () => { fault.value = ''; if (first.value && first.value.id !== hall.listing) first.value = null; });

async function open(work: () => Promise<HallDetail>) {
  if (busy.value) return false;
  busy.value = true; fault.value = '';
  try { const found = await work(); first.value = found; hall.listing = found.id; hall.project = null; void readHall(props.port); return true; }
  catch (reason) { fault.value = hallFault(reason); return false; } finally { busy.value = false; }
}
const publish = (terms: Terms) => open(() => props.port.publish(hall.project!.id, terms));
async function accept() { if (await open(() => props.port.accept(code.value.trim()))) code.value = ''; }
</script>

<template>
  <div class="sale" data-real-hall data-web-allow>
    <template v-if="hall.project">
      <p v-if="fault" class="fault" role="alert">{{ fault }}</p>
      <HallTerms :name="hall.project.name" :busy="busy" @save="publish" @cancel="hall.project = null" />
    </template>
    <HallListing v-else-if="hall.listing" :key="hall.listing" :id="hall.listing" :port="port" :first="first" @back="hall.listing = ''; readHall(port)" @changed="readHall(port)" />
    <template v-else>
      <header class="library-heading"><div><h1>{{ titles[hall.page][0] }}</h1><p>{{ titles[hall.page][1] }}</p></div><button type="button" :disabled="busy" @click="readHall(port)">刷新</button></header>
      <p v-if="fault" class="fault" role="alert">{{ fault }}</p><p v-if="hall.state === 'FAILED'" class="fault" role="alert">没有读到最新内容，请检查网络后刷新。</p>
      <template v-if="hall.page === 'market' || hall.page === 'own'">
        <div v-if="hall.page === 'market'" class="card filters">
          <select v-model="province" aria-label="地区"><option value="">全部地区</option><option v-for="[key, name] in provinces" :key="key" :value="key">{{ name }}</option></select>
          <select v-model="kind" aria-label="类型"><option value="">全部类型</option><option v-for="key in kinds" :key="key" :value="key">{{ kindNames[key] }}</option></select>
          <select v-model="sought" aria-label="寻求"><option value="">寻求：不限</option><option v-for="(name, key) in soughtNames" :key="key" :value="key">{{ name }}</option></select>
          <form @submit.prevent="accept"><input v-model="code" maxlength="20" autocomplete="off" aria-label="邀请码" placeholder="业主发来的邀请码" data-hall-code><button type="submit" :disabled="busy || code.trim().length < 8" data-hall-accept>用邀请码打开</button></form></div>
        <p v-if="!shown.length" class="card soft" data-hall-none>{{ hall.page === 'own' ? '还没有放进大厅的项目。' : market.length ? '没有符合条件的项目。' : '大厅里还没有项目。' }}</p>
        <ul class="cards"><li v-for="row in shown" :key="row.id"><button type="button" class="card" :data-hall-card="row.id" @click="hall.listing = row.id">
          <b>{{ row.title }}</b><span class="tags"><span class="tag" :class="{ good: row.state === 'LISTED' }">{{ hallStates[row.state] }}</span><span v-if="row.sample" class="tag near">示例</span><span v-if="!row.clear" class="tag">名称已隐藏</span><span v-if="row.chosen" class="tag good">选定了您</span><span v-if="row.answer && row.state === 'DRAFT'" class="tag over">平台退回</span></span>
          <span class="soft">{{ row.region }}　{{ kindNames[row.kind] }}　{{ row.size || '容量未填写' }}</span><span>寻求：{{ soughtNames[row.sought] }}</span><span class="soft">居间费 {{ yuan(row.brokerageFen) }}，{{ row.quoteUntil }} 前报价</span></button></li></ul>
      </template>
      <template v-else-if="hall.page === 'quotes'">
        <p v-if="!hall.overview!.quotes.length" class="card soft">还没有报过价。</p>
        <ul v-else class="card list"><li v-for="quote in hall.overview!.quotes" :key="quote.id"><span class="what"><b>{{ byId.get(quote.listing)?.title }}</b><br><small>{{ byId.get(quote.listing)?.no }}　工期 {{ quote.days }} 天</small></span><b>{{ yuan(quote.amountFen) }}</b><span class="tag" :class="{ good: quote.state === 'CHOSEN' }">{{ quote.state === 'CHOSEN' ? '已选定' : quote.state === 'TAKEN_BACK' ? '已撤回' : hallStates[byId.get(quote.listing)!.state] }}</span><button type="button" @click="hall.listing = quote.listing">查看</button></li></ul>
      </template>
      <template v-else>
        <p v-if="!hall.overview!.roles.length" class="card soft">还没有担任角色。业主或平台安排后，会显示在这里；收到邀请码时，请在“找项目”里填写。</p>
        <div v-else class="card scroll" data-hall-roles><table><thead><tr><th>项目</th><th>角色</th><th>比例</th><th>项目已到账</th><th>应得</th><th>已付给我</th><th>付款日期</th><th>状态</th><th /></tr></thead><tbody>
          <tr v-for="role in hall.overview!.roles" :key="role.listing + role.role"><td>{{ byId.get(role.listing)?.title }} <span v-if="byId.get(role.listing)?.sample" class="tag near">示例</span></td><td>{{ role.name }}</td><td>{{ percent(role.bps) }}<br v-if="!role.locked"><small v-if="!role.locked">签约时锁定</small></td><td>{{ yuan(role.receivedFen) }}</td><td>{{ yuan(role.dueFen) }}</td><td>{{ yuan(role.paidFen) }}</td>
            <td>{{ role.openFen && role.payBy ? `最晚 ${role.payBy}` : role.heldFen ? '工作确认后' : role.paidOn ?? '—' }}</td><td>{{ roleText(role) }}</td><td><button type="button" @click="hall.listing = role.listing">{{ role.accepted ? '查看' : '去确认' }}</button></td></tr></tbody></table></div>
      </template>
    </template>
  </div>
</template>

<style scoped src="../projects/sale.css"></style>
<style scoped src="./real.css"></style>
