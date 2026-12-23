import { acceptSession, acceptanceProfile, acceptanceSession, catalogFetch, sessionPath } from "../lib/acceptanceSession";

export type ProposalCatalogKind = "templates" | "companies";
export const proposalFormats = {
  H5: "H5", PNG: "图片", PPT: "PPT", PDF: "PDF", WORD: "Word", EXCEL: "Excel",
} as const;
export const proposalLevels = { BRIEF: "简版", DETAILED: "详版" } as const;
export type ProposalFormat = keyof typeof proposalFormats;
export type ProposalLevel = keyof typeof proposalLevels;
export type ProposalScope = "PLATFORM" | "OEM";
export type ProposalStatus = "DRAFT" | "PUBLISHED" | "STOPPED";
export interface ProposalVariant { level: ProposalLevel; format: ProposalFormat }
export interface ProposalOwnership { scope: ProposalScope; ownerAccountId: string | null; companyId: string | null }
export interface TemplateGroupDraft { name: string; variants: ProposalVariant[] }

interface TemplateDraft {
  name: string;
}

export interface CompanyDraft extends TemplateDraft {
  introduction: string;
  address: string;
  website: string;
  phone: string;
  logo?: string;
  qrCode?: string;
  cases: { name: string; description: string }[];
  contacts: { name: string; phone: string }[];
}

export type ProposalDraft = TemplateDraft | CompanyDraft | TemplateGroupDraft;

export interface ProposalCatalogEntry {
  id: string;
  revision: number;
  draft: ProposalDraft | null;
  current: (ProposalDraft & { version: number }) | null;
  formatCodes?: ProposalFormat[];
  scope?: ProposalScope;
  status?: ProposalStatus;
  ownerAccountId?: string | null;
  companyId?: string | null;
  ownerDisplayName?: string | null;
  systemTemplateCount?: number;
  customTemplateCount?: number;
}

function describeField(path: string): string {
  const labels: Record<string, string> = {
    name: "名称", introduction: "企业简介", address: "地址", website: "网址",
    phone: "联系电话", logo: "企业 Logo", qrCode: "社交账号二维码", cases: "案例", contacts: "业务员",
  };
  const [section, index, field] = path.split(".");
  if (section && index && field) return `${labels[section] ?? section} ${Number(index) + 1} 的${labels[field] ?? field}`;
  return (section && labels[section]) || path;
}

async function refreshWriteSession(profile: typeof acceptanceProfile.value, previous: typeof acceptanceSession.value) {
  if (!profile || !previous || acceptanceProfile.value !== profile || acceptanceSession.value !== previous) return false;
  try {
    const response = await catalogFetch(sessionPath(profile));
    if (!response.ok) return false;
    const current = await response.json();
    if (acceptanceProfile.value !== profile || acceptanceSession.value !== previous ||
        current?.userId !== previous.userId || current?.csrfToken === previous.csrfToken) return false;
    acceptSession(current);
    return true;
  } catch {
    return false;
  }
}

const accessMessages: Readonly<Record<string, string>> = {
  CSRF_REJECTED: "登录已过期，请重新登录后再保存。",
  AUDIT_ACTOR_MISMATCH: "当前登录账号已变化。请在当前标签页重新登录。",
  DENIED_COUNTRY: "当前账号没有该国家的维护权限。",
  DENIED_OPERATION: "当前账号无权执行此维护操作。",
  DENIED_FEATURE: "当前账号没有修改权限。",
  DENIED_OWNER: "当前账号未获授权访问该企业范围。",
  PROPOSAL_OEM_ENTITLEMENT_REQUIRED: "会员功能开通后可以发布，目前可以先保存草稿。",
  PROPOSAL_OEM_PUBLICATION_DISABLED: "会员功能开通后可以发布，目前可以先保存草稿。",
};

export function proposalCatalogApi(country: string, kind: ProposalCatalogKind) {
  const base = `/api/v2/admin/proposal-catalog/${kind}`;
  async function call<T>(suffix = "", method = "GET", body?: unknown): Promise<T> {
    const url = `${base}${suffix}?countryCode=${encodeURIComponent(country)}`;
    const request: RequestInit = {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    };
    const profile = acceptanceProfile.value;
    const previous = acceptanceSession.value;
    let response = await catalogFetch(url, request);
    if (method !== "GET" && response.status === 403) {
      const { detail } = await response.clone().json().catch(() => ({}));
      // The acceptance boundary emits this before any handler can write.
      if (detail === "CSRF_REJECTED" && await refreshWriteSession(profile, previous) &&
          acceptanceProfile.value === profile && acceptanceSession.value?.userId === previous?.userId) {
        response = await catalogFetch(url, request);
      }
    }
    if (response.ok) return response.json();
    if (response.status === 403) {
      const { detail } = await response.json().catch(() => ({}));
      throw new Error(typeof detail === "string" && Object.hasOwn(accessMessages, detail)
        ? accessMessages[detail] : "本次操作被拒绝，请重新登录并核对维护权限。");
    }
    if (response.status === 401) throw new Error("验收会话已结束，请重新登录。");
    if (response.status === 409) throw new Error("记录已被更新，请重新读取后再操作。");
    if (response.status === 413) throw new Error("资料过大，请缩小 Logo 或二维码图片。");
    if (response.status === 422) {
      const detail = (await response.json().catch(() => ({}))).detail;
      const fields = detail?.missingFields;
      if (Array.isArray(fields) && fields.every(field => typeof field === "string")) {
        throw new Error(`请检查${fields.map(describeField).join("、")}。`);
      }
      throw new Error("请核对资料格式和必填项。");
    }
    throw new Error("暂时无法读取或保存资料，请稍后重试。");
  }

  return {
    list: () => call<{ items: ProposalCatalogEntry[] }>(),
    save: (id: string, expectedRevision: number, content: ProposalDraft, ownership?: ProposalOwnership) =>
      call<ProposalCatalogEntry>(`/${encodeURIComponent(id)}`, "PUT", { expectedRevision, content, ...ownership }),
    publish: (id: string, expectedRevision: number) =>
      call<ProposalCatalogEntry>(`/${encodeURIComponent(id)}/publish`, "POST", { expectedRevision }),
    stop: (id: string, expectedRevision: number) =>
      call<ProposalCatalogEntry>(`/${encodeURIComponent(id)}/stop`, "POST", { expectedRevision }),
    remove: (id: string, expectedRevision: number) =>
      call<ProposalCatalogEntry>(`/${encodeURIComponent(id)}`, "DELETE", { expectedRevision }),
  };
}
