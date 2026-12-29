<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { customerApi, daysLater, reminderText, stageTitle, tierTitle, today, wayTitles, type CustomerDetail, type CustomerOptions, type Deal, type ListedCustomer, type Wants } from '../../api/customers';
import { orderStates, orderTitles } from '../../api/accountManagement';
import { day, fen, minute } from '../../lib/displayText';

const props = defineProps<{ id: string; options: CustomerOptions }>();
/** `closed` says whether something was changed, so that the list behind reads again. */
const emit = defineEmits<{ closed: [changed: boolean] }>();
const dialog = ref<HTMLDialogElement | null>(null);
const sections = ['跟进记录', '商机', '资料', '使用情况'] as const;
const section = ref<typeof sections[number]>('跟进记录');
const row = shallowRef<CustomerDetail | null>(null), busy = ref(false), error = ref(''), message = ref(''), phone = ref('');
let changed = false;

const note = ref({ way: 'PHONE', content: '', nextContactOn: '' });
const form = ref({ name: '', company: '', region: '', phone: '', tags: [] as string[], doNotContact: false });
type DealForm = { id: string; wants: Wants; detail: string; amount: string; stage: string; lostReason: string };
const deal = ref<DealForm | null>(null);
const sending = ref<{ key: string; title: string; detail: string } | null>(null);
const merging = ref(false), search = ref(''), found = shallowRef<readonly ListedCustomer[] | null>(null);

const name = computed(() => row.value?.name || '未填写称呼');
const tags = computed(() => [...new Set([...props.options.content.tags, ...row.value?.tags ?? []])]);
const reasons = computed(() => [...new Set([...props.options.content.lostReasons, ...deal.value?.lostReason ? [deal.value.lostReason] : []])]);
const stages = computed(() => [...props.options.content.steps, ...Object.entries(props.options.closed).map(([key, title]) => ({ key, title }))]);
const headline = computed(() => row.value ? [
  ['负责人', row.value.ownerName || '还没有'],
  ['版本权益', tierTitle(row.value)],
  ['最近使用', row.value.registered ? row.value.lastUsedOn ?? '还没有记录' : '—'],
  ['下次联系', row.value.nextContactOn ?? '没有安排'],
] : []);
const edited = computed(() => {
  const value = row.value, now = form.value;
  if (!value) return {};
  return { ...(now.name !== value.name && { name: now.name }), ...(now.company !== value.company && { company: now.company }),
    ...(now.region !== value.region && { region: now.region }), ...(now.phone && { phone: now.phone }),
    ...([...now.tags].sort().join('\n') !== [...value.tags].sort().join('\n') && { tags: now.tags }),
    ...(now.doNotContact !== value.doNotContact && { doNotContact: now.doNotContact }) };
});
const unsaved = computed(() => !!note.value.content.trim() || !!Object.keys(edited.value).length || !!deal.value || !!sending.value?.title || !!sending.value?.detail);

function show(value: CustomerDetail, part: 'all' | 'note' | 'form' = 'all') {
  row.value = value;
  if (part !== 'form') note.value = { way: 'PHONE', content: '', nextContactOn: value.nextContactOn && value.nextContactOn > today() ? value.nextContactOn : '' };
  if (part !== 'note') form.value = { name: value.name, company: value.company, region: value.region, phone: '', tags: [...value.tags], doNotContact: value.doNotContact };
}
async function run(work: () => Promise<void>, done = '') {
  if (busy.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try { await work(); message.value = done; } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; }
}
const load = () => run(async () => show(await customerApi.detail(props.id)));
/** What is typed in the other sections stays. */
const write = (work: () => Promise<CustomerDetail>, done: string, part: 'note' | 'form' | null = null) => run(async () => {
  const value = await work();
  changed = true;
  if (part) show(value, part); else row.value = value;
}, done);
const claim = () => write(() => customerApi.claim(props.id), '已领取，现在由您负责。');
const assign = (event: Event) => write(() => customerApi.assign(props.id, (event.target as HTMLSelectElement).value || null), '负责人已更换。');
const saveNote = () => write(() => customerApi.note(props.id, { ...note.value, nextContactOn: note.value.nextContactOn || null }),
  note.value.nextContactOn ? `已保存，${note.value.nextContactOn} 会再提醒您。` : '已保存。', 'note');
