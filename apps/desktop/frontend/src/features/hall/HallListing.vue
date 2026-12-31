<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue';
import { kindNames } from '../../../../../../packages/ui-components/src/ledger/format';
import { bytesText, fileKinds, photoKinds, prepare } from '../../application/buildRecords';
import { hallEventNames, hallFault, hallStates, materialNames, roleText, soughtNames, type HallDetail, type HallFile, type HallOwnRole, type HallPort, type HallTerms as Terms, type MaterialKind } from '../../application/projectHall';
import { fenOf, percent, yuan } from '../../application/projectSale';
import HallTerms from './HallTerms.vue';

/** One listing, as this person may see it, and what they may do with it now. */
const props = defineProps<{ id: string; port: HallPort; first: HallDetail | null }>();
const emit = defineEmits<{ back: []; changed: [] }>();
const item = shallowRef<HallDetail | null>(props.first), busy = ref(false), fault = ref(''), done = ref(''), asking = ref(''), editing = ref(false), copied = ref(false), uploading = ref<MaterialKind>('REPORT');
const quote = reactive({ amount: '', days: '', note: '' }), giving = ref<{ role: string; name: string; user: string } | null>(null), code = shallowRef<HallDetail['code']>();
const owns = computed(() => item.value?.who === 'OWNER'), own = computed(() => item.value?.quotes.find(row => row.mine && row.state === 'OPEN')), mineRoles = computed(() => (item.value?.roles.filter(role => role.mine) ?? []) as HallOwnRole[]);
const live = computed(() => !!item.value && !['ENDED', 'WITHDRAWN'].includes(item.value.state)), report = computed(() => item.value?.files.some(file => file.kind === 'REPORT' && file.released));
const short = computed(() => Math.max(0, (item.value?.depositFen ?? 0) - (item.value?.heldFen ?? 0)));

