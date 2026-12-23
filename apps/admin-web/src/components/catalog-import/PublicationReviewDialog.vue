<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import type { CatalogImportCandidate, CatalogPublicationPreview } from "../../api/catalogImport";

const props = withDefaults(defineProps<{ candidate: CatalogImportCandidate; preview: CatalogPublicationPreview; busy: boolean; preflightCurrent?: boolean; monthError?: string }>(), { preflightCurrent: true, monthError: "" });
const emit = defineEmits<{ close: []; confirm: []; "update:effective-month": [month: string] }>();
const dialog = ref<HTMLElement>();
const typeLabel = computed(() => ({ "geo-grid": "行政区与电网", "tou-plans": "分时时段", "proxy-tariffs": "代理购电价" })[props.preview.targetCatalogType]);
const validityLabel = computed(() => `${props.preview.validFrom ?? "未限定"} 至 ${props.preview.validTo ?? "长期有效"}`);
const touEffectiveMonth = computed(() => {
  if (!props.preview.validFrom) return "待确认";
  const instant = new Date(props.preview.validFrom);
  if (Number.isNaN(instant.getTime())) return "待确认";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" }).formatToParts(instant);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
});
const selectedEffectiveMonth = ref(touEffectiveMonth.value === "待确认" ? "" : touEffectiveMonth.value);
const monthMatchesPreview = computed(() => props.preview.targetCatalogType !== "tou-plans" || props.preview.publication !== null || selectedEffectiveMonth.value === touEffectiveMonth.value);
function changeEffectiveMonth(event: Event) {
  selectedEffectiveMonth.value = (event.target as HTMLInputElement).value;
  emit("update:effective-month", selectedEffectiveMonth.value);
}
const levelLabels: Readonly<Record<string, string>> = { COUNTRY: "国家", PROVINCE: "省级", CITY: "市级", COUNTY: "区县级" };
const levelLabel = computed(() => levelLabels[props.preview.regionLevel ?? ""] ?? "—");
const scopeLabel = computed(() => props.preview.publicationScope !== "ADMIN_REGION_SUBTREE" ? "当前内容" : props.preview.regionLevel === "COUNTRY" ? "全国及全部省、市、区县" : props.preview.regionLevel === "PROVINCE" ? "当前省及全部下属市、区县" : props.preview.regionLevel === "CITY" ? "当前市及全部下属区县" : "当前区县");
onMounted(async () => { await nextTick(); dialog.value?.focus(); });
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <section ref="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="publication-title" tabindex="-1" @keydown.esc="emit('close')">
      <header><div><p>发布前核对</p><h3 id="publication-title">{{ preview.publication ? '发布结果' : preview.publicationScope === 'ADMIN_REGION_SUBTREE' ? '发布这个地区和下级地区' : '发布' }}</h3></div><button type="button" aria-label="关闭发布确认" :disabled="busy" @click="emit('close')">×</button></header>
      <dl>
        <div><dt>地区</dt><dd>{{ preview.regionLabel }}</dd></div><div><dt>行政层级</dt><dd>{{ levelLabel }}</dd></div>
        <div><dt>发布范围</dt><dd>{{ scopeLabel }}</dd></div><div><dt>数据类型</dt><dd>{{ typeLabel }}</dd></div>
        <div><dt>候选</dt><dd>{{ candidate.sourceRecordKey }}</dd></div><div><dt>正式记录</dt><dd>{{ preview.releaseCount }} 条</dd></div>
        <div><dt>内容版本</dt><dd>r{{ preview.candidateRevision }}</dd></div><div><dt>草稿版本</dt><dd>{{ preview.draftRevision == null ? '无' : `r${preview.draftRevision}` }}</dd></div>
        <div><dt>版本或日期</dt><dd>{{ preview.sourceVersion }}</dd></div>
        <template v-if="preview.targetCatalogType === 'tou-plans'"><div><dt>政策生效年月</dt><dd data-tou-effective-month-review><span v-if="preview.publication">{{ touEffectiveMonth }}</span><label v-else class="month-control"><span class="visually-hidden">政策生效年月</span><input data-tou-effective-month-input type="month" :value="selectedEffectiveMonth" :disabled="busy" :aria-invalid="!selectedEffectiveMonth || !monthMatchesPreview || preview.issues.some(issue => issue.code === 'EFFECTIVE_MONTH_INVALID')" aria-describedby="tou-effective-month-hint" @change="changeEffectiveMonth"/><span id="tou-effective-month-hint">选择从哪个月开始生效。</span></label></dd></div><div><dt>发布时间</dt><dd data-tou-published-at-review>{{ preview.publication?.publishedAt ?? '确认后记录' }}</dd></div><div v-if="candidate.rawPayload?.effectiveTo"><dt>文件写明的截止时间</dt><dd data-tou-source-effective-to-review>{{ candidate.rawPayload.effectiveTo }}</dd></div><div v-if="preview.validTo"><dt>截止时间（不含）</dt><dd data-tou-valid-to-review>{{ preview.validTo }}</dd></div></template>
        <div v-else><dt>有效期</dt><dd>{{ validityLabel }}</dd></div>
        <template v-if="preview.publicationScope === 'ADMIN_REGION_SUBTREE'"><div><dt>本次区域总数</dt><dd>{{ preview.candidateCount ?? preview.releaseCount }} 条</dd></div><div><dt>使用草稿</dt><dd>{{ preview.draftCount ?? 0 }} 个</dd></div></template>
        <div class="wide"><dt>来源定位</dt><dd>{{ candidate.sourceLocator }}</dd></div><div class="wide"><dt>文件校验码</dt><dd class="hash">{{ preview.sourceSha256 }}</dd></div>
      </dl>
      <p v-if="preview.targetCatalogType === 'tou-plans'" data-tou-validity-note class="cascade-note">{{ preview.validTo ? '从这个时间起不再生效。' : '没有写截止时间，会一直用到下一份时段生效。' }}</p>
      <p v-if="busy && !preflightCurrent" class="cascade-note" role="status">正在保存生效月份…</p>
      <p v-if="monthError" class="month-error" role="alert">{{ monthError }}</p>
      <p v-if="!preview.publication && preview.publicationScope === 'ADMIN_REGION_SUBTREE' && (preview.descendantDraftCount ?? 0) > 0" class="cascade-note">下级有 {{ preview.descendantDraftCount }} 份草稿，确认后一起发布。</p>
      <p v-if="preview.publication" class="ready">已发布 {{ preview.releaseCount }} 条，已保存的项目不变。</p>
      <div v-else-if="preview.issues.length" class="issues"><h4>发布前核对</h4><ul><li v-for="issue in preview.issues" :key="`${issue.code}:${issue.fieldPath}`" :class="`issue--${issue.severity.toLowerCase()}`"><strong>{{ issue.severity }} · {{ issue.code }}</strong><span>{{ issue.message }}</span></li></ul></div>
      <p v-else class="ready">核对通过。发布后用于新的测算，已保存的项目不变。</p>
      <footer><button type="button" class="secondary" :disabled="busy" @click="emit('close')">{{ preview.publication ? '关闭' : '取消' }}</button><button v-if="!preview.publication" type="button" data-confirm-publication :disabled="busy || !preflightCurrent || !monthMatchesPreview || !preview.canPublish" @click="emit('confirm')">{{ busy ? '正在处理…' : '确认发布' }}</button></footer>
    </section>
  </div>
