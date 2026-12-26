<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { beijing, userMessages, type Channel, type OfferedTemplate, type Topic, type TopicSettings, type UserMessages, type UserRecord } from '../api/messages';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts } from '../lib/pageParts';
import { knowledgeAdmin, type EditableArticle } from '../api/platformKnowledge';

const emit = defineEmits<{ guard: [value: boolean] }>();
const texts: Readonly<Record<Topic, string>> = {
  account: '充值到账、源力点到账、套餐开通', project: '云端临时项目快到期', article: '新文章和平台通知', alarm: '能碳监测里的告警',
};
const channelTitles: Readonly<Record<Channel, string>> = { mini: '小程序', service: '公众号' };
const sources: readonly { value: string; title: string }[] = [
  { value: 'title', title: '消息标题' }, { value: 'detail', title: '消息内容' }, { value: 'time', title: '时间' },
  { value: 'amount', title: '金额' }, { value: 'topic', title: '消息类型' }, { value: 'text:', title: '固定文字' },
];
const reasons: Readonly<Record<string, string>> = {
  TOPIC_OFF: '这类消息已停用', USER_OFF: '用户选择不接收', NO_TEMPLATE: '还没有选择微信模板', NO_CONSENT: '用户没有允许这次通知', TOO_OLD: '超过一天没有发出',
};
function outcome(row: UserRecord): string {
  const way = row.channel ? channelTitles[row.channel] : '';
  if (row.state === 'SENT') return `已发到${way}`;
  if (row.state === 'INBOX') return `只在小程序消息里显示：${reasons[row.reason ?? ''] ?? '没有发出'}`;
  if (row.state === 'UNKNOWN') return `${way}没有回应，不再重发`;
  return row.state === 'FAILED' ? `${way}没有发出` : '等待发送';
}

const view = shallowRef<UserMessages | null>(null), older = shallowRef<readonly UserRecord[]>([]), ended = ref(false);
const busy = ref(false), error = ref(''), message = ref(''), daysBefore = ref(3);
const picking = ref<{ topic: TopicSettings; channel: Channel; templateId: string; fields: { key: string; label: string; source: string; text: string }[] } | null>(null);
const offered = shallowRef<readonly OfferedTemplate[]>([]);
const writing = ref<{ key: string; title: string; detail: string; articleId: string } | null>(null), confirming = ref(false);
const articles = shallowRef<readonly EditableArticle[]>([]);
const records = computed(() => [...view.value?.records ?? [], ...older.value]);
const people = (topic: Topic, way: Channel | 'off') => view.value?.channels[topic]?.[way] ?? 0;
watch([picking, writing], () => emit('guard', !!picking.value || !!writing.value), { flush: 'sync' });

const { part, parts, openPart } = usePageParts(() => [
  { key: 'topics', title: '消息类型和模板', icon: 'settings', text: '四类消息是否发送，用哪个微信模板', ...(view.value ? { state: `${view.value.topics.filter(row => row.enabled).length} 类使用中` } : {}) },
  { key: 'send', title: '发送文章或通知', icon: 'notice', text: '把知识库文章或一条通知发给全部用户', ...(view.value ? { state: `可接收的用户 ${view.value.users} 人` } : {}) },
  { key: 'records', title: '发送记录', icon: 'table', text: '每条消息发给了谁，有没有发到微信' },
]);

