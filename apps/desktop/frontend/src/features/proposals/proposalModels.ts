import { Exact } from "../../application/economicDecimal";
import { financialNumber } from "../../application/financialOperatingReport";
import { invokeDesktopCommand } from "../../infrastructure/desktopBridge";
import type { ProjectCouplingArchive, ProjectCouplingOpen } from "../../application/projectCouplingContract";
import type { ProjectWorkingDraft } from "../../application/workingDraft";
import type { FinancialPerspective } from "../../application/financialTypes";
import type { ModelCode } from "../../application/couplingTypes";

export const proposalFormats = { H5: "H5", PNG: "图片", PPT: "PPT", PDF: "PDF", WORD: "Word", EXCEL: "Excel" } as const;
export const proposalLevels = { BRIEF: "简版", DETAILED: "详版" } as const;
export type ProposalFormat = keyof typeof proposalFormats;
export type ProposalLevel = keyof typeof proposalLevels;
export type ProposalExportFormat = "H5" | "PNG" | "PDF" | "PPT" | "WORD" | "EXCEL";
export interface ProposalEntry { templateId: string; proposalId?: string }

function proposalTemplateKey(countryCode: string, accountId?: string | null) {
  return "yhcpower.proposal.default." + JSON.stringify([countryCode, accountId ?? null]);
}

export function readProposalTemplateDefault(countryCode: string, accountId?: string | null): string {
  try { return localStorage.getItem(proposalTemplateKey(countryCode, accountId)) ?? ""; }
  catch { return ""; }
}

export function saveProposalTemplateDefault(countryCode: string, accountId: string | null | undefined, templateId: string) {
  localStorage.setItem(proposalTemplateKey(countryCode, accountId), templateId);
}

export interface ProposalVariant { level: ProposalLevel; format: ProposalFormat }
export interface ProposalTemplate { id: string; version: number; name: string; level?: ProposalLevel; formatCodes?: ProposalExportFormat[] }
export interface ProposalTemplateGroup extends Omit<ProposalTemplate, "level" | "formatCodes"> { variants: ProposalVariant[] }
export function availableProposalGroups(catalog: ProposalCatalog | null): ProposalTemplateGroup[] {
  return catalog?.templateGroups ?? catalog?.templates.map(template => ({
    id: template.id, name: template.name, version: template.version,
    variants: (template.formatCodes ?? []).map(format => ({
      level: template.id === "detail-v1" ? "DETAILED" : "BRIEF", format,
    })),
  })) ?? [];
}
export function proposalExportFormat(level: ProposalLevel, format: ProposalFormat): ProposalExportFormat | null {
  if (format === "EXCEL" || (level === "DETAILED" && (format === "PDF" || format === "PPT" || format === "WORD"))) return format;
  if (level === "BRIEF" && (format === "H5" || format === "PNG")) return format;
  return null;
}
export interface ProposalCompany {
  id: string; version: number; name: string; introduction: string; address: string; website: string; phone: string;
  logo?: string; qrCode?: string; cases: { name: string; description: string }[]; contacts: { name: string; phone: string }[];
}
export interface ProposalCatalog { templates: ProposalTemplate[]; templateGroups?: ProposalTemplateGroup[]; companies: ProposalCompany[] }
export interface PlatformContact {
  revision: number;
  phone: string;
  groupQrCode: string | null;
  customerServiceQrCode: string | null;
  officialAccountQrCode?: string | null;
  miniProgramQrCode?: string | null;
}

export interface WechatSupport {
  url: string | null;
  qrModules: string[] | null;
}

const wechatSupportQuery = "(?:id|enc_scene|encScene|scene_param)=[A-Za-z0-9_.~%+=-]+";
const wechatSupportUrl = new RegExp(
  `^https://work\\.weixin\\.qq\\.com/(?:kfid|kf)/[A-Za-z0-9_-]+(?:\\?${wechatSupportQuery}(?:&${wechatSupportQuery})*)?$`,
);

function parseWechatSupport(value: unknown): WechatSupport {
  const row = value as Partial<WechatSupport> | null;
  if (row?.url === null && row.qrModules === null) return { url: null, qrModules: null };
  const url = row?.url;
  const modules = row?.qrModules;
  if (typeof url !== "string" || url.length > 512 || /\s/.test(url) || !wechatSupportUrl.test(url) ||
      !Array.isArray(modules) || modules.length < 29 || modules.length > 185 || (modules.length - 29) % 4 !== 0 ||
      !modules.every(line => typeof line === "string" && line.length === modules.length && !/[^01]/.test(line))) {
    throw Error("WECHAT_SUPPORT_RESPONSE_INVALID");
  }
  return { url, qrModules: modules };
}

function parsePlatformContact(value: PlatformContact): PlatformContact {
  const qr = (image: unknown) => image === null || (typeof image === "string" && image.length <= 700000 &&
    /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image));
  if (!value || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      typeof value.phone !== "string" || value.phone.length > 100 ||
      !qr(value.groupQrCode) || !qr(value.customerServiceQrCode) ||
      !qr(value.officialAccountQrCode ?? null) || !qr(value.miniProgramQrCode ?? null)) {
    throw Error("PLATFORM_CONTACT_RESPONSE_INVALID");
  }
  return value;
}

