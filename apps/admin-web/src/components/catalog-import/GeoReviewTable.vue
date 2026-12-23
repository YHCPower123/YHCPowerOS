<script setup lang="ts">
import type { CatalogImportCandidateSummary } from "../../api/catalogImport";

defineProps<{ items: readonly CatalogImportCandidateSummary[]; busy?: boolean }>();
defineEmits<{ select: [item: CatalogImportCandidateSummary]; edit: [item: CatalogImportCandidateSummary]; publish: [item: CatalogImportCandidateSummary] }>();

function reviewState(item: CatalogImportCandidateSummary) { return item.reviewState === "PUBLISHED" ? "已审核发布" : item.reviewState === "DRAFT_PENDING" ? `待审核草稿 r${item.draftRevision ?? "—"}` : "来源候选"; }
</script>

<template>
  <div class="table-scroll" data-density="compact"><table><thead><tr><th>地区</th><th>代码</th><th>层级</th><th>父级</th><th>数据状态</th><th>审核状态</th><th>最高问题</th><th>来源版本</th><th class="actions-head">操作</th></tr></thead><tbody>
    <tr v-for="item in items" :key="item.candidateId" tabindex="0" @click="$emit('select',item)" @keydown.enter="$emit('select',item)">
      <td><button class="name-button" type="button" @click.stop="$emit('select',item)">{{ item.regionDisplayName }}</button></td>
      <td><code>{{ item.regionCode ?? '—' }}</code></td><td>—</td><td>—</td>
      <td><span :class="`badge badge--${item.classification.toLowerCase()}`">{{ item.classification }}</span></td><td>{{ reviewState(item) }}</td><td>{{ item.highestIssueSeverity ?? '—' }}</td><td>{{ item.sourceVersion }}</td>
      <td class="row-actions"><button type="button" data-edit-geo :disabled="busy || !item.capabilities.canEditDraft" @click.stop="$emit('edit',item)">编辑</button><button type="button" data-publish-geo :disabled="busy || !item.capabilities.canPublish" @click.stop="$emit('publish',item)">{{item.reviewState === 'PUBLISHED' ? '查看发布结果' : '审核发布'}}</button></td>
    </tr>
  </tbody></table></div>
</template>

<style scoped>
.table-scroll{overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}table{width:100%;min-width:54rem;border-collapse:collapse;background:var(--yhc-surface)}th,td{height:36px;padding:.4rem .5rem;border-bottom:1px solid var(--yhc-line);text-align:left;font-size:var(--yhc-density-caption-font)}th{position:sticky;top:0;color:#24485f;background:var(--yhc-table-head)}button{min-height:32px;color:var(--yhc-blue-action);font-size:var(--yhc-density-caption-font);font-weight:700;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);cursor:pointer}.name-button{min-height:32px;padding:0;background:none;border:0}.row-actions{display:flex;gap:.35rem;white-space:nowrap}.row-actions button{padding:.25rem .5rem}.row-actions button:disabled{cursor:not-allowed;opacity:.45}.actions-head{text-align:right}.badge{padding:.15rem .35rem;color:var(--yhc-info);border-radius:.3rem;background:var(--yhc-info-bg)}.badge--pending_review{color:var(--yhc-warning);background:var(--yhc-warning-bg)}.badge--missing{color:var(--yhc-danger);background:var(--yhc-danger-bg)}
</style>
