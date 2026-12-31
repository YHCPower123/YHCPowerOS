<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { hallEvents, hallFileKinds, hallFlow, hallSought, hallStates, type HallCard, type HallDetail, type HallFile, type HallList, type HallShare } from '../api/hallFlow';
import { percent } from '../api/settlement';
import FilterRow from '../components/filters/FilterRow.vue';
import { fen, minute } from '../lib/displayText';

/** 大厅项目: verify what owners hand in, write down that a contract was signed and finished, and who holds which role. */
const emit = defineEmits<{ guard: [value: boolean] }>();
const list = shallowRef<HallList>(), open = shallowRef<HallDetail>(), error = ref(''), done = ref(''), busy = ref(false);
const stateFilter = ref('');
const options = computed(() => [{ value: '', label: '全部' }, ...Object.entries(hallStates).filter(([key]) => key !== 'DRAFT').map(([value, label]) => ({ value, label: `${label}${count(value) ? ` ${count(value)}` : ''}` }))]);
const count = (state: string) => list.value?.listings.filter(row => row.state === state).length ?? 0;
const rows = computed(() => list.value?.listings.filter(row => !stateFilter.value || row.state === stateFilter.value) ?? []);
const asking = ref<'' | 'back' | 'sign' | 'withdraw'>(''), form = reactive({ note: '', day: '' }), giving = ref<{ role: string; name: string; user: string } | null>(null);
watch([asking, giving, busy], () => emit('guard', !!asking.value || !!giving.value || busy.value));

async function run(work: () => Promise<void>, said = '') {
  if (busy.value) return;
  busy.value = true; error.value = ''; done.value = '';
  try { await work(); done.value = said; } catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; } finally { busy.value = false; }
}
const load = () => run(async () => { list.value = await hallFlow.list(); });
onMounted(load);
const show = (row: HallCard) => run(async () => { open.value = await hallFlow.read(row.id); });
const act = (work: () => Promise<HallDetail>, said: string) => run(async () => { open.value = await work(); asking.value = ''; giving.value = null; form.note = ''; list.value = await hallFlow.list().catch(() => list.value); }, said);
const step = (name: string, said: string, body?: unknown) => act(() => hallFlow.act(open.value!.id, name, body), said);
const back = () => { open.value = undefined; asking.value = ''; giving.value = null; error.value = done.value = ''; };
const ask = (what: 'back' | 'sign' | 'withdraw') => { asking.value = what; form.note = ''; form.day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10); };
const read = (file: HallFile) => run(async () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await hallFlow.file(open.value!.id, file.id)); link.download = file.name; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
});
const roleState = (role: HallShare) => role.us ? role.checkedAt ? '工作已确认' : '本公司' : !role.holder ? '没有人' : !role.accepted ? '等本人确认' : role.checkedAt ? '工作已确认' : role.doneAt ? '做完了，等确认' : '进行中';
const running = computed(() => !!open.value && ['CHECKING', 'LISTED', 'CHOSEN', 'SIGNED', 'COMPLETED'].includes(open.value.state));
const signed = computed(() => !!open.value && ['SIGNED', 'COMPLETED'].includes(open.value.state));
</script>