const dismiss = () => write(() => customerApi.dismiss(props.id), '已从“今天要跟进”里移走。');
const saveForm = () => write(() => customerApi.change(props.id, edited.value), '资料已保存。', 'form').then(() => { if (!error.value) phone.value = ''; });
const readPhone = () => run(async () => { phone.value = await customerApi.phone(props.id); });

const startDeal = (value?: Deal) => { deal.value = value ? { id: value.id, wants: value.wants, detail: value.detail, amount: value.amountFen === null ? '' : String(value.amountFen / 100), stage: value.stage, lostReason: value.lostReason }
  : { id: '', wants: 'OEM', detail: '', amount: '', stage: 'NEW', lostReason: '' }; };
const saveDeal = () => write(async () => {
  const { id, wants, detail, amount, stage, lostReason } = deal.value!;
  const body = { wants, detail, amountFen: String(amount).trim() ? Math.round(Number(amount) * 100) : null };
  const value = id ? await customerApi.changeDeal(props.id, id, { ...body, stage, lostReason: stage === 'LOST' ? lostReason : '' }) : await customerApi.addDeal(props.id, body);
  deal.value = null;
  return value;
}, '商机已保存。');
const startMessage = () => { sending.value = { key: crypto.randomUUID(), title: '', detail: '' }; };
const sendMessage = () => write(async () => {
  const value = await customerApi.message(props.id, sending.value!);
  sending.value = null;
  return value;
}, '已交给小程序发送。');
const findAccount = () => run(async () => { found.value = (await customerApi.list({ search: search.value.trim(), owner: '', tier: '', stage: '', region: '', tag: '' }, 1)).items.filter(item => item.registered); });
const merge = (into: ListedCustomer) => run(async () => {
  await customerApi.merge(props.id, into.id);
  changed = true; note.value.content = ''; form.value.phone = ''; row.value = null; deal.value = null; sending.value = null;
  dialog.value?.close();
});

const asking = ref(false);
function leave() {
  if (busy.value && row.value) return;
  if (unsaved.value && !asking.value) asking.value = true; else dialog.value?.close();
}
onMounted(() => { dialog.value?.showModal(); void load(); });
</script>

