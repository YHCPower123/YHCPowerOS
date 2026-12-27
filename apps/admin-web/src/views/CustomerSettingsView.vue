<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { customerApi, type CustomerOptions, type CustomerSettings } from '../api/customers';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { useCustomerPage } from '../lib/customerPage';
import { usePageParts } from '../lib/pageParts';

const emit = defineEmits<{ guard: [value: boolean] }>();
type Form = { assignTo: string; steps: { key: string; title: string }[]; tags: string; lostReasons: string;
  unpaid: boolean; expiring: boolean; expiringDays: number; projectsFull: boolean; inactive: boolean; inactiveDays: number };
const form = ref<Form | null>(null), message = ref(''), saving = ref(false);
let shown = '';
const saved = ref('');
function show(value: CustomerOptions) {
  const { assignTo, steps, tags, lostReasons, reminders } = value.content;
  form.value = { assignTo: assignTo ?? '', steps: steps.map(step => ({ ...step })), tags: tags.join('\n'), lostReasons: lostReasons.join('\n'),
    unpaid: reminders.unpaid, expiring: reminders.expiringDays !== null, expiringDays: reminders.expiringDays ?? 7,
    projectsFull: reminders.projectsFull, inactive: reminders.inactiveDays !== null, inactiveDays: reminders.inactiveDays ?? 30 };
  saved.value = shown = JSON.stringify(form.value);
}
const { options, busy, error, load } = useCustomerPage(async () => { if (!shown) show(options.value!); });
const changed = computed(() => !!form.value && JSON.stringify(form.value) !== saved.value);
watch(changed, value => emit('guard', value), { flush: 'sync' });
const colleagues = computed(() => options.value?.staff.filter(person => person.id !== options.value!.me) ?? []);
const words = (text: string) => [...new Set(text.split(/[\n，,、]/).map(word => word.trim()).filter(Boolean))];

const { part, parts, openPart } = usePageParts(() => [
  { key: 'assign', title: '新咨询分给谁', icon: 'account', text: '自动分给一位同事，或者由同事自己领取',
    ...(options.value ? { state: colleagues.value.find(person => person.id === options.value!.content.assignTo)?.name ?? '由同事领取' } : {}) },
  { key: 'steps', title: '商机步骤', icon: 'finance', text: '从新咨询到成交中间有哪几步，没有成交的原因' },
  { key: 'tags', title: '客户标签', icon: 'table', text: '给客户分类用的标签' },
  { key: 'reminders', title: '自动提醒', icon: 'notice', text: '哪些情况提醒同事联系客户' },
]);

function addStep() { form.value!.steps.push({ key: `STEP_${crypto.randomUUID().slice(0, 8).toUpperCase()}`, title: '' }); }
function move(index: number, by: number) { const { steps } = form.value!; steps.splice(index + by, 0, ...steps.splice(index, 1)); }
async function save() {
  if (saving.value || !form.value) return;
  saving.value = true; error.value = ''; message.value = '';
  const value = form.value;
  const content: CustomerSettings = { assignTo: value.assignTo || null, steps: value.steps.map(step => ({ key: step.key, title: step.title.trim() })), tags: words(value.tags), lostReasons: words(value.lostReasons),
    reminders: { unpaid: value.unpaid, expiringDays: value.expiring ? value.expiringDays : null, projectsFull: value.projectsFull, inactiveDays: value.inactive ? value.inactiveDays : null } };
  try { options.value = await customerApi.saveSettings(options.value!.revision, content); show(options.value); message.value = '已保存，马上生效。'; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有保存，请重试。'; }
  finally { saving.value = false; }
}
function undo() { if (options.value) show(options.value); }
</script>

<template>
  <div class="rule-panel" data-customer-settings>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button v-if="!form" type="button" class="quiet" :disabled="busy" @click="load">重试</button></p>
    <p v-if="message && !changed" class="notice" role="status">{{ message }}</p>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <form v-if="form" v-show="part" class="card" @submit.prevent="save">
      <PagePart :active="part === 'assign'">
        <div class="fields"><label>新咨询的负责人<select v-model="form.assignTo" name="assign-to"><option value="">由同事领取</option><option v-for="person in colleagues" :key="person.id" :value="person.id">{{ person.name }}</option></select></label></div>
        <p v-if="!colleagues.length" class="muted">还没有同事有“客户跟进”权限。在“系统管理”的“后台人员”里添加后，可以在这里选。</p>
      </PagePart>
      <PagePart :active="part === 'steps'">
        <ol class="steps"><li v-for="(step, index) in form.steps" :key="step.key"><input v-model="step.title" :aria-label="`第 ${index + 1} 步`" maxlength="10" required>
          <template v-if="index"><button type="button" class="quiet" :disabled="index === 1" @click="move(index, -1)">上移</button><button type="button" class="danger" @click="form.steps.splice(index, 1)">删除</button></template>
          <span v-else class="muted">用户提交咨询后从这一步开始</span></li>
          <li class="muted">最后固定是：已成交、未成交</li></ol>
        <button type="button" class="quiet add" data-add-step :disabled="form.steps.length >= 8" @click="addStep">增加一步</button>
        <div class="fields"><label class="wide">没有成交的原因，每行一个<textarea v-model="form.lostReasons" name="lost-reasons" rows="6" required /></label></div>
      </PagePart>
      <PagePart :active="part === 'tags'">
        <div class="fields"><label class="wide">标签，每行一个<textarea v-model="form.tags" name="tags" rows="8" /></label></div>
        <p class="muted">删除标签不影响已经用了它的客户。</p>
      </PagePart>
      <PagePart :active="part === 'reminders'">
        <div class="switches">
          <label class="check"><input v-model="form.unpaid" type="checkbox" name="unpaid">下单后没有付款</label>
          <div><label class="check"><input v-model="form.expiring" type="checkbox" name="expiring">按月的 OEM 快到期</label><label v-if="form.expiring" class="days">提前 <input v-model.number="form.expiringDays" name="expiring-days" type="number" min="1" max="60" required> 天</label></div>
          <label class="check"><input v-model="form.projectsFull" type="checkbox" name="projects-full">云端项目快满了（用到八成）</label>
          <div><label class="check"><input v-model="form.inactive" type="checkbox" name="inactive">OEM 用户很久没有使用</label><label v-if="form.inactive" class="days">超过 <input v-model.number="form.inactiveDays" name="inactive-days" type="number" min="7" max="365" required> 天</label></div>
        </div>
        <p class="muted">用户提交咨询时总会提醒。标记了“不再联系”的客户不提醒。</p>
      </PagePart>
      <div class="actions"><button :disabled="saving || !changed">保存</button><button type="button" class="quiet" :disabled="saving || !changed" @click="undo">撤回修改</button></div>
    </form>
  </div>
</template>

<style scoped>
.steps { display: grid; gap: .6rem; margin: 0; padding: 0; list-style: none; }
.steps li { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; }
.rule-panel .card .steps input { width: 14rem; }
.add { justify-self: start; }
.switches { display: grid; gap: .9rem; }
.switches div { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; align-items: center; }
.days { display: flex; gap: .4rem; align-items: center; }
.rule-panel .card .days input { width: 5rem; }
</style>
