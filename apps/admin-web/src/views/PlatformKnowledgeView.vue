<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { knowledgeCoverImage, knowledgeVisibilityLabels, type KnowledgeDraft, type KnowledgeLayer } from "../../../../packages/domain/src/platformKnowledge";
import ListPager from "../components/ListPager.vue";
import { knowledgeAdmin, type EditableArticle, type EditableCategory, type FeaturedArticles } from "../api/platformKnowledge";

const emit = defineEmits<{ guard: [busy: boolean] }>();
const categories = ref<EditableCategory[]>([]);
const articles = ref<EditableArticle[]>([]);
const panel = ref<"articles" | "featured" | "wechat" | "categories">("articles");
const featured = ref<FeaturedArticles>({ articles: [], revision: 0 });
const featuredLimit = 8;
const categoryFilter = ref("");
const statusFilter = ref("");
const query = ref("");
const busy = ref(false);
const error = ref("");
const notice = ref("");
const coverLoading = ref(false);
const coverError = ref("");
const categoryEdit = ref<EditableCategory | null>(null);
const articleEdit = ref<{ id: string; revision: number; draft: KnowledgeDraft } | null>(null);
const publication = ref<{ row: EditableArticle; desktop: boolean; ai: boolean } | null>(null);
const removal = ref<{ kind: "articles" | "categories"; id: string; revision: number; title: string } | null>(null);
const identifierPattern = "[A-Za-z0-9][A-Za-z0-9-]{0,63}";
const layerNames = { A: "A · 先看懂", B: "B · 放进场景", C: "C · 专业边界", ARTICLE: "授权正文" };
const rows = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return articles.value.filter(row =>
    (row.draft.kind === "WECHAT") === (panel.value === "wechat")
    && (!categoryFilter.value || row.draft.categoryId === categoryFilter.value)
    && (!statusFilter.value || (statusFilter.value === "published") === (row.publishedVersion !== null))
    && (!keyword || [row.id, row.draft.title, row.draft.externalSource?.account ?? ""]
      .some(value => value.toLocaleLowerCase().includes(keyword))));
});

const page = ref(0);
const pageSize = 20;
const pageRows = computed(() => rows.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
watch([query, categoryFilter, statusFilter, panel], () => { page.value = 0; });
watch(() => rows.value.length, length => { page.value = Math.min(page.value, Math.max(0, Math.ceil(length / pageSize) - 1)); });

async function fetchRecords() {
  const data = await knowledgeAdmin.load();
  categories.value = data.categories;
  articles.value = data.articles;
  featured.value = data.featured ?? { articles: [], revision: 0 };
}

async function run(action: () => Promise<void>, success = "") {
  if (busy.value) return;
  busy.value = true;
  emit("guard", true);
  error.value = "";
  notice.value = "";
  try {
    await action();
    notice.value = success;
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "知识库操作失败。";
  } finally {
    busy.value = false;
    emit("guard", false);
  }
}

function selectPanel(value: typeof panel.value) {
  panel.value = value;
  categoryEdit.value = null;
  articleEdit.value = null;
  publication.value = null;
  removal.value = null;
  error.value = "";
  notice.value = "";
}

function editCategory(row?: EditableCategory) {
  categoryEdit.value = row ? { ...row } : { id: `category-${Date.now().toString(36)}`, label: "", revision: 0, position: categories.value.length + 1 };
  removal.value = null;
}

function editArticle(row?: EditableArticle) {
  coverError.value = "";
  publication.value = null;
  removal.value = null;
  if (row) {
    const draft: KnowledgeDraft = JSON.parse(JSON.stringify(row.draft));
    draft.visibility ??= "LOGIN";
    articleEdit.value = { id: row.id, revision: row.revision, draft };
    return;
  }
  const wechat = panel.value === "wechat";
  const layers: KnowledgeLayer[] = (wechat ? ["ARTICLE"] as const : ["A", "B", "C"] as const)
    .map(id => ({ id, text: "" }));
  articleEdit.value = {
    id: crypto.randomUUID(), revision: 0,
    draft: {
      categoryId: categories.value[0]?.id ?? "", title: "", summary: "", aliases: [],
      kind: wechat ? "WECHAT" : "KNOWLEDGE", visibility: "LOGIN", sourceVersion: null, layers, sources: [], excerpts: [],
      externalSource: wechat ? { account: "", originalUrl: "", publishedOn: null } : null,
    },
  };
}

async function selectCover(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const editor = articleEdit.value;
  input.value = "";
  if (!file || !editor) return;
  coverError.value = "";
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
    coverError.value = "请选择 10 MiB 以内的 JPG、PNG 或 WebP 图片。";
    return;
  }
  coverLoading.value = true;
  try {
    const image = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('CANVAS_UNAVAILABLE');
      const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      for (const quality of [.86, .72, .58, .44, .30]) {
        const cover = knowledgeCoverImage(canvas.toDataURL('image/jpeg', quality));
        if (cover) {
          if (articleEdit.value === editor) editor.draft.coverImage = cover;
          return;
        }
      }
      if (articleEdit.value === editor) coverError.value = "图片压缩后仍超过 48 KiB，请换一张图片。";
    } finally {
      image.close();
    }
  } catch {
    if (articleEdit.value === editor) coverError.value = "图片无法读取，请换一张图片。";
  } finally {
    coverLoading.value = false;
  }
}

