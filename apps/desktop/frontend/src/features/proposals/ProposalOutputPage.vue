<script setup lang="ts">
import WorkspaceSectionPreview from '../../components/WorkspaceSectionPreview.vue';
import type { WorkspacePreviewSection } from '../../components/workspacePreview';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import StorageOfficialProposal from './StorageOfficialProposal.vue';
import { proposalReportPeriod, type ProposalReportDay } from './storageOfficialProposal';
import PlatformContactDialog from "../../components/PlatformContactDialog.vue";
import type { FinancialPerspective } from "../../application/financialTypes";
import type { EnergyBillInput } from "../../application/couplingTypes";
import { aiFailure } from "../../application/homeConversation";
import { makeProposalDocument, projectProposalData, proposalFinanceView, proposalFinancialSummary } from "./proposalDocument";
import { renderProposalHtml, renderProposalPdf, renderProposalPng } from "./proposalRender";
import { buildProposalPreview } from "./proposalPreview";
import { formatProposalWorkbookPreview, makeProposalWorkbook, renderProposalWorkbook } from "./proposalWorkbook";
import { makeMeterProposalDocument, makeMeterProposalWorkbook, meterProposalData, meterProposalSummary, sameMeterSources, type MeterProposalSource, type MeterProposalOpen } from "./meterProposal";
import { getAccountState, personalCompanyPort, type PersonalCompany } from "./personalCompanies";
import {
  availableProposalGroups, capacitySummary, emptyProposalSettings, proposalBasisLabel, proposalExportFormat, proposalFormats,
  proposalName, proposalPort, proposalSettings, readProposalTemplateDefault,
  type OpenProposal, type ProposalCandidate, type ProposalCatalog, type ProposalFormat, type ProposalLevel, type ProposalProjectCompany, type ProposalSettings, type ProposalTemplate,
} from "./proposalModels";

const props = defineProps<{
  projectId: string; countryCode: string; projectName: string; contextKey?: string; draftMonths: EnergyBillInput["months"];
  candidate: ProposalCandidate | null; opened: OpenProposal | null; history: boolean;
  preferredTemplateId?: string | undefined; accountId?: string | null;
  bundledSample?: boolean;
  pending: boolean; basis: FinancialPerspective; assistantPng?:boolean; assistantH5?:boolean; assistantComplete?:boolean; assistantSection?:WorkspacePreviewSection|null;
  adopt?: (candidate: ProposalCandidate, basis: FinancialPerspective) => Promise<void>;
  edit?: (proposalId: string) => Promise<void>;
  backToDraft: () => void;
  meter?: { opened: MeterProposalOpen | null; confirmedSources?: readonly MeterProposalSource[]; ready: boolean; hint: string; adopt: (basis: FinancialPerspective) => Promise<void> };
}>();
const settings = ref<ProposalSettings>(emptyProposalSettings());
const savedSettings = shallowRef<{revision:number;content:ProposalSettings}|null>(null);
const catalog = shallowRef<ProposalCatalog|null>(null);
const catalogError = ref("");
const catalogLoading=ref(false),settingsLoading=ref(false);
const pending = ref("");
const message = ref("");
const error = ref("");
const aiMessage = ref("");
const lookupPending = ref(false);
const historyCompany = ref<ProposalProjectCompany>({ owner: "", introduction: "" });
const historyCompanyReady = ref(false);
const historyCompanyLocked = ref(false);
let lookupRequest = 0;
let defaultMonth = false;
const companyId = ref("");
const personal = shallowRef<PersonalCompany[]>([]);
const personalEpoch = ref<number | null>(null);
const personalError = ref("");
const companyChoiceMade = ref(false);
const personalResolving = ref(true);
const contactIndex = ref(-1);
const templateId = ref("");
const formatLevel = ref<ProposalLevel>("BRIEF");
const formatChoice = ref<ProposalFormat>("H5");
// A frozen total proves which results were saved, not that the meters were independent.
// Resolve the scope before computing any customer metrics, preview or file.
const meterSnapshot = computed(() => props.meter?.opened ?? null);
const meterScope = computed(() => {
  const saved = meterSnapshot.value;
  if (!saved || props.pending) return "";
  const { sources, display, proposalId } = saved.summary;
  if (!proposalId || sources.length < 2 || sources.length !== saved.snapshots.length || sources.length !== display.length ||
      sources.some(s => !s.workspaceId || !s.archiveSha256 || !s.projectVersionId) ||
      new Set(sources.map(s => s.workspaceId)).size !== sources.length) return "";
  return JSON.stringify([props.contextKey, props.accountId, props.projectId, proposalId, sources]);
});
const confirmedHistory = ref("");
watch([meterScope, meterSnapshot, () => props.history], () => { confirmedHistory.value = ""; }, { flush: "sync" });
const meterOpened = computed(() => {
  const saved = meterSnapshot.value;
  if (!saved || !meterScope.value) return null;
  const current = props.meter?.confirmedSources;
  if (current && sameMeterSources(current, saved.summary.sources)) return saved;
  return props.history && confirmedHistory.value === meterScope.value ? saved : null;
});
const openedProposal = computed(() => meterOpened.value ? meterProposalSummary(meterOpened.value.summary) : props.opened?.proposal);
const activeSnapshot = computed(() => meterOpened.value ?? props.opened);
const outputBasis = ref<FinancialPerspective>(openedProposal.value?.basis ?? props.basis);
let basisSelected = false;
const preview = ref("");
const previewBusy = ref(false);
const previewError = ref("");
let previewTimer: ReturnType<typeof setTimeout> | undefined;
const contactDialog = ref<InstanceType<typeof PlatformContactDialog> | null>(null);
const previewImages = ref<string[]>([]);
let alive=true, catalogRequest=0, settingsRequest=0, accountRequest=0, previewRequest=0;
const defaultCompanyId = "6354843f-2e44-4e65-9bf4-8f38a73bf6c7";
const issuerOptions = computed(() => [
  ...(catalog.value?.companies ?? []).map(value => ({ key: "PLATFORM:" + value.id, value, label: "平台" })),
  ...personal.value.map(value => ({ key: "PERSONAL:" + value.id, value, label: "我的企业" })),
]);
const company = computed(() => issuerOptions.value.find(entry => entry.key === companyId.value)?.value);
const officialCompany = computed(() => companyChoiceMade.value ? company.value : personal.value[0] ?? company.value);
const contact = computed(() => company.value?.contacts[contactIndex.value]);
const meterData = computed(() => meterOpened.value ? meterProposalData(meterOpened.value,outputBasis.value) : null);
const shownSettings = computed(() => props.history && activeSnapshot.value ?
  meterOpened.value?.settings.content ?? proposalSettings(props.opened!) : settings.value);
