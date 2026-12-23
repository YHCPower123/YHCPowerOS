<script setup lang="ts">
import { computed, ref } from "vue";
import { CatalogApiError, catalogAction, countryForFormalPriceArea, createCatalogDraft, deleteTouCurrentExact, fetchTouEffectiveYear, getAdminCatalog, getCatalogValidation, listAdminCatalog, previewTouV4CurrentDelete, previewTouV4MonthlyStop, stopTouMonthly, updateCatalogDraft, type CatalogIssue, type CatalogRecord, type TouEffectiveMonth, type TouV4DeletePreview, type TouV4StopPreview } from "../api/catalog";
import type { TouMinutePeriod } from "../lib/touMatrixProjection";
import TouReviewMatrix from "./catalog-import/TouReviewMatrix.vue";

const props = defineProps<{ actorId: string }>();
type AreaOption = { objectId: string; releaseId: string; label: string; version: number };
type EditableSource = { sourceId: string; sourceTypeCode: string; locator: string; version?: string; sha256?: string };
const newSource = (): EditableSource => ({ sourceId: crypto.randomUUID(), sourceTypeCode: "MANUAL", locator: "" });
const areas = ref<AreaOption[]>([]);
const geoRecords = ref<readonly CatalogRecord[]>([]);
const records = ref<readonly CatalogRecord[]>([]);
const selectedAreaId = ref("");
const selectedMonth = ref<number | null>(null);
const effectiveMonth = ref("");
const displayName = ref("");
const userCategory = ref("");
const userType = ref("");
const billingMode = ref("");
const voltageLevel = ref("");
const sources = ref<EditableSource[]>([newSource()]);
const periods = ref<TouMinutePeriod[]>([]);
const editingReleaseId = ref("");
const editingObjectId = ref("");
const message = ref("");
const busy = ref(false);
const issues = ref<readonly CatalogIssue[]>([]);
const detailRecord = ref<CatalogRecord | null>(null);
const statusYear = ref<number>(new Date().getFullYear());
const formalMonths = ref<readonly TouEffectiveMonth[]>([]);
const formalStatusError = ref("");
const operation = ref<"stop" | "delete" | null>(null);
const operationRecord = ref<CatalogRecord | null>(null);
const operationMonth = ref("");
const unlockSecret = ref("");
const acknowledged = ref(false);
const operationPreview = ref<TouV4StopPreview | TouV4DeletePreview | null>(null);
const operationMessage = ref("");
const area = computed(() => areas.value.find(item => item.objectId === selectedAreaId.value));
const exceptionRecords = computed(() => records.value.filter(item => item.release.schemaVersion === "4.0.0"));
const canSave = computed(() => Boolean(props.actorId && area.value && effectiveMonth.value && displayName.value.trim()
  && userCategory.value.trim() && userType.value.trim() && billingMode.value.trim()
  && voltageLevel.value.trim() && sources.value.length && sources.value.every(source => source.sourceTypeCode.trim() && source.locator.trim())));

