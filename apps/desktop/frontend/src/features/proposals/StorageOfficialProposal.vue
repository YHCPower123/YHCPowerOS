<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { pinProposalVisualSnapshot, readProposalVisualSnapshot, visualScope } from '../../infrastructure/projectVisuals';
import type { OpenProposal, ProposalCompany, ProposalCopy, ProposalProjectCompany } from './proposalModels';
import { proposalPort } from './proposalModels';
import { keepProposalWords, readProposalWords, stressNames, writeProposalWords } from './proposalWords';
import type { projectProposalData } from './proposalDocument';
import {
  defaultStorageProposalOrder, makeStorageSnapshotV1, storageProposalDocument, storageProposalModules,
  storageProposalWorkbook, validStorageProposalOrder, type StorageProposalModule,
  type ProposalReportDay, type StorageProposalPresentation, type StorageProposalPurpose,
} from './storageOfficialProposal';
import { readStorageProposalMedia } from './storageProposalMedia';
import { renderProposalHtml, renderProposalPdf, renderProposalPng } from './proposalRender';
import { buildProposalPreview } from './proposalPreview';
import type { FinancialPerspective } from '../../application/financialTypes';
import { makeProposalWorkbook, renderProposalWorkbook } from './proposalWorkbook';
import { aiFailure } from '../../application/homeConversation';
import { usePresentationPreference } from '../../application/aiPresentationPreference';

const props = defineProps<{
  opened: OpenProposal; result: ReturnType<typeof projectProposalData>;
  accountId?: string | null | undefined; company?: ProposalCompany | undefined;
  basis?: FinancialPerspective; contact?: ProposalCompany['contacts'][number] | undefined;
  issuerLoading: boolean; verifyIssuer: () => Promise<void>; projectCompany: ProposalProjectCompany;
  reportDay?: ProposalReportDay | undefined;
}>();
const emit = defineEmits<{ companyProfile: [profile: ProposalProjectCompany | undefined, locked: boolean] }>();
type ReportFormat = 'H5' | 'PNG' | 'PDF' | 'PPT' | 'WORD' | 'EXCEL';
const formats = { H5: 'H5', PNG: '一张图', PDF: 'PDF', PPT: 'PPT', WORD: 'Word', EXCEL: 'Excel' } as const;
const extensions = { H5: 'html', PNG: 'png', PDF: 'pdf', PPT: 'pptx', WORD: 'docx', EXCEL: 'xlsx' } as const;
const format = ref<ReportFormat>('H5');
const customerWorkbook = computed(() => {
  const models = props.result.actual.models;
  return models.some(model => model.modelCode === 'STORAGE') &&
    (models.length === 1 || (models.length === 2 && models.some(model => model.modelCode === 'PV')));
});
const priorities = Object.keys(formats) as ReportFormat[];
const purpose = ref<StorageProposalPurpose>('REVIEW');
const order = usePresentationPreference(computed(() => props.accountId ?? null), computed(() => purpose.value),
  validStorageProposalOrder);