function choosePublication(row: EditableArticle) {
  articleEdit.value = null;
  removal.value = null;
  publication.value = { row, desktop: row.publishedVersion === null || row.desktop, ai: row.ai };
}

function addSource(list: KnowledgeDraft["sources"]) {
  if (list.length < 24) list.push({ id: "", title: "", locator: null, url: null });
}

function addExcerpt() {
  const editor = articleEdit.value;
  if (!editor || editor.draft.excerpts.length >= 24) return;
  editor.draft.excerpts.push({
    id: crypto.randomUUID(), section: "", text: "", sources: [{ id: "", title: "", locator: null, url: null }],
  });
}

const readable = computed(() => new Map(articles.value.filter(row => row.publishedVersion !== null && row.desktop).map(row => [row.id, row.draft.title])));
const candidates = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return articles.value.filter(row => readable.value.has(row.id) && !featured.value.articles.includes(row.id)
    && (!categoryFilter.value || row.draft.categoryId === categoryFilter.value)
    && (!keyword || row.draft.title.toLocaleLowerCase().includes(keyword)));
});
function moveFeatured(index: number, step: number) {
  const list = [...featured.value.articles];
  list.splice(index + step, 0, ...list.splice(index, 1));
  featured.value = { ...featured.value, articles: list };
}
function toggleFeatured(id: string) {
  const list = featured.value.articles;
  featured.value = { ...featured.value, articles: list.includes(id) ? list.filter(item => item !== id) : [...list, id] };
}
async function saveFeatured() {
  await run(async () => {
    await knowledgeAdmin.saveFeatured({ ...featured.value, articles: featured.value.articles.filter(id => readable.value.has(id)) });
    await fetchRecords();
  }, "推荐文章已更新，用户下次打开知识库就能看到。");
}

async function saveCategory() {
  const row = categoryEdit.value;
  if (!row) return;
  await run(async () => {
    await knowledgeAdmin.saveCategory(row);
    categoryEdit.value = null;
    await fetchRecords();
  }, "分类已保存。");
}

async function saveArticle() {
  const row = articleEdit.value;
  if (!row || coverLoading.value) return;
  const draft = JSON.parse(JSON.stringify(row.draft)) as KnowledgeDraft;
  for (const source of [...draft.sources, ...draft.excerpts.flatMap(item => item.sources)]) {
    source.locator = source.locator?.trim() || null;
    source.url = source.url?.trim() || null;
  }
  draft.sourceVersion = draft.sourceVersion?.trim() || null;
  await run(async () => {
    await knowledgeAdmin.saveArticle(row.id, row.revision, draft);
    articleEdit.value = null;
    await fetchRecords();
  }, "草稿已保存。");
}

async function publish() {
  const selected = publication.value;
  if (!selected) return;
  await run(async () => {
    await knowledgeAdmin.publish(selected.row, selected.desktop, selected.ai);
    publication.value = null;
    await fetchRecords();
  }, "已发布。");
}

async function withdraw(row: EditableArticle) {
  await run(async () => {
    await knowledgeAdmin.withdraw(row);
    publication.value = null;
    await fetchRecords();
  }, "已撤回发布。");
}

async function remove() {
  const row = removal.value;
  if (!row) return;
  await run(async () => {
    await knowledgeAdmin.remove(row.kind, row);
    removal.value = null;
    categoryEdit.value = null;
    articleEdit.value = null;
    await fetchRecords();
  }, "已删除。");
}

onMounted(() => void run(fetchRecords));
</script>

