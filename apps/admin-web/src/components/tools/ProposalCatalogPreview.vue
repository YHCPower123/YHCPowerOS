<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { proposalFormats, proposalLevels, type ProposalFormat, type ProposalLevel } from "../../api/proposalCatalog";
import { buildProposalPreview, type ProposalPreviewSheet } from "../../../../../packages/ui-components/src/proposal-preview/proposalPreview";
import type { ProposalDocument } from "../../../../../packages/ui-components/src/proposal-preview/proposalRender";

const props = defineProps<{ title: string; level: ProposalLevel; format: ProposalFormat }>();
const html = ref("");
const images = ref<string[]>([]);
const loading = ref(false);
const error = ref(false);
let ticket = 0;

const sheets: readonly ProposalPreviewSheet[] = [
  { name: "参数假设", columns: ["项目参数", "单位", "示例值"], rows: [["年用电量", "kWh", 3150000], ["变压器容量", "kVA", 1200], ["光伏装机", "kW", 1000]] },
  { name: "仿真分析", columns: ["月份", "光伏发电 kWh", "储能放电 kWh"], rows: [["01", 85200, 35200], ["02", 92300, 39800], ["03", 118000, 42300]] },
  { name: "财务分析", columns: ["指标", "单位", "建设期", "第 1 年"], rows: [["总投资", "元", 3500000, null], ["经营收入", "元", null, 785000]] },
];
const summary: ProposalDocument = {
  title: "工商业光储方案示例", subtitle: "演示数据，仅用于查看模板版式", versionLabel: "简版 · 演示",
  sections: [
    { title: "项目概况", paragraphs: ["采用示例园区的参数查看方案模板。"],
      metrics: [{ label: "光伏装机", value: "1,000 kW" }, { label: "储能容量", value: "800 kWh" }] },
    { title: "首年运营", metrics: [{ label: "首年发电量", value: "1,150,000 kWh" }, { label: "全投资 IRR", value: "12.30 %" }] },
  ],
};
const detail: ProposalDocument = {
  ...summary, title: "工商业光储详细方案示例", versionLabel: "详版 · 演示",
  sections: [...summary.sections, {
    title: "首年月度运营", table: { columns: ["月份", "发电量（kWh）", "放电量（kWh）"], rows: [
      ["1 月", "85,200", "35,200"], ["2 月", "92,300", "39,800"], ["3 月", "118,000", "42,300"],
    ] }, charts: [{ title: "月度运营", unit: "kWh", labels: ["1 月", "2 月", "3 月"], series: [
      { name: "光伏发电", values: [85200, 92300, 118000] }, { name: "储能放电", values: [35200, 39800, 42300] },
    ] }],
  }, { title: "出具方与案例", paragraphs: ["此处展示已选择企业的简介和案例。"] }],
};

function clearImages() {
  for (const image of images.value) URL.revokeObjectURL(image);
  images.value = [];
}

watch(() => [props.level, props.format] as const, async ([level, format]) => {
  const request = ++ticket;
  html.value = "";
  clearImages();
  error.value = false;
  loading.value = true;
  try {
    const result = await buildProposalPreview(level === "BRIEF" ? summary : detail, format, sheets);
    if (request !== ticket) return;
    if (result.kind === "HTML") html.value = result.html;
    else images.value = result.images.map(image => URL.createObjectURL(image));
  } catch {
    if (request === ticket) error.value = true;
  } finally {
    if (request === ticket) loading.value = false;
  }
}, { immediate: true });

onBeforeUnmount(() => { ticket++; clearImages(); });
</script>

<template>
  <section class="admin-template-preview" aria-label="模板预览">
    <header>
      <h3>{{ title || '未命名模板组' }} · {{ proposalLevels[level] }} · {{ proposalFormats[format] }}</h3>
      <p>使用演示数据预览。<span v-if="format === 'EXCEL'">工作表包括参数假设、仿真分析、财务分析。</span></p>
    </header>
    <p v-if="loading" role="status">正在生成模板预览…</p>
    <p v-else-if="error" role="alert">模板预览未生成，请重新选择格式。</p>
    <iframe v-if="html" title="模板演示预览" sandbox="" :srcdoc="html"></iframe>
    <div v-if="images.length" class="preview-images">
      <img v-for="(image,index) in images" :key="image" :src="image" :alt="`模板预览第 ${index + 1} 页`" loading="lazy">
    </div>
  </section>
</template>

<style scoped>
.admin-template-preview { padding:1rem; background:var(--yhc-paper); border:1px solid var(--yhc-line); border-radius:var(--yhc-radius-card); min-width:0; }
h3 { margin:.1rem 0 .55rem; }
p { margin:.1rem 0 .55rem; }
p { color:var(--yhc-text-muted); }
iframe { display:block; width:100%; height:32rem; border:1px solid var(--yhc-line); border-radius:var(--yhc-radius-control); background:var(--yhc-surface); }
.preview-images { display:grid; gap:.8rem; max-height:36rem; overflow:auto; justify-items:center; }
.preview-images img { max-width:min(100%,47rem); height:auto; background:var(--yhc-surface); border:1px solid var(--yhc-line); }
</style>