const { available: orderAvailable, state: orderState, suggestion: orderSuggestion, temporary: temporaryOrder } = order;
let lastAdoptedOrder: StorageProposalModule[] | null = null;
const shownOrder = computed(() => order.active.value ?? [...defaultStorageProposalOrder]);
const moduleLabel = (id: StorageProposalModule) => storageProposalModules.find(([key]) => key === id)?.[1] ?? id;
function moveModule(module: StorageProposalModule, delta: number) {
  const next = [...shownOrder.value];
  const index = next.indexOf(module);
  const destination = index + delta;
  if (destination < 0 || destination >= next.length) return;
  [next[index], next[destination]] = [next[destination]!, next[index]!];
  temporaryOrder.value = next;
}
const preview = ref(false);
const pages = ref<string[]>([]);
const previewError = ref(false);
const busy = ref(false);
const aiBusy = ref(false);
const copy = shallowRef<ProposalCopy>();
const message = ref('');
const error = ref(false);
const scope = computed(() => visualScope(props.accountId, props.opened.archive.projectId));
const pinBase = computed(() => props.opened.proposal.proposalId + ':' + props.opened.proposal.archiveSha256);
const pin = computed(() => pinBase.value + ':customer-v4');
const pinned = shallowRef<StorageProposalPresentation>();
const media = shallowRef<StorageProposalPresentation>({});
const mediaLoading = ref(true);
const mediaFailure = ref(false);
const mediaAttempt = ref(0);
const presentation = computed<StorageProposalPresentation>(() => pinned.value ?? {
  ...media.value,
  project: { owner: props.projectCompany.owner, industry: props.projectCompany.industry ?? '', introduction: props.projectCompany.introduction },
  ...(props.company ? { investor: {
    name: props.company.name, introduction: props.company.introduction,
    cases: props.company.cases.map(item => ({ name: item.name, description: item.description })),
    ...(props.company.logo ? { logo: props.company.logo } : {}),
  } } : {}),
});
const snapshot = computed(() => makeStorageSnapshotV1(props.opened, props.result, presentation.value, props.reportDay, props.basis));
const document = computed(() => {
  const report = storageProposalDocument(snapshot.value, purpose.value, order.active.value ?? undefined);
  if (props.contact && props.company?.name === presentation.value.investor?.name) {
    report.footer = [props.contact.name, props.contact.phone].filter(Boolean).join(' · ');
  }
  if (!copy.value) return report;
  report.subtitle = copy.value.introduction;
  const highlights = [...new Set(copy.value.highlights)].flatMap(key =>
    report.sections.find(section => section.title === stressNames[key])?.metrics?.slice(0, 2) ?? []);
  const overview = report.sections[0];
  if (overview) report.sections[0] = { ...overview, metrics: [...overview.metrics ?? [], ...highlights] };
  return report;
});
const html = computed(() => renderProposalHtml(document.value));
const ready = computed(() => !mediaLoading.value && !mediaFailure.value && !props.issuerLoading);
let alive = true;
onBeforeUnmount(() => { alive = false; });

watch([preview, format, document], async ([open, output, value], _, onCleanup) => {
  pages.value.forEach(url => URL.revokeObjectURL(url));
  pages.value = [];
  previewError.value = false;
  if (!open || (output !== 'PNG' && output !== 'PDF')) return;
  let current = true;
  onCleanup(() => {
    current = false;
    pages.value.forEach(url => URL.revokeObjectURL(url));
    pages.value = [];
  });
  try {
    const rendered = await buildProposalPreview(value, output);
    if (current && rendered.kind === 'IMAGES') pages.value = rendered.images.map(image => URL.createObjectURL(image));
  } catch { if (current) previewError.value = true; }
});

watch([scope, pin, mediaAttempt], async ([owner, id], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  preview.value = false;
  copy.value = readProposalWords(props.accountId, props.opened.archive.projectId, props.opened.proposal);
  message.value = '';
  pinned.value = undefined;
  media.value = {};
  mediaLoading.value = true;
  mediaFailure.value = false;
  try {
    const saved = await readProposalVisualSnapshot<StorageProposalPresentation>(owner, id);
    if (!current) return;
    if (saved) {
      pinned.value = saved;
      emit('companyProfile', saved.project, true);
    }
    else {
      const previous = await readProposalVisualSnapshot<StorageProposalPresentation>(owner, pinBase.value + ':customer-v3')
        ?? await readProposalVisualSnapshot<StorageProposalPresentation>(owner, pinBase.value + ':customer-v2');
      if (!current) return;
      emit('companyProfile', previous?.project, false);
      if (previous) media.value = { renders: previous.renders ?? [], diagrams: previous.diagrams ?? [] };
      else {
        const next = await readStorageProposalMedia(owner);
        if (current) media.value = next;
      }
    }
  } catch {
    if (current) { mediaFailure.value = true; emit('companyProfile', undefined, false); }
  } finally {
    if (current) mediaLoading.value = false;
  }
}, { immediate: true });