const months = computed(() => props.history && activeSnapshot.value ?
  (meterData.value ? [] : props.opened?.archive.content.couplingWorkspace?.input.bill.months ?? []) : props.draftMonths);
const monthOptions = computed(() => [...new Set(months.value.map(month => Number(month.month.slice(5, 7))))]
  .filter(month => Number.isInteger(month) && month >= 1 && month <= 12).sort((a, b) => a - b));
function previousBillMonth(now = new Date()): number | null {
  const month = now.getMonth() || 12;
  return monthOptions.value.includes(month) ? month : null;
}
const matched = computed(() => !!meterOpened.value || (!!props.opened && (props.history ||
  props.candidate?.projectVersionId===props.opened.proposal.projectVersionId)));
const result = computed(() => {
  if(!props.opened)return null;
  try{return projectProposalData(props.opened);}catch{return null;}
});
const officialReady = computed(() => {
  const opened = props.opened;
  return matched.value && !meterOpened.value && !!opened?.archive.content.couplingWorkspace
    && !!opened.archive.calculation && opened.archive.projectVersionId === opened.proposal.projectVersionId
    && !!result.value?.actual.models?.length;
});
const useOfficialOutput = computed(() => officialReady.value && (!props.assistantSection || props.assistantSection==='proposal-template'));
const officialOutput=ref<InstanceType<typeof StorageOfficialProposal>>();
const reportDayChoice = shallowRef<ProposalReportDay>();
const reportPeriod = computed(() => officialReady.value && props.opened && result.value
  ? proposalReportPeriod(props.opened, result.value.actual, reportDayChoice.value) : null);
watch([() => props.projectId, () => props.accountId, () => props.opened?.proposal.proposalId,
  () => props.opened?.proposal.archiveSha256, () => props.history], () => { reportDayChoice.value = undefined; });
function selectReportMonth(event: Event) {
  reportDayChoice.value = { month: Number((event.target as HTMLSelectElement).value), day: '' };
}
function selectReportDay(event: Event) {
  reportDayChoice.value = { month: reportPeriod.value?.month ?? null, day: (event.target as HTMLSelectElement).value };
}
const showCompanyForm = computed(() => !props.history || (officialReady.value && !props.assistantSection));
const projectCompany = computed(() => props.history ? historyCompany.value : settings.value);
const companyEditable = computed(() => !pending.value && (props.history
  ? showCompanyForm.value && historyCompanyReady.value && !historyCompanyLocked.value : !!savedSettings.value));
watch([() => props.projectId, () => props.accountId, activeSnapshot, () => props.history], () => {
  lookupRequest++;
  lookupPending.value = false;
  aiMessage.value = "";
  const { owner, industry = "", introduction } = shownSettings.value;
  historyCompany.value = { owner, industry, introduction };
  historyCompanyReady.value = false;
  historyCompanyLocked.value = false;
}, { immediate: true });

function loadReportCompany(profile: ProposalProjectCompany | undefined, locked: boolean) {
  if (!props.history) return;
  if (profile) historyCompany.value = { ...profile };
  historyCompanyReady.value = true;
  historyCompanyLocked.value = locked;
}

async function addCompanyFromAi() {
  const company = projectCompany.value;
  const name = company.owner.trim();
  if (!name || !companyEditable.value || lookupPending.value) return;
  const ticket = ++lookupRequest;
  lookupPending.value = true;
  aiMessage.value = "";
  const current = () => alive && ticket === lookupRequest && company === projectCompany.value && name === company.owner.trim();
  try {
    const found = await proposalPort.lookupCompany(props.projectId, name);
    if (!current() || !companyEditable.value) return;
    if (found.status !== "MATCHED") {
      aiMessage.value = found.status === "AMBIGUOUS" ? "有多条可能匹配的记录，请填写企业全称后重试。" : "未查到可确认的企业资料，可手动填写。";
      return;
    }
    if (!company.industry?.trim() && found.industry) company.industry = found.industry;
    if (!company.introduction.trim() && found.introduction) company.introduction = found.introduction + '\n资料来源：' + found.source;
    aiMessage.value = "已查询公开资料并保留来源。请核对用电企业主体和内容。";
  } catch (reason) {
    if (current()) aiMessage.value = aiFailure(reason);
  } finally {
    if (alive && ticket === lookupRequest) lookupPending.value = false;
  }
}
const templates = computed(() => availableProposalGroups(catalog.value));
const currentTemplate = computed(() => templates.value.find(t=>t.id===templateId.value));
const formats = computed(() => [...new Set((currentTemplate.value?.variants ?? []).map(variant => variant.format))]);
const selectedVariant = computed(() => {
  const variants = (currentTemplate.value?.variants ?? []).filter(variant => variant.format === formatChoice.value);
  return variants.find(variant => variant.level === formatLevel.value && proposalExportFormat(variant.level, variant.format))
    ?? variants.find(variant => proposalExportFormat(variant.level, variant.format)) ?? variants[0];
});
const template = computed<ProposalTemplate | null>(() => currentTemplate.value && selectedVariant.value
  ? { id: currentTemplate.value.id, name: currentTemplate.value.name, version: currentTemplate.value.version, level: selectedVariant.value.level }
  : null);
