<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { productApi, type AccountPublicRow } from "../../api/products";
import {
  proposalCatalogApi, proposalFormats, proposalLevels,
  type CompanyDraft, type ProposalCatalogEntry, type ProposalCatalogKind, type ProposalFormat,
  type ProposalLevel, type ProposalScope, type ProposalStatus, type ProposalVariant,
} from "../../api/proposalCatalog";
import ProposalCatalogPreview from "./ProposalCatalogPreview.vue";

const props = defineProps<{ country: "CN" | "VN"; kind: ProposalCatalogKind }>();
const api = proposalCatalogApi(props.country, props.kind);
const companyMode = props.kind === "companies";
const title = companyMode ? "企业信息及名片管理" : "方案输出模板";
const entries = ref<ProposalCatalogEntry[]>([]);
const accounts = ref<AccountPublicRow[]>([]);
const companies = ref<ProposalCatalogEntry[]>([]);
const selection = ref("");
const busy = ref(false);
const readingAsset = ref(false);
const loaded = ref(false);
const error = ref("");
const notice = ref("");
const search = ref("");
const scopeFilter = ref<ProposalScope | "">("");
const statusFilter = ref<ProposalStatus | "">("");
const levelFilter = ref<ProposalLevel | "">("");
const formatFilter = ref<ProposalFormat | "">("");
const scope = ref<ProposalScope>("PLATFORM");
const owner = ref("");
const companyId = ref("");
const variantList = ref<ProposalVariant[]>([]);
const previewLevel = ref<ProposalLevel>("BRIEF");
const previewFormat = ref<ProposalFormat>("H5");
const original = ref("");
const statusNames = { DRAFT: "草稿", PUBLISHED: "已发布", STOPPED: "已停用" } as const;

function editable(source?: Partial<CompanyDraft>): CompanyDraft {
  return {
    name: source?.name ?? "", introduction: source?.introduction ?? "", address: source?.address ?? "",
    website: source?.website ?? "", phone: source?.phone ?? "",
    ...(source?.logo ? { logo: source.logo } : {}), ...(source?.qrCode ? { qrCode: source.qrCode } : {}),
    cases: (source?.cases ?? []).map(item => ({ ...item })),
    contacts: (source?.contacts ?? []).map(item => ({ ...item })),
  };
}

function titleOf(entry: ProposalCatalogEntry) { return entry.draft?.name || entry.current?.name || "未命名草稿"; }
function stateOf(entry: ProposalCatalogEntry) { return entry.status ?? (entry.current ? "PUBLISHED" : "DRAFT"); }
function variantsOf(entry: ProposalCatalogEntry): ProposalVariant[] {
  const source = entry.draft ?? entry.current;
  return source && "variants" in source && Array.isArray(source.variants) ? source.variants : (entry.formatCodes ?? []).map(format => ({
    level: entry.id === "detail-v1" ? "DETAILED" : "BRIEF", format,
  }));
}

const form = ref(editable());
const currentEntry = computed(() => entries.value.find(row => row.id === selection.value));
const ownedCompanies = computed(() => companies.value.filter(row => row.scope === "OEM" && row.ownerAccountId === owner.value));
const ownership = computed(() => ({ scope: scope.value, ownerAccountId: scope.value === "OEM" ? owner.value || null : null,
  companyId: !companyMode && scope.value === "OEM" ? companyId.value || null : null }));
const content = computed(() => companyMode ? form.value : { name: form.value.name, variants: variantList.value });
const signature = () => JSON.stringify({ ...ownership.value, content: content.value });
const dirty = computed(() => original.value !== signature());
const usable = computed(() => form.value.name.trim() && (companyMode || variantList.value.length) &&
  (scope.value === "PLATFORM" || (owner.value && (companyMode || companyId.value))));
const previewEnabled = computed(() => variantList.value.some(variant => variant.level === previewLevel.value && variant.format === previewFormat.value));
const visibleRows = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return entries.value.filter(row => (!query || (titleOf(row) + " " + accountName(row)).toLocaleLowerCase().includes(query)) &&
    (!scopeFilter.value || (row.scope ?? "PLATFORM") === scopeFilter.value) &&
    (!statusFilter.value || stateOf(row) === statusFilter.value) &&
    ((!levelFilter.value && !formatFilter.value) || variantsOf(row).some(variant =>
      (!levelFilter.value || variant.level === levelFilter.value) && (!formatFilter.value || variant.format === formatFilter.value))));
});