</template>

<style scoped>
  .backdrop{position:fixed;inset:0;z-index:50;display:grid;place-items:center;padding:1rem;background:#07192980}.dialog{width:min(42rem,100%);max-height:90vh;overflow:auto;padding:1.25rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);box-shadow:0 24px 70px #07192940}.dialog>header{display:flex;justify-content:space-between;gap:1rem}.dialog h3{margin:.25rem 0;font-size:1.35rem}.dialog header p{margin:0;color:var(--yhc-blue-700);font:750 .7rem/1 var(--yhc-font-mono);letter-spacing:.08em}.dialog header button{width:2.75rem;height:2.75rem;border:0;background:transparent;font-size:1.5rem;cursor:pointer}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem;margin:1rem 0}dl div{min-width:0;padding:.75rem;background:var(--yhc-paper);border-radius:var(--yhc-radius-control)}dl .wide{grid-column:1/-1}dt{color:var(--yhc-text-muted);font-size:.75rem}dd{margin:.25rem 0 0;font-weight:700;overflow-wrap:anywhere}.month-control{display:grid;gap:.35rem}.month-control input{width:100%;min-height:2.25rem;padding:.3rem .5rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:var(--yhc-text);font:inherit}.month-control input:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:1px}.month-control span{color:var(--yhc-text-muted);font-size:.72rem;font-weight:400;line-height:1.3}.month-control .visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.month-error{padding:.65rem;color:var(--yhc-danger);background:var(--yhc-danger-bg);border-radius:var(--yhc-radius-control)}.hash{font-family:var(--yhc-font-mono);font-size:.78rem}.issues ul{display:grid;gap:.5rem;padding:0;list-style:none}.issues li{display:grid;gap:.2rem;padding:.75rem;border-left:.25rem solid var(--yhc-warning);background:var(--yhc-warning-bg)}.issues .issue--block{color:var(--yhc-danger);border-color:var(--yhc-danger);background:var(--yhc-danger-bg)}.ready{padding:.85rem;color:var(--yhc-info);background:var(--yhc-info-bg);border-radius:var(--yhc-radius-control)}footer{display:flex;justify-content:flex-end;gap:.75rem;margin-top:1rem}footer button{min-height:2.75rem;padding:.55rem 1rem;color:#fff;background:var(--yhc-blue-action);border:1px solid var(--yhc-blue-action);border-radius:var(--yhc-radius-control);cursor:pointer}footer button:disabled{cursor:not-allowed;opacity:.55}footer .secondary{color:var(--yhc-blue-action);background:var(--yhc-surface);border-color:var(--yhc-control-line)}@media(max-width:34rem){dl{grid-template-columns:1fr}dl .wide{grid-column:auto}}
</style>
