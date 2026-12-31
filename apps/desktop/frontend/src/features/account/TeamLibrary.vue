<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue';
import { fileKinds, photoKinds, shortDay } from '../../application/buildRecords';
import { teamLibrary, teamLibraryFault, type TeamArticle, type TeamFile, type TeamLibrary } from '../../infrastructure/teamLibrary';
import KnowledgeMarkdown from '../knowledge/KnowledgeMarkdown.vue';
import TeamArticleFiles from './TeamArticleFiles.vue';

/** 团队知识库 on the page of the team: everybody reads, who manages the team writes. */
const props = defineProps<{ epoch: number }>();
const library = shallowRef<TeamLibrary | null>(null), open = shallowRef<TeamArticle | null>(null), writing = ref(false), preview = ref(false);
const busy = ref(false), fault = ref(''), done = ref(''), asking = ref(''), find = ref('');
const draft = reactive({ title: '', summary: '', text: '' });
let turn = 0;
onUnmounted(() => { turn++; });

const canWrite = computed(() => Boolean(library.value?.manages && library.value.active));
const found = computed(() => (library.value?.articles ?? []).filter(row => `${row.title}\n${row.summary}`.toLowerCase().includes(find.value.trim().toLowerCase())));
const body = computed(() => open.value?.card.layers.map(layer => layer.text).join('\n\n') ?? '');

async function run<T>(work: () => Promise<T>, then: (value: T) => void, said = '') {
  if (busy.value) return false;
  const own = turn;
  busy.value = true; fault.value = done.value = '';
  try {
    const value = await work();
    if (own !== turn) return false;
    then(value); done.value = said; asking.value = '';
    return true;
  } catch (reason) {
    if (own === turn) fault.value = teamLibraryFault(reason);
    return false;
  } finally { if (own === turn) busy.value = false; }
}
const list = () => run(() => teamLibrary.list(props.epoch), value => { library.value = value; });
const show = (value: TeamArticle) => { open.value = value; };
const read = (id: string) => run(() => teamLibrary.read(props.epoch, id), show);
async function back() { open.value = null; writing.value = false; await list(); }
function write(article: TeamArticle | null) {
  Object.assign(draft, article ? { title: article.card.title, summary: article.card.summary, text: body.value } : { title: '', summary: '', text: '' });
  open.value = article; writing.value = true; preview.value = false; fault.value = done.value = '';
}
async function save() {
  const text = { title: draft.title.trim(), summary: draft.summary.trim(), text: draft.text.trim() }, before = open.value?.card;
  if (await run(() => before ? teamLibrary.change(props.epoch, before, text) : teamLibrary.add(props.epoch, text), show, before ? '已保存。' : '已添加，团队成员现在能看到。可以在下面加图片和文件。')) writing.value = false;
}
async function pick(event: Event) {
  const box = event.target as HTMLInputElement, files = Array.from(box.files ?? []);
  box.value = '';
  for (const file of files) if (!open.value || !await run(() => teamLibrary.addFile(props.epoch, open.value!.card.id, file), show, '已上传。')) break;
}
const drop = (file: TeamFile) => run(() => teamLibrary.removeFile(props.epoch, open.value!.card.id, file.id), show, '已删除。');
const setShown = (id: string, shown: boolean) => run(() => teamLibrary.show(props.epoch, id, shown), value => { library.value = value; }, shown ? '已显示给团队成员。' : '已隐藏。只有负责人和管理员看得到，AI 也不会用它。');
const remove = (id: string) => run(() => teamLibrary.remove(props.epoch, id), value => { library.value = value; }, '已删除。');

watch(() => props.epoch, () => { turn++; busy.value = false; library.value = open.value = null; writing.value = false; void list(); }, { immediate: true });
</script>