<template>
  <dialog ref="dialog" class="drawer" aria-labelledby="customer-title" @close="emit('closed', changed)" @cancel.prevent="leave" @click.self="leave">
    <div class="sheet" data-customer-drawer>
      <header>
        <div><h2 id="customer-title">{{ row ? name : '客户' }}</h2>
          <p v-if="row">{{ [row.company, row.region, row.registered ? `${day(row.registeredAt)} 注册` : `${options.sources[row.source]}认识，${day(row.createdAt)} 添加`].filter(Boolean).join('，') }}</p></div>
        <button type="button" class="quiet" autofocus :disabled="busy && !!row" data-close @click="leave">关闭</button>
      </header>
      <p v-if="asking" class="notice error" role="alert">还有没保存的内容。 <button type="button" class="quiet" @click="asking = false">继续填写</button> <button type="button" class="quiet" data-drop @click="dialog?.close()">不保存，关闭</button></p>
      <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!row" type="button" class="quiet" @click="load">重试</button></p>
      <p v-if="message" class="notice" role="status">{{ message }}</p>
      <p v-if="!row && busy" role="status">正在读取…</p>
      <template v-if="row">
        <dl class="headline"><div v-for="[label, value] in headline" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div></dl>
        <p v-if="!row.mine" class="notice">这位客户还没有负责人，领取后可以查看电话、写跟进。 <button type="button" class="primary" data-claim :disabled="busy" @click="claim">领取</button></p>
        <div class="line">
          <span>电话 <b data-phone>{{ phone || row.phone || '没有留下' }}</b>
            <button v-if="row.phone && row.mine && !phone" type="button" class="quiet" data-read-phone :disabled="busy" @click="readPhone">查看完整号码</button></span>
          <label v-if="options.owner">负责人 <select name="customer-owner" :value="row.ownerId ?? ''" :disabled="busy" @change="assign">
            <option value="">还没有</option><option v-for="person in options.staff" :key="person.id" :value="person.id">{{ person.name }}</option>
            <option v-if="row.ownerId && !options.staff.some(person => person.id === row!.ownerId)" :value="row.ownerId" disabled>{{ row.ownerName }}</option></select></label>
          <span v-if="row.doNotContact" class="tag">不再联系</span>
          <span v-for="tag in row.tags" :key="tag" class="muted">{{ tag }}</span>
        </div>
        <div v-if="row.reminders.length" class="notice waiting"><ul><li v-for="item in row.reminders" :key="item.kind + item.at">{{ reminderText(options, item) }} <small>{{ minute(item.at) }}</small></li></ul>
          <button v-if="row.mine" type="button" class="quiet" data-dismiss :disabled="busy" @click="dismiss">这次不用跟进</button></div>

        <div class="page-tabs" role="group" aria-label="客户内容">
          <button v-for="title in sections" :key="title" type="button" :aria-pressed="section === title" @click="section = title">{{ title }}</button>
        </div>

        <section v-if="section === '跟进记录'">
          <form v-if="row.mine" class="stack box" data-note @submit.prevent="saveNote">
            <label>这次谈了什么<textarea v-model="note.content" name="note" rows="3" maxlength="1000" required /></label>
            <div class="pair">
              <label>联系方式<select v-model="note.way" name="way"><option v-for="way in (['PHONE', 'WECHAT', 'VISIT', 'OTHER'] as const)" :key="way" :value="way">{{ wayTitles[way] }}</option></select></label>
              <label>下次联系<input v-model="note.nextContactOn" type="date" name="next" :min="today()"></label>
            </div>
            <div class="chip-list"><button v-for="[title, value] in ([['明天', daysLater(1)], ['三天后', daysLater(3)], ['一周后', daysLater(7)], ['一个月后', daysLater(30)], ['不再安排', '']] as const)"
              :key="title" type="button" :aria-pressed="note.nextContactOn === value" @click="note.nextContactOn = value">{{ title }}</button></div>
            <div class="actions"><button class="primary" :disabled="busy || !note.content.trim()">保存跟进</button>
              <button v-if="row.usage?.reachable && !row.doNotContact && !sending" type="button" class="quiet" data-message @click="startMessage">给这位用户发小程序消息</button></div>
          </form>
          <form v-if="sending" class="stack box" data-message-form @submit.prevent="sendMessage">
            <label>消息标题<input v-model.trim="sending.title" name="message-title" maxlength="20" required></label>
            <label>消息内容<textarea v-model.trim="sending.detail" name="message-detail" rows="3" maxlength="300" required /></label>
            <p class="muted">发送后不能撤回。用户在小程序的“消息”里看到，是否弹出微信通知由用户自己决定。</p>
            <div class="actions"><button class="primary" :disabled="busy || !sending.title || !sending.detail">发送</button><button type="button" class="quiet" :disabled="busy" @click="sending = null">取消</button></div>
          </form>
          <ol v-if="row.notes.length" class="notes"><li v-for="item in row.notes" :key="item.id" :class="{ system: item.way === 'SYSTEM' }">
            <small>{{ minute(item.at) }}<template v-if="item.by">，{{ item.by }}</template><template v-if="item.way !== 'SYSTEM'">，{{ wayTitles[item.way] }}</template></small><p>{{ item.content }}</p></li></ol>
          <p v-else class="muted">还没有跟进记录。</p>
        </section>

        <section v-else-if="section === '商机'">
          <form v-if="deal" class="stack box" data-deal-form @submit.prevent="saveDeal">
            <div class="pair">
              <label>想要什么<select v-model="deal.wants" name="wants"><option v-for="(title, key) in options.wants" :key="key" :value="key">{{ title }}</option></select></label>
              <label>预计金额（元）<input v-model="deal.amount" name="amount" type="number" min="0" max="1000000000" step="0.01" placeholder="没有把握可以不填"></label>
              <label v-if="deal.id">进展<select v-model="deal.stage" name="stage"><option v-for="step in stages" :key="step.key" :value="step.key">{{ step.title }}</option></select></label>
              <label v-if="deal.stage === 'LOST'">没有成交的原因<select v-model="deal.lostReason" name="lost-reason" required><option value="" disabled>请选择</option><option v-for="reason in reasons" :key="reason">{{ reason }}</option></select></label>
            </div>
            <label>说明<textarea v-model="deal.detail" name="deal-detail" rows="2" maxlength="500" /></label>
            <div class="actions"><button class="primary" :disabled="busy">保存商机</button><button type="button" class="quiet" :disabled="busy" @click="deal = null">取消</button></div>
          </form>
          <button v-else-if="row.mine" type="button" class="quiet" data-add-deal @click="startDeal()">新增商机</button>
          <table v-if="row.deals.length"><thead><tr><th>内容</th><th>进展</th><th class="number">预计金额</th><th>更新时间</th><th /></tr></thead>
            <tbody><tr v-for="item in row.deals" :key="item.id"><td>{{ options.wants[item.wants] }}<small v-if="item.detail">{{ item.detail }}</small></td>
              <td>{{ stageTitle(options, item.stage) }}<small v-if="item.lostReason">{{ item.lostReason }}</small></td><td class="number">{{ fen(item.amountFen) }}</td><td>{{ day(item.updatedAt) }}</td>
              <td><button v-if="row.mine" type="button" class="quiet" :disabled="busy || !!deal" @click="startDeal(item)">修改</button></td></tr></tbody></table>
          <p v-else class="muted">还没有商机。</p>
        </section>

        <section v-else-if="section === '资料'">
          <form class="stack" data-customer-form @submit.prevent="saveForm"><fieldset :disabled="!row.mine || busy" class="stack">
            <div class="pair">
              <label>称呼<input v-model.trim="form.name" name="name" maxlength="40" :required="!row.registered"></label>
              <label>公司<input v-model.trim="form.company" name="company" maxlength="80"></label>
              <label>地区<input v-model.trim="form.region" name="region" maxlength="40" placeholder="例如：江苏苏州"></label>
              <label>电话<input v-model.trim="form.phone" name="phone" type="tel" maxlength="40" autocomplete="off" :placeholder="row.phone ? `${row.phone}，更换时再填写` : '客户同意联系的号码'"></label>
            </div>
            <div v-if="tags.length" class="tags" role="group" aria-label="标签"><label v-for="tag in tags" :key="tag" class="check"><input v-model="form.tags" type="checkbox" :value="tag">{{ tag }}</label></div>
            <label class="check"><input v-model="form.doNotContact" type="checkbox" name="do-not-contact">不再联系：客户不希望再被联系，以后不提醒</label>
            <div v-if="row.mine" class="actions"><button class="primary" :disabled="busy || !Object.keys(edited).length">保存资料</button></div>
          </fieldset></form>
          <div v-if="options.owner && !row.registered" class="stack box merge">
            <button v-if="!merging" type="button" class="quiet" data-merge @click="merging = true">合并到注册用户</button>
            <template v-else>
              <p>这位客户已经注册时，选择对应的用户。跟进记录和商机都会移过去，合并后不能分开。</p>
              <form class="line" @submit.prevent="findAccount"><input v-model="search" name="merge-search" maxlength="80" aria-label="用户名称或账号" placeholder="用户名称或账号"><button class="quiet" :disabled="busy">查找</button></form>
              <p v-if="found && !found.length" class="muted">没有找到这个用户。</p>
              <ul v-if="found"><li v-for="item in found" :key="item.id"><span>{{ item.name }}<small>{{ day(item.registeredAt) }} 注册</small></span><button type="button" class="quiet" :disabled="busy" @click="merge(item)">合并到这位用户</button></li></ul>
            </template>
          </div>
        </section>

        <section v-else>
          <p v-if="!row.usage" class="muted">这位客户还没有注册，没有使用记录。</p>
          <template v-else>
            <dl class="facts">
              <dt>云端项目</dt><dd>{{ row.usage.projects }} 个<template v-if="row.usage.projectLimit !== null">，最多 {{ row.usage.projectLimit }} 个</template></dd>
              <dt>能碳管理</dt><dd>{{ row.usage.companies }} 个项目<template v-if="row.usage.companies">，运维模式 {{ row.usage.operations }} 个，能碳模式 {{ row.usage.companies - row.usage.operations }} 个</template></dd>
              <template v-if="row.expiresAt"><dt>权益到期</dt><dd>{{ minute(row.expiresAt) }}</dd></template>
              <dt>推荐关系</dt><dd>{{ row.usage.referredBy ? `由${row.usage.referredBy}推荐，` : '' }}推荐了 {{ row.usage.referred }} 位用户</dd>
            </dl>
            <table v-if="row.orders.length"><thead><tr><th>时间</th><th>订单</th><th class="number">金额</th><th>状态</th></tr></thead>
              <tbody><tr v-for="order in row.orders" :key="order.id"><td>{{ minute(order.paidAt ?? order.createdAt) }}</td><td>{{ orderTitles[order.kind] }}</td><td class="number">{{ fen(order.amountFen) }}</td><td>{{ order.gift ? '平台赠送' : orderStates[order.state] }}</td></tr></tbody></table>
            <p v-else class="muted">还没有订单。</p>
          </template>
        </section>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