<template>
  <section class="release-page__frame knowledge-admin">
    <nav class="page-tabs" aria-label="知识库管理栏目">
      <button v-for="[id, label] in ([['articles','知识条目'],['featured','首页推荐'],['wechat','公众号文章'],['categories','分类管理']] as const)"
        :key="id" type="button" :disabled="busy" :aria-pressed="panel === id" @click="selectPanel(id)">{{ label }}</button>
    </nav>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="busy" role="status">正在处理…</p>

    <section v-if="removal" class="card" aria-labelledby="knowledge-removal-title">
      <h3 id="knowledge-removal-title">确认删除「{{ removal.title }}」？</h3>
      <div class="actions">
        <button type="button" :disabled="busy" class="danger" @click="remove">确认删除</button>
        <button type="button" :disabled="busy" @click="removal = null">取消</button>
      </div>
    </section>

    <section v-if="panel === 'featured'" class="card">
      <h3>用户打开知识库先看到的文章</h3>
      <p>最多 {{ featuredLimit }} 篇，按下面的顺序显示。一篇都不选时，自动显示每个分类的第一篇。</p>
      <ol class="knowledge-rows">
        <li v-for="(id, index) in featured.articles" :key="id">
          <div><b>{{ index + 1 }}. {{ readable.get(id) ?? '这篇文章已撤回' }}</b></div>
          <div class="row-actions">
            <button type="button" :disabled="busy || !index" @click="moveFeatured(index, -1)">上移</button>
            <button type="button" :disabled="busy || index === featured.articles.length - 1" @click="moveFeatured(index, 1)">下移</button>
            <button type="button" class="danger" :disabled="busy" @click="toggleFeatured(id)">移除</button>
          </div>
        </li>
      </ol>
      <div class="actions"><button type="button" class="primary" :disabled="busy" @click="saveFeatured">保存推荐</button></div>
      <h3 class="knowledge-pick">添加文章</h3>
      <div class="filter-fields">
        <label>关键词<input v-model="query" type="search" placeholder="搜索标题" /></label>
        <label>分类<select v-model="categoryFilter"><option value="">全部分类</option><option v-for="row in categories" :key="row.id" :value="row.id">{{ row.label }}</option></select></label>
      </div>
      <ul class="knowledge-rows">
        <li v-for="row in candidates.slice(page * pageSize, (page + 1) * pageSize)" :key="row.id">
          <div><b>{{ row.draft.title }}</b></div>
          <button type="button" :disabled="busy || featured.articles.length >= featuredLimit" @click="toggleFeatured(row.id)">推荐</button>
        </li>
      </ul>
      <ListPager v-if="candidates.length" v-model="page" :total="candidates.length" :page-size="pageSize" />
    </section>
    <template v-else-if="panel === 'categories'">
      <form v-if="categoryEdit" class="card knowledge-form" @submit.prevent="saveCategory">
        <h3>{{ categoryEdit.revision ? '编辑分类' : '新建分类' }}</h3>
        <fieldset :disabled="busy">
          <label>分类名称<input v-model.trim="categoryEdit.label" maxlength="180" required /></label>
          <label>排序<input v-model.number="categoryEdit.position" type="number" min="0" max="9999" required /></label>
        </fieldset>
        <div class="actions"><button type="submit" class="primary" :disabled="busy">保存分类</button><button type="button" :disabled="busy" @click="categoryEdit = null">取消</button></div>
      </form>
      <section v-else class="card">
        <div class="toolbar-line"><h3>分类</h3><button type="button" class="primary" :disabled="busy" @click="editCategory()">新建分类</button></div>
        <ul class="knowledge-rows">
          <li v-for="row in categories" :key="row.id">
            <div><b>{{ row.label }}</b><small>排序 {{ row.position }}</small></div>
            <div class="row-actions"><button type="button" :disabled="busy" @click="editCategory(row)">编辑</button>
              <button type="button" class="danger" :disabled="busy" @click="removal = { kind:'categories', ...row, title:row.label }">删除</button></div>
          </li>
        </ul>
      </section>
    </template>

    <form v-else-if="articleEdit" class="card knowledge-form" @submit.prevent="saveArticle">
      <h3>{{ articleEdit.revision ? '编辑草稿' : panel === 'wechat' ? '收录公众号文章' : '新建知识条目' }}</h3>
      <fieldset :disabled="busy">
        <label>标题<input v-model.trim="articleEdit.draft.title" maxlength="180" required /></label>
        <label>分类<select v-model="articleEdit.draft.categoryId" required><option v-for="row in categories" :key="row.id" :value="row.id">{{ row.label }}</option></select></label>
        <label>详情可见范围
          <select v-model="articleEdit.draft.visibility" required>
            <option v-for="(label, value) in knowledgeVisibilityLabels" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <label>卡片简介（所有人可见）<textarea v-model.trim="articleEdit.draft.summary" rows="2" maxlength="500" required /></label>
        <div class="knowledge-cover-field">
          <label>卡片封面（所有人可见）
            <input type="file" accept="image/jpeg,image/png,image/webp" :disabled="coverLoading" @change="selectCover" />
          </label>
          <small>建议选用 16:9 图片。保存时会按封面比例裁剪并压缩，发布后与标题、摘要一起向游客展示。</small>
          <p v-if="coverLoading" role="status">正在处理封面…</p>
          <p v-if="coverError" role="alert" class="knowledge-error">{{ coverError }}</p>
          <div v-if="articleEdit.draft.coverImage" class="knowledge-cover-preview">
            <img :src="knowledgeCoverImage(articleEdit.draft.coverImage) ?? undefined" alt="卡片封面预览" />
            <button type="button" :disabled="coverLoading" @click="articleEdit.draft.coverImage = null">移除封面</button>
          </div>
        </div>
        <label>搜索词（用顿号分隔）
          <input :value="articleEdit.draft.aliases.join('、')"
            @change="articleEdit.draft.aliases = ($event.target as HTMLInputElement).value.split('、').map(word => word.trim()).filter(Boolean)" />
        </label>
        <label>资料版本<input v-model.trim="articleEdit.draft.sourceVersion" maxlength="180" /></label>
        <template v-if="articleEdit.draft.externalSource">
          <label>公众号名称<input v-model.trim="articleEdit.draft.externalSource.account" maxlength="180" required /></label>
          <label>公众号原文链接<input v-model.trim="articleEdit.draft.externalSource.originalUrl" type="url" maxlength="1000" required /></label>
          <label>原文发布日期<input v-model="articleEdit.draft.externalSource.publishedOn" type="date" /></label>
        </template>
        <label v-for="layer in articleEdit.draft.layers" :key="layer.id">{{ layerNames[layer.id] }}
          <textarea v-model="layer.text" rows="6" maxlength="24000" required />
        </label>
        <section>
          <h3>详情出处</h3>
          <div v-for="(source, index) in articleEdit.draft.sources" :key="index" class="knowledge-fields">
            <label>来源编号<input v-model.trim="source.id" :pattern="identifierPattern" required /></label>
            <label>来源名称<input v-model.trim="source.title" maxlength="180" required /></label>
            <label>页码或位置<input v-model.trim="source.locator" maxlength="180" /></label>
            <label>来源链接<input v-model.trim="source.url" type="url" maxlength="1600" /></label>
            <button type="button" @click="articleEdit.draft.sources.splice(index, 1)">移除来源</button>
          </div>
          <button type="button" @click="addSource(articleEdit.draft.sources)">添加详情出处</button>
        </section>
        <section>
          <h3>供 AI 引用的片段</h3>
          <p>填写允许 AI 引用的原文和出处。</p>
          <fieldset v-for="(excerpt, index) in articleEdit.draft.excerpts" :key="excerpt.id" class="knowledge-excerpt">
            <legend>片段 {{ index + 1 }}</legend>
            <label>章节或位置<input v-model.trim="excerpt.section" maxlength="180" required /></label>
            <label>可引用原文<textarea v-model.trim="excerpt.text" rows="3" maxlength="1400" required /></label>
            <div v-for="(source, sourceIndex) in excerpt.sources" :key="sourceIndex" class="knowledge-fields">
              <label>来源编号<input v-model.trim="source.id" :pattern="identifierPattern" required /></label>
              <label>来源名称<input v-model.trim="source.title" maxlength="180" required /></label>
              <label>文件名称、文号或网址<input v-model.trim="source.locator" maxlength="180" /></label>
              <label>来源链接<input v-model.trim="source.url" type="url" maxlength="1600" /></label>
              <button v-if="excerpt.sources.length > 1" type="button" @click="excerpt.sources.splice(sourceIndex, 1)">移除出处</button>
            </div>
            <div class="actions">
              <button type="button" :disabled="excerpt.sources.length >= 8" @click="addSource(excerpt.sources)">添加片段出处</button>
              <button type="button" class="danger" @click="articleEdit.draft.excerpts.splice(index, 1)">移除片段</button>
            </div>
          </fieldset>
          <button type="button" @click="addExcerpt">添加引用片段</button>
        </section>
      </fieldset>
      <div class="actions"><button type="submit" class="primary" :disabled="busy || coverLoading">保存草稿</button><button type="button" :disabled="busy" @click="articleEdit = null">返回列表</button></div>
    </form>

    <template v-else>
      <form v-if="publication" class="card" @submit.prevent="publish">
        <h3>发布「{{ publication.row.draft.title }}」</h3>
        <p>详情权限 · {{ knowledgeVisibilityLabels[publication.row.draft.visibility ?? 'LOGIN'] }}</p>
        <label><input v-model="publication.desktop" type="checkbox" :disabled="busy" />桌面展示</label>
        <label><input v-model="publication.ai" type="checkbox" :disabled="busy || !publication.row.draft.excerpts.length" />AI 可引用</label>
        <p v-if="!publication.row.draft.excerpts.length">添加并保存带出处的片段后，可开启 AI 引用。</p>
        <div class="actions">
          <button type="submit" class="primary" :disabled="busy || !(publication.desktop || publication.ai)">发布</button>
          <button type="button" :disabled="busy" @click="publication = null">取消</button>
        </div>
      </form>
      <div class="filter-card">
        <div class="filter-fields">
          <label>关键词<input v-model="query" type="search" placeholder="搜索标题或公众号" /></label>
          <label>分类<select v-model="categoryFilter"><option value="">全部分类</option><option v-for="row in categories" :key="row.id" :value="row.id">{{ row.label }}</option></select></label>
          <label>发布状态<select v-model="statusFilter"><option value="">全部状态</option><option value="published">已发布</option><option value="draft">未发布</option></select></label>
        </div>
      </div>
      <section class="card">
        <div class="toolbar-line"><h3>{{ panel === 'wechat' ? '公众号文章' : '知识条目' }}</h3>
          <button type="button" class="quiet" :disabled="busy" @click="run(fetchRecords)">重新读取</button>
          <button type="button" class="primary" :disabled="busy || !categories.length" @click="editArticle()">{{ panel === 'wechat' ? '收录文章' : '新建知识' }}</button>
        </div>
        <p v-if="panel === 'wechat'">在「系统配置」同步公众号文章，或手工填写自有公众号的原文链接和授权正文。收录后由管理员选择发布渠道。</p>
        <p v-if="!categories.length">请先在「分类管理」新建分类。</p>
        <ul class="knowledge-rows">
          <li v-for="row in pageRows" :key="row.id">
            <div><b>{{ row.draft.title }}</b><small>{{ row.draft.externalSource ? `${row.draft.externalSource.account} · ` : '' }}
              {{ row.publishedVersion ? '已发布' + (row.draftChanged ? ' · 有新草稿' : '') : row.lastVersion ? '已撤回' : '草稿' }}
              <span> · {{ knowledgeVisibilityLabels[row.publishedVisibility ?? row.draft.visibility ?? 'LOGIN'] }}</span>
              <span v-if="row.desktop"> · 桌面展示</span><span v-if="row.ai"> · AI 可引用</span></small></div>
            <div class="row-actions">
              <button type="button" :disabled="busy" @click="editArticle(row)">编辑</button>
              <button type="button" :disabled="busy" @click="choosePublication(row)">发布</button>
              <button v-if="row.publishedVersion" type="button" :disabled="busy" @click="withdraw(row)">撤回</button>
              <button v-else type="button" :disabled="busy" @click="removal = { kind:'articles', id:row.id, revision:row.revision, title:row.draft.title }">删除</button>
            </div>
          </li>
        </ul>
        <ListPager v-if="rows.length" v-model="page" :total="rows.length" :page-size="pageSize" />
        <p v-if="!rows.length && !busy">没有符合当前条件的条目。</p>
      </section>
    </template>
  </section>
</template>

<style scoped>
.filter-fields { margin: 0; }
.card > .filter-fields { padding: 0; border: 0; }
.knowledge-pick { margin-top: 1.5rem; }
.knowledge-form fieldset { display: grid; gap: .75rem; margin: 0 0 1rem; padding: 0; border: 0; }
.knowledge-form textarea { width: 100%; }
.knowledge-form section > button, .knowledge-form fieldset > button { justify-self: start; }
.knowledge-cover-field { display: grid; gap: .5rem; justify-items: start; }
.knowledge-cover-preview { display: flex; flex-wrap: wrap; gap: .5rem; align-items: flex-start; }
.knowledge-cover-preview img { width: min(240px, 100%); aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--yhc-radius-control); }
.knowledge-fields { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; margin-bottom: .5rem; }
.knowledge-form .knowledge-excerpt { padding: .75rem; border: 1px solid var(--yhc-line); }
.knowledge-rows { margin: 0; padding: 0; list-style: none; }
.knowledge-rows li { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; justify-content: space-between; padding: .6rem 0; border-top: 1px solid var(--yhc-line); }
.knowledge-rows b { font-weight: 400; }
.knowledge-rows small { display: block; }
</style>