async function save(output: ReportFormat, share = false) {
  if (busy.value || (output !== 'EXCEL' && !ready.value)) return;
  const owner = scope.value, id = pin.value;
  const current = () => alive && scope.value === owner && pin.value === id;
  const number = props.opened.proposal.number;
  const selectedOrder = output === 'EXCEL' ? null : temporaryOrder.value;
  const orderKey = order.key.value;
  const recordOrderUse = () => {
    if (selectedOrder && selectedOrder !== lastAdoptedOrder && order.key.value === orderKey) {
      lastAdoptedOrder = selectedOrder;
      order.recordAdoption(selectedOrder);
    }
  };
  busy.value = true;
  error.value = false;
  message.value = '';
  try {
    if (output !== 'EXCEL') await props.verifyIssuer();
    if (!current()) return;
    if (output !== 'EXCEL' && !pinned.value) {
      const selected = await pinProposalVisualSnapshot(owner, id, presentation.value);
      if (!current()) return;
      pinned.value = selected;
      emit('companyProfile', selected.project, true);
    }
    const exportSource = document.value;
    const report = exportSource;
    if (!current() || exportSource !== document.value) return;
    const file = output === 'EXCEL' ? await renderProposalWorkbook(customerWorkbook.value ? storageProposalWorkbook(snapshot.value)
      : makeProposalWorkbook(props.opened, props.result, props.basis ?? props.opened.proposal.basis))
      : output === 'PNG' ? await renderProposalPng(report)
      : output === 'PDF' ? await renderProposalPdf(report)
      : output === 'PPT' ? await import('./proposalPptx').then(module => module.renderProposalPptx(report))
       : output === 'WORD' ? await import('./proposalDocx').then(module => module.renderProposalDocx(report))
      : new Blob([renderProposalHtml(report)], { type: 'text/html;charset=utf-8' });
    if (output !== 'EXCEL') await props.verifyIssuer();
    if (!current()) return;
    const project = snapshot.value.projectName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 45);
    const detail = output === 'EXCEL' ? '' : '-项目方案';
    const filename = project + '-方案' + number + detail + '.' + extensions[output];
    const shareData = share ? { files: [new File([file], filename, { type: file.type })] } : undefined;
    if (shareData && navigator.share && navigator.canShare?.(shareData)) {
      try {
        await navigator.share(shareData);
        if (current()) {
          recordOrderUse();
          message.value = '已交给系统分享。';
        }
        return;
      } catch (reason) { if (reason instanceof DOMException && reason.name === 'AbortError') return; }
    }
    const saved = await proposalPort.saveExport(filename, file);
    if (current() && saved) recordOrderUse();
    if (current()) message.value = saved
      ? (share ? '已保存分享文件，可在微信或邮件中发送。' : '') + '已保存至 ' + saved : '已取消保存。';
  } catch {
    if (current()) {
      error.value = true;
      message.value = '官方方案导出未完成，请检查保存位置后重试。';
    }
  } finally {
    busy.value = false;
  }
}

async function arrange() {
  if (aiBusy.value || !ready.value) return;
  const owner = scope.value, id = pin.value;
  const current = () => alive && scope.value === owner && pin.value === id;
  aiBusy.value = true;
  message.value = '';
  error.value = false;
  try {
    const next = await writeProposalWords(props.accountId, props.opened, props.result);
    if (!current()) return;
    copy.value = next;
    preview.value = true;
    message.value = '已整理导语和汇报重点，可预览、保存或分享。';
  } catch (reason) {
    if (current()) { error.value = true; message.value = aiFailure(reason); }
  } finally { aiBusy.value = false; }
}
function dropWords() {
  keepProposalWords(props.accountId, props.opened.archive.projectId, props.opened.proposal, undefined);
  copy.value = undefined;
  error.value = false;
  message.value = '已去掉 AI 导语，恢复模板原来的开头。';
}
function assistantH5State(){
 const processing=busy.value||aiBusy.value||mediaLoading.value||props.issuerLoading===true;
 return {html:ready.value?html.value:'',error:mediaFailure.value?'读取项目图片失败，请重试。':error.value?message.value:'',
  message:processing?'正在准备项目方案…':message.value,busy:processing,canExport:ready.value&&!processing};
}
defineExpose({assistantH5State,saveH5:()=>save('H5'),saveFormat:(output:'WORD'|'PDF'|'PPT'|'EXCEL')=>save(output),retryAssistantH5:()=>{mediaAttempt.value++;}});
</script>