const exportFormat = computed(() => selectedVariant.value ? proposalExportFormat(selectedVariant.value.level, formatChoice.value) : null);
const outputView = computed(() => meterData.value?.finance ?? (result.value && proposalFinanceView(result.value, outputBasis.value)));
const outputSummary = computed(() => meterData.value?.summary ?? (result.value && proposalFinancialSummary(result.value, outputBasis.value)));
const adoptReady = computed(() => props.meter?.ready ?? !!props.candidate);
const canPreview = computed(() => !useOfficialOutput.value && matched.value && !!outputView.value && !props.pending && !!template.value);
const canExport = computed(() => canPreview.value && !!exportFormat.value && !pending.value && !previewBusy.value);

function selectOutputBasis() { basisSelected = true; }
watch([openedProposal, () => props.history, () => props.basis], ([opened, history, basis], [, wasHistory]) => {
  if (opened && (history || !basisSelected)) outputBasis.value = opened.basis;
  else if (!opened && (wasHistory || !basisSelected)) {
    basisSelected = false;
    outputBasis.value = basis;
  }
}, { flush: "sync" });
const changed = computed(()=>!!savedSettings.value && JSON.stringify(savedSettings.value.content)!==JSON.stringify(settings.value));

function selectCompany() { companyChoiceMade.value = true; contactIndex.value = -1; }
function selectEntryTemplate() {
  const defaults = readProposalTemplateDefault(props.countryCode, props.accountId);
  const briefFormat = props.assistantH5 ? 'H5' : props.assistantPng ? 'PNG' : null;
  const options = briefFormat ? templates.value.filter(group => group.variants.some(item => item.level==='BRIEF'&&item.format===briefFormat)) : templates.value;
  const group = options.find(item => item.id === props.preferredTemplateId)
    ?? options.find(item => item.id === defaults) ?? options[0];
  templateId.value = group?.id ?? "";
  if(briefFormat){formatLevel.value='BRIEF';formatChoice.value=briefFormat;return;}
  const variant = group?.variants.find(item => item.format !== "EXCEL" && item.format !== "PPT" && item.format !== "WORD" && proposalExportFormat(item.level, item.format))
    ?? group?.variants.find(item => proposalExportFormat(item.level, item.format)) ?? group?.variants[0];
  if (variant) { formatLevel.value = variant.level; formatChoice.value = variant.format; }
}

