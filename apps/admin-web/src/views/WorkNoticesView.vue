<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { usePageParts } from '../lib/pageParts';
import { beijing, workNotices, type NoticeKind, type WorkNotices, type WorkRecord } from '../api/messages';

const emit = defineEmits<{ guard: [value: boolean] }>();
const kinds: readonly { kind: NoticeKind; title: string; text: string }[] = [
  { kind: 'DAILY', title: '每日运营情况', text: '昨天和本月的新增用户、收款，待处理的提现和草稿，系统运行情况' },
  { kind: 'PAYMENT', title: '收款到账', text: '微信、支付宝每次到账的金额' },
  { kind: 'WITHDRAWAL', title: '提现申请', text: '用户提交推广提现时' },
  { kind: 'REGISTRATION', title: '新用户注册', text: '有新用户注册时' },
  { kind: 'SYSTEM', title: '系统提醒', text: '磁盘快满、每日备份没有完成，以及恢复正常时' },
];
const kindTitle = (kind: WorkRecord['kind']) => kinds.find(row => row.kind === kind)?.title ?? '试发';
const states: Readonly<Record<string, string>> = { WAITING: '等待发送', SENDING: '发送中', SENT: '已发送', FAILED: '没有发出' };

const saved = shallowRef<WorkNotices | null>(null), busy = ref(false), error = ref(''), message = ref(''), preview = ref('');
const form = ref({ enabled: false, kinds: [] as NoticeKind[], dailyTime: '09:00', webhook: '' });
const changed = computed(() => !!saved.value && (form.value.enabled !== saved.value.enabled || form.value.dailyTime !== saved.value.dailyTime
  || !!form.value.webhook.trim() || [...form.value.kinds].sort().join() !== [...saved.value.kinds].sort().join()));
watch(changed, value => emit('guard', value), { flush: 'sync' });

const { part, parts, openPart } = usePageParts(() => [
  { key: 'settings', title: '发送设置', icon: 'settings', text: '企业微信机器人、发送时间和发送哪些内容',
    ...(saved.value ? saved.value.enabled ? { state: '已开启' } : { state: '没有开启', todo: true } : {}) },
  { key: 'records', title: '发送记录', icon: 'table', text: '每次发送的时间、内容和结果' },
]);

function show(value: WorkNotices) {
  saved.value = value;
  form.value = { enabled: value.enabled, kinds: [...value.kinds], dailyTime: value.dailyTime, webhook: '' };
}
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ''; message.value = '';
  try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
  finally { busy.value = false; }
}
const save = () => run(async () => {
  const { webhook, ...rest } = form.value;
  show(await workNotices.save({ expectedRevision: saved.value!.revision, ...rest, ...(webhook.trim() ? { webhook: webhook.trim() } : {}) }));
  message.value = '已保存。';
});
const test = () => run(async () => {
  show(await workNotices.test());
  if (saved.value!.records[0]?.state === 'SENT') message.value = '已发送，请到企业微信群里查看。';
  else error.value = '企业微信没有收下这条消息，请核对机器人地址，或确认机器人还在群里。';
});
const look = () => run(async () => { preview.value = await workNotices.preview(); });
onMounted(() => run(async () => show(await workNotices.load())));
</script>

<template>
  <div class="rule-panel" data-work-notices>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="message" class="notice" role="status">{{ message }}</p>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <PagePart v-if="saved" :active="part === 'settings'"><form class="card" @submit.prevent="save">
      <div class="fields">
        <label class="wide">企业微信机器人地址<input v-model="form.webhook" type="password" name="wecom-address" autocomplete="off" maxlength="200"
          :placeholder="saved.robotConfigured ? '已保存，更换时再填写' : '从企业微信群里复制机器人地址'"></label>
        <label>每日运营情况的发送时间<input v-model="form.dailyTime" type="time" name="daily-time" required></label>
      </div>
      <fieldset><legend>发送哪些内容</legend>
        <label v-for="row in kinds" :key="row.kind" class="check"><input v-model="form.kinds" type="checkbox" :value="row.kind"><span><b>{{ row.title }}</b><small>{{ row.text }}</small></span></label>
      </fieldset>
      <label class="check"><input v-model="form.enabled" type="checkbox" name="enabled">开启企业微信通知</label>
      <div class="actions"><button :disabled="busy || !changed">保存</button>
        <button type="button" class="quiet" :disabled="busy" data-preview @click="look">查看今天的内容</button>
        <button type="button" class="quiet" :disabled="busy || changed || !saved.robotConfigured" data-test @click="test">发一条试试</button></div>
      <pre v-if="preview" data-preview-text>{{ preview }}</pre>
    </form></PagePart>
    <PagePart v-if="saved" :active="part === 'records'"><section class="card">
      <div v-if="saved.records.length" class="table-scroll" tabindex="0"><table>
        <thead><tr><th>时间</th><th>类型</th><th>内容</th><th>结果</th></tr></thead>
        <tbody><tr v-for="row in saved.records" :key="row.id"><td class="when">{{ beijing(row.at) }}</td><td>{{ kindTitle(row.kind) }}</td>
          <td class="content">{{ row.content }}</td><td>{{ states[row.state] ?? row.state }}</td></tr></tbody>
      </table></div>
      <p v-else class="muted">还没有发送过。</p>
    </section></PagePart>
  </div>
</template>

<style scoped>
fieldset { display: grid; gap: .8rem; margin: 1rem 0; padding: 1rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); }
.check small { display: block; color: var(--yhc-text-muted); }
.actions { margin-top: 1rem; }
pre { margin: 1rem 0 0; padding: 1rem; font: inherit; line-height: 1.8; white-space: pre-wrap; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.when { white-space: nowrap; }
.content { white-space: pre-line; }
</style>