<template>
  <section class="team-card" data-team-library>
    <h3>团队知识库</h3>
    <p v-if="fault" class="fault" role="alert">{{ fault }}</p>
    <p v-if="done" class="done" role="status">{{ done }}</p>

    <form v-if="writing" class="writing" data-team-article-form @submit.prevent="save">
      <label>标题<input v-model="draft.title" required maxlength="180" /></label>
      <label>一句话说明（可不填）<input v-model="draft.summary" maxlength="180" /></label>
      <label v-if="!preview">正文<textarea v-model="draft.text" required maxlength="24000" rows="14" placeholder="直接写内容，段落之间空一行。&#10;&#10;## 小标题写成这样&#10;&#10;- 要点前面加一个减号"></textarea></label>
      <div v-else class="paper"><h2>{{ draft.title }}</h2><KnowledgeMarkdown :text="draft.text" /></div>
      <p class="hint">小标题前面加“## ”，要点前面加“- ”。请不要写客户的隐私信息和密码。</p>
      <div class="actions"><button type="submit" class="primary" :disabled="busy">保存</button><button type="button" class="secondary" :disabled="!draft.text.trim()" @click="preview = !preview">{{ preview ? '继续编辑' : '预览' }}</button>
        <button type="button" class="secondary" :disabled="busy" @click="writing = false">取消</button></div>
    </form>

    <article v-else-if="open" data-team-article>
      <div class="actions"><button type="button" class="secondary" data-team-article-back @click="back">返回列表</button><button v-if="canWrite" type="button" class="secondary" data-team-article-edit @click="write(open)">修改</button></div>
      <div class="paper"><h2>{{ open.card.title }}</h2><p v-if="open.card.summary">{{ open.card.summary }}</p><KnowledgeMarkdown :key="open.card.version" :text="body" /></div>
      <TeamArticleFiles :epoch="epoch" :article="open.card.id" :files="open.files" :can-remove="library?.manages ?? false" :busy="busy" @remove="drop" />
      <p v-if="canWrite" class="actions"><label class="choose" :class="{ off: busy || open.files.length >= library!.mostFiles }">{{ busy ? '请稍候…' : '加图片或文件' }}<input type="file" multiple :accept="`${photoKinds},${fileKinds}`" :disabled="busy || open.files.length >= library!.mostFiles" @change="pick" /></label>
        <small>每篇最多 {{ library!.mostFiles }} 个，占用负责人的文件空间。</small></p>
    </article>

    <template v-else-if="library">
      <p>团队自己的做法和资料，只有本团队的人看得到。成员问 AI 时也会用到，回答里会标明“来自团队知识库”。</p>
      <div class="actions"><button v-if="canWrite" type="button" class="primary" :disabled="library.articles.length >= library.most" data-team-article-new @click="write(null)">添加文章</button>
        <input v-if="library.articles.length > 5" v-model="find" type="search" aria-label="查找团队文章" placeholder="查找标题" /><small>{{ library.articles.length }} / {{ library.most }} 篇</small></div>
      <p v-if="!library.articles.length" class="hint">{{ library.manages ? '还没有文章。可以先放常用的施工规范、验收要求或报价说明。' : '还没有文章。由团队负责人和管理员添加。' }}</p>
      <p v-else-if="!found.length" class="hint">没有找到。</p>
      <ul v-else class="team-list">
        <li v-for="row in found" :key="row.id" data-team-entry>
          <span><button type="button" class="title" @click="read(row.id)">{{ row.title }}</button><small>{{ row.shown ? '' : '已隐藏 · ' }}{{ shortDay(row.updatedAt) }}{{ row.files ? ` · ${row.files} 个图片或文件` : '' }}{{ row.summary ? ` · ${row.summary}` : '' }}</small></span>
          <span v-if="library.manages" class="actions">
            <template v-if="asking === row.id">确定删除吗？文章和它的图片、文件都会删除，不能恢复。<button type="button" class="secondary" :disabled="busy" data-team-article-sure @click="remove(row.id)">确定</button><button type="button" class="secondary" @click="asking = ''">取消</button></template>
            <template v-else><button v-if="row.shown || library.active" type="button" class="secondary" :disabled="busy" data-team-article-show @click="setShown(row.id, !row.shown)">{{ row.shown ? '隐藏' : '显示' }}</button>
              <button type="button" class="secondary" @click="asking = row.id">删除</button></template></span>
        </li>
      </ul>
    </template>
    <p v-else-if="busy" role="status">正在读取…</p>
    <button v-else type="button" class="secondary" @click="list">重新读取</button>
  </section>
</template>

<style scoped src="./teamCards.css"></style>
<style scoped>
.writing { display: grid; gap: 10px; }
.writing label { display: grid; gap: 4px; }
.writing input, textarea { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--approved-line); border-radius: 8px; font: inherit; }
textarea { line-height: 1.7; resize: vertical; }
.paper { padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 8px; overflow-wrap: anywhere; }
.paper h2 { margin: 0 0 8px; font-size: 1.25rem; }
article { display: grid; gap: 12px; }
.title { padding: 0; border: 0; background: none; color: var(--approved-blue); font: inherit; font-weight: 600; text-align: start; cursor: pointer; }
.choose { position: relative; display: inline-flex; align-items: center; min-height: 36px; padding: 0 14px; border: 1px solid var(--approved-line); border-radius: 8px; color: var(--approved-blue); cursor: pointer; overflow: hidden; }
.choose:focus-within { outline: 2px solid #246597; outline-offset: 2px; }
.choose.off { opacity: .55; }
.choose input { position: absolute; inset: 0; opacity: 0; font-size: 0; cursor: pointer; }
</style>