.drawer { width: min(46rem, 100%); max-width: none; height: 100dvh; max-height: none; margin: 0 0 0 auto; padding: 0; color: var(--yhc-text); background: var(--yhc-surface); border: 0; box-shadow: -12px 0 32px rgb(11 31 49 / 18%); }
.drawer::backdrop { background: rgb(11 31 49 / 35%); }
.sheet { min-height: 100%; padding: 1.25rem 1.5rem 2rem; }
header { display: flex; gap: 1rem; align-items: start; justify-content: space-between; }
h2 { margin: 0; overflow-wrap: anywhere; }
header + .notice { margin: 1rem 0 0; }
header p { margin: .25rem 0 0; color: var(--yhc-text-muted); }
.headline { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .75rem; margin: 1.25rem 0 1rem; }
.headline div { padding: .75rem .9rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.headline dd { margin: .3rem 0 0; font-weight: 700; overflow-wrap: anywhere; }
dt { color: var(--yhc-text-muted); }
.facts { display: grid; grid-template-columns: 5rem minmax(0, 1fr); gap: .5rem 1rem; margin: 0 0 1.25rem; }
.facts dd { margin: 0; }
.line { display: flex; flex-wrap: wrap; gap: .6rem 1.25rem; align-items: center; margin: 0 0 1rem; }
.line label { white-space: nowrap; display: flex; gap: .5rem; align-items: center; }
.waiting { display: flex; gap: 1rem; align-items: center; justify-content: space-between; }
ul { margin: 0; padding: 0; list-style: none; }
.stack { display: grid; gap: .9rem; min-width: 0; margin: 0; padding: 0; border: 0; }
.box { margin-bottom: 1.25rem; padding: 1rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-card); }
.box > * { margin: 0; }
.merge { margin-top: 1.5rem; }
.merge > button { justify-self: start; }
.merge li { display: flex; align-items: center; justify-content: space-between; padding: .5rem 0; border-top: 1px solid var(--yhc-line); }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .9rem; }
.tags { display: flex; flex-wrap: wrap; gap: .5rem 1.25rem; }
table { margin-top: 1rem; }
.notes { display: grid; gap: .9rem; margin: 0; padding: 0; list-style: none; }
.notes li { padding: .1rem 0 .1rem .9rem; border-left: 3px solid var(--yhc-blue-action); }
.notes li.system { border-color: var(--yhc-line); }
.notes li.system p { color: var(--yhc-text-muted); }
.notes p { margin: .2rem 0 0; white-space: pre-line; overflow-wrap: anywhere; }
.merge small { display: block; }
.number { text-align: right; white-space: nowrap; }
@media (max-width: 40rem) { .headline { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pair { grid-template-columns: 1fr; } }
</style>