async function load() {
  if (!props.actorId) return;
  busy.value = true; message.value = "";
  try {
    const [geo, tou] = await Promise.all([listAdminCatalog("geo-grid", props.actorId), listAdminCatalog("tou-plans", props.actorId)]);
    geoRecords.value = geo;
    const latest = new Map<string, AreaOption>();
    for (const item of geo) {
      if (item.release.categoryCode !== "PRICE_AREA" || item.release.status !== "PUBLISHED") continue;
      const objectId = String(item.release.objectId);
      const candidate = { objectId, releaseId: String(item.release.releaseId), version: Number(item.release.version), label: String(item.data.displayName ?? item.data.priceAreaCode ?? objectId) };
      if (candidate.version >= (latest.get(objectId)?.version ?? -1)) latest.set(objectId, candidate);
    }
    areas.value = [...latest.values()].sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    records.value = tou;
  } catch (error) { message.value = error instanceof Error ? error.message : "读取失败"; }
  finally { busy.value = false; }
}
function resetDraft() {
  selectedAreaId.value = ""; effectiveMonth.value = ""; displayName.value = "";
  userCategory.value = ""; userType.value = ""; billingMode.value = ""; voltageLevel.value = "";
  sources.value = [newSource()]; periods.value = []; editingReleaseId.value = ""; editingObjectId.value = "";
  issues.value = [];
}
function payload() {
  if (!area.value) throw new Error("请选择已发布的实际电价区域。");
  return {
    categoryCode: "TOU_PLAN", objectId: editingObjectId.value || null,
    scopeType: "GLOBAL", ownerOemId: null,
    validFrom: `${effectiveMonth.value}-01T00:00:00+08:00`, validTo: null,
    sourceRefs: sources.value.map(source => ({ ...source, sourceTypeCode: source.sourceTypeCode.trim(), locator: source.locator.trim() })),
    data: { priceAreaObjectId: area.value.objectId, priceAreaReleaseId: area.value.releaseId,
      displayName: displayName.value.trim(), userCategory: userCategory.value.trim(),
      userType: userType.value.trim(), billingMode: billingMode.value.trim(),
      voltageLevel: voltageLevel.value.trim(), periods: periods.value },
  };
}
async function save() {
  if (!canSave.value || busy.value) return;
  busy.value = true; message.value = ""; issues.value = [];
  try {
    const value = payload();
    const saved = editingReleaseId.value
      ? await updateCatalogDraft("tou-plans", editingReleaseId.value, value, props.actorId)
      : await createCatalogDraft("tou-plans", value, props.actorId, "4.0.0");
    editingReleaseId.value = String(saved.release.releaseId);
    editingObjectId.value = String(saved.release.objectId);
    records.value = await listAdminCatalog("tou-plans", props.actorId);
    message.value = "分类组合例外草稿已保存；请核对后发布。";
  } catch (error) {
    issues.value = error instanceof CatalogApiError ? error.issues : [];
    message.value = error instanceof Error ? error.message : "保存失败";
  } finally { busy.value = false; }
}
function edit(record: CatalogRecord) {
  if (record.release.status !== "DRAFT") return;
  editingReleaseId.value = String(record.release.releaseId);
  editingObjectId.value = String(record.release.objectId);
  selectedAreaId.value = String(record.data.priceAreaObjectId);
  effectiveMonth.value = new Date(String(record.release.validFrom)).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" }).slice(0, 7);
  displayName.value = String(record.data.displayName ?? "");
  userCategory.value = String(record.data.userCategory ?? "");
  userType.value = String(record.data.userType ?? "");
  billingMode.value = String(record.data.billingMode ?? "");
  voltageLevel.value = String(record.data.voltageLevel ?? "");
  const originalSources = (record.release.sourceRefs as Record<string, unknown>[] | undefined) ?? [];
  sources.value = originalSources.length ? originalSources.map(source => ({
    sourceId: String(source.sourceId), sourceTypeCode: String(source.sourceTypeCode), locator: String(source.locator),
    ...(source.version ? { version: String(source.version) } : {}), ...(source.sha256 ? { sha256: String(source.sha256) } : {}),
  })) : [newSource()];
  periods.value = (record.data.periods as TouMinutePeriod[] | undefined) ?? [];
  message.value = "正在编辑草稿；正式发布记录不会原地修改。";
}
async function publish(record: CatalogRecord) {
  if (!window.confirm(`确认发布分类组合例外：${String(record.data.displayName)}？`)) return;
  busy.value = true; message.value = "";
  try {
    const validation = await getCatalogValidation("tou-plans", String(record.release.releaseId), props.actorId);
    issues.value = validation;
    if (validation.some(item => item.severity === "BLOCK")) { message.value = "存在阻断项，未发布。"; return; }
    await catalogAction("tou-plans", String(record.release.releaseId), "publish", props.actorId);
    if (editingReleaseId.value === String(record.release.releaseId)) resetDraft();
    records.value = await listAdminCatalog("tou-plans", props.actorId);
    message.value = "分类组合例外已发布。";
  } catch (error) { message.value = error instanceof Error ? error.message : "发布失败"; }
  finally { busy.value = false; }
}
async function viewDetail(record: CatalogRecord) {
  if (busy.value) return;
  busy.value = true; detailRecord.value = null; formalMonths.value = []; formalStatusError.value = ""; message.value = "";
  try {
    detailRecord.value = await getAdminCatalog("tou-plans", String(record.release.releaseId), props.actorId);
    statusYear.value = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric" }).format(new Date(String(detailRecord.value.release.validFrom))));
    await refreshFormalStatus();
  }
  catch (error) { message.value = error instanceof Error ? error.message : "读取例外详情失败"; }
  finally { busy.value = false; }
}
async function refreshFormalStatus() {
  if (!detailRecord.value || !Number.isInteger(statusYear.value) || statusYear.value < 2023 || statusYear.value > 2100) return;
  formalMonths.value = []; formalStatusError.value = "";
  const data = detailRecord.value.data;
  const countryCode = countryForFormalPriceArea(geoRecords.value, String(data.priceAreaObjectId));
  if (!countryCode) { formalStatusError.value = "无法从正式地区归属确定该电价区域的国家；已停止查询。"; return; }
  try {
    const year = await fetchTouEffectiveYear(String(data.priceAreaObjectId), statusYear.value, countryCode, fetch, undefined, {
      userCategory: String(data.userCategory), userType: String(data.userType),
      billingMode: String(data.billingMode), voltageLevel: String(data.voltageLevel),
    });
    formalMonths.value = year.months;
  } catch (error) { formalStatusError.value = error instanceof Error ? error.message : "查询按月适用状态失败"; }
}
function closeOperation() {
  operation.value = null; operationRecord.value = null; operationPreview.value = null;
  operationMonth.value = ""; unlockSecret.value = ""; acknowledged.value = false;
  operationMessage.value = "";
}
function openOperation(record: CatalogRecord, kind: "stop" | "delete") {
  closeOperation(); operationRecord.value = record; operation.value = kind;
  operationMonth.value = new Date(String(record.release.validFrom)).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" }).slice(0, 7);
}
async function previewOperation() {
  if (!operationRecord.value || !operation.value || !unlockSecret.value || busy.value) return;
  busy.value = true; operationMessage.value = ""; operationPreview.value = null; acknowledged.value = false;
  try {
    const releaseId = String(operationRecord.value.release.releaseId);
    operationPreview.value = operation.value === "stop"
      ? await previewTouV4MonthlyStop(releaseId, operationMonth.value, props.actorId, unlockSecret.value)
      : await previewTouV4CurrentDelete(releaseId, props.actorId, unlockSecret.value);
    if (operationPreview.value.blocked) operationMessage.value = "所选操作被正式目录阻断；不会修改数据。";
  } catch (error) { operationMessage.value = error instanceof Error ? error.message : "预览失败"; }
  finally { busy.value = false; }
}
async function confirmOperation() {
  if (!operationRecord.value || !operation.value || !operationPreview.value || operationPreview.value.blocked || !acknowledged.value || busy.value) return;
  const releaseId = String(operationRecord.value.release.releaseId);
  if (operationPreview.value.targetReleaseId !== releaseId ||
    (operation.value === "stop" && (operationPreview.value as TouV4StopPreview).effectiveMonth !== operationMonth.value)) return;
  busy.value = true; operationMessage.value = "";
  try {
    if (operation.value === "stop") await stopTouMonthly(releaseId, operationMonth.value, operationPreview.value.fingerprint, props.actorId, unlockSecret.value);
    else await deleteTouCurrentExact(releaseId, operationPreview.value.fingerprint, props.actorId, unlockSecret.value);
    const completed = operation.value === "stop" ? "已按月停用，正式查询不回退旧例外。" : "已永久删除，正式查询不回退旧例外。";
    closeOperation(); message.value = completed;
    try { records.value = await listAdminCatalog("tou-plans", props.actorId); }
    catch { message.value = `${completed} 列表刷新失败，请重新读取。`; }
  } catch (error) { operationMessage.value = error instanceof Error ? error.message : "操作失败，请重新预览。"; operationPreview.value = null; acknowledged.value = false; unlockSecret.value = ""; }
  finally { busy.value = false; }
}
</script>

