<script setup lang="ts">
import { computed, inject, onMounted, ref, shallowRef, type Ref } from 'vue';
import type { AdminProfile } from '../../api/adminStaff';
import { assistantFlowApi, standardFlows, type Flow, type FlowStep, type FlowState } from '../../api/assistantFlows';

const emit = defineEmits<{ guard: [dirty: boolean] }>();
const profile = inject<Ref<AdminProfile | null> | null>('adminProfile', null);
const owner = computed(() => profile?.value?.owner ?? true);
// The flow comes to no result without these.
const needed = new Set(['calculation_fill', 'calculation_start', 'calculation_run']);
// These stop and wait for the user's own click.
const clicked = new Set(['calculation_start', 'calculation_run', 'proposal_make']);

interface Row extends FlowStep { used: boolean }
interface Form extends Omit<Flow, 'begins' | 'steps'> { begins: string; steps: Row[] }

const api = assistantFlowApi('CN');
const state = shallowRef<FlowState>(), form = ref<Form[]>([]), saved = ref('');
const busy = ref(false), failed = ref(false), message = ref(''), asking = ref<'publish' | 'stop' | ''>('');
const dirty = computed(() => JSON.stringify(form.value) !== saved.value);
const status = computed(() => ({ MISSING: '还没有发布，现在使用软件自带的流程', DRAFT: '有草稿，还没有发布，现在使用软件自带的流程',
  PUBLISHED: '已发布', STOPPED: '已停用', REMOVED: '已停用' }[state.value?.status ?? 'MISSING']));
const configuration = (value: FlowState) => value.draft?.configuration ?? value.current?.configuration ?? value.template;

function open(flows: readonly Flow[]): Form[] {
  return standardFlows.map(known => {
    const flow = flows.find(item => item.key === known.key);
    return { key: known.key, name: flow?.name ?? known.name, enabled: flow?.enabled ?? false, begins: (flow ?? known).begins.join('\n'),
      steps: known.steps.map(step => {
        const own = flow?.steps.find(item => item.action === step.action);
        return { ...step, ...own, used: !flow || Boolean(own) };
      }) };
  });
}
const words = (text: string) => [...new Set(text.split(/[\n,，、;；]/).map(word => word.trim()).filter(Boolean))];
function close(): Flow[] {
  return form.value.map(flow => ({ key: flow.key, name: flow.name.trim(), enabled: flow.enabled, begins: words(flow.begins),
    steps: flow.steps.filter(step => step.used).map(({ action, title, ask }) => ({ action, title: title.trim(), ask: ask.trim() })) }));
}
function problem(flows: Flow[]) {
  for (const flow of flows) {
    if (!flow.name) return '请填写流程名称。';
    if (flow.enabled && !flow.begins.length) return `“${flow.name}”已启用，请至少填写一种开始的说法。`;
    const wrong = flow.begins.find(word => word.length < 2 || word.length > 20);
    if (wrong) return `开始的说法“${wrong}”要有 2 到 20 个字。`;
    if (flow.begins.length > 40) return '开始的说法最多 40 种。';
    if (flow.steps.some(step => !step.title)) return '请填写每一步的名称。';
  }
  return '';
}
function accept(value: FlowState) {
  state.value = value;
  form.value = open(configuration(value)?.parameters.flows ?? standardFlows);
  saved.value = JSON.stringify(form.value);
  asking.value = '';
  emit('guard', false);
}
async function act(work: () => Promise<FlowState>, done = '') {
  if (busy.value) return;
  busy.value = true; failed.value = false; message.value = '';
  try { accept(await work()); message.value = done; }
  catch (reason) { failed.value = true; message.value = reason instanceof Error ? reason.message : '操作没有完成，请重试。'; }
  finally { busy.value = false; }
}
const load = () => act(() => api.read());
function save() {
  const value = state.value!, base = configuration(value), flows = close(), wrong = problem(flows);
  if (wrong || !base) { failed.value = true; message.value = wrong || '流程内容不能读取，请重新读取。'; return; }
  void act(() => api.save(value.revision, { ...base, parameters: { flows } }), '草稿已保存，发布后用户才会用到。');
}
const publish = () => act(() => api.publish(state.value!.revision), '已发布。');
const stop = () => act(() => api.stop(state.value!.revision, state.value!.current?.releaseId ?? null), '已停用。');
onMounted(load);
</script>