function accountName(row: ProposalCatalogEntry) {
  if (!row.ownerAccountId) return "平台";
  return row.ownerDisplayName || accounts.value.find(account => account.userId === row.ownerAccountId)?.displayName || row.ownerAccountId;
}

async function perform(action: () => Promise<void>) {
  if (busy.value || readingAsset.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try { await action(); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : "操作暂时无法完成。"; }
  finally { busy.value = false; }
}

function refresh() {
  return perform(async () => {
    entries.value = (await api.list()).items;
    loaded.value = true;
  });
}

async function loadOwnership() {
  const accountApi = productApi(props.country);
  const result = await accountApi.accounts({ status: "ACTIVE", limit: 200 });
  accounts.value = result.items;
  if (!companyMode) companies.value = (await proposalCatalogApi(props.country, "companies").list()).items;
}

function createEntry() { choose(globalThis.crypto.randomUUID()); }

function choose(id: string) {
  selection.value = id;
  const row = currentEntry.value;
  form.value = editable((row?.draft ?? row?.current) as Partial<CompanyDraft> | undefined);
  scope.value = row?.scope ?? (companyMode ? "OEM" : "PLATFORM");
  owner.value = row?.ownerAccountId ?? "";
  companyId.value = row?.companyId ?? "";
  variantList.value = row ? variantsOf(row).map(variant => ({ ...variant })) : [{ level: "BRIEF", format: "H5" }];
  previewLevel.value = variantList.value[0]?.level ?? "BRIEF";
  previewFormat.value = variantList.value[0]?.format ?? "H5";
  original.value = signature();
  error.value = "";
  notice.value = "";
  if (scope.value === "OEM" && !accounts.value.length) void perform(loadOwnership);
}

function back() {
  if (busy.value || readingAsset.value || (dirty.value && !window.confirm("放弃尚未保存的修改并返回列表？"))) return;
  selection.value = "";
  error.value = "";
  notice.value = "";
}

function replace(row: ProposalCatalogEntry) {
  const index = entries.value.findIndex(item => item.id === row.id);
  if (index < 0) entries.value.push(row);
  else entries.value[index] = row;
}

function save() {
  return perform(async () => {
    if (!selection.value || !dirty.value || !usable.value) return;
    const saved = await api.save(selection.value, currentEntry.value?.revision ?? 0, content.value, ownership.value);
    replace(saved);
    original.value = signature();
    notice.value = "草稿已保存。";
  });
}

function publish(row: ProposalCatalogEntry) {
  return perform(async () => {
    if (row.scope === "OEM" || !row.draft || (row.id === selection.value && dirty.value)) return;
    const published = await api.publish(row.id, row.revision);
    replace(published);
    notice.value = '已发布。';
  });
}

function stop(row: ProposalCatalogEntry) {
  if (!window.confirm(`停用「${titleOf(row)}」？停用后桌面新方案将无法选择此记录。`)) return;
  return perform(async () => {
    replace(await api.stop(row.id, row.revision));
    notice.value = "已停用。";
  });
}

function remove(row: ProposalCatalogEntry) {
  if (!window.confirm(`删除「${titleOf(row)}」？请核对目标记录。`) ||
      !window.confirm(`确认删除「${titleOf(row)}」？已生成的项目文件保留。`)) return;
  return perform(async () => {
    await api.remove(row.id, row.revision);
    entries.value = entries.value.filter(item => item.id !== row.id);
    notice.value = "已删除。";
  });
}

function toggleVariant() {
  if (previewEnabled.value) {
    variantList.value = variantList.value.filter(variant => variant.level !== previewLevel.value || variant.format !== previewFormat.value);
  } else variantList.value.push({ level: previewLevel.value, format: previewFormat.value });
}

async function upload(event: Event, field: "logo" | "qrCode") {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 512 * 1024) {
    error.value = "请选择 512 KB 以内的 PNG 或 JPEG 图片。";
    return;
  }
  readingAsset.value = true;
  error.value = "";
  try {
    form.value[field] = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  } catch { error.value = "无法读取图片，请重新选择。"; }
  finally { readingAsset.value = false; }
}