async function loadCatalog() {
  const ticket=++catalogRequest;
  catalogLoading.value=true;
  catalogError.value="";
  try {
    const value=await proposalPort.catalog(props.countryCode, props.bundledSample ? props.projectId : undefined);
    if(!alive||ticket!==catalogRequest)return;
    catalog.value=value;
    if (!templates.value.some(t => t.id === templateId.value)) selectEntryTemplate();
    if (companyId.value.startsWith("PLATFORM:") && !company.value) { companyId.value=""; contactIndex.value=-1; }
    if (!companyChoiceMade.value && !companyId.value && value.companies.some(c => c.id === defaultCompanyId)) {
      companyId.value = "PLATFORM:" + defaultCompanyId;
    }
  } catch {
    if(alive&&ticket===catalogRequest){catalog.value=null;catalogError.value="没有读取到方案模板，请登录并联网后重试。";}
  }finally{if(alive&&ticket===catalogRequest)catalogLoading.value=false;}
}
async function loadPersonal() {
  const request = ++accountRequest;
  personalResolving.value = true;
  personal.value = [];
  personalEpoch.value = null;
  personalError.value = "";
  if (companyId.value.startsWith("PERSONAL:")) { companyId.value = ""; contactIndex.value = -1; }
  try {
    const state = await getAccountState();
    if (!alive || request !== accountRequest || !state.user) return;
    const rows = await personalCompanyPort.list(props.countryCode, state.epoch);
    const current = await getAccountState();
    if (!alive || request !== accountRequest || current.epoch !== state.epoch) return;
    personal.value = rows;
    personalEpoch.value = state.epoch;
  } catch {
    if (alive && request === accountRequest) personalError.value = "暂时无法读取我的企业。";
  } finally {
    if (alive && request === accountRequest) personalResolving.value = false;
  }
}
async function assertOfficialIssuerCurrent() {
  if (!personal.value.some(entry => entry === officialCompany.value)) return;
  if (personalEpoch.value == null || (await getAccountState()).epoch !== personalEpoch.value) {
    void loadPersonal();
    throw Error("PROPOSAL_ISSUER_CHANGED");
  }
}
async function assertIssuerCurrent() {
  if (!companyId.value.startsWith("PERSONAL:")) return;
  const epoch = personalEpoch.value;
  if (epoch == null || (await getAccountState()).epoch !== epoch) {
    void loadPersonal();
    throw Error("PROPOSAL_ISSUER_CHANGED");
  }
}
async function loadSettings() {
  const ticket=++settingsRequest;
  settingsLoading.value=true;
  try {
    const stored=await proposalPort.settings(props.projectId);
    if(!alive||ticket!==settingsRequest)return;
    savedSettings.value = stored;
    settings.value = structuredClone(stored.content);
    defaultMonth = stored.revision === 0 && stored.content.selectedMonth === null;
    if (defaultMonth) settings.value.selectedMonth = previousBillMonth();
  }catch{if(alive&&ticket===settingsRequest)error.value="无法读取项目方案资料，请重新打开项目。";}
  finally{if(alive&&ticket===settingsRequest)settingsLoading.value=false;}
}
async function saveSettings() {
  if(!savedSettings.value)throw Error("PROPOSAL_SETTINGS_UNAVAILABLE");
  if(!changed.value)return;
  const content={...settings.value,photos:settings.value.photos.map(p=>({...p}))};
  const stored=await proposalPort.saveSettings(props.projectId,savedSettings.value.revision,content);
  if(alive){savedSettings.value=stored;defaultMonth=false;message.value="方案资料已保存。";}
}
async function handleSettings() {
  if(pending.value)return;
  pending.value="保存资料";error.value="";
  try{await saveSettings();}catch{error.value="方案资料保存失败，请核对后重试。";}
  finally{pending.value="";}
}
async function adopt() {
  const candidate=props.candidate;
  if(!adoptReady.value||pending.value||props.history)return;
  const basis = outputBasis.value;
  if (matched.value && result.value && !outputView.value) {
    error.value = "这份已保存测算没有所选算法的财务结果。";
    return;
  }
  pending.value="采用本次模拟";message.value="";error.value="";
  try {
    if (defaultMonth) settings.value.selectedMonth = previousBillMonth();
    await saveSettings();
    if(props.meter)await props.meter.adopt(basis);
    else if(candidate)await props.adopt?.(candidate,basis);
    if(alive)message.value="本次模拟已保存为方案。";
  }catch(reason){if(alive)error.value=String(reason).includes("PROJECT_PROPOSAL_BASIS_UNAVAILABLE")
    ? "这份已保存测算没有所选算法的财务结果。"
    : String(reason).includes("PROJECT_METER_PROPOSAL_PERIOD_MISMATCH")
      ? "各计量点的业务起点和运营期间须一致，才能生成合计方案。"
      : "采用未完成，请确认当前参数的测算结果已保存，再重试。";}
  finally{pending.value="";}
}
async function editFrom() {
  if(!props.opened||pending.value)return;
  pending.value="载入编辑草稿";error.value="";
  try {
    await props.edit?.(props.opened.proposal.proposalId);
    if(alive)await loadSettings();
  }catch{if(alive)error.value="载入编辑草稿未完成，历史方案仍可查看。";}
  finally{pending.value="";}
}
async function addPhotos(event:Event) {
  const input=event.target as HTMLInputElement;
  const files=Array.from(input.files??[]);
  input.value="";
  error.value="";
  if(!files.length)return;
  if(files.length+settings.value.photos.length>4){error.value="最多选取 4 张现场照片。";return;}
  pending.value="读取现场照片";
  try{
    const added=[];
    for(const file of files){
      if(!["image/jpeg","image/png"].includes(file.type)||file.size>20*1024*1024)throw Error("PHOTO_INVALID");
      const image=await createImageBitmap(file);
      try{
        const factor=Math.min(1,1280/Math.max(image.width,image.height));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(image.width*factor));canvas.height=Math.max(1,Math.round(image.height*factor));
        const context=canvas.getContext("2d");
        if(!context)throw Error("PHOTO_INVALID");
        context.fillStyle="#fff";context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
        let dataUrl=canvas.toDataURL("image/jpeg",.78);
        if(dataUrl.length>650000)dataUrl=canvas.toDataURL("image/jpeg",.58);
        if(dataUrl.length>650000)throw Error("PHOTO_TOO_LARGE");
        added.push({name:file.name.slice(0,120),dataUrl});
      }finally{image.close();}
    }
    if(alive)settings.value.photos.push(...added);
  }catch{if(alive)error.value="请选用可读取的 PNG 或 JPEG 照片（单张原图不超过 20 MB）。";}
  finally{pending.value="";}
}
function movePhoto(index:number, offset:number) {
  const photos=settings.value.photos;
  const other=photos[index+offset],current=photos[index];
  if(other&&current){photos[index]=other;photos[index+offset]=current;}
}
async function makeDocument(template:ProposalTemplate) {
  if(meterOpened.value&&meterData.value)return makeMeterProposalDocument(meterOpened.value,meterData.value,template,outputBasis.value,company.value,contact.value);
  if(!props.opened||!result.value)throw Error("PROPOSAL_RESULT_UNAVAILABLE");
  return makeProposalDocument(props.opened,result.value,proposalSettings(props.opened),template,company.value,contact.value,outputBasis.value);
}
function makeWorkbook(basis:FinancialPerspective) {
  if(meterOpened.value&&meterData.value)return makeMeterProposalWorkbook(meterOpened.value,meterData.value,basis);
  if(!props.opened||!result.value)throw Error("PROPOSAL_RESULT_UNAVAILABLE");
  return makeProposalWorkbook(props.opened,result.value,basis);
}
function clearPreview() {
  previewRequest++;
  clearTimeout(previewTimer);
  previewBusy.value = false;
  previewError.value = "";
  preview.value = "";
  for (const url of previewImages.value) URL.revokeObjectURL(url);
  previewImages.value = [];
}

