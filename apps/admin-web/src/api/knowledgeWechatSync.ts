import type { KnowledgeCategory, KnowledgeVisibility } from "../../../../packages/domain/src/platformKnowledge";
import { catalogFetch } from "../lib/acceptanceSession";

export type SyncResult =
  | { state: "RUNNING" }
  | { state: "FAILED"; error: string }
  | { state: "SUCCEEDED"; added: number; updated: number; unchanged: number; needsReview: number; skipped: number };

export interface WechatSyncSettings {
  revision: number;
  account: string | null;
  categoryId: string | null;
  visibility: KnowledgeVisibility;
  enabled: boolean;
  credentialsConfigured: boolean;
  lastAttemptAt: string | null;
  lastResult: SyncResult | null;
  categories: KnowledgeCategory[];
}

type SaveWechatSyncSettings = Pick<WechatSyncSettings, "visibility" | "enabled"> & {
  expectedRevision: number;
  account: string;
  categoryId: string;
};

const root = "/api/v2/admin/knowledge/wechat-sync";
const errors: Record<string, string> = {
  KNOWLEDGE_WECHAT_CREDENTIALS_REQUIRED: "公众号还没有接通，请联系技术支持。",
  KNOWLEDGE_WECHAT_SETTINGS_REQUIRED: "请先保存公众号名称和知识分类。",
  KNOWLEDGE_WECHAT_BUSY: "已有同步在运行，请稍后查看结果。",
  KNOWLEDGE_REVISION_CONFLICT: "设置已更新，请重新读取后再操作。",
  KNOWLEDGE_CATEGORY_REQUIRED: "请选择仍有效的知识分类。",
  KNOWLEDGE_WECHAT_UPSTREAM_FAILED: "连接微信失败，请稍后重试。",
  KNOWLEDGE_WECHAT_TIMEOUT: "微信响应太慢，请稍后重试。",
  KNOWLEDGE_WECHAT_API_40164: "请在微信公众平台核对服务器出口 IP 白名单。",
  KNOWLEDGE_WECHAT_API_48001: "公众号没有开通读取文章的权限，请在微信公众平台开通。",
  KNOWLEDGE_WECHAT_API_40013: "公众号信息不正确，请联系技术支持。",
  KNOWLEDGE_WECHAT_API_40125: "微信未接受当前 AppSecret，请核对服务端配置。",
  KNOWLEDGE_WECHAT_PAGE_LIMIT: "微信返回的历史记录超出本次读取范围。",
  KNOWLEDGE_WECHAT_RESPONSE_INVALID: "微信返回的内容无法读取，请稍后重试。",
};

export function wechatSyncError(code: string) {
  return errors[code] ?? (code.startsWith("KNOWLEDGE_WECHAT_API_")
    ? `微信接口返回错误 ${code.slice("KNOWLEDGE_WECHAT_API_".length)}，请检查公众号授权。`
    : "公众号同步操作失败，请重新读取后重试。");
}

async function request<T>(suffix: string, method: string, body?: SaveWechatSyncSettings): Promise<T> {
  const response = await catalogFetch(root + suffix, body === undefined ? { method } : {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (response.ok) return await response.json() as T;
  const error: { detail?: unknown } = await response.json().catch(() => ({}));
  if (response.status === 401 || response.status === 403) throw new Error("请使用平台管理员账号登录后查看公众号同步。");
  if (response.status === 422 && typeof error.detail !== "string") throw new Error("请核对公众号名称、知识分类和默认权限。");
  throw new Error(wechatSyncError(typeof error.detail === "string" ? error.detail : ""));
}

export const knowledgeWechatSync = {
  load: () => request<WechatSyncSettings>("", "GET"),
  save: (value: SaveWechatSyncSettings) => request<WechatSyncSettings>("", "PUT", value),
  run: () => request<SyncResult>("/run", "POST"),
};