watch(scope, value => {
  if (value === "OEM" && selection.value && !accounts.value.length && !busy.value) void perform(loadOwnership);
});
onMounted(refresh);
</script>

<template>
  <section class="proposal-catalog" :aria-label="title">
    <header class="proposal-header">
      <div>
        <p v-if="selection" class="proposal-breadcrumb">{{ title }} / {{ currentEntry ? '编辑' : '新建' }}</p>
        <h2 v-if="selection" id="proposal-catalog-title">{{ form.name || (companyMode ? '新建企业' : '新建模板组') }}</h2>
      </div>
      <button v-if="selection" data-proposal-list-back type="button" :disabled="busy || readingAsset" @click="back">返回列表</button>
      <button v-else type="button" :disabled="busy" @click="refresh">重新读取</button>
    </header>
    <p v-if="error" class="proposal-error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="busy && !loaded" role="status">正在读取资料…</p>

    <template v-if="loaded && !selection">
      <div class="proposal-toolbar">
        <label>名称或所属企业<input v-model="search" type="search" placeholder="输入名称或账号"></label>
        <label>归属<select v-model="scopeFilter"><option value="">全部来源</option><option value="PLATFORM">平台</option><option value="OEM">OEM</option></select></label>
        <label>状态<select v-model="statusFilter"><option value="">全部状态</option><option v-for="(label,key) in statusNames" :key="key" :value="key">{{ label }}</option></select></label>
        <template v-if="!companyMode">
          <label>档位<select v-model="levelFilter"><option value="">全部档位</option><option v-for="(label,key) in proposalLevels" :key="key" :value="key">{{ label }}</option></select></label>
          <label>格式<select v-model="formatFilter" name="proposal-format-filter"><option value="">全部格式</option><option v-for="(label,key) in proposalFormats" :key="key" :value="key">{{ label }}</option></select></label>
        </template>
        <button class="proposal-primary" :data-proposal-company-new="companyMode ? '' : undefined" type="button" :disabled="busy" @click="createEntry()">
          {{ companyMode ? '新建 OEM 企业' : '新建模板组' }}
        </button>
      </div>
      <div class="proposal-table" role="region" :aria-label="title" tabindex="0">
        <table>
          <thead><tr>
            <th scope="col">{{ companyMode ? '企业名称' : '模板组名称' }}</th>
            <template v-if="companyMode"><th scope="col">系统模板数量</th><th scope="col">定制模板数量</th></template>
            <th v-else scope="col">档位与格式</th>
            <th scope="col">所属账号</th><th scope="col">状态</th><th scope="col">操作</th>
          </tr></thead>
          <tbody><tr v-for="row in visibleRows" :key="row.id">
            <th scope="row">{{ titleOf(row) }}</th>
            <template v-if="companyMode"><td>{{ row.systemTemplateCount ?? '—' }}</td><td>{{ row.customTemplateCount ?? '—' }}</td></template>
            <td v-else><span v-for="variant in variantsOf(row)" :key="variant.level + variant.format" class="proposal-tag">{{ proposalLevels[variant.level] }} · {{ proposalFormats[variant.format] }}</span></td>
            <td>{{ accountName(row) }} <small v-if="row.scope === 'OEM'">OEM</small></td>
            <td>{{ statusNames[stateOf(row)] }}<small v-if="row.scope === 'OEM'">等待会员权益接入</small><small v-else-if="row.draft && row.current">有待发布草稿</small></td>
            <td><div class="proposal-actions">
              <button data-proposal-edit type="button" :disabled="busy" @click="choose(row.id)">编辑</button>
              <button type="button" :disabled="busy || row.scope === 'OEM' || !row.draft" @click="publish(row)">发布</button>
              <button type="button" :disabled="busy || stateOf(row) !== 'PUBLISHED'" @click="stop(row)" class="danger">停用</button>
              <button type="button" :disabled="busy" @click="remove(row)" class="danger">删除</button>
            </div></td>
          </tr></tbody>
        </table>
        <p v-if="!visibleRows.length" class="proposal-empty">暂无符合条件的记录。</p>
      </div>
    </template>

    <form v-else-if="selection" data-proposal-save @submit.prevent="save">
      <p class="proposal-release">
        <strong>{{ currentEntry ? statusNames[stateOf(currentEntry)] : '尚未保存' }}</strong>
        <span v-if="currentEntry?.current">已发布</span>
        <span v-if="scope === 'OEM'">会员功能开通后可以发布，目前可以先保存草稿。</span>
      </p>
      <fieldset class="proposal-fields" :disabled="busy || readingAsset">
        <label>{{ companyMode ? '企业名称' : '模板组名称' }}<input v-model="form.name" name="proposal-name" maxlength="200" required></label>
        <label v-if="!companyMode">使用范围
          <select v-model="scope" :disabled="!!currentEntry?.current">
            <option value="PLATFORM">平台</option><option value="OEM">OEM</option>
          </select>
        </label>
        <label v-if="scope === 'OEM'">所属账号
          <select v-model="owner" name="proposal-owner" :disabled="!!currentEntry?.current" required @change="companyId = ''">
            <option value="" disabled>请选择账户</option>
            <option v-if="owner && !accounts.some(account => account.userId === owner)" :value="owner">{{ owner }}</option>
            <option v-for="account in accounts" :key="account.userId" :value="account.userId">{{ account.displayName }}（{{ account.loginName }}）</option>
          </select>
        </label>
        <label v-if="scope === 'OEM' && !companyMode">所属企业
          <select v-model="companyId" required :disabled="!!currentEntry?.current || !owner">
            <option value="" disabled>请选择该账户的企业</option>
            <option v-for="row in ownedCompanies" :key="row.id" :value="row.id">{{ titleOf(row) }}</option>
          </select>
        </label>
        <template v-if="companyMode">
          <label>联系电话<input v-model="form.phone" type="tel" maxlength="80"></label>
          <label class="proposal-wide">企业简介<textarea v-model="form.introduction" rows="4" maxlength="5000"></textarea></label>
          <label>地址<input v-model="form.address" maxlength="500"></label>
          <label>网址<input v-model="form.website" type="url" placeholder="https://" maxlength="1000"></label>

          <div v-for="[field, label] in ([['logo', '企业 Logo'], ['qrCode', '社交账号二维码']] as const)" :key="field" class="proposal-asset">
            <label>{{ label }}<input type="file" accept="image/png,image/jpeg" @change="upload($event, field)"></label>
            <small>PNG 或 JPEG，最大 512 KB。</small>
            <template v-if="form[field]">
              <img :src="form[field]" :alt="label">
              <button type="button" @click="delete form[field]">移除{{ label }}</button>
            </template>
          </div>

          <section class="proposal-wide proposal-rows" aria-labelledby="proposal-cases">
            <h3 id="proposal-cases">企业案例</h3>
            <div v-for="(entry, index) in form.cases" :key="index" class="proposal-list-row">
              <label>案例 {{ index + 1 }} 名称<input v-model="entry.name" maxlength="200"></label>
              <label>案例 {{ index + 1 }} 简介<textarea v-model="entry.description" rows="2" maxlength="2000"></textarea></label>
              <button type="button" :aria-label="`移除案例 ${index + 1}`" @click="form.cases.splice(index, 1)">移除</button>
            </div>
            <button type="button" :disabled="form.cases.length >= 30" @click="form.cases.push({ name: '', description: '' })">添加案例</button>
          </section>

          <section class="proposal-wide proposal-rows" aria-labelledby="proposal-contacts">
            <h3 id="proposal-contacts">业务员名片</h3>
            <div v-for="(entry, index) in form.contacts" :key="index" class="proposal-list-row">
              <label>业务员 {{ index + 1 }} 姓名<input v-model="entry.name" maxlength="200"></label>
              <label>业务员 {{ index + 1 }} 电话<input v-model="entry.phone" type="tel" maxlength="80"></label>
              <button type="button" :aria-label="`移除业务员 ${index + 1}`" @click="form.contacts.splice(index, 1)">移除</button>
            </div>
            <button type="button" :disabled="form.contacts.length >= 30" @click="form.contacts.push({ name: '', phone: '' })">添加业务员</button>
          </section>

        </template>
      </fieldset>
      <section v-if="!companyMode" class="proposal-preview-panel" aria-label="模板版式">
        <div class="proposal-toolbar">
          <label>预览档位<select v-model="previewLevel" name="proposal-preview-level"><option v-for="(label,key) in proposalLevels" :key="key" :value="key">{{ label }}</option></select></label>
          <label>预览格式<select v-model="previewFormat" name="proposal-preview-format"><option v-for="(label,key) in proposalFormats" :key="key" :value="key">{{ label }}</option></select></label>
          <button type="button" :disabled="busy" @click="toggleVariant">{{ previewEnabled ? '从组内移除此版式' : '将此版式加入模板组' }}</button>
        </div>
        <ProposalCatalogPreview :title="form.name" :level="previewLevel" :format="previewFormat" />
      </section>
      <div class="proposal-actions">
        <button class="proposal-primary" type="submit" :disabled="busy || readingAsset || !dirty || !usable">保存草稿</button>
        <button data-proposal-publish type="button" :disabled="busy || readingAsset || scope === 'OEM' || !currentEntry?.draft || dirty" @click="currentEntry && publish(currentEntry)">发布草稿</button>
        <small v-if="dirty">保存草稿后可以发布平台资料。</small>
      </div>
    </form>
  </section>