function queuePreview() {
  clearPreview();
  const selected = template.value;
  if (!canPreview.value || !selected) return;
  const ticket = previewRequest;
  const format = formatChoice.value;
  const basis = outputBasis.value;
  previewBusy.value = true;
  previewTimer = setTimeout(async () => {
    try {
      await assertIssuerCurrent();
      if (!alive || ticket !== previewRequest) return;
      const rendered = await buildProposalPreview(await makeDocument(selected), format,
        format === "EXCEL" ? formatProposalWorkbookPreview(makeWorkbook(basis)) : undefined);
      if (!alive || ticket !== previewRequest) return;
      await assertIssuerCurrent();
      if (!alive || ticket !== previewRequest) return;
      if (rendered.kind === "HTML") preview.value = rendered.html;
      else previewImages.value = rendered.images.map(image => URL.createObjectURL(image));
    } catch {
      if (alive && ticket === previewRequest) previewError.value = "暂时无法生成预览。请核对方案和出具方后重试。";
    } finally {
      if (alive && ticket === previewRequest) previewBusy.value = false;
    }
  }, 150);
}

async function exportFile() {
  if(props.assistantH5&&officialReady.value){await officialOutput.value?.saveH5();return;}
  const selected = template.value;
  const format = exportFormat.value;
  const opened = activeSnapshot.value;
  const proposal = openedProposal.value;
  if (!canExport.value || !selected || !format || !opened || !proposal) return;
  const context = props.contextKey;
  const basis = outputBasis.value;
  const selection = previewRequest;
  const issuer = companyId.value;
  const stillCurrent = () => alive && context === props.contextKey && opened === activeSnapshot.value
    && selection === previewRequest && issuer === companyId.value;
  pending.value = "准备" + proposalFormats[format] + "文件";
  message.value = "";
  error.value = "";
  try{
    await assertIssuerCurrent();
    let file: Blob;
    if (format === "EXCEL") {
      file = await renderProposalWorkbook(makeWorkbook(basis));
    } else {
      const document = await makeDocument(selected);
      if (format === "PPT") {
        const { renderProposalPptx } = await import("./proposalPptx");
        file = await renderProposalPptx(document);
      } else if (format === "WORD") {
        const { renderProposalDocx } = await import("./proposalDocx");
        file = await renderProposalDocx(document);
      } else {
        file = format === "PDF" ? await renderProposalPdf(document) : format === "PNG" ? await renderProposalPng(document)
          : new Blob([renderProposalHtml(document)], { type: "text/html;charset=utf-8" });
      }
    }
    await assertIssuerCurrent();
    if (!stillCurrent()) return;
    const nameByArchive = format === "EXCEL" || format === "PPT" || format === "WORD";
    const projectName = "snapshots" in opened ? opened.snapshots[0]?.content.projectName || props.projectName
      : nameByArchive ? opened.archive.content.projectName || props.projectName : props.projectName;
    const clean = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
    const suffix = ("snapshots" in opened ? "-计量点合计" : "") + "-" + proposalName(proposal) + (nameByArchive ? "-" + proposalBasisLabel(basis) : "");
    const extension = { EXCEL: "xlsx", PPT: "pptx", WORD: "docx", H5: "html", PDF: "pdf", PNG: "png" }[format];
    const fileName = clean(projectName).slice(0, 100 - suffix.length) + suffix + "." + extension;
    pending.value = "请选择保存位置";
    const destination = await proposalPort.saveExport(fileName, file);
    if (stillCurrent()) message.value = destination === null ? "已取消保存。" : "已保存至 " + destination;
  } catch (reason) {
    if (stillCurrent()) {
      const code = String(reason);
      error.value = code.includes("PROPOSAL_EXPORT_WRITE_FAILED")
        ? "无法写入所选位置，请关闭正在打开的同名文件，或换一个文件夹。"
        : code.includes("PROPOSAL_EXPORT_EXTENSION")
          ? "文件后缀需与导出格式一致，请重新选择。"
          : "文件导出未完成，请核对当前方案和模板后重试。";
    }
  } finally {
    pending.value = "";
  }
}
watch([() => props.countryCode, () => props.contextKey, () => props.accountId], ([country, , account], [priorCountry, , priorAccount]) => {
  if (account !== priorAccount || country !== priorCountry) {
    companyChoiceMade.value = false;
    companyId.value = "";
    contactIndex.value = -1;
  }
  clearPreview(); contactDialog.value?.close(); templateId.value = ""; catalog.value = null; void loadCatalog(); void loadPersonal();
});
watch([() => props.preferredTemplateId,()=>props.assistantPng,()=>props.assistantH5], () => { if (catalog.value) selectEntryTemplate(); });
const assistantAdoption = new Set<string>();
watch([() => props.assistantPng||props.assistantH5,()=>props.candidate,()=>props.opened,()=>props.pending,savedSettings,template,company],
  ([enabled,candidate,opened,waiting,stored,selected,issuer])=>{
    if(!enabled||!candidate||opened||waiting||!stored||!selected||!issuer||pending.value||assistantAdoption.has(candidate.archiveSha256))return;
    assistantAdoption.add(candidate.archiveSha256);
    void adopt();
  },{flush:'post'});
watch(monthOptions, () => { if (defaultMonth) settings.value.selectedMonth = previousBillMonth(); });
watch(formats, choices => { if (!choices.includes(formatChoice.value) && choices[0]) formatChoice.value = choices[0]; });
watch([activeSnapshot, canPreview, templateId, formatLevel, formatChoice, outputBasis, company, contactIndex],
  queuePreview, { flush: "post", immediate: true });