async function run(work: () => Promise<HallDetail>, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = '';
  try { const next = await work(); item.value = next; code.value = next.code; copied.value = false; done.value = said; asking.value = ''; giving.value = null; emit('changed'); return true; }
  catch (reason) { fault.value = hallFault(reason); return false; } finally { busy.value = false; }
}
if (!props.first) void run(() => props.port.read(props.id));
const act = (method: 'POST' | 'PUT' | 'DELETE', tail: string, body?: object, said = '') => run(() => props.port.change(props.id, method, tail, body), said);
const saveTerms = async (terms: Terms) => { if (await act('PUT', '', terms, '已保存。')) editing.value = false; };
async function send() {
  const amountFen = fenOf(quote.amount), days = Number(quote.days);
  if (!amountFen || !Number.isInteger(days) || days < 1 || days > 3650) { fault.value = '请填写报价金额和工期（1 到 3650 天）。'; return; }
  if (await act('POST', '/quotes', { amountFen, days, note: quote.note.trim() }, own.value ? '新的报价已替换原来的，附件保留。' : '已报价，业主能看到。可以再上传报价文件。')) Object.assign(quote, { amount: '', days: '', note: '' });
}
async function pick(event: Event, to: { kind: MaterialKind } | { quote: string }) {
  const box = event.target as HTMLInputElement, files = Array.from(box.files ?? []);
  box.value = '';
  for (const file of files) if (!await run(async () => props.port.add(props.id, to, await prepare(file, false)), 'kind' in to ? '已上传。选择“公开”后，能看到项目详情的人才看得到。' : '已上传。')) break;
}
async function read(file: HallFile) {
  fault.value = '';
  try {
    const url = URL.createObjectURL(new Blob([await props.port.file(props.id, file.id)], { type: file.mime })), link = document.createElement('a');
    link.href = url; link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (reason) { fault.value = hallFault(reason); }
}
async function copy() { try { await navigator.clipboard.writeText(code.value!.code); copied.value = true; } catch { /* It can be read and typed. */ } }
const day = (value: string) => new Date(value).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
</script>

<template>
  <div class="sale" data-hall-listing>
    <header class="library-heading"><div><h1>{{ item?.title ?? '项目' }}</h1><p v-if="item">{{ item.no }}　<span class="tag" :class="{ good: item.state === 'LISTED' }">{{ hallStates[item.state] }}</span> <span v-if="item.sample" class="tag near">示例，虚构的项目</span></p></div><button type="button" data-hall-back @click="emit('back')">返回列表</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!item" type="button" @click="run(() => port.read(id))">重试</button></p><p v-if="done" class="done" role="status">{{ done }}</p><p v-if="!item && busy" role="status">正在读取…</p>
    <HallTerms v-if="item && editing" :name="item.title" :before="item" :busy="busy" @save="saveTerms" @cancel="editing = false" />
    <template v-else-if="item">
      <section class="card"><h2>项目</h2>
        <dl class="facts"><div><dt>地区</dt><dd>{{ item.region }}{{ item.place ?? '' }}</dd></div><div><dt>类型和容量</dt><dd>{{ kindNames[item.kind] }}，{{ item.size || '未填写' }}</dd></div><div><dt>寻求</dt><dd>{{ soughtNames[item.sought] }}</dd></div><div><dt>报价截止</dt><dd>{{ item.quoteUntil }}</dd></div>
          <div><dt>居间费</dt><dd>{{ yuan(item.brokerageFen) }}，签约时付 {{ percent(item.firstBps) }}（{{ yuan(item.firstFen) }}），其余完工后付</dd></div><div><dt>保证金</dt><dd>{{ yuan(item.depositFen) }}</dd></div>
          <div v-if="item.owner"><dt>业主</dt><dd>{{ item.owner }}</dd></div><div v-if="item.note"><dt>说明</dt><dd>{{ item.note }}</dd></div><div v-if="item.who === 'OWNER' || item.who === 'TEAM'"><dt>别人看到的名称</dt><dd data-generated>{{ item.generated }}</dd></div></dl>
        <p v-if="!item.clear" class="note" data-hall-masked>真实名称、具体位置、业主和资料现在不显示。保证金到账、接受业主邀请，或确认担任角色后可以看到。</p>
        <p v-if="item.answer && item.state === 'DRAFT'" class="note">平台退回：{{ item.answer }}</p>
        <div v-if="owns" class="actions"><template v-if="item.state === 'DRAFT'"><button type="button" @click="editing = true">修改条件</button><button type="button" class="library-primary" :disabled="busy || !report" data-hall-submit @click="act('POST', '/submit', undefined, '已提交，平台核实后上架。')">提交平台核实</button><small v-if="!report">先上传测算报告并公开</small></template>
          <button v-if="item.state === 'LISTED'" type="button" :disabled="busy" data-hall-invite @click="act('POST', '/invite')">邀请一家来报价</button><button v-if="['DRAFT', 'CHECKING', 'LISTED', 'CHOSEN'].includes(item.state)" type="button" @click="asking = 'withdraw'">撤回项目</button></div>
        <p v-if="asking === 'withdraw'" class="ask"><span>撤回后不再显示在大厅，不能恢复，需要时要重新发布。已收的保证金由平台退回。</span><button type="button" class="danger" :disabled="busy" @click="act('POST', '/withdraw', undefined, '已撤回。')">确定撤回</button><button type="button" @click="asking = ''">取消</button></p>
        <p v-if="code" class="ask" data-hall-new-code><span>{{ code.role ? '角色' : '' }}邀请码：<b class="code">{{ code.code }}</b><br>只显示这一次，请现在复制发给对方。对方在“项目大厅 → 找项目”里填写，{{ day(code.until) }} 前有效，只能用一次。对方的账号也要由平台打开项目大厅。</span><button type="button" class="library-primary" @click="copy">{{ copied ? '已复制' : '复制' }}</button><button type="button" @click="code = undefined">好了</button></p></section>

      <section v-for="role in mineRoles" :key="role.role" class="card" data-hall-own-role><h2>我的角色：{{ role.name }} <span class="tag">{{ roleText(role) }}</span></h2>
        <dl class="tiles"><div><dt>比例</dt><dd>{{ percent(role.bps) }}</dd></div><div><dt>应得</dt><dd>{{ yuan(role.dueFen) }}</dd></div><div><dt>已付给我</dt><dd>{{ yuan(role.paidFen) }}</dd></div></dl>
        <p class="soft">{{ role.locked ? '比例已在签约时锁定。' : '比例按签约当天的平台规则锁定，现在的只供参考。' }}{{ role.heldFen ? '工作确认后，份额才会付。' : '' }}{{ role.openFen && role.payBy ? `最晚 ${role.payBy} 付款。` : '' }}{{ role.paidOn ? `最近一次付款 ${role.paidOn}。` : '' }}</p>
        <div v-if="live" class="actions"><button v-if="!role.accepted" type="button" class="library-primary" :disabled="busy" data-hall-take @click="act('PUT', `/roles/${role.holder}`, { step: 'ACCEPT', on: true }, '已确认担任，现在可以看到项目资料。')">确认担任</button>
          <button v-else-if="!role.doneAt" type="button" class="library-primary" :disabled="busy" data-hall-done @click="act('PUT', `/roles/${role.holder}`, { step: 'DONE', on: true }, '已告诉业主，等确认。')">我的工作做完了</button><button v-else-if="!role.checkedAt" type="button" :disabled="busy" @click="act('PUT', `/roles/${role.holder}`, { step: 'DONE', on: false }, '已改回进行中。')">还没做完，改回</button></div></section>

      <section v-if="item.state === 'LISTED' && ['OTHER', 'ROLE', 'OPEN'].includes(item.who) && (item.who !== 'OPEN' || item.reference)" class="card" data-hall-deposit><h2>保证金</h2>
        <template v-if="!item.reference"><p>交 {{ yuan(item.depositFen) }} 保证金到平台公司账户，到账后就能看到真实资料并报价。没有选上的退回。</p><div class="actions"><button type="button" class="library-primary" :disabled="busy" data-hall-pay @click="act('POST', '/deposit')">我要交保证金</button><small>也可以向业主要邀请码，不用交保证金</small></div></template>
        <template v-else><p>{{ short ? item.heldFen ? `已到账 ${yuan(item.heldFen)}，还差 ${yuan(short)}。` : `请转账 ${yuan(item.depositFen)}，财务登记到账后，这里会打开真实资料。` : `保证金 ${yuan(item.heldFen)} 已到账。` }}</p>
          <dl v-if="short && item.account" class="facts" data-hall-account><div><dt>户名</dt><dd>{{ item.account.name }}</dd></div><div><dt>开户行</dt><dd>{{ item.account.bank }}</dd></div><div><dt>账号</dt><dd>{{ item.account.number }}</dd></div><div><dt>转账附言</dt><dd><b data-hall-reference>{{ item.reference }}</b>（一定要写，否则认不出是谁付的）</dd></div></dl><p v-if="short && item.sample" class="note">这是示例项目，请不要真的转账。</p></template></section>

      <section v-if="item.clear" class="card"><h2>资料</h2><p v-if="!item.files.length" class="soft">{{ owns ? '还没有资料。至少要有一份公开的测算报告。' : '业主还没有公开资料。' }}</p>
        <ul v-else class="list"><li v-for="file in item.files" :key="file.id"><span class="what"><b>{{ file.name }}</b><br><small>{{ file.kind === 'QUOTE' ? '' : materialNames[file.kind] }}，{{ bytesText(file.bytes) }}{{ file.onServer && file.keepUntil ? `，云端保存到 ${day(file.keepUntil)}` : '' }}</small></span><span v-if="item.who === 'OWNER' || item.who === 'TEAM'" class="tag" :class="{ good: file.released }">{{ file.released ? '已公开' : '只有自己能看' }}</span>
          <button v-if="file.onServer" type="button" @click="read(file)">下载</button><small v-else>云端已清理</small><template v-if="owns && live"><button type="button" :disabled="busy" data-hall-release @click="act('PUT', `/files/${file.id}`, { released: !file.released })">{{ file.released ? '取消公开' : '公开' }}</button><button type="button" :disabled="busy" @click="act('DELETE', `/files/${file.id}`, undefined, '已作废。')">作废</button></template></li></ul>
        <div v-if="owns && live" class="actions"><select v-model="uploading" aria-label="资料种类"><option v-for="(name, key) in materialNames" :key="key" :value="key">{{ name }}</option></select><label class="pick">上传<input type="file" multiple :accept="`${photoKinds},${fileKinds}`" :disabled="busy" data-hall-file @change="pick($event, { kind: uploading })"></label></div></section>

      <section v-if="item.canQuote || item.quotes.length" class="card" data-hall-quotes><h2>{{ owns ? '收到的报价' : '我的报价' }}</h2>
        <ul v-if="item.quotes.length" class="list"><li v-for="row in item.quotes" :key="row.id"><span class="what"><b>{{ row.mine ? yuan(row.amountFen) : `${row.person}${row.team ? `（${row.team}）` : ''}　${yuan(row.amountFen)}` }}</b><br><small>工期 {{ row.days }} 天，{{ day(row.at) }}{{ row.note ? `，${row.note}` : '' }}</small></span>
          <button v-for="file in row.files" :key="file.id" type="button" :disabled="!file.onServer" @click="read(file)">{{ file.name }}</button><span v-if="row.state !== 'OPEN'" class="tag" :class="{ good: row.state === 'CHOSEN' }">{{ { CHOSEN: '已选定', REPLACED: '已被新报价替换', TAKEN_BACK: '已撤回' }[row.state] }}</span>
          <template v-if="owns && item.state === 'LISTED'"><template v-if="asking === row.id"><span>选定后请双方线下签约，平台登记后生效。</span><button type="button" class="library-primary" :disabled="busy" data-hall-choose-sure @click="act('POST', '/choose', { quoteId: row.id }, '已选定。签约后由平台登记。')">确定选定</button><button type="button" @click="asking = ''">取消</button></template><button v-else type="button" data-hall-choose @click="asking = row.id">选定</button></template>
          <button v-if="owns && item.state === 'CHOSEN' && row.state === 'CHOSEN'" type="button" :disabled="busy" @click="act('POST', '/choose', { quoteId: null }, '已取消选定，可以重新选。')">取消选定</button>
          <template v-if="row.mine && row.state === 'OPEN' && item.state === 'LISTED'"><label class="pick">上传报价文件<input type="file" multiple :accept="`${photoKinds},${fileKinds}`" :disabled="busy" @change="pick($event, { quote: row.id })"></label><button type="button" :disabled="busy" @click="act('DELETE', `/quotes/${row.id}`, undefined, '已撤回报价。')">撤回</button></template></li></ul>
        <form v-if="item.canQuote" class="form" data-hall-quote novalidate @submit.prevent="send"><p class="soft">请参照资料里的测算报告报价。</p><div class="pair"><label>报价金额（元）<input v-model="quote.amount" inputmode="decimal" name="quote-amount"></label><label>工期（天）<input v-model="quote.days" inputmode="numeric" name="quote-days"></label></div><label class="wide">说明<textarea v-model="quote.note" rows="2" maxlength="1000" /></label><div class="actions"><button type="submit" class="library-primary" :disabled="busy">{{ own ? '重新报价' : '提交报价' }}</button></div></form></section>

      <section v-if="item.money && item.signedOn" class="card" data-hall-money><h2>居间费</h2><dl class="tiles"><div><dt>总额</dt><dd>{{ yuan(item.brokerageFen) }}</dd></div><div><dt>已到账</dt><dd>{{ yuan(item.money.receivedFen) }}</dd></div><div><dt>签约</dt><dd>{{ item.signedOn }}</dd></div></dl>
        <p class="soft">{{ item.gridOn ? `工程记录里的并网验收已在 ${item.gridOn} 确认，可以支付其余居间费。` : '其余居间费在并网验收确认后支付，以工程记录里的确认为准。' }}</p>
        <ul v-if="item.money.receipts.length" class="list"><li v-for="(row, at) in item.money.receipts" :key="at"><span class="what">{{ row.day }} 到账</span><b>{{ yuan(row.fen) }}</b></li></ul>
        <template v-if="item.chosen && item.account && item.money.receivedFen < item.brokerageFen"><p>请把居间费转到平台公司账户，附言写 <b>{{ item.no }}</b>。</p><dl class="facts"><div><dt>户名</dt><dd>{{ item.account.name }}</dd></div><div><dt>开户行</dt><dd>{{ item.account.bank }}</dd></div><div><dt>账号</dt><dd>{{ item.account.number }}</dd></div></dl><p v-if="item.sample" class="note">这是示例项目，请不要真的转账。</p></template></section>

      <section v-if="owns && item.roles.length" class="card" data-hall-people><h2>谁负责什么</h2><p class="soft">居间费按角色分配，比例由平台规则定，每个人只看到自己的。没人担任的，份额归平台规则里指定的角色。担任的人确认后能看到项目真实资料。</p>
        <form v-if="giving" class="form" @submit.prevent="giving.user ? act('POST', '/roles', { role: giving.role, userId: giving.user }, '已安排，等本人确认。') : act('POST', '/roles', { role: giving.role })"><label class="wide">{{ giving.name }}由谁担任<select v-model="giving.user" data-hall-person><option value="">其他人（生成邀请码发给对方）</option><option v-for="person in item.people" :key="person.id" :value="person.id">{{ person.name }}</option></select></label><div class="actions"><button type="submit" class="library-primary" :disabled="busy">{{ giving.user ? '安排' : '生成邀请码' }}</button><button type="button" @click="giving = null">取消</button></div></form>
        <ul class="list"><li v-for="role in item.roles" :key="role.role" :data-hall-role="role.role"><span class="what"><b>{{ role.name }}</b>　{{ role.us ? '' : role.person }}</span><span class="tag" :class="{ good: role.checkedAt }">{{ roleText(role) }}</span>
          <template v-if="live && !role.us"><button v-if="!role.holder" type="button" @click="giving = { role: role.role, name: role.name, user: '' }">安排</button><button v-if="role.doneAt && !role.checkedAt && !role.mine" type="button" class="library-primary" :disabled="busy" data-hall-check @click="act('PUT', `/roles/${role.holder}`, { step: 'CHECK', on: true }, '已确认，平台可以付这一份了。')">确认工作做完</button><button v-if="role.holder && !role.checkedAt" type="button" :disabled="busy" @click="act('DELETE', `/roles/${role.holder}`, undefined, '已取消，对方不再看到项目资料。')">取消担任</button></template></li></ul></section>

      <section v-if="owns && item.events?.length" class="card"><h2>经过</h2><p v-if="item.access?.length" class="soft">能看到真实资料的：{{ item.access.filter(row => row.open).map(row => `${row.person}（${row.way === 'INVITE' ? '您邀请的' : '保证金已到账'}）`).join('、') || '还没有人' }}</p><ul class="list"><li v-for="(row, at) in item.events" :key="at"><span class="what">{{ hallEventNames[row.what] ?? row.what }}{{ row.note ? `：${row.note}` : '' }}</span><small>{{ row.staff ? '平台' : row.person }}，{{ day(row.at) }}</small></li></ul></section>
    </template>
  </div>
</template>

<style scoped src="../projects/sale.css"></style>
<style scoped src="./real.css"></style>
<style scoped>.pick { display: inline-flex; align-items: center; min-height: 34px; padding: 0 14px; color: #245ba7; background: #fff; border: 1px solid #c9dbee; border-radius: 8px; cursor: pointer; } .pick input { position: absolute; width: 1px; height: 1px; min-height: 0; padding: 0; opacity: 0; } .pick:focus-within { outline: 2px solid #245ba7; }</style>