<template>
  <div class="storage-proposal">
    <div class="storage-proposal-actions">
      <span>项目方案 · 同一内容，多种格式</span>
      <label>输出格式
        <select v-model="format" data-proposal-format :disabled="busy"><option v-for="value in priorities" :key="value" :value="value">{{ formats[value] }}</option></select>
      </label>
      <button type="button" :disabled="!ready" :aria-expanded="preview" @click="preview = !preview">{{ preview ? '收起预览' : '预览' }}</button>
      <button type="button" :disabled="busy || (format !== 'EXCEL' && !ready)" :data-proposal-export="format" @click="save(format)">保存{{ formats[format] }}</button>
      <button type="button" :disabled="busy || (format !== 'EXCEL' && !ready)" @click="save(format, true)">分享</button>
      <button type="button" :disabled="busy || aiBusy || !ready" @click="arrange">{{ aiBusy ? '正在整理…' : 'AI 一键输出' }}</button>
      <button v-if="copy" type="button" :disabled="busy || aiBusy" @click="dropWords">去掉 AI 导语</button>
    </div>
    <details v-if="format !== 'EXCEL' && orderAvailable" class="proposal-order">
      <summary>方案模块顺序</summary>
      <p>{{ orderState.enabled ? (orderState.saved ? '已启用默认顺序' : '使用模板顺序') : '偏好已停用' }}{{ temporaryOrder ? ' · 本次已调整' : '' }}</p>
      <ol>
        <li v-for="(module, index) in shownOrder" :key="module">
          <span>{{ moduleLabel(module) }}</span>
          <button type="button" :aria-label="'上移' + moduleLabel(module)" :disabled="busy || index === 0"
            @click="moveModule(module, -1)">上移</button>
          <button type="button" :aria-label="'下移' + moduleLabel(module)" :disabled="busy || index === shownOrder.length - 1"
            @click="moveModule(module, 1)">下移</button>
        </li>
      </ol>
      <div class="storage-proposal-actions">
        <button type="button" :disabled="busy || !temporaryOrder" @click="order.save(temporaryOrder)">保存为默认</button>
        <button type="button" :disabled="busy || !temporaryOrder" @click="temporaryOrder = null">撤销本次调整</button>
        <button type="button" :disabled="busy" @click="order.toggle()">{{ orderState.enabled ? '停用偏好' : '启用偏好' }}</button>
        <button type="button" :disabled="busy" @click="order.clear()">清除偏好</button>
      </div>
      <p v-if="orderSuggestion">
        建议顺序 {{ orderSuggestion.map(moduleLabel).join(' → ') }}
        <button type="button" :disabled="busy" @click="order.save(orderSuggestion)">采用建议</button>
      </p>
    </details>
    <p v-if="mediaFailure" role="alert">读取项目图片失败，请重新打开方案后重试。</p>
    <p v-else-if="pinned?.investor && pinned.investor.name !== company?.name">本方案已保存的出具企业 {{ pinned.investor.name }}</p>
    <p v-if="message" :role="error ? 'alert' : 'status'">{{ message }}</p>
    <p v-if="previewError" role="alert">暂时无法生成该格式的预览。</p>
    <p v-else-if="preview && format === 'EXCEL'">Excel 包含测算参数、首年运行、运营期运行和财务工作表。</p>
    <template v-else-if="preview && (format === 'PDF' || format === 'PNG')">
      <p v-if="!pages.length" role="status">正在准备预览…</p>
      <img v-for="(url, index) in pages" :key="url" class="proposal-page-image" :src="url" :alt="'方案预览第 ' + (index + 1) + ' 页'">
    </template>
    <iframe v-else-if="preview" title="方案输出预览" :srcdoc="html" sandbox=""></iframe>
  </div>
</template>

<style scoped>
.storage-proposal { margin-top: .8rem; }
.storage-proposal-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.storage-proposal-actions label { display: flex; align-items: center; gap: .45rem; }
.storage-proposal-actions button, .storage-proposal-actions select { padding: .4rem .65rem; }
.storage-proposal iframe { display: block; width: 100%; height: 38rem; margin-top: .75rem; border: 0; }
.proposal-order { margin-top: .75rem; }
.proposal-order li { margin: .25rem 0; }
.proposal-order li button { margin-left: .4rem; }
.proposal-page-image { display: block; width: 100%; height: auto; margin-top: .75rem; }
</style>