onMounted(()=>{void loadSettings();void loadCatalog();void loadPersonal();});
onBeforeUnmount(()=>{alive=false;catalogRequest++;settingsRequest++;accountRequest++;clearPreview();});
function assistantH5State(){
  if(!props.assistantH5)return null;
  const processing=props.pending||!!pending.value||catalogLoading.value||settingsLoading.value||personalResolving.value;
  // The saved full proposal remains the H5 source while a different detail section is visible.
  if(officialReady.value){
    const state=officialOutput.value?.assistantH5State();
    return {html:state?.html??'',error:state?.error??'',message:state?.message??'',
      busy:processing||state?.busy===true,canExport:!processing&&state?.canExport===true};
  }
  if(props.assistantComplete)return {html:'',error:error.value||catalogError.value||(!props.pending&&catalog.value&&!company.value?'请选择方案出具公司。':''),
    message:processing?'正在准备完整项目方案…':'',busy:processing,canExport:false};
  return {html:matched.value?preview.value:'',error:error.value||catalogError.value||previewError.value||
    (catalog.value&&!template.value?'暂无简版 H5 模板。':catalog.value&&!company.value?'请选择方案出具公司。':''),
    message:message.value,busy:processing||previewBusy.value,canExport:!processing&&canExport.value};
}
async function retryAssistantH5(){
  if(officialReady.value){officialOutput.value?.retryAssistantH5();return;}
  error.value='';
  if(!catalog.value)await loadCatalog();
  if(!savedSettings.value)await loadSettings();
  if(!matched.value)await adopt();else queuePreview();
}
async function exportAssistantFormat(format:'WORD'|'PDF'|'PPT'|'EXCEL'){
 if(!props.assistantH5||!officialReady.value||!assistantH5State()?.canExport)return;
 await officialOutput.value?.saveFormat(format);
}
defineExpose({assistantH5State,retryAssistantH5,exportFile,exportAssistantFormat});
</script>

