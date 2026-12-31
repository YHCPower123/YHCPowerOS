<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import type { BuildPort } from '../../application/buildRecords';
import { billStates, energyText, kwh, modeText, monthText, percent, saleFault, tierNames, yuan, type OwnShare, type OwnShares } from '../../application/projectSale';

/** 我出资的项目: what this account gets of projects of others. Mounted anew for every account. */
const props = defineProps<{ port: BuildPort }>();
const emit = defineEmits<{ back: [] }>();
const shares = shallowRef<readonly OwnShare[] | null>(null), found = shallowRef<OwnShares['found']>(), code = ref(''), busy = ref(false), fault = ref(''), done = ref(''), seen = ref('');
async function run(tail: '' | '/look' | '/accept' = '') {
  if (busy.value) return;
  busy.value = true; fault.value = done.value = '';
  try {
    const next = await props.port.ownShares(tail, code.value.trim());
    if (next.shares) shares.value = next.shares;
    found.value = next.found;
    if (tail === '/accept') { code.value = ''; done.value = '已关联，可以在下面查看。'; }
  } catch (reason) { fault.value = saleFault(reason); } finally { busy.value = false; }
}
void run();
</script>

<template>
  <div class="sale" data-own-shares>
    <header class="library-heading"><div><h1>我出资的项目</h1><p>别人的项目邀请您作为出资方后，在这里查看应得和已付。</p></div><button type="button" @click="emit('back')">返回项目档案</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!shares" type="button" @click="run()">重试</button></p><p v-if="done" class="done" role="status">{{ done }}</p>
    <form class="card" novalidate @submit.prevent="run('/look')"><div class="ask"><label>邀请码<input v-model="code" maxlength="20" autocomplete="off" placeholder="业主发给您的 10 位邀请码" data-own-code @input="found = undefined"></label><button v-if="!found" type="submit" :disabled="busy || code.trim().length < 8">查看</button></div>
      <p v-if="found" class="ask" data-own-found><span>项目：<b>{{ found.project }}</b>，您作为出资方「{{ found.party }}」。确认是您吗？</span><button type="button" class="library-primary" :disabled="busy" data-own-accept @click="run('/accept')">确认关联</button></p></form>
    <p v-if="shares && !shares.length" class="card soft">还没有关联的项目。</p>
    <section v-for="row in shares ?? []" :key="row.project" class="card" :data-own="row.project"><h2>{{ row.name }}</h2><p class="soft">{{ row.code }}　出资方：{{ row.party }}{{ row.bps ? `，比例 ${percent(row.bps)}` : '' }}</p>
      <dl class="tiles"><div><dt>应得</dt><dd>{{ yuan(row.dueFen) }}</dd></div><div><dt>已付给我</dt><dd>{{ yuan(row.paidFen) }}</dd></div><div><dt>还没有付</dt><dd>{{ yuan(row.dueFen - row.paidFen) }}</dd></div></dl>
      <details v-if="row.dues.length"><summary>每月应得</summary><ul class="list"><li v-for="one in row.dues" :key="one.month"><span class="what">{{ monthText(one.month) }}</span><b>{{ yuan(one.fen) }}</b></li></ul></details>
      <details v-if="row.payouts.length"><summary>付款记录</summary><ul class="list"><li v-for="(one, at) in row.payouts" :key="at"><span class="what">{{ one.day }}{{ one.note ? `　${one.note}` : '' }}</span><b>{{ yuan(one.fen) }}</b></li></ul></details>
      <details v-if="row.bills.length"><summary>电费单</summary><ul class="list"><li v-for="one in row.bills" :key="one.id"><span class="what"><b>{{ monthText(one.month) }}</b>　{{ yuan(one.totalFen) }}</span><span class="tag">{{ billStates[one.state] }}</span><button type="button" @click="seen = seen === one.id ? '' : one.id">{{ seen === one.id ? '收起' : '明细' }}</button>
        <div v-if="seen === one.id" class="ask" data-own-bill><span>{{ modeText(one.body.agreement) }}</span><span v-for="line in one.body.lines" :key="line.tier">{{ tierNames[line.tier] }}：{{ kwh(line.wh) }}，{{ line.price }} 元/度</span><span v-if="one.body.surplus">上网电量：{{ kwh(one.body.surplus.wh) }}，{{ yuan(one.body.surplus.fen) }}</span><small>{{ energyText(one.body) }}</small></div></li></ul></details></section>
  </div>
</template>

<style scoped src="./sale.css"></style>
<style scoped>summary { cursor: pointer; color: #245ba7; }</style>