</template>

<style scoped>
.proposal-catalog { display:grid; gap:1rem; padding:1.25rem; border:1px solid var(--yhc-line); border-radius:var(--yhc-radius-card); background:var(--yhc-surface); }
.proposal-header,.proposal-toolbar,.proposal-actions,.proposal-release { display:flex; flex-wrap:wrap; align-items:center; gap:.55rem; }
.proposal-header { justify-content:space-between; }
.proposal-header h2,.proposal-header p,.proposal-release,.proposal-rows h3,.proposal-empty { margin:0; }
.proposal-header h2 { margin-block-end:.35rem; }
.proposal-breadcrumb,.proposal-catalog small { color:var(--yhc-text-muted); }
.proposal-breadcrumb { font-size:.82rem; }
.proposal-error { color:var(--yhc-danger,#a42727); }
.proposal-toolbar { align-items:end; }
.proposal-toolbar label,.proposal-fields label { display:grid; gap:.35rem; min-width:0; }
.proposal-catalog :is(input,select,textarea,button) { font:inherit; color:var(--yhc-text); border:1px solid var(--yhc-control-line); border-radius:var(--yhc-radius-control); padding:.45rem .6rem; background:var(--yhc-surface); }
.proposal-catalog button { cursor:pointer; min-block-size:2.35rem; }
.proposal-catalog button:disabled { opacity:.5; cursor:default; }
.proposal-catalog button.proposal-primary { background:var(--yhc-blue-action); color:white; border-color:var(--yhc-blue-action); }
.proposal-catalog :is(button,input,textarea,select):focus-visible { outline:2px solid var(--yhc-blue-action); outline-offset:2px; }
.proposal-table { overflow:auto; border:1px solid var(--yhc-line); border-radius:var(--yhc-radius-card); }
table { width:100%; min-width:46rem; border-collapse:collapse; text-align:left; }
thead { background:var(--yhc-paper); }
td,th { padding:.7rem .75rem; border-block-end:1px solid var(--yhc-line); vertical-align:top; }
td small { display:block; margin-top:.25rem; }
.proposal-tag { display:inline-block; margin:.1rem; padding:.12rem .4rem; border-radius:.3rem; background:var(--yhc-paper); font-size:.85rem; }
.proposal-empty { padding:1rem; color:var(--yhc-text-muted); }
form,.proposal-asset,.proposal-rows,.proposal-preview-panel { display:grid; gap:.8rem; }
.proposal-fields,.proposal-list-row { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.75rem; }
.proposal-fields { padding:0; margin:0; border:0; min-inline-size:0; }
.proposal-fields input,.proposal-fields textarea { min-width:0; width:100%; box-sizing:border-box; }
.proposal-wide { grid-column:1/-1; }
.proposal-asset img { width:6rem; height:6rem; object-fit:contain; }
.proposal-rows,.proposal-preview-panel { padding-block:.75rem; border-block-start:1px solid var(--yhc-line); }
.proposal-list-row { grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) auto; align-items:end; }
.proposal-rows button,.proposal-asset button { justify-self:start; }
@media(max-width:46rem) { .proposal-fields,.proposal-list-row { grid-template-columns:minmax(0,1fr); } }
</style>