<template>
  <section v-if="!assistantH5 || assistantSection || useOfficialOutput" v-show="!assistantH5 || !!assistantSection" class="proposal-page" aria-label="方案输出">
    <header class="proposal-header">
      <div><h2>方案输出</h2><p>{{ history && openedProposal ? '查看 '+proposalName(openedProposal) : meter?'计量点合计':'当前项目草稿' }}</p></div>
      <div class="proposal-actions">
        <template v-if="history">
          <button type="button" @click="backToDraft">{{meter?'返回当前合计':'返回当前草稿'}}</button>
          <button v-if="!meter" class="primary" type="button" :disabled="!opened || !!pending" @click="editFrom">基于此方案编辑</button>
        </template>
        <button v-else class="primary" data-adopt-current-simulation type="button"
          :disabled="!adoptReady || !savedSettings || !!pending || props.pending" @click="adopt">{{meter?'采用各计量点已保存结果':'采用本次模拟'}}</button>
      </div>
    </header>
    <slot name="meter-bar"/>
    <p v-if="error" class="proposal-error" role="alert">{{error}}</p>
    <p v-else-if="pending || message" class="proposal-status" role="status">{{pending ? pending+'…' : message}}</p>
    <p v-if="matched && !outputView" role="alert">已保存的方案无法提供所选算法的数据。</p>
    <section v-if="history && meterSnapshot && !meterOpened && !props.pending" class="proposal-card">
      <p>这份合计方案还没有确认各表是否重复计量。如果总表已包含分表，请分别查看各表方案。</p>
      <p v-for="(source,i) in meterSnapshot.summary.sources" :key="source.workspaceId">
        {{meterSnapshot.summary.display[i]?.label}}
      </p>
      <button v-if="meterScope" type="button" data-confirm-archived-meter-scope @click="confirmedHistory=meterScope">
        我已核实这份历史方案各表用电和设备范围独立且无重叠，查看合计
      </button>
      <p v-else>缺少计量点资料，无法导出合计。</p>
    </section>
    <p v-else-if="!matched" class="proposal-muted">{{meter?.hint??'完成测算并采用结果后，可以按模板导出。'}}</p>
    <WorkspaceSectionPreview v-if="(matched&&openedProposal)||assistantSection==='adopted-proposal'" preview-section="adopted-proposal" title="已采用的模拟">
    <section class="proposal-card" aria-label="已采用的模拟">
      <template v-if="matched && openedProposal"><div class="preview-card-heading"><h3>{{proposalName(openedProposal)}} <small>{{proposalBasisLabel(outputBasis)}}</small></h3></div>
      <p>{{capacitySummary(openedProposal)}}</p>
      <dl class="proposal-kpis"><div><dt>全投资 IRR</dt><dd>{{outputSummary?.irr ?? '待补'}}</dd></div>
        <div><dt>全投资回收期</dt><dd>{{outputSummary?.payback ?? '待补'}}</dd></div>
        <div><dt>运营期</dt><dd>{{meterData?.operatingYears ?? result?.actual.projection.operatingYears ?? '待补'}} 年</dd></div></dl>
      <details v-if="history && meterOpened">
        <summary>包含的计量点</summary>
        <p v-for="(source,i) in meterOpened.summary.sources" :key="source.workspaceId">
          {{meterOpened.summary.display[i]?.label}}
        </p>
      </details>
      <details v-if="history && opened">
        <summary>保存时的项目参数</summary>
        <p>年用电量 {{opened.archive.content.couplingWorkspace?.input.common.annualEnergyKwh ?? '待补'}} kWh ·
          变压器 {{opened.archive.content.couplingWorkspace?.input.common.transformerCapacityKva ?? '待补'}} kVA</p>
        <p>测算起始月 {{opened.archive.content.couplingWorkspace?.input.common.businessMonth}}</p>
      </details></template>
      <p v-else role="status">{{props.pending ? '正在读取已采用的方案…' : '当前没有可查看的已采用方案。'}}</p>
    </section></WorkspaceSectionPreview>
    <WorkspaceSectionPreview preview-section="proposal-details" title="业主与项目资料">
    <section class="proposal-card"><div class="preview-card-heading"><h3>业主与项目资料</h3></div>
      <div class="proposal-fields">
        <label>项目企业名称<input v-if="showCompanyForm" v-model="projectCompany.owner" data-proposal-owner maxlength="160" placeholder="输入企业全称" :readonly="!companyEditable"/><span v-else>{{shownSettings.owner || '待补'}}</span></label>
        <label>所属行业<input v-if="showCompanyForm" v-model="projectCompany.industry" data-proposal-industry maxlength="60" placeholder="填写所属行业" :readonly="!companyEditable"/><span v-else>{{shownSettings.industry || '待补'}}</span></label>
        <div v-if="reportPeriod && !assistantSection" class="proposal-date-fields">
          <label>典型月份
            <select :value="reportPeriod.month ?? ''" data-proposal-month :disabled="!reportPeriod.monthOptions.length || !!pending" @change="selectReportMonth">
              <option v-if="!reportPeriod.monthOptions.length" value="">暂无月份</option>
              <option v-for="month in reportPeriod.monthOptions" :key="month" :value="month">{{month}} 月</option>
            </select>
          </label>
          <label>日期
            <select :value="reportPeriod.day" data-proposal-day :disabled="!reportPeriod.dayOptions.length || !!pending" @change="selectReportDay">
              <option v-if="!reportPeriod.dayOptions.length" value="">暂无负荷数据</option>
              <option v-for="day in reportPeriod.dayOptions" :key="day" :value="day">{{Number(day.slice(8, 10))}} 日</option>
            </select>
          </label>
        </div>
        <label v-else>典型月份
          <select v-if="!history" v-model="settings.selectedMonth" data-proposal-month :disabled="!savedSettings || !!pending" @change="defaultMonth=false">
            <option :value="null">请选择</option><option v-for="month in monthOptions" :key="month" :value="month">{{month}} 月</option>
          </select>
          <span v-else>{{shownSettings.selectedMonth && monthOptions.includes(shownSettings.selectedMonth) ? shownSettings.selectedMonth + ' 月' : '待选'}}</span>
        </label>
        <div class="full-row proposal-introduction">
          <div class="introduction-heading">
            <label v-if="showCompanyForm" for="proposal-project-introduction">用电企业简介</label><span v-else>用电企业简介</span>
            <button v-if="showCompanyForm" type="button" data-proposal-ai :disabled="!companyEditable || lookupPending || !projectCompany.owner.trim()" @click="addCompanyFromAi">{{ lookupPending ? '正在查询…' : 'AI 添加' }}</button>
          </div>
          <textarea v-if="showCompanyForm" id="proposal-project-introduction" v-model="projectCompany.introduction" maxlength="3000" rows="3" placeholder="填写企业简介" :readonly="!companyEditable"/>
          <small v-if="showCompanyForm" class="proposal-muted">填写用电方公开简介，可在末尾注明资料来源；AI 查询只发送企业全称，无法确认时可手动填写，不影响测算与导出。</small>
          <span v-else>{{shownSettings.introduction || '待补'}}</span>
          <small v-if="aiMessage" class="proposal-muted" role="status">{{aiMessage}}</small>
        </div>
      </div>
      <label v-if="!history" class="proposal-file">现场照片<input type="file" accept="image/jpeg,image/png" multiple :disabled="!!pending" @change="addPhotos"/></label>
      <div v-if="shownSettings.photos.length" class="proposal-photos">
        <figure v-for="(photo,index) in shownSettings.photos" :key="index"><img :src="photo.dataUrl" :alt="photo.name"/>
          <figcaption v-if="history">{{photo.name}}</figcaption>
          <template v-else><input v-model="photo.name" maxlength="120" :aria-label="'照片 '+(index+1)+' 说明'"/>
            <div class="proposal-actions"><button type="button" :disabled="index===0" @click="movePhoto(index,-1)">前移</button>
              <button type="button" :disabled="index===settings.photos.length-1" @click="movePhoto(index,1)">后移</button>
              <button type="button" @click="settings.photos.splice(index,1)">移除</button></div></template>
        </figure>
      </div>
      <button v-if="!history" type="button" :disabled="!changed || !!pending" @click="handleSettings">保存方案资料</button>
    </section></WorkspaceSectionPreview>
    <WorkspaceSectionPreview v-if="!meter || meterData" preview-section="proposal-template" title="出具方与模板">
    <section class="proposal-card"><div class="preview-card-heading"><h3>出具方与模板</h3></div>
      <div v-if="assistantPng && !matched" class="proposal-actions proposal-template">
        <p class="proposal-muted">采用已保存的测算结果后，可导出图片方案。</p>
        <button type="button" class="primary" :disabled="!candidate || !savedSettings || !!pending || props.pending" @click="adopt">采用本次模拟</button>
      </div>
      <p v-if="catalogError" class="proposal-muted">{{catalogError}} <button type="button" @click="loadCatalog">重新读取</button></p>
      <div class="proposal-fields proposal-issuer-fields">
        <label>出具公司
          <select v-model="companyId" :disabled="!!pending" @change="selectCompany">
            <option value="">未选择公司</option>
            <option v-for="entry in issuerOptions" :key="entry.key" :value="entry.key">{{entry.value.name}} · {{entry.label}}</option>
          </select>
        </label>
        <label>业务员
          <select v-model="contactIndex" :disabled="!company || !!pending">
            <option :value="-1">未选择业务员</option>
            <option v-for="(person,index) in company?.contacts" :key="index" :value="index">{{person.name}} · {{person.phone}}</option>
          </select>
        </label>
        <label>输出指标
          <select v-model="outputBasis" data-proposal-basis :disabled="!!pending || props.pending" @change="selectOutputBasis">
            <option value="INVESTOR">资方算法</option>
            <option value="MARKET">市场算法</option>
          </select>
        </label>
      </div>
      <p v-if="matched && result && !outputView" class="proposal-muted" role="status">这份已保存测算没有{{proposalBasisLabel(outputBasis)}}的财务结果。</p>
      <p v-if="personalError" class="proposal-muted">{{personalError}}</p>
      <!-- Keep the exact saved proposal alive across detail previews; only its visibility changes. -->
      <StorageOfficialProposal v-if="officialReady && opened && result" v-show="useOfficialOutput" ref="officialOutput"
      :key="opened.proposal.proposalId" :opened="opened" :result="result" :account-id="accountId" :company="officialCompany"
      :issuer-loading="personalResolving || (!catalog && !catalogError)" :verify-issuer="assertOfficialIssuerCurrent"
      :basis="outputBasis" :contact="contact" :project-company="projectCompany" :report-day="reportPeriod ?? undefined" @company-profile="loadReportCompany"/>
      <template v-if="useOfficialOutput && opened && result">
        <div class="proposal-actions proposal-template">
          <button type="button" class="primary" data-proposal-contact @click="contactDialog?.open()">定制您的专属方案</button>
        </div>
      </template>
      <template v-else>
      <div v-if="templates.length" class="proposal-fields">
        <label>模板组<select v-model="templateId" :disabled="!!pending"><option v-for="group in templates" :key="group.id" :value="group.id">{{group.name}}</option></select></label>
        <span>同一方案内容，多种输出格式</span>
        <label>格式<select v-model="formatChoice" data-proposal-format :disabled="!!pending"><option v-for="format in formats" :key="format" :value="format">{{proposalFormats[format]}}</option></select></label>
      </div>
      <div class="proposal-actions proposal-template">
        <button type="button" class="primary" data-proposal-contact @click="contactDialog?.open()">定制您的专属方案</button>
        <button v-if="templates.length && exportFormat" type="button" :data-proposal-export="exportFormat" :disabled="!canExport" @click="exportFile">导出 {{proposalFormats[exportFormat]}}</button>
        <small v-else-if="templates.length">当前格式提供版式预览。</small>
      </div>
      <p v-if="previewBusy" class="proposal-muted" role="status">正在生成预览…</p>
      <p v-else-if="previewError" class="proposal-error" role="alert">{{previewError}} <button type="button" @click="queuePreview">重试</button></p>
      <iframe v-if="preview" class="proposal-preview" title="方案输出预览" sandbox="" :srcdoc="preview"></iframe>
      <div v-if="previewImages.length" class="proposal-preview-pages" aria-label="方案预览页">
        <img v-for="(page,index) in previewImages" :key="page" :src="page" :alt="`方案预览第 ${index + 1} 页`" loading="lazy">
      </div>
      </template>
      <PlatformContactDialog ref="contactDialog" :country-code="countryCode" title="请扫码添加客服微信" wants="CUSTOM" />
    </section></WorkspaceSectionPreview>
  </section>
