<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue';
import {
  aiRuleAdmin, AiRuleRequestError, type AiRuleConfig, type AiRuleRelease,
  type AiRuleState, type ExpertPage, type ProjectCondition,
} from '../../api/aiRules';
import { knowledgeAdmin, type EditableArticle } from '../../api/platformKnowledge';
import PageCards from '../PageCards.vue';
import { usePageParts } from '../../lib/pageParts';

const emit = defineEmits<{ close: [] }>();

const pages: Record<ExpertPage, string> = {
  BASICS: '基础信息', ASSUMPTIONS: '模拟假设', ANALYSIS: '仿真分析',
  FINANCE: '财务分析', OPTIMIZATION: '寻优分析', PROPOSAL: '方案输出',
};
const conditions: Record<ProjectCondition, string> = {
  SAVED_RESULT: '已有保存的测算结果', PROPOSAL: '已有保存的方案', OPTIMIZATION_RESULT: '已有寻优结果',
};
const reviewedNodes = [
  { id: 'project-tariff', page: 'BASICS', label: '项目月度电价' },
  { id: 'capacity-tier', page: 'ASSUMPTIONS', label: '推荐装机档位' },
  { id: 'saved-generation', page: 'ANALYSIS', label: '已保存发电量' },
  { id: 'saved-irr', page: 'FINANCE', label: '已保存收益率' },
  { id: 'optimization-scope', page: 'OPTIMIZATION', label: '寻优范围' },
  { id: 'saved-proposals', page: 'PROPOSAL', label: '已保存方案' },
] as const;

const state = shallowRef<AiRuleState>();
const draft = ref<AiRuleConfig>();
const { part, parts, openPart } = usePageParts(() => [
  { key: 'answers', title: '回答要求', icon: 'message', text: 'AI 用什么身份、什么语气回答' },
  { key: 'knowledge', title: '知识索引', icon: 'proposal', text: '知识库文章的别名和推荐问题', ...(draft.value ? { state: `${draft.value.knowledge.length} 篇文章` } : {}) },
  { key: 'project', title: '专家索引', icon: 'finance', text: '在项目的哪些步骤里推荐问题', ...(draft.value ? { state: `${draft.value.project.length} 个步骤` } : {}) },
  { key: 'bill', title: '电费单识别要求', icon: 'recognition', text: 'AI 怎样阅读电费单的图片和 PDF' },
  { key: 'history', title: '历史发布', icon: 'release', text: '查看以前发布的内容，需要时恢复' },
]);
const articles = shallowRef<EditableArticle[]>([]);
const articleStatus = ref<'loading' | 'ready' | 'error'>('loading');
const busy = ref(false);
const conflict = ref(false);
const status = ref('');
const error = ref('');
const preview = shallowRef<'draft' | AiRuleRelease>();
const restoreVersion = ref<number>();
const confirmDiscard = ref<'reload' | 'close'>();
const newProjectNode = ref('');
const previewHeading = ref<HTMLElement>();

const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(state.value?.draft));
const distinctDraft = computed(() => JSON.stringify(state.value?.draft) !== JSON.stringify(state.value?.active.config));
const canPublish = computed(() => !busy.value && !conflict.value && !dirty.value && distinctDraft.value && preview.value === 'draft');
const previewConfig = computed(() => preview.value === 'draft' ? draft.value : preview.value?.config);
const articleOptions = computed(() => articles.value.filter(row => row.ai && row.publishedVersion !== null));
const articleChoices = computed(() => articleOptions.value.filter(row => !draft.value?.knowledge.some(rule => rule.articleId === row.id)));
const projectChoices = computed(() => reviewedNodes.filter(node => !draft.value?.project.some(rule => rule.id === node.id)));
const history = computed(() => state.value?.history.filter(release => release.version !== state.value?.active.version) ?? []);
const restoreRelease = computed(() => history.value.find(release => release.version === restoreVersion.value));

function articleName(id: string) {
  const title = articles.value.find(row => row.id === id)?.draft.title;
  return title ? `${title}（${id}）` : id;
}

function projectName(id: string) {
  const node = reviewedNodes.find(row => row.id === id);
  return node ? `${pages[node.page]} · ${node.label}` : id;
}

