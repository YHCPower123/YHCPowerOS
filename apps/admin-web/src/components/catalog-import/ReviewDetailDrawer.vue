<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";

import type { CatalogImportCandidate, CatalogReviewDraft } from "../../api/catalogImport";

defineProps<{
  candidate: CatalogImportCandidate; draft: CatalogReviewDraft | null; editing?: boolean; displayName?: string;
  busy?: boolean; canEdit?: boolean; canPublish?: boolean; publicationLabel?: string;
}>();
const emit = defineEmits<{ close: []; edit: []; save: []; cancel: []; publish: []; "update:displayName": [value: string] }>();
const drawer = ref<HTMLElement | null>(null);

onMounted(async () => {
  await nextTick();
  drawer.value?.focus();
});

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
    return;
  }
  if (event.key !== "Tab" || !drawer.value) return;
  const focusable = Array.from(drawer.value.querySelectorAll<HTMLElement>("button, summary, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"))
    .filter(element => !element.hasAttribute("disabled"));
  if (!focusable.length) {
    event.preventDefault();
    drawer.value.focus();
    return;
  }
  const first = focusable[0]!;
  const last = focusable.at(-1)!;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
</script>
<template><aside ref="drawer" class="drawer" role="dialog" aria-modal="true" aria-labelledby="review-detail-title" tabindex="-1" @keydown="onKeydown"><header><div><p>来源和待核对的问题</p><h3 id="review-detail-title">{{candidate.scopeLabel??'导入数据'}}</h3></div><button type="button" aria-label="关闭详情" @click="$emit('close')">×</button></header><dl><dt>状态</dt><dd>{{ {VERIFIED_PUBLISHABLE:'可以发布',PENDING_REVIEW:'待核对',MISSING:'缺少数据'}[candidate.classification] }}</dd><dt>查看范围</dt><dd>{{candidate.scopeLabel??'来源范围'}}</dd><dt>版本或日期</dt><dd>{{candidate.sourceVersion}}</dd><dt>草稿</dt><dd>{{draft?'已保存':'尚未保存'}}</dd><template v-if="publicationLabel"><dt>正式状态</dt><dd>{{publicationLabel}}</dd></template></dl>
<section v-if="candidate.targetCatalogType === 'geo-grid'" class="edit-card"><h4>行政区域维护</h4><label>行政区域名称<input data-geo-display-name type="text" :disabled="!editing || busy" :value="displayName ?? ''" @input="emit('update:displayName',($event.target as HTMLInputElement).value)"/></label><div class="readonly-grid"><span>代码<strong>{{candidate.rawPayload.regionCode}}</strong></span><span>层级<strong>{{candidate.rawPayload.level}}</strong></span><span>父级<strong>{{candidate.rawPayload.parentRegionCode ?? '—'}}</strong></span></div><div class="drawer-actions"><button v-if="canEdit && !editing" type="button" @click="emit('edit')">编辑名称</button><template v-if="editing"><button type="button" data-save-geo-draft :disabled="busy" @click="emit('save')">保存草稿</button><button type="button" class="secondary" :disabled="busy" @click="emit('cancel')">取消修改</button></template><button v-if="canPublish && !editing" type="button" :disabled="busy" @click="emit('publish')">{{publicationLabel?'查看发布结果':'发布'}}</button></div></section>
<section><h4>问题清单</h4><article v-for="issue in candidate.issues" :key="`${issue.code}-${issue.fieldPath}`" :class="`issue issue--${issue.severity.toLowerCase()}`"><strong>{{ {BLOCK:'必须处理',WARNING:'请留意',INFO:'说明'}[issue.severity as string]??'请留意' }}</strong><p>{{issue.message}}</p></article><p v-if="!candidate.issues.length">没有记录问题。</p></section><details><summary>原始记录</summary><p>{{candidate.sourceRecordKey}} · {{candidate.sourceLocator}}</p><pre>{{JSON.stringify(candidate.rawPayload,null,2)}}</pre></details><details><summary>整理后的记录</summary><pre>{{JSON.stringify(candidate.projectedPayload??candidate.rawPayload,null,2)}}</pre></details></aside></template>
<style scoped>.drawer{position:fixed;z-index:20;top:0;right:0;width:min(36rem,100vw);height:100vh;padding:1.25rem;overflow:auto;color:var(--yhc-text);background:var(--yhc-paper);border-left:1px solid var(--yhc-line);box-shadow:var(--yhc-shadow-dialog)}header{display:flex;justify-content:space-between;gap:1rem}header p{margin:0;color:var(--yhc-blue-700);font-size:.75rem;font-weight:750}h3{margin:.3rem 0 1rem}header button{width:var(--yhc-control-height);height:var(--yhc-control-height);font-size:1.5rem;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);cursor:pointer}dl{display:grid;grid-template-columns:7rem 1fr;gap:.5rem;padding:1rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}dt{color:var(--yhc-text-muted)}dd{margin:0;overflow-wrap:anywhere}.edit-card{display:grid;gap:.85rem;margin-top:1rem;padding:1rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}.edit-card h4{margin:0}.edit-card label{display:grid;gap:.35rem;font-weight:700}.edit-card input{min-height:2.75rem;padding:.55rem .75rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}.readonly-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem}.readonly-grid span{display:grid;gap:.2rem;color:var(--yhc-text-muted);font-size:.75rem}.readonly-grid strong{color:var(--yhc-text);overflow-wrap:anywhere}.drawer-actions{display:flex;flex-wrap:wrap;gap:.5rem}.drawer-actions button{min-height:2.75rem;padding:.5rem .8rem;color:#fff;background:var(--yhc-blue-action);border:1px solid var(--yhc-blue-action);border-radius:var(--yhc-radius-control);cursor:pointer}.drawer-actions .secondary{color:var(--yhc-blue-action);background:var(--yhc-surface);border-color:var(--yhc-control-line)}.issue{margin:.5rem 0;padding:.75rem;background:var(--yhc-surface);border-left:.25rem solid var(--yhc-info)}.issue--block{color:var(--yhc-danger);background:var(--yhc-danger-bg);border-color:var(--yhc-danger)}.issue--warning{color:var(--yhc-warning);background:var(--yhc-warning-bg);border-color:var(--yhc-warning)}.issue p{margin:.35rem 0}.issue code,pre{font-size:.7rem}details{margin-top:1rem}summary{cursor:pointer;font-weight:700}pre{overflow:auto;padding:1rem;color:#dceafa;background:var(--yhc-navy-950);border-radius:var(--yhc-radius-control)}</style>
