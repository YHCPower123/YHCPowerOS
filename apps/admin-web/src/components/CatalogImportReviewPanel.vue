<script setup lang="ts">
import { computed, ref } from "vue";
import { listCatalogImportCandidates, type CatalogImportCandidateSummary, type CatalogImportClassification, type CatalogImportIssueSeverity, type CatalogImportSummary, type CatalogImportType } from "../api/catalogImport";

const props = defineProps<{ actorId: string; catalogType: CatalogImportType }>();
const classification = ref<CatalogImportClassification | "">("");
const issueSeverity = ref<CatalogImportIssueSeverity | "">("");
const provinceCode = ref(""); const gridAreaCode = ref("");
const items = ref<readonly CatalogImportCandidateSummary[]>([]); const summary = ref<CatalogImportSummary | null>(null);
const selected = ref<CatalogImportCandidateSummary | null>(null); const busy = ref(false); const error = ref("");
const filters = computed(() => ({ targetCatalogType: props.catalogType, classification: classification.value, provinceCode: provinceCode.value.trim(), gridAreaCode: gridAreaCode.value.trim(), issueSeverity: issueSeverity.value }));
async function load() { busy.value = true; error.value = ""; selected.value = null; try { const page = await listCatalogImportCandidates(filters.value, props.actorId); items.value = page.items; summary.value = page.summary; } catch (reason) { error.value = reason instanceof Error ? reason.message : "审查区请求失败。"; } finally { busy.value = false; } }
function count(state: CatalogImportClassification) { return summary.value?.classificationCounts[state] ?? 0; }
</script>

<template>
  <section class="import-review">
    <header><p class="eyebrow">NATIONAL REVIEW STAGING</p><h3>全国基础数据审查区</h3><p>展示已提供的全国候选及真实缺口；只供审查，不进入正式计算，不自动发布。</p></header>
    <div class="review-counts"><strong>VERIFIED_PUBLISHABLE {{ count("VERIFIED_PUBLISHABLE") }}</strong><strong>PENDING_REVIEW {{ count("PENDING_REVIEW") }}</strong><strong>MISSING {{ count("MISSING") }}</strong></div>
    <div class="toolbar review-filters"><label>状态<select v-model="classification"><option value="">全部</option><option>VERIFIED_PUBLISHABLE</option><option>PENDING_REVIEW</option><option>MISSING</option></select></label><label>问题级别<select v-model="issueSeverity"><option value="">全部</option><option>BLOCK</option><option>WARNING</option><option>INFO</option></select></label><label>地区代码<input v-model.trim="provinceCode" placeholder="例如 44" /></label><label>电网代码<input v-model.trim="gridAreaCode" placeholder="例如 hebei-jibei" /></label><button :disabled="busy || !actorId" @click="load">读取全国审查数据</button></div>
    <p v-if="error" class="empty">{{ error }}</p>
    <div class="records review-records"><article v-for="item in items" :key="item.candidateId"><div><strong>{{ item.regionDisplayName }}</strong><small>{{ item.provinceCode || "全国" }} · {{ item.gridAreaCode || "无电网限定" }} · {{ item.classification }}</small><code>{{ item.sourceVersion }}</code><span v-if="item.highestIssueSeverity">{{ item.highestIssueSeverity }}</span></div><div class="actions"><button @click="selected = item">查看候选摘要</button></div></article><p v-if="!items.length" class="empty">尚未读取或当前筛选没有候选。</p></div>
    <aside v-if="selected" class="boundary review-detail"><strong>{{ selected.regionDisplayName }} · {{ selected.classification }}</strong><span>版本或日期 {{ selected.sourceVersion }}</span><span>审核状态 {{ selected.reviewState }}</span><span>查看范围 {{ selected.scopeLabel }}</span></aside>
  </section>
</template>

<style scoped>
.import-review {
  margin: 1.25rem 0 2rem;
  padding: clamp(1rem, 2vw, 1.5rem);
  background: var(--yhc-surface);
  border: 1px solid var(--yhc-line);
  border-left: .35rem solid var(--yhc-blue-600);
  border-radius: var(--yhc-radius-card);
  box-shadow: var(--yhc-shadow-card);
}

.import-review > header { margin-bottom: 1rem; }
.import-review h3 { margin: .15rem 0 .4rem; font-size: clamp(1.25rem, 2vw, 1.7rem); }
.import-review header > p:last-child { margin: 0; color: var(--muted); line-height: 1.65; }
.review-counts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .7rem; margin-bottom: 1rem; }
.review-counts strong { padding: .8rem; color: var(--yhc-text); background: var(--yhc-paper); border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); font: 700 .76rem/1.4 var(--yhc-font-mono); overflow-wrap: anywhere; }
.review-counts strong:nth-child(1) { border-top: .2rem solid var(--yhc-success); }
.review-counts strong:nth-child(2) { border-top: .2rem solid var(--yhc-warning); }
.review-counts strong:nth-child(3) { border-top: .2rem solid var(--yhc-danger); }
.review-filters { margin-bottom: 1rem; padding: .8rem; background: var(--soft); }
.review-filters select { width: 100%; padding: .68rem .75rem; color: var(--yhc-text); background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.review-records { max-height: 36rem; overflow: auto; overscroll-behavior: contain; }
.review-records article > div:first-child { min-width: 0; }
.review-records code, .review-records span { overflow-wrap: anywhere; }
.review-records span { display: block; margin-top: .35rem; color: var(--yhc-danger); font-size: .76rem; line-height: 1.5; }
.review-detail { display: grid; align-items: start; }
.review-detail details { width: 100%; }
.review-detail summary { cursor: pointer; font-weight: 700; }
.review-detail pre { max-height: 28rem; padding: .8rem; overflow: auto; color: #dceafa; background: var(--yhc-navy-950); border-radius: var(--yhc-radius-control); font: .72rem/1.55 var(--yhc-font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }

@media (max-width: 52rem) {
  .review-counts { grid-template-columns: 1fr; }
  .review-filters { align-items: stretch; flex-direction: column; }
}
</style>