</template>

<style scoped>
.preview-card-heading{display:flex;align-items:center;justify-content:space-between;gap:1rem}.proposal-status{overflow-wrap:anywhere}
.proposal-page{display:grid;gap:1rem;color:var(--approved-text,#173448);max-width:100%}
.proposal-header,.proposal-template,.proposal-actions{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap}
.proposal-header h2,.proposal-card h3{margin:0}.proposal-header p{margin:.25rem 0 0;color:var(--approved-muted)}
.proposal-card{padding:1rem;border:1px solid var(--approved-line,#dce6ee);border-radius:1rem;background:#fff;display:grid;gap:.8rem;min-width:0}
.proposal-card p,.proposal-page>p{margin:0}.proposal-muted,small,dt{color:var(--approved-muted,#526d80)}.proposal-error{color:var(--yhc-danger,#a5312d)}
.proposal-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:.7rem}
.proposal-issuer-fields{grid-template-columns:repeat(3,minmax(0,1fr))}
@media(max-width:850px){.proposal-issuer-fields{grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}}
.proposal-fields label,.proposal-file{display:grid;gap:.35rem}.full-row{grid-column:1/-1}
.proposal-date-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.7rem}
.proposal-date-fields select{min-width:0}
.proposal-page input:not([type=radio]),.proposal-page select,.proposal-page textarea,.proposal-page button{font:inherit;border:1px solid var(--approved-line,#dce6ee);border-radius:.5rem;padding:.45rem .65rem;background:#fff;color:inherit;min-width:0}
.proposal-page button{cursor:pointer;justify-self:start}.proposal-page button:disabled{opacity:.45;cursor:default}.proposal-page .primary{background:#155b93;color:#fff;border-color:#155b93}
.proposal-template{border-top:1px solid var(--approved-line,#dce6ee);padding:.6rem 0}.proposal-template label{display:flex;align-items:center;gap:.5rem}
.proposal-kpis{display:flex;flex-wrap:wrap;gap:1.8rem;margin:0}.proposal-kpis dd{margin:0;font-weight:700}
.proposal-photos{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.75rem}.proposal-photos figure{margin:0;display:grid;gap:.4rem}
.proposal-photos img{width:100%;height:7rem;object-fit:contain;background:#f4f8fb;border-radius:.4rem}
.proposal-introduction{display:grid;gap:.35rem}
.introduction-heading{display:flex;align-items:center;justify-content:space-between;gap:.8rem}
.introduction-heading label{display:inline}
.proposal-preview{width:100%;height:38rem;border:1px solid var(--approved-line,#dce6ee);border-radius:.6rem}
.proposal-preview-pages{display:grid;gap:.8rem;max-height:42rem;overflow:auto;justify-items:center;background:#f4f8fb;padding:.8rem;border-radius:.6rem}
.proposal-preview-pages img{max-width:min(100%,48rem);height:auto;background:#fff;border:1px solid var(--approved-line,#dce6ee)}
</style>