function show(value: UserMessages) { view.value = value; older.value = []; ended.value = value.records.length < 50; daysBefore.value = value.daysBefore; }
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; }
}
const toggle = (row: TopicSettings) => run(async () => { show(await userMessages.saveTopic(row.topic, { enabled: !row.enabled })); });
const saveDays = (row: TopicSettings) => run(async () => {
  show(await userMessages.saveTopic('project', { enabled: row.enabled, daysBefore: daysBefore.value })); message.value = '已保存。';
});
const pick = (topic: TopicSettings, channel: Channel) => run(async () => {
  offered.value = await userMessages.templates(channel);
  const now = topic.templates[channel];
  picking.value = { topic, channel, templateId: '', fields: [] };
  if (now && offered.value.some(row => row.templateId === now.templateId)) choose(now.templateId, now.fields);
});
function choose(templateId: string, fields?: Readonly<Record<string, string>>) {
  const row = offered.value.find(item => item.templateId === templateId);
  picking.value = { ...picking.value!, templateId, fields: row?.fields.map(field => {
    const source = fields?.[field.key] ?? row.proposal[field.key] ?? 'title';
    return source.startsWith('text:') ? { ...field, source: 'text:', text: source.slice(5) } : { ...field, source, text: '' };
  }) ?? [] };
}
const complete = computed(() => !!picking.value?.fields.length && picking.value.fields.every(field => field.source !== 'text:' || field.text.trim()));
const saveTemplate = () => run(async () => {
  const { topic, channel, templateId, fields } = picking.value!;
  show(await userMessages.saveTemplate(channel, topic.topic, { templateId, fields: Object.fromEntries(fields.map(field =>
    [field.key, field.source === 'text:' ? `text:${field.text.trim()}` : field.source])) }));
  picking.value = null; message.value = '已保存。';
});
const removeTemplate = () => run(async () => {
  show(await userMessages.removeTemplate(picking.value!.channel, picking.value!.topic.topic));
  picking.value = null; message.value = '已停用这个模板。';
});
const write = () => run(async () => {
  articles.value = (await knowledgeAdmin.load().catch(() => ({ articles: [] }))).articles.filter(row => row.publishedVersion && row.desktop);
  confirming.value = false;
  writing.value = { key: crypto.randomUUID(), title: '', detail: '', articleId: '' };
});
function useArticle() {
  const article = articles.value.find(row => row.id === writing.value!.articleId);
  if (article) Object.assign(writing.value!, { title: article.draft.title.slice(0, 20), detail: article.draft.summary.slice(0, 300) });
}
const send = () => run(async () => {
  const { key, title, detail, articleId } = writing.value!;
  const value = await userMessages.broadcast({ key, title: title.trim(), detail: detail.trim(), ...(articleId ? { articleId } : {}) });
  show(value); writing.value = null; message.value = `已交给系统发送，共 ${value.queued} 位用户。`;
});
const more = () => run(async () => {
  const rows = (await userMessages.load(records.value.at(-1)!.id)).records;
  older.value = [...older.value, ...rows]; ended.value = rows.length < 50;
});
onMounted(() => run(async () => show(await userMessages.load())));
</script>