<template>
  <section class="rule-panel" @input="emit('guard', dirty)" @change="emit('guard', dirty)">
    <p v-if="message" class="notice" :class="{ error: failed }" :role="failed ? 'alert' : 'status'">{{ message }}
      <button v-if="failed && !busy" type="button" class="quiet" data-reload @click="load">重新读取</button></p>
    <p v-if="!state && busy" role="status">正在读取流程…</p>
    <template v-if="state">
      <div class="status-line"><span data-status>{{ status }}</span>
        <strong v-if="dirty" class="tag">有未保存的修改</strong>
        <strong v-else-if="state.draft && state.status === 'PUBLISHED'" class="tag">有草稿，待发布</strong></div>
      <section v-for="flow in form" :key="flow.key" class="card" :data-flow="flow.key">
        <div class="fields">
          <label>流程名称<input v-model="flow.name" maxlength="30" :disabled="busy"></label>
          <label class="check"><input v-model="flow.enabled" type="checkbox" :disabled="busy" data-enabled>启用这个流程</label>
          <label class="wide">用户怎么说就开始（一行一种说法）
            <textarea v-model="flow.begins" rows="6" :disabled="busy" data-begins />
            <small>用户的话里有其中一种说法，就按下面的步骤办。</small></label>
        </div>
        <ol class="flow-steps">
          <li v-for="(step, index) in flow.steps" :key="step.action" :data-step="step.action" :class="{ off: !step.used }">
            <b>{{ index + 1 }}</b>
            <div>
              <label>这一步的名称<input v-model="step.title" maxlength="30" :disabled="busy || !step.used"></label>
              <label v-if="standardFlows.find(known => known.key === flow.key)?.steps[index]?.ask">{{ step.action === 'calculation_read' ? '要求 AI 怎么解释' : '资料不够时怎么问' }}
                <textarea v-model="step.ask" rows="2" maxlength="200" :disabled="busy || !step.used" /></label>
              <small v-if="clicked.has(step.action)">要用户自己点确认，AI 不能代替。</small>
              <small v-if="step.action === 'proposal_words'">每次多用一次 AI 回答，生成方案之前会告诉用户。不需要就取消。</small>
            </div>
            <small v-if="needed.has(step.action)">必须有</small>
            <label v-else class="check"><input v-model="step.used" type="checkbox" :disabled="busy" data-used>使用这一步</label>
          </li>
        </ol>
        <p class="hint">步骤的先后由软件固定，因为后一步要用前一步的结果。停用流程后，用户仍然可以一项一项让 AI 做。</p>
      </section>
      <footer class="actions">
        <button type="button" data-save :disabled="busy || (!dirty && Boolean(state.draft || state.current))" @click="save">保存草稿</button>
        <button type="button" class="quiet" :disabled="busy || !dirty" @click="accept(state)">撤回未保存的修改</button>
        <button v-if="state.draft && owner" type="button" data-publish :disabled="busy || dirty" @click="asking = 'publish'">发布…</button>
        <span v-else-if="state.draft" class="muted">草稿等负责人发布</span>
        <button v-if="state.status === 'PUBLISHED' && owner" type="button" class="danger quiet" data-stop :disabled="busy || dirty" @click="asking = 'stop'">停用…</button>
      </footer>
      <section v-if="asking" class="card confirm" role="alertdialog" :aria-label="asking === 'publish' ? '确认发布' : '确认停用'">
        <p v-if="asking === 'publish'"><strong>确认发布？</strong>用户下次打开新版 AI 对话时，按新的流程办事。</p>
        <p v-else><strong>确认停用？</strong>AI 不再自动按步骤办事，用户仍然可以一项一项让 AI 做。以后保存并发布就能恢复。</p>
        <div class="actions"><button type="button" data-confirm :disabled="busy" @click="asking === 'publish' ? publish() : stop()">{{ asking === 'publish' ? '确认发布' : '确认停用' }}</button>
          <button type="button" class="quiet" :disabled="busy" @click="asking = ''">取消</button></div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.flow-steps { list-style: none; margin: 1rem 0; padding: 0; }
.flow-steps li { display: grid; grid-template-columns: 1.75rem minmax(0, 1fr) 8rem; gap: .75rem; align-items: start; padding: .9rem 0; border-top: 1px solid var(--yhc-line); }
.flow-steps li > div { display: grid; gap: .6rem; }
.flow-steps li.off > :is(b, div) { opacity: .5; }
.flow-steps b { font-variant-numeric: tabular-nums; }
@media (max-width: 640px) { .flow-steps li { grid-template-columns: 1.75rem minmax(0, 1fr); } .flow-steps li > :last-child { grid-column: 2; } }
</style>