<template>
  <section class="boundary tou-exact-editor" aria-label="分类组合例外分时时段">
    <h3>分类组合例外</h3>
    <p>区域通用时段保持不变。仅当用电分类、购电类型、计价方式、电压等级四项同时命中，才使用此例外；其他组合仍使用区域通用时段。</p>
    <button type="button" :disabled="busy || !actorId" @click="load">读取正式区域与例外</button>
    <p v-if="message" role="status">{{ message }}</p>
    <ul v-if="issues.length"><li v-for="item in issues" :key="`${item.code}:${item.fieldPath}`">{{ item.severity }} · {{ item.message }}</li></ul>
    <button type="button" :disabled="busy" @click="resetDraft">新建例外</button>
    <form class="editor editor--wide" @submit.prevent="save">
      <label>实际电价区域<select v-model="selectedAreaId" required><option value="">待选择</option><option v-for="option in areas" :key="option.objectId" :value="option.objectId">{{ option.label }}</option></select></label>
      <label>生效月份<input v-model="effectiveMonth" type="month" required /></label>
      <label>显示名称<input v-model="displayName" required /></label>
      <label>用电分类<input v-model="userCategory" required placeholder="工商业用电" /></label>
      <label>购电类型<input v-model="userType" required placeholder="常规代理购电" /></label>
      <label>计价方式<input v-model="billingMode" required placeholder="单一制" /></label>
      <label>电压等级<input v-model="voltageLevel" required placeholder="1-10千伏" /></label>
      <fieldset class="span"><legend>来源</legend><div v-for="(source, index) in sources" :key="source.sourceId">
        <label>来源类型<input v-model="source.sourceTypeCode" required /></label>
        <label>来源定位<input v-model="source.locator" required placeholder="公告或人工核定资料位置" /></label>
        <label>版本或日期<input v-model="source.version" /></label>
        <label>文件校验码<input v-model="source.sha256" /></label>
        <button type="button" :disabled="sources.length === 1" @click="sources.splice(index, 1)">移除来源</button>
      </div><button type="button" @click="sources.push(newSource())">新增来源</button></fieldset>
      <label>矩阵显示月份<select v-model="selectedMonth"><option :value="null">全年</option><option v-for="month in 12" :key="month" :value="month">{{ month }}月</option></select></label>
      <div class="span"><TouReviewMatrix :periods="periods" :editable="true" :selected-month="selectedMonth" @update:periods="periods = $event" /></div>
      <button type="submit" :disabled="busy || !canSave">{{ editingReleaseId ? '更新例外草稿' : '保存例外草稿' }}</button>
    </form>
    <h4>已有例外</h4>
    <ul><li v-for="record in exceptionRecords" :key="String(record.release.releaseId)">
      {{ record.data.displayName }} · {{ record.data.userCategory }} / {{ record.data.userType }} / {{ record.data.billingMode }} / {{ record.data.voltageLevel }} · {{ record.release.status === 'PUBLISHED' ? '已发布记录（当前适用状态按月查询）' : record.release.status }}
      <button type="button" data-action="view-v4-detail" :disabled="busy" @click="viewDetail(record)">查看来源与时段</button>
      <button v-if="record.release.status === 'DRAFT'" type="button" :disabled="busy" @click="edit(record)">编辑</button>
      <button v-if="record.release.status === 'DRAFT'" type="button" :disabled="busy" @click="publish(record)">发布</button>
      <button v-if="record.release.status === 'PUBLISHED'" data-action="open-v4-stop" type="button" :disabled="busy" @click="openOperation(record, 'stop')">按月停用</button>
      <button v-if="record.release.status === 'PUBLISHED'" data-action="open-v4-delete" type="button" :disabled="busy" @click="openOperation(record, 'delete')">永久删除</button>
    </li></ul>
    <aside v-if="detailRecord" class="boundary" aria-label="分类组合例外详情">
      <h4>{{ detailRecord.data.displayName }} · 精确来源与时段</h4>
      <p>正式记录：<code>{{ detailRecord.release.releaseId }}</code> · {{ detailRecord.release.status }} · 生效 {{ detailRecord.release.validFrom }}</p>
      <p>实际电价区域：{{ detailRecord.data.priceAreaObjectId }}；分类：{{ detailRecord.data.userCategory }} / {{ detailRecord.data.userType }} / {{ detailRecord.data.billingMode }} / {{ detailRecord.data.voltageLevel }}</p>
      <h5>来源</h5>
      <ul><li v-for="source in (detailRecord.release.sourceRefs as Record<string, unknown>[] ?? [])" :key="String(source.sourceId)">{{ source.sourceTypeCode }} · {{ source.locator }} · {{ source.version ?? '无版本' }} · SHA-256 {{ source.sha256 ?? '无摘要' }}</li></ul>
      <h5>时段（原值）</h5>
      <table><thead><tr><th>月份</th><th>日类型</th><th>开始分钟</th><th>结束分钟</th><th>价格档</th><th>顺序</th></tr></thead>
        <tbody><tr v-for="(period, index) in (detailRecord.data.periods as TouMinutePeriod[] ?? [])" :key="index"><td>{{ period.month }}</td><td>{{ period.dayTypeCode }}</td><td>{{ period.startMinute }}</td><td>{{ period.endMinute }}</td><td>{{ period.tierCode }}</td><td>{{ period.order }}</td></tr></tbody>
      </table>
      <h5>按月正式适用状态（以正式查询为准）</h5>
      <label>查询年度<input v-model.number="statusYear" type="number" min="2023" max="2100" @input="formalMonths = []" /></label>
      <button type="button" :disabled="busy" @click="refreshFormalStatus">查询正式适用状态</button>
      <p v-if="formalStatusError" role="alert">{{ formalStatusError }}</p>
      <ul v-if="formalMonths.length"><li v-for="entry in formalMonths" :key="entry.simulationMonth">
        {{ entry.simulationMonth }} · {{ entry.status === 'STOPPED' ? '已停用，不回退区域通用' : entry.status === 'MISSING' ? '无正式数据' : entry.releaseId === detailRecord.release.releaseId ? '此例外当前适用' : '其他正式记录适用' }}
      </li></ul>
      <button type="button" @click="detailRecord = null; formalMonths = []">关闭详情</button>
    </aside>
    <aside v-if="operation && operationRecord" class="boundary" aria-label="分类组合例外操作">
      <h4>{{ operation === 'stop' ? '按月停用' : '永久删除' }} · {{ operationRecord.data.displayName }}</h4>
      <p>精确正式记录：<code>{{ operationRecord.release.releaseId }}</code></p>
      <p>分类：{{ operationRecord.data.userCategory }} / {{ operationRecord.data.userType }} / {{ operationRecord.data.billingMode }} / {{ operationRecord.data.voltageLevel }}</p>
      <label v-if="operation === 'stop'">停用月份<input v-model="operationMonth" type="month" required @input="operationPreview = null; acknowledged = false" /></label>
      <label>删除密码<input v-model="unlockSecret" type="password" autocomplete="off" @input="operationPreview = null; acknowledged = false" /></label>
      <button type="button" :disabled="busy || !unlockSecret || (operation === 'stop' && !operationMonth)" @click="previewOperation">查看影响</button>
      <p v-if="operationMessage" role="alert">{{ operationMessage }}</p>
      <div v-if="operationPreview">
        <p>区域 ID：{{ operationPreview.targetPriceAreaObjectId }}；生效后续版本：{{ operationPreview.nextFormalValidFrom ?? '无' }}</p>
        <template v-if="operation === 'delete'">
          <p>关联正式价格 {{ (operationPreview as TouV4DeletePreview).dependencies.length }} 条；发布 {{ (operationPreview as TouV4DeletePreview).reviewReleases.length }} 条；审核候选 {{ (operationPreview as TouV4DeletePreview).reviewCandidates.length }} 条；V5 关联 {{ (operationPreview as TouV4DeletePreview).v5Memberships.length }} 条。</p>
          <div v-if="(operationPreview as TouV4DeletePreview).dependencies.length">
            <strong>以下关联价格记录将一并物理删除，请逐条核对：</strong>
            <table><thead><tr><th>Release ID</th><th>实际电价区域</th><th>账期</th><th>用电分类</th><th>购电类型</th><th>计价方式</th><th>电压等级</th></tr></thead>
              <tbody><tr v-for="dependency in (operationPreview as TouV4DeletePreview).dependencies" :key="String(dependency.releaseId)">
                <td><code>{{ dependency.releaseId }}</code></td><td>{{ dependency.priceAreaObjectId ?? '—' }}</td><td>{{ dependency.billingPeriod ?? '—' }}</td><td>{{ dependency.userCategory ?? '—' }}</td><td>{{ dependency.userType ?? '—' }}</td><td>{{ dependency.billingMode ?? '—' }}</td><td>{{ dependency.voltageLevel ?? '—' }}</td>
              </tr></tbody>
            </table>
          </div>
          <details v-if="(operationPreview as TouV4DeletePreview).reviewReleases.length || (operationPreview as TouV4DeletePreview).reviewCandidates.length || (operationPreview as TouV4DeletePreview).v5Memberships.length">
            <summary>其他受影响的审核与目录引用</summary>
            <pre>{{ JSON.stringify({ reviewReleases: (operationPreview as TouV4DeletePreview).reviewReleases, reviewCandidates: (operationPreview as TouV4DeletePreview).reviewCandidates, v5Memberships: (operationPreview as TouV4DeletePreview).v5Memberships }, null, 2) }}</pre>
          </details>
          <p v-if="(operationPreview as TouV4DeletePreview).blockedReasons.length">阻断原因：{{ (operationPreview as TouV4DeletePreview).blockedReasons.join('、') }}</p>
        </template>
        <p v-if="operationPreview.blocked">当前正式记录不能执行此操作。</p>
        <label v-else><input v-model="acknowledged" type="checkbox" />我已核对目标和影响，确认{{ operation === 'stop' ? '从所选月份停用' : '永久删除此记录及其依赖' }}。</label>
        <button type="button" :disabled="busy || operationPreview.blocked || !acknowledged" @click="confirmOperation">确认{{ operation === 'stop' ? '停用' : '永久删除' }}</button>
      </div>
      <button type="button" @click="closeOperation">关闭</button>
    </aside>
  </section>
</template>