export interface ProposalPhoto { name: string; dataUrl: string }
export interface ProposalSettings {
  owner: string; industry?: string; introduction: string; selectedMonth: number | null; photos: ProposalPhoto[];
}
export type ProposalProjectCompany = Pick<ProposalSettings, "owner" | "industry" | "introduction">;
export type ProposalCompanyLookup =
  | { status: "MATCHED"; industry?: string; introduction?: string; source: string }
  | { status: "AMBIGUOUS" | "NOT_FOUND" };
export interface SavedProposalSettings { revision: number; content: ProposalSettings }
export interface ProposalSummary {
  proposalId: string; number: number; adoptedAt: string; projectVersionId: string;
  draftRevision: number; archiveSha256: string; basis: FinancialPerspective;
  capacities?: { label: string; value: string; unit: string }[];
  irr?: string | null; payback?: string | null;
}
export interface ProposalCandidate { expectedDraftRevision: number; projectVersionId: string; archiveSha256: string }
export interface ProposalCopy { introduction: string; highlights: ('investment' | 'operations' | 'cooperation')[] }
export interface OpenProposal extends ProjectCouplingOpen {
  proposal: ProposalSummary; archive: ProjectCouplingArchive; settings: ProposalSettings | SavedProposalSettings;
}
export const emptyProposalSettings = (): ProposalSettings => ({owner:"",introduction:"",selectedMonth:null,photos:[]});
export function proposalSettings(opened: OpenProposal): ProposalSettings {
  return "content" in opened.settings ? opened.settings.content : opened.settings;
}
export const proposalPort = {
  async lookupCompany(projectId: string, company: string) {
    const { epoch: accountEpoch } = await invokeDesktopCommand<{ epoch: number }>("product_account_status");
    return invokeDesktopCommand<ProposalCompanyLookup>("lookup_proposal_company", { accountEpoch, projectId, company });
  },
  async arrange(projectId: string, models: ModelCode[], transformerEstimated: boolean) {
    const { epoch: accountEpoch } = await invokeDesktopCommand<{ epoch: number }>("product_account_status");
    return invokeDesktopCommand<ProposalCopy>("ask_official_proposal_ai", { accountEpoch, projectId, models, transformerEstimated });
  },
  async saveExport(fileName: string, file: Blob, view?: "footprint") {
    const encodedName = btoa(String.fromCharCode(...new TextEncoder().encode(fileName)));
    return invokeDesktopCommand<string | null>("save_proposal_export", await file.arrayBuffer(),
      { headers: { "x-yhc-export-name": encodedName, ...(view === "footprint" ? { "x-yhc-export-view": view } : {}) } });
  },
  list: (projectId: string) => invokeDesktopCommand<ProposalSummary[]>("list_project_proposals", {projectId}),
  adopt: (projectId: string, candidate: ProposalCandidate, basis: FinancialPerspective) =>
    invokeDesktopCommand<ProposalSummary>("adopt_project_proposal", {projectId, ...candidate, basis}),
  read: (projectId: string, proposalId: string) => invokeDesktopCommand<OpenProposal>("read_project_proposal", {projectId,proposalId}),
  edit: (projectId: string, proposalId: string, expectedDraftRevision: number) =>
    invokeDesktopCommand<ProjectWorkingDraft>("edit_from_project_proposal", {projectId,proposalId,expectedDraftRevision}),
  settings: (projectId: string) => invokeDesktopCommand<SavedProposalSettings>("read_project_proposal_settings",{projectId}),
  saveSettings: (projectId: string, expectedRevision: number, content: ProposalSettings) =>
    invokeDesktopCommand<SavedProposalSettings>("save_project_proposal_settings",{projectId,expectedRevision,content}),
  catalog: (countryCode: string, sampleProjectId?: string) => invokeDesktopCommand<ProposalCatalog>("read_proposal_catalog",{countryCode,...(sampleProjectId?{sampleProjectId}:{})}),
  platformContact: (countryCode: string) =>
    invokeDesktopCommand<PlatformContact>("read_platform_contact", {countryCode}).then(parsePlatformContact),
  wechatSupport: () => invokeDesktopCommand<unknown>("read_wechat_support").then(parseWechatSupport),
  openWechatSupport: (url: string) => invokeDesktopCommand<void>("open_wechat_support", {url}),
};
export const proposalBasisLabel = (basis: FinancialPerspective) => basis === "MARKET" ? "市场算法" : "资方算法";
export const proposalName = (summary: ProposalSummary) => "方案 " + summary.number;
export function proposalValue(value: string | null | undefined, unit: string, places = 2): string {
  if (value == null) return "待补";
  return (Exact.of(value).n === 0n ? "0" : financialNumber(value, places)) + " " + unit;
}
export function proposalIrr(summary: ProposalSummary): string {
  return proposalValue(summary.irr == null ? null : Exact.of(summary.irr).mul("100").text(), "%");
}
export function proposalPayback(summary: ProposalSummary): string {
  return proposalValue(summary.payback, "年");
}
export function capacitySummary(summary: ProposalSummary): string {
  return summary.capacities?.map(c=>c.label+" "+proposalValue(c.value,c.unit)).join(" · ") || "容量见方案";
}