function aliases(event: Event) {
  return (event.target as HTMLTextAreaElement).value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function addKnowledge() {
  if (articleChoices.value.length) draft.value?.knowledge.push({ articleId: '', aliases: [], related: [] });
}

function addProjectNode() {
  const node = projectChoices.value.find(choice => choice.id === newProjectNode.value);
  if (!node) return;
  draft.value?.project.push({ ...node, aliases: [], related: [] });
  newProjectNode.value = '';
}

async function run(action: () => Promise<AiRuleState>, success = '') {
  if (busy.value) return;
  busy.value = true;
  status.value = '';
  error.value = '';
  try {
    const next = await action();
    state.value = next;
    draft.value = structuredClone(next.draft);
    conflict.value = false;
    status.value = success;
  } catch (cause) {
    conflict.value ||= cause instanceof AiRuleRequestError && cause.status === 409;
    error.value = cause instanceof AiRuleRequestError ? cause.message : 'AI 问答规则暂时无法读取，请稍后重试。';
  } finally {
    busy.value = false;
  }
}

async function loadArticles() {
  articleStatus.value = 'loading';
  try {
    articles.value = (await knowledgeAdmin.load()).articles;
    articleStatus.value = 'ready';
  } catch {
    articles.value = [];
    articleStatus.value = 'error';
  }
}

function refresh() {
  confirmDiscard.value = undefined;
  preview.value = undefined;
  restoreVersion.value = undefined;
  void loadArticles();
  void run(aiRuleAdmin.read);
}

function leave(action: 'reload' | 'close') {
  if (dirty.value) confirmDiscard.value = action;
  else if (action === 'reload') refresh();
  else emit('close');
}

function discard() {
  if (confirmDiscard.value === 'reload') refresh();
  else emit('close');
}

function save() {
  if (!state.value || !draft.value || conflict.value || !dirty.value) return;
  const { revision } = state.value;
  const config = draft.value;
  void run(() => aiRuleAdmin.save(revision, config), '草稿已保存。');
}

async function showPreview(value: 'draft' | AiRuleRelease) {
  preview.value = value;
  await nextTick();
  previewHeading.value?.focus();
}

function publish() {
  if (!state.value || !canPublish.value) return;
  const { revision } = state.value;
  void run(() => aiRuleAdmin.publish(revision), '已发布。');
}

async function restore() {
  if (!state.value || !restoreRelease.value || conflict.value || dirty.value) return;
  const { revision } = state.value;
  const { version } = restoreRelease.value;
  await run(() => aiRuleAdmin.restore(revision, version), `已恢复为第 ${version} 版的内容并发布。`);
  if (!error.value) restoreVersion.value = undefined;
}

onMounted(refresh);
</script>

<template>
  <section class="rules-panel" :aria-busy="busy">
    <header class="row heading">
      <div>
        <p>AI 问答和电费单识别都使用这里已发布的规则。</p>
      </div>
      <button type="button" :disabled="busy" @click="leave('reload')">重新读取</button>
    </header>

    <div v-if="confirmDiscard" class="confirmation row" role="group" aria-label="放弃未保存更改">
      <p>当前有未保存的更改。</p>
      <button type="button" @click="discard">放弃更改并{{ confirmDiscard === 'reload' ? '重新读取' : '返回' }}</button>
      <button type="button" @click="confirmDiscard = undefined">继续编辑</button>
    </div>
    <p v-if="busy" role="status">正在处理规则…</p>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="error" role="alert">{{ error }}</p>

    <template v-if="state && draft">
      <div class="version-grid">
        <section class="surface" data-ai-rule-active aria-labelledby="ai-rule-active-title">
          <h3 id="ai-rule-active-title">当前使用</h3>
          <p>{{ state.active.config.name }} · {{ state.active.config.notes || '暂无变更说明' }}</p>
          <button type="button" :disabled="busy" @click="showPreview(state.active)">查看当前规则</button>
        </section>
        <section class="surface" aria-labelledby="ai-rule-draft-title">
          <h3 id="ai-rule-draft-title">草稿</h3>
          <p>{{ dirty ? '有未保存更改' : distinctDraft ? '已保存，待发布' : '与当前使用的一致' }}</p>
          <button data-ai-rule-preview type="button" :disabled="busy" @click="showPreview('draft')">预览草稿</button>
        </section>
      </div>

      <section v-if="previewConfig" class="surface stack" data-ai-rule-preview-content aria-labelledby="ai-rule-preview-title">
        <header class="row heading">
          <h3 id="ai-rule-preview-title" ref="previewHeading" tabindex="-1">
            {{ preview === 'draft' ? '草稿预览' : '当前使用的内容' }}
          </h3>
          <button type="button" :disabled="busy" @click="preview = undefined">返回草稿编辑</button>
        </header>
        <p v-if="preview === 'draft'">这是草稿内容。保存后可以发布，可以在桌面端的工具库里试问。</p>
        <dl class="preview-fields">
          <div><dt>规则名称</dt><dd>{{ previewConfig.name }}</dd></div>
          <div><dt>变更说明</dt><dd>{{ previewConfig.notes || '暂无' }}</dd></div>
          <div><dt>问答角色</dt><dd>{{ previewConfig.chat.role }}</dd></div>
          <div><dt>回答要求</dt><dd>{{ previewConfig.chat.style }}</dd></div>
          <div><dt>电费单识别要求</dt><dd>{{ previewConfig.bill.guidance }}</dd></div>
        </dl>
        <h4>知识索引（{{ previewConfig.knowledge.length }}）</h4>
        <ul v-if="previewConfig.knowledge.length" class="preview-list">
          <li v-for="row in previewConfig.knowledge" :key="row.articleId">
            <strong>{{ articleName(row.articleId) }}</strong>
            <p v-if="row.aliases.length">别名 · {{ row.aliases.join('、') }}</p>
            <ul v-if="row.related.length">
              <li v-for="(item, index) in row.related" :key="index">
                {{ item.question }}<span v-if="item.articleId"> · {{ articleName(item.articleId) }}</span>
              </li>
            </ul>
          </li>
        </ul>
        <h4>专家索引（{{ previewConfig.project.length }}）</h4>
        <ul v-if="previewConfig.project.length" class="preview-list">
          <li v-for="row in previewConfig.project" :key="row.id">
            <strong>{{ pages[row.page] }} · {{ row.label }} <code>{{ row.id }}</code></strong>
            <p v-if="row.aliases.length">别名 · {{ row.aliases.join('、') }}</p>
            <ul v-if="row.related.length">
              <li v-for="(item, index) in row.related" :key="index">
                {{ item.question }}<span v-if="item.targetId"> · {{ projectName(item.targetId) }}</span>
                <span v-if="item.requires"> · {{ conditions[item.requires] }}</span>
              </li>
            </ul>
          </li>
        </ul>
      </section>

      <PageCards v-else-if="!part" :parts="parts" @open="openPart" />
      <div v-else-if="part !== 'history'" class="stack">
        <fieldset v-if="part === 'answers'" class="surface stack" :disabled="busy">
          <label>规则名称<input v-model="draft.name" maxlength="100" required /></label>
          <label>变更说明<textarea v-model="draft.notes" maxlength="1000" rows="2" /></label>
          <label>问答角色<textarea v-model="draft.chat.role" data-ai-rule-role maxlength="300" rows="2" required /></label>
          <label>回答要求<textarea v-model="draft.chat.style" maxlength="1500" rows="4" required /></label>
        </fieldset>

        <fieldset v-if="part === 'knowledge'" class="surface stack" :disabled="busy">
          <p>选择知识库里允许 AI 使用的文章。</p>
          <p v-if="articleStatus === 'loading'" role="status">正在读取知识库条目…</p>
          <div v-else-if="articleStatus === 'error'" class="row">
            <p role="status">知识库暂时无法读取，请稍后重试。</p>
            <button type="button" @click="loadArticles">重新读取知识库</button>
          </div>
          <p v-else-if="!articleOptions.length">知识库暂无可选的 AI 文章。</p>
          <fieldset v-for="(row, index) in draft.knowledge" :key="index" class="stack rule-entry">
            <legend>知识条目 {{ index + 1 }}</legend>
            <label>知识库文章
              <select v-model="row.articleId" data-ai-rule-article required :disabled="articleStatus !== 'ready'">
                <option value="" disabled>选择知识库文章</option>
                <option v-if="row.articleId && !articleOptions.some(article => article.id === row.articleId)" :value="row.articleId">
                  {{ articleName(row.articleId) }}（当前不可选）
                </option>
                <option v-for="article in articleOptions" :key="article.id" :value="article.id"
                  :disabled="article.id !== row.articleId && draft.knowledge.some(other => other.articleId === article.id)">
                  {{ articleName(article.id) }} · 已发布
                </option>
              </select>
            </label>
            <label>知识别名（每行一条）<textarea :value="row.aliases.join('\n')" @change="row.aliases = aliases($event)" rows="2" /></label>
            <div v-for="(item, i) in row.related" :key="i" class="relation">
              <label>关联问题 {{ i + 1 }}<input v-model="item.question" maxlength="160" required /></label>
              <label>关联文章（可选）
                <select v-model="item.articleId" :disabled="articleStatus !== 'ready'">
                  <option :value="undefined">仅提供问题</option>
                  <option v-if="item.articleId && !articleOptions.some(article => article.id === item.articleId)" :value="item.articleId">
                    {{ articleName(item.articleId) }}（当前不可选）
                  </option>
                  <option v-for="article in articleOptions" :key="article.id" :value="article.id">{{ articleName(article.id) }}</option>
                </select>
              </label>
              <button type="button" @click="row.related.splice(i, 1)" :aria-label="`移除知识关联问题 ${i + 1}`">移除问题</button>
            </div>
            <div class="row">
              <button type="button" :disabled="row.related.length >= 12" @click="row.related.push({ question: '' })">添加关联问题</button>
              <button type="button" @click="draft.knowledge.splice(index, 1)">移除此条目</button>
            </div>
          </fieldset>
          <div><button data-ai-rule-add-knowledge type="button" :disabled="!articleChoices.length || draft.knowledge.length >= 100 || draft.knowledge.some(row => !row.articleId)" @click="addKnowledge">添加知识条目</button></div>
        </fieldset>

        <fieldset v-if="part === 'project'" class="surface stack" :disabled="busy">
          <p>选择在哪些步骤里显示推荐问题。</p>
          <fieldset v-for="(row, index) in draft.project" :key="row.id" class="stack rule-entry">
            <legend>{{ projectName(row.id) }}</legend>
            <label>显示名称<input v-model="row.label" maxlength="100" required /></label>
            <label>专家问法或别名（每行一条）<textarea :value="row.aliases.join('\n')" @change="row.aliases = aliases($event)" rows="2" /></label>
            <div v-for="(item, i) in row.related" :key="i" class="relation">
              <label>关联问题 {{ i + 1 }}<input v-model="item.question" maxlength="160" required /></label>
              <label>项目资料条件
                <select v-model="item.requires">
                  <option :value="undefined">不附加条件</option>
                  <option v-for="(label, value) in conditions" :key="value" :value="value">{{ label }}</option>
                </select>
              </label>
              <label>目标专家节点（可选）
                <select v-model="item.targetId">
                  <option :value="undefined">仅提供问题</option>
                  <option v-if="item.targetId && !draft.project.some(node => node.id === item.targetId)" :value="item.targetId">{{ projectName(item.targetId) }}（当前不可选）</option>
                  <option v-for="node in draft.project" :key="node.id" :value="node.id">{{ projectName(node.id) }}</option>
                </select>
              </label>
              <button type="button" @click="row.related.splice(i, 1)" :aria-label="`移除专家关联问题 ${i + 1}`">移除问题</button>
            </div>
            <div class="row">
              <button type="button" :disabled="row.related.length >= 12" @click="row.related.push({ question: '' })">添加关联问题</button>
              <button type="button" @click="draft.project.splice(index, 1)">移除此节点</button>
            </div>
          </fieldset>
          <div v-if="projectChoices.length" class="row align-end">
            <label>可添加的专家节点
              <select v-model="newProjectNode">
                <option value="">选择专家节点</option>
                <option v-for="node in projectChoices" :key="node.id" :value="node.id">{{ projectName(node.id) }}</option>
              </select>
            </label>
            <button type="button" :disabled="!newProjectNode" @click="addProjectNode">添加专家节点</button>
          </div>
        </fieldset>

        <fieldset v-if="part === 'bill'" class="surface stack" :disabled="busy">
          <label>图片和 PDF 都按这里的要求识别<textarea v-model="draft.bill.guidance" data-ai-rule-bill maxlength="2000" rows="4" required /></label>
          <p>识别结果由用户核对后采用。</p>
        </fieldset>
      </div>

      <div v-if="part !== 'history' || preview === 'draft'" class="row action-row">
        <button data-ai-rule-save type="button" :class="{ primary: dirty }" :disabled="busy || conflict || !dirty" @click="save">保存草稿</button>
        <button v-if="preview === 'draft'" data-ai-rule-publish type="button" :class="{ primary: canPublish }" :disabled="!canPublish" @click="publish">发布已预览草稿</button>
        <button v-else type="button" :disabled="busy" @click="showPreview('draft')">预览并发布</button>
      </div>

      <section v-if="part === 'history' && !preview" class="surface stack">
        <p v-if="!history.length">暂无可恢复的历史版本。</p>
        <p v-else-if="dirty">请保存草稿后恢复历史版本。</p>
        <ul v-if="history.length" class="history-list">
          <li v-for="release in history" :key="release.releaseId" class="row heading">
            <div><strong>版本 {{ release.version }} · {{ release.config.name }}</strong><p>{{ release.config.notes || '暂无变更说明' }}</p></div>
            <div class="row">
              <button type="button" :disabled="busy" @click="showPreview(release)">查看内容</button>
              <button type="button" :disabled="busy || conflict || dirty" :data-ai-rule-restore="release.version" @click="restoreVersion = release.version">恢复此版本</button>
            </div>
          </li>
        </ul>
        <div v-if="restoreRelease" class="confirmation row" data-ai-rule-restore-confirmation role="group" aria-label="确认恢复版本">
          <p>使用版本 {{ restoreRelease.version }} 的内容重新发布。说明： {{ restoreRelease.config.notes || '暂无' }}</p>
          <button type="button" :disabled="busy || conflict || dirty" data-ai-rule-confirm-restore @click="restore">确认恢复</button>
          <button type="button" :disabled="busy" @click="restoreVersion = undefined">取消</button>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.rules-panel, .stack { display: grid; gap: 1rem; }
.rules-panel { color: var(--yhc-text); margin-top: 1rem; }
h2, h3, h4, p, dl, dd { margin: 0; }
.heading { justify-content: space-between; align-items: flex-start; }
.heading h2 { margin-top: .75rem; }
.heading p, .surface > p { margin-top: .35rem; }
p { color: var(--yhc-text-muted); line-height: 1.55; }
[role='alert'] { color: var(--yhc-danger); }
.row { display: flex; flex-wrap: wrap; gap: .65rem; align-items: center; }
.row.heading { align-items: flex-start; }
.align-end { align-items: end; }
.version-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(17rem, 100%), 1fr)); gap: 1rem; }
.version-grid button { margin-top: .75rem; }
.surface, .rule-entry, .confirmation {
  min-width: 0; margin: 0; padding: 1rem; background: var(--yhc-surface);
  border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card);
}
.rule-entry, .confirmation { background: var(--yhc-paper); }
legend { padding: 0 .35rem; font-weight: 700; }
label { display: grid; gap: .3rem; min-width: 0; }
input, select, textarea, button {
  box-sizing: border-box; font: inherit; color: inherit; background: var(--yhc-surface);
  border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control);
  min-height: var(--yhc-control-height); padding: .45rem .7rem;
}
input, select, textarea { width: 100%; min-width: 0; }
textarea { resize: vertical; }
button { cursor: pointer; color: var(--yhc-blue-action); }
button.primary { color: var(--yhc-on-primary, white); background: var(--yhc-blue-action); }
button:disabled { opacity: .55; cursor: default; }
:is(input, textarea, select, button, h3):focus-visible { outline: 3px solid var(--yhc-focus-color); outline-offset: 2px; }
.relation { display: grid; gap: .75rem; grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr)); align-items: end; }
.relation button { justify-self: start; }
.preview-fields, .release-identity { display: grid; gap: .75rem; }
.preview-fields dt { font-weight: 700; margin-bottom: .25rem; }
.preview-fields dd { white-space: pre-wrap; }
.preview-fields dd, .release-identity dd, .preview-list { overflow-wrap: anywhere; }
.history-list, .preview-list { padding: 0; margin: 0; list-style: none; }
.history-list > li, .preview-list > li { padding: .6rem 0; border-bottom: 1px solid var(--yhc-line); }
.action-row { justify-content: flex-end; }
</style>