<template>
  <div class="rule-panel" data-user-messages>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <PagePart v-if="view" :active="part === 'topics'"><section class="card">
      <p class="muted">可接收消息的用户 {{ view.users }} 人</p>
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th>类型</th><th>用户的选择</th><th>小程序模板</th><th>公众号模板</th><th>状态</th><th /></tr></thead>
        <tbody><tr v-for="row in view.topics" :key="row.topic" :data-topic="row.topic">
          <td><b>{{ row.title }}</b><small>{{ texts[row.topic] }}</small>
            <span v-if="row.topic === 'project'" class="days">提前 <input v-model.number="daysBefore" type="number" name="days-before" min="1" max="7" aria-label="提前几天提醒"> 天
              <button v-if="daysBefore !== view.daysBefore" type="button" :disabled="busy || !(daysBefore >= 1 && daysBefore <= 7)" @click="saveDays(row)">保存</button></span></td>
          <td>小程序 {{ people(row.topic, 'mini') }} 人<template v-if="row.topic !== 'article'">，公众号 {{ people(row.topic, 'service') }} 人</template>，不接收 {{ people(row.topic, 'off') }} 人<small>现在允许小程序通知的 {{ view.allowed[row.topic] ?? 0 }} 人</small></td>
          <td v-for="channel in (['mini', 'service'] as const)" :key="channel">
            <span v-if="channel === 'service' && row.topic === 'article'" class="muted">微信不允许</span>
            <template v-else>{{ row.templates[channel]?.title ?? '未选择' }} <button type="button" :data-pick="channel" :disabled="busy || !!picking || !!writing" @click="pick(row, channel)">{{ row.templates[channel] ? '更换' : '选择' }}</button></template>
          </td>
          <td>{{ row.enabled ? '使用中' : '已停用' }}</td>
          <td><button type="button" :class="{ danger: row.enabled }" data-toggle :disabled="busy" @click="toggle(row)">{{ row.enabled ? '停用' : '启用' }}</button></td>
        </tr></tbody>
      </table></div>
      <form v-if="picking" class="picker" data-template @submit.prevent="saveTemplate">
        <h3>{{ picking.topic.title }}的{{ channelTitles[picking.channel] }}模板</h3>
        <p v-if="!offered.length" class="muted">微信后台里还没有可用的模板，请先在微信公众平台添加。</p>
        <div class="fields">
          <label v-if="offered.length">微信模板<select :value="picking.templateId" name="template" @change="choose(($event.target as HTMLSelectElement).value)">
            <option value="" disabled>请选择</option><option v-for="row in offered" :key="row.templateId" :value="row.templateId">{{ row.title }}</option></select></label>
          <label v-for="field in picking.fields" :key="field.key">{{ field.label }}<select v-model="field.source" :name="field.key">
            <option v-for="row in sources" :key="row.value" :value="row.value">{{ row.title }}</option></select>
            <input v-if="field.source === 'text:'" v-model="field.text" maxlength="20" :aria-label="`${field.label}的固定文字`"></label>
        </div>
        <div class="actions"><button :disabled="busy || !complete">保存</button><button type="button" class="quiet" :disabled="busy" @click="picking = null">取消</button>
          <button v-if="picking.topic.templates[picking.channel]" type="button" class="quiet" :disabled="busy" @click="removeTemplate">不再使用模板</button></div>
      </form>
    </section></PagePart>
    <PagePart v-if="view" :active="part === 'send'"><section class="card">
      <div class="toolbar-line"><p class="muted">发给全部 {{ view.users }} 位用户，发送后不能撤回。</p><button v-if="!writing" type="button" data-write :disabled="busy || !!picking" @click="write">新建</button></div>
      <form v-if="writing" data-broadcast @submit.prevent="confirming ? send() : confirming = true">
        <div class="fields">
          <label class="wide">知识库文章<select v-model="writing.articleId" name="article" :disabled="confirming" @change="useArticle"><option value="">不附文章，只发通知</option>
            <option v-for="row in articles" :key="row.id" :value="row.id">{{ row.draft.title }}</option></select></label>
          <label class="wide">标题（最多 20 个字）<input v-model="writing.title" name="title" maxlength="20" required :disabled="confirming"></label>
          <label class="wide">内容<textarea v-model="writing.detail" name="detail" rows="3" maxlength="300" :disabled="confirming" /></label>
        </div>
        <p v-if="confirming" class="confirm-text">将发给全部 {{ view.users }} 位用户，发送后不能撤回。</p>
        <div class="actions"><button :disabled="busy || !writing.title.trim()">{{ confirming ? '确认发送' : '发送' }}</button>
          <button type="button" class="quiet" :disabled="busy" @click="confirming ? confirming = false : writing = null">{{ confirming ? '返回修改' : '取消' }}</button></div>
      </form>
    </section></PagePart>
    <PagePart v-if="view" :active="part === 'records'"><section class="card">
      <div v-if="records.length" class="table-scroll" tabindex="0"><table>
        <thead><tr><th>时间</th><th>用户</th><th>消息</th><th>结果</th></tr></thead>
        <tbody><tr v-for="row in records" :key="row.id"><td class="when">{{ beijing(row.at) }}</td><td>{{ row.user }}</td>
          <td>{{ row.title }}<small>{{ row.detail }}</small></td><td>{{ outcome(row) }}</td></tr></tbody>
      </table></div>
      <p v-else class="muted">还没有消息。</p>
      <div v-if="records.length && !ended" class="actions"><button type="button" class="quiet" :disabled="busy" @click="more">查看更早的</button></div>
    </section></PagePart>
  </div>
</template>

<style scoped>
td small { display: block; color: var(--yhc-text-muted); }
.toolbar-line p { flex: 1; margin: 0; }
.toolbar-line:last-child { margin: 0; }
.days { display: flex; gap: .4rem; align-items: center; margin-top: .4rem; }
.rule-panel .card .days input { width: 4rem; padding: .25rem .4rem; }
.picker { margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--yhc-line); }
form .actions { margin-top: 1rem; }
.when { white-space: nowrap; }
.confirm-text { margin: 1rem 0 0; color: var(--yhc-warning); }
</style>
