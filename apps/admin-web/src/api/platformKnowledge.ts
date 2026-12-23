import type { KnowledgeCategory, KnowledgeDraft, KnowledgeVisibility } from "../../../../packages/domain/src/platformKnowledge";
import { catalogFetch } from "../lib/acceptanceSession";

export type EditableCategory = KnowledgeCategory & { revision: number };
/** The articles on the first page of the library, in order. */
export interface FeaturedArticles { articles: string[]; revision: number }
export interface EditableArticle {
  id: string;
  draft: KnowledgeDraft;
  revision: number;
  publishedVersion: number | null;
  publishedVisibility: KnowledgeVisibility | null;
  lastVersion: number;
  draftChanged: boolean;
  desktop: boolean;
  ai: boolean;
}

const root = "/api/v2/admin/knowledge";
const messages: Record<string, string> = {
  KNOWLEDGE_REVISION_CONFLICT: "记录已更新，请重新读取后再操作。",
  KNOWLEDGE_FEATURED_NOT_PUBLISHED: "有文章已经撤回，请重新读取后再选。",
  KNOWLEDGE_DUPLICATE: "分类名称或公众号原文已存在。",
  KNOWLEDGE_CATEGORY_IN_USE: "该分类仍有条目使用，请先移动条目。",
  KNOWLEDGE_SOURCE_IDENTITY_CHANGED: "原文已经换成另一篇，请作为新文章收录。",
  KNOWLEDGE_WECHAT_IDENTITY_REQUIRED: "请填写完整的微信公众号原文链接。",
  KNOWLEDGE_APPROVED_EXCERPT_REQUIRED: "开启 AI 引用前，请保存至少一段带出处的可引用内容。",
  KNOWLEDGE_CHANNEL_REQUIRED: "请选择至少一个发布渠道。",
  KNOWLEDGE_WITHDRAW_REQUIRED: "请先撤回发布，再删除。",
};

async function request<T>(suffix = "", method = "GET", body?: unknown): Promise<T> {
  const response = await catalogFetch(root + suffix, body === undefined ? { method } : {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (response.ok) return await response.json() as T;
  const error: { detail?: unknown } = await response.json().catch(() => ({}));
  if (typeof error.detail === "string" && messages[error.detail]) throw new Error(messages[error.detail]);
  if (response.status === 403 || response.status === 401) throw new Error("请使用有知识库维护权限的后台账号登录。");
  if (response.status === 422) throw new Error("请核对标题、分类、正文、引用和来源。");
  throw new Error("知识库操作失败，请重新读取后重试。");
}

export const knowledgeAdmin = {
  load: () => request<{ featured?: FeaturedArticles; categories: EditableCategory[]; articles: EditableArticle[] }>(),
  saveFeatured: (row: FeaturedArticles) => request("/featured", "PUT", { expectedRevision: row.revision, articles: row.articles }),
  saveCategory: (row: EditableCategory) => request(`/categories/${encodeURIComponent(row.id)}`, "PUT", {
    expectedRevision: row.revision, label: row.label, position: row.position,
  }),
  saveArticle: (id: string, expectedRevision: number, draft: KnowledgeDraft) =>
    request(`/articles/${encodeURIComponent(id)}`, "PUT", {
      expectedRevision, ...draft,
      externalSource: draft.externalSource && {
        ...draft.externalSource, publishedOn: draft.externalSource.publishedOn || null,
      },
    }),
  publish: (row: EditableArticle, desktop: boolean, ai: boolean) =>
    request(`/articles/${encodeURIComponent(row.id)}/publish`, "POST", { expectedRevision: row.revision, desktop, ai }),
  withdraw: (row: EditableArticle) =>
    request(`/articles/${encodeURIComponent(row.id)}/withdraw`, "POST", { expectedRevision: row.revision }),
  remove: (kind: "categories" | "articles", row: {id: string; revision: number}) =>
    request(`/${kind}/${encodeURIComponent(row.id)}?expectedRevision=${row.revision}`, "DELETE"),
};