<template>
  <div class="rule-panel" data-hall-projects>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!list && !busy" type="button" class="quiet" @click="load">重新读取</button></p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <p v-if="list && !list.ready" class="notice error">大厅规则还没有发布，现在不能核实通过和签约。请负责人先在“项目大厅管理 → 大厅规则”里填写并发布。</p>
    <template v-if="list && !open">
      <div class="filter-card"><FilterRow v-model="stateFilter" label="状态" :options="options" /></div>
      <section class="card"><p v-if="!rows.length" class="empty">{{ list.listings.length ? '没有这个状态的项目。' : '还没有业主提交项目。' }}</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>项目</th><th>地区</th><th>寻求</th><th>居间费</th><th>状态</th><th>操作</th></tr></thead><tbody>
          <tr v-for="row in rows" :key="row.id" :data-listing="row.id"><td>{{ row.title }} <span v-if="row.sample" class="tag">示例</span><small>{{ row.no }}，{{ row.size }}</small></td><td>{{ row.region }}</td><td>{{ hallSought[row.sought] }}</td><td>{{ fen(row.brokerageFen) }}</td><td>{{ hallStates[row.state] }}</td>
            <td><button type="button" class="quiet" :disabled="busy" @click="show(row)">{{ row.state === 'CHECKING' ? '核实' : '查看' }}</button></td></tr></tbody></table></div></section>
    </template>

    <template v-if="open">
      <section class="card" data-hall-detail>
        <div class="toolbar-line"><h3>{{ open.title }} <span class="tag">{{ hallStates[open.state] }}</span> <span v-if="open.sample" class="tag">示例，虚构的项目</span></h3><button type="button" class="quiet" :disabled="busy || !!asking || !!giving" @click="back">返回列表</button></div>
        <p v-if="open.changedSinceCheck" class="notice error">业主在核实之后改过项目的名称、位置或容量，请重新核对。</p>
        <dl><dt>别人看到的名称</dt><dd>{{ open.generated }}</dd><dt>位置</dt><dd>{{ open.region }}{{ open.place }}<template v-if="open.longitude !== null">（{{ open.longitude }}，{{ open.latitude }}）</template></dd><dt>业主</dt><dd>{{ open.owner }}</dd>
          <dt>寻求</dt><dd>{{ hallSought[open.sought] }}</dd><dt>居间费</dt><dd>{{ fen(open.brokerageFen) }}，签约时付 {{ percent(open.firstBps) }}（{{ fen(open.firstFen) }}），其余完工后付</dd><dt>保证金</dt><dd>{{ fen(open.depositFen) }}</dd>
          <dt>报价截止</dt><dd>{{ open.quoteUntil }}</dd><dt>招标声明</dt><dd>业主已声明：不属于依法必须招标的项目</dd><template v-if="open.note"><dt>说明</dt><dd>{{ open.note }}</dd></template>
          <template v-if="open.signedOn"><dt>签约</dt><dd>{{ open.signedOn }}，分配比例已锁定</dd></template><dt>并网验收</dt><dd>{{ open.gridOn ? `${open.gridOn} 已在工程记录里确认，可以收其余居间费、确认各角色的工作` : '工程记录里还没有确认' }}</dd></dl>
        <form v-if="asking" class="stack" data-hall-ask @submit.prevent="asking === 'sign' ? step('sign', '已登记签约，分配比例按今天的规则锁定。', { day: form.day }) : asking === 'back' ? step('check', '已退回，业主能看到原因。', { ok: false, note: form.note }) : step('withdraw', '已撤回。', { note: form.note })">
          <label v-if="asking === 'sign'">签约日期<input v-model="form.day" type="date" required></label><label v-else>{{ asking === 'back' ? '退回原因（业主会看到）' : '撤回原因' }}<input v-model="form.note" maxlength="200" required></label>
          <div class="actions"><button class="primary" :disabled="busy">{{ asking === 'sign' ? '登记签约' : asking === 'back' ? '退回' : '撤回' }}</button><button type="button" class="quiet" @click="asking = ''">取消</button></div></form>
        <div v-else class="actions">
          <template v-if="open.state === 'CHECKING'"><button type="button" class="primary" :disabled="busy || !list?.ready" data-hall-pass @click="step('check', '已上架，有权限的账号可以看到。', { ok: true })">核实通过并上架</button><button type="button" class="quiet" data-hall-back @click="ask('back')">退回修改</button></template>
          <button v-if="open.state === 'CHOSEN'" type="button" class="primary" data-hall-sign @click="ask('sign')">登记签约</button>
          <button v-if="open.state === 'CHOSEN' && open.sample" type="button" class="quiet" :disabled="busy" @click="step('choose', '已取消选定。', { quoteId: null })">取消选定</button>
          <button v-if="open.state === 'SIGNED'" type="button" class="primary" :disabled="busy || !open.gridOn" data-hall-complete @click="step('complete', '已登记完工。')">登记完工</button>
          <button v-if="open.state === 'COMPLETED'" type="button" class="primary" :disabled="busy" @click="step('end', '项目已结束。')">全部结清，结束</button>
          <button v-if="['CHECKING', 'LISTED', 'CHOSEN', 'SIGNED'].includes(open.state)" type="button" class="danger" @click="ask('withdraw')">撤回</button></div>
      </section>

      <section class="card"><h3>资料</h3><p v-if="!open.files.length" class="empty">没有资料。</p>
        <ul v-else class="history"><li v-for="file in open.files" :key="file.id"><span>{{ file.name }}<small>{{ hallFileKinds[file.kind] }}，{{ file.released ? '已公开给有权限的人' : '没有公开' }}</small></span><button type="button" class="quiet" :disabled="busy || !file.onServer" @click="read(file)">{{ file.onServer ? '下载' : '云端已清理' }}</button></li></ul></section>

      <section v-if="open.state !== 'CHECKING'" class="card"><h3>报价</h3><p v-if="!open.quotes.length" class="empty">还没有报价。</p>
        <div v-else class="table-scroll" tabindex="0"><table><thead><tr><th>报价方</th><th>金额</th><th>工期</th><th>说明</th><th>操作</th></tr></thead><tbody>
          <tr v-for="quote in open.quotes" :key="quote.id"><td>{{ quote.person }}<small v-if="quote.team">{{ quote.team }}</small></td><td>{{ fen(quote.amountFen) }}</td><td>{{ quote.days }} 天</td><td>{{ quote.note || '—' }}<small v-for="file in quote.files" :key="file.id"><button type="button" class="link" @click="read(file)">{{ file.name }}</button></small></td>
            <td><span v-if="quote.state === 'CHOSEN'" class="tag">已选定</span><button v-else-if="open.sample && open.state === 'LISTED'" type="button" class="quiet" :disabled="busy" @click="step('choose', '已选定。', { quoteId: quote.id })">选定</button><span v-else class="muted">由业主选</span></td></tr></tbody></table></div></section>

      <section class="card"><h3>角色</h3><p v-if="!open.roles.length" class="empty">大厅规则发布后才有角色。</p>
        <form v-if="giving" class="fields" data-hall-give @submit.prevent="act(() => hallFlow.act(open!.id, 'roles', { role: giving!.role, userId: giving!.user }), '已安排，等本人在大厅里确认。')">
          <label>{{ giving.name }}由谁担任<select v-model="giving.user" required><option value="" disabled>请选择</option><option v-for="person in list?.people" :key="person.id" :value="person.id">{{ person.name }}</option></select><small>只列出打开了项目大厅的账号。换人时，没付的份额跟着转给新的人</small></label>
          <div class="actions"><button class="primary" :disabled="busy || !giving.user">保存</button><button type="button" class="quiet" @click="giving = null">取消</button></div></form>
        <div v-if="open.roles.length" class="table-scroll" tabindex="0"><table><thead><tr><th>角色</th><th>比例</th><th>担任的人</th><th>工作</th><th>应付</th><th>操作</th></tr></thead><tbody>
          <tr v-for="role in open.roles" :key="role.role" :data-role="role.role"><td>{{ role.name }}</td><td>{{ percent(role.bps) }}</td><td>{{ role.us ? '本公司' : role.person || '—' }}<small v-if="role.team">{{ role.team }}</small></td><td>{{ roleState(role) }}</td><td>{{ role.dueFen ? fen(role.dueFen) : '—' }}<small v-if="role.heldFen">工作确认后才付</small></td>
            <td><template v-if="running">
              <button v-if="role.us && signed && !role.checkedAt" type="button" class="quiet" :disabled="busy" @click="step('operator', '已确认本公司的工作。')">确认工作做完</button>
              <template v-if="!role.us"><button v-if="open.sample && role.holder && !role.accepted" type="button" class="quiet" :disabled="busy" @click="act(() => hallFlow.role(open!.id, role.holder!, 'ACCEPT'), '已代示例人员确认。')">代为确认</button>
                <button v-if="open.sample && role.accepted && !role.doneAt" type="button" class="quiet" :disabled="busy" @click="act(() => hallFlow.role(open!.id, role.holder!, 'DONE'), '已标为做完。')">标为做完</button>
                <button v-if="role.doneAt && !role.checkedAt" type="button" class="quiet" :disabled="busy" data-hall-check-role @click="act(() => hallFlow.role(open!.id, role.holder!, 'CHECK'), '已确认，份额可以付了。')">确认工作</button>
                <button v-if="role.checkedAt && !role.paidFen" type="button" class="quiet" :disabled="busy" @click="act(() => hallFlow.role(open!.id, role.holder!, 'CHECK', false), '已取消确认，份额先扣住。')">取消确认</button>
                <button v-if="!role.paidFen" type="button" class="quiet" @click="giving = { role: role.role, name: role.name, user: '' }">{{ role.holder ? '换人' : '安排' }}</button>
                <button v-if="role.holder && !role.paidFen" type="button" class="danger" :disabled="busy" @click="act(() => hallFlow.removeRole(open!.id, role.holder!), '已取消。以后的份额归兜底角色。')">取消</button></template></template></td></tr></tbody></table></div></section>

      <section class="card"><h3>经过</h3><ul class="history"><li v-for="(item, index) in open.events" :key="index"><span>{{ hallEvents[item.what] ?? item.what }}<small>{{ item.staff ? '后台' : '用户' }} {{ item.person }}{{ item.note && `：${item.note}` }}</small></span><span class="muted">{{ minute(item.at) }}</span></li></ul>
        <p v-if="open.access.length" class="muted">能看到详细资料的：{{ open.access.filter(item => item.open).map(item => `${item.person}（${item.way === 'INVITE' ? '业主邀请' : '保证金已到账'}）`).join('、') || '还没有人' }}</p></section>
    </template>
  </div>
</template>

<style scoped>
dl { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: .5rem 1rem; margin: 0 0 1rem; } dt { color: var(--yhc-text-muted); } dd { margin: 0; overflow-wrap: anywhere; }
</style>
