<script setup lang="ts">
import { ref } from "vue";
import { CatalogApiError, getAdminCatalog, getCatalogValidation, listAdminCatalog, type CatalogIssue, type CatalogRecord } from "../api/catalog";
import CatalogIssueList from "../components/CatalogIssueList.vue";
import TouExactExceptionEditor from "../components/TouExactExceptionEditor.vue";
import TouAreaPlanEditor from "../components/TouAreaPlanEditor.vue";
import { getOrCreateLocalAuditActor } from "../lib/localAuditActor";

const actorId = ref(getOrCreateLocalAuditActor());
const records = ref<readonly CatalogRecord[]>([]);
const selectedDetail = ref<CatalogRecord | null>(null);
const issues = ref<readonly CatalogIssue[]>([]);
const busy = ref(false);

async function run(task: () => Promise<void>) {
  busy.value = true;
  issues.value = [];
  try { await task(); }
  catch (error) {
    issues.value = error instanceof CatalogApiError
      ? (error.issues.length ? error.issues : [{ severity: "BLOCK", code: error.code, message: error.message, fieldPath: "/" }])
      : [{ severity: "BLOCK", code: "REQUEST_FAILED", message: error instanceof Error ? error.message : "读取失败。", fieldPath: "/" }];
  } finally { busy.value = false; }
}
async function load() {
  await run(async () => {
    records.value = (await listAdminCatalog("tou-plans", actorId.value))
      .filter(record => record.release.schemaVersion !== "4.0.0");
  });
}
async function view(record: CatalogRecord) {
  await run(async () => {
    selectedDetail.value = await getAdminCatalog("tou-plans", String(record.release.releaseId), actorId.value);
  });
}
async function validate(record: CatalogRecord) {
  await run(async () => {
    issues.value = await getCatalogValidation("tou-plans", String(record.release.releaseId), actorId.value);
  });
}
</script>

<template>
  <section class="catalog-view">
    <header><p class="eyebrow">TOU PLAN</p><h2>分时时段</h2>
      <p>区域通用时段按实际电价区域和生效月份维护；分类组合例外单独保留。跨午夜时段拆分录入，覆盖不足按 WARNING 呈现。</p>
    </header>
    <aside class="boundary">
      <strong>历史记录只读</strong>
      <span>V1 旧版记录不作为当前正式分时时段；本页旧版表单已移除。下方可新增 V3 区域通用后续生效段；单月停用仍使用基础数据页。覆盖不足 12 个月不构成全局阻断。</span>
    </aside>
    <div class="toolbar"><label>审计引用 UUID<input v-model.trim="actorId" required /></label>
      <button type="button" :disabled="busy || !actorId" @click="load">读取版本</button>
    </div>
    <CatalogIssueList :issues="issues" />
    <aside v-if="selectedDetail" class="boundary">
      <strong>精确 Release 详情</strong>
      <span>{{ selectedDetail.release.categoryCode }} · {{ selectedDetail.release.releaseId }} · {{ selectedDetail.release.validFrom }} → {{ selectedDetail.release.validTo || "持续有效" }} · 来源 {{ (selectedDetail.release.sourceRefs as unknown[] ?? []).length }} 项</span>
      <ul class="detail-sources"><li v-for="source in (selectedDetail.release.sourceRefs as Record<string, unknown>[] ?? [])" :key="String(source.sourceId)">
        <code>{{ source.sourceTypeCode }} · {{ source.locator }} · {{ source.version || "无版本" }} · {{ source.sha256 || "无摘要" }}</code>
      </li></ul>
      <dl class="detail-fields"><template v-for="(value, key) in selectedDetail.data" :key="String(key)">
        <dt>{{ key }}</dt><dd><code>{{ typeof value === "object" ? JSON.stringify(value) : value }}</code></dd>
      </template></dl>
    </aside>
    <div class="records"><article v-for="record in records" :key="String(record.release.releaseId)">
      <div><strong>{{ record.data.displayName }}</strong><small>v{{ record.release.version }} · {{ record.release.status }}</small><code>{{ record.release.releaseId }}</code></div>
      <div class="actions">
        <button type="button" @click="view(record)">查看详情</button>
        <button type="button" @click="validate(record)">查看校验</button>
        <span v-if="record.release.schemaVersion === '3.0.0' && record.release.status === 'PUBLISHED'">按月停用：返回基础数据页选择正式月份并查看影响</span>
      </div>
    </article><p v-if="!records.length" class="empty">尚未读取或没有记录。</p></div>
  </section>
  <TouAreaPlanEditor :actor-id="actorId" />
  <TouExactExceptionEditor :actor-id="actorId" />
</template>
