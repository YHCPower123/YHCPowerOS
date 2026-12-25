export interface KnowledgeSource {
  id: string;
  title: string;
  locator: string | null;
  url: string | null;
}

export interface KnowledgeExcerpt {
  id: string;
  section: string;
  text: string;
  sources: KnowledgeSource[];
}

export interface KnowledgeLayer {
  id: "A" | "B" | "C" | "ARTICLE";
  text: string;
}

export interface WechatArticleSource {
  account: string;
  originalUrl: string;
  publishedOn: string | null;
}

export const knowledgeVisibilityLabels = {
  MEMBER: "\u4f1a\u5458\u7cbe\u9009",
  GUEST: "游客可见",
  LOGIN: "登录可见",
  OEM: "OEM 付费会员可见",
} as const;
export type KnowledgeVisibility = keyof typeof knowledgeVisibilityLabels;

export interface KnowledgeDemo {
  path: string;
  inline: Array<{ id: string; anchor: string; caption: string }>;
}

/** A picture composed from the drawings built into the reader. Positions count in a space of 584 by 900. */
export interface KnowledgeScene {
  sky: string;
  items: Array<{ art: string; x: number; y: number; s?: number; tone?: "blue" | "green" | "orange" | "red" | "purple" | "yellow" | "teal" | "grey"; look?: string; dx?: number; dy?: number }>;
  labels?: Array<{ text: string; x: number; y: number; tone?: "light" | "dark" | "warm" }>;
}
export interface KnowledgeFigureItem { icon?: string; name: string; text?: string; value?: number }
/** The one-picture explanation: its words and numbers. The reader draws it next to the scene. */
export interface KnowledgeFigure {
  title: string;
  say?: string;
  answer: { name: string; text: string };
  panels: Array<{ title: string; kind: "flow" | "bars" | "rows" | "pair" | "big" | "curve"; tone?: "blue" | "yellow" | "green" | "red"; items: KnowledgeFigureItem[] }>;
  key: string;
}

export interface KnowledgeReaderMedia {
  scene?: KnowledgeScene;
  figure?: KnowledgeFigure;
  order?: number;
  thumbnail?: string;
  image?: string;
  demo?: KnowledgeDemo;
  visualAssets?: string[];
  links?: string[];
  direct?: boolean;
  supersedes?: string[];
}

export function knowledgeReaderImage(path: string | undefined, size: "thumbs" | "covers"): string | undefined {
  return path && new RegExp("^/knowledge-v2/assets/" + size + "/[a-z0-9-]+-landscape\\.jpg$").test(path) ? path : undefined;
}

export function knowledgeDemoPath(path: string | undefined): string | undefined {
  return path && /^\/knowledge-v2\/demos\/[0-9]{2}-[a-z0-9-]+\.html$/.test(path) ? path : undefined;
}

export interface KnowledgeDraft {
  categoryId: string;
  title: string;
  summary: string;
  coverImage?: string | null;
  aliases: string[];
  kind: "KNOWLEDGE" | "WECHAT";
  visibility?: KnowledgeVisibility;
  sourceVersion: string | null;
  layers: KnowledgeLayer[];
  sources: KnowledgeSource[];
  excerpts: KnowledgeExcerpt[];
  externalSource: WechatArticleSource | null;
  reader?: KnowledgeReaderMedia;
}

export interface KnowledgeCategory {
  id: string;
  label: string;
  position: number;
}

interface KnowledgePublication {
  id: string;
  categoryId: string;
  title: string;
  version: number;
  sourceVersion: string | null;
}

export interface KnowledgeVisualReference {
  articleId: string;
  articleVersion: number;
  assetId: string;
  assetVersion: "V62";
  label: string;
  path: `/visual-v62/${string}`;
}

export type KnowledgeCard = KnowledgePublication &
  Pick<KnowledgeDraft, "kind" | "summary" | "coverImage" | "layers" | "sources" | "externalSource" | "reader"> &
  { publishedAt: string; visibility?: KnowledgeVisibility; canRead?: boolean; visualReferences?: KnowledgeVisualReference[];
    /** The article itself is not here yet; it is read when somebody opens it. */ contents?: "OUTLINE" };
export type KnowledgeRetrieval = KnowledgePublication & Pick<KnowledgeDraft, "aliases" | "excerpts">;

export interface KnowledgeSnapshot {
  schemaVersion: 1;
  revision: number;
  categories: KnowledgeCategory[];
  cards: KnowledgeCard[];
  retrieval: KnowledgeRetrieval[];
  /** Articles that an administrator put on the first page, in order. */
  featured?: string[];
}

const knowledgeVisualPaths = new Set([
  "/visual-v62/pv-systems.html?scene=commercial-lv",
  "/visual-v62/pv-asset-guide.html",
  "/visual-v62/pv-china-grid-guide.html",
  "/visual-v62/storage-systems.html?scene=storage-ci-cabinet",
  "/visual-v62/storage-interior.html?asset=cabinet",
  "/visual-v62/storage-flow.html",
  "/visual-v62/energy-systems.html?scene=charge-depot",
  "/visual-v62/charging.html?asset=ev-vehicle-dc",
  "/visual-v62/energy-systems.html?scene=wind-farm",
  "/visual-v62/wind.html?asset=wind-exterior",
  "/visual-v62/energy-systems.html?scene=microgrid-grid-pv-storage-ev",
  "/visual-v62/energy-systems.html?scene=microgrid-grid-wind-pv-storage",
  "/visual-v62/energy-systems.html?scene=microgrid-grid-wind-pv-storage-ev",
  "/visual-v62/typical-scenes.html?scene=house",
  "/visual-v62/typical-scenes.html?scene=house-storage",
  "/visual-v62/typical-scenes.html?scene=roof",
  "/visual-v62/typical-scenes.html?scene=ci-storage",
  "/visual-v62/typical-scenes.html?scene=charge",
  "/visual-v62/typical-scenes.html?scene=field",
  "/visual-v62/typical-scenes.html?scene=big-storage",
  "/visual-v62/typical-scenes.html?scene=wind",
  "/visual-v62/typical-scenes.html?scene=grid-solar",
  "/visual-v62/typical-scenes.html?scene=grid-wind",
  "/visual-v62/typical-scenes.html?scene=island",
  "/visual-v62/typical-scenes.html?scene=smart",
  "/visual-v62/typical-scenes.html?scene=cabinet",
  "/visual-v62/typical-scenes.html?scene=charging",
  "/visual-v62/typical-scenes.html?scene=turbine",
  "/visual-v62/typical-scenes.html?scene=connect",
]);

export function isValidKnowledgeVisualReference(value: unknown): value is KnowledgeVisualReference {
  if (!value || typeof value !== "object") return false;
  const reference = value as Partial<KnowledgeVisualReference>;
  return reference.assetVersion === "V62"
    && typeof reference.path === "string" && knowledgeVisualPaths.has(reference.path)
    && typeof reference.assetId === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(reference.assetId)
    && typeof reference.articleId === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(reference.articleId)
    && typeof reference.articleVersion === "number" && Number.isSafeInteger(reference.articleVersion) && reference.articleVersion > 0
    && typeof reference.label === "string" && reference.label.trim().length > 0 && reference.label.length <= 180;
}

export const knowledgeCoverMaxBytes = 48 * 1024;

export function knowledgeCoverImage(value: string | null | undefined): string | null {
  return value && value.length <= knowledgeCoverMaxBytes / 3 * 4 + 'data:image/jpeg;base64,'.length
    && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null;
}

export function knowledgeSourceUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function compact(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function rank(row: KnowledgeRetrieval, query: string): number {
  const compactQuery = compact(query);
  const title = compact(row.title);
  if (title && compactQuery.includes(title)) return 100 + [...title].length;
  return row.aliases.reduce((score, alias) => {
    const term = alias.normalize("NFKC").toLowerCase().trim();
    if ([...term].length < 2) return score;
    const compactTerm = compact(term);
    const matched = /^[\x00-\x7f]+$/.test(term)
      ? new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(query)
      : [...compactTerm].length >= 2 && compactQuery.includes(compactTerm);
    return matched ? Math.max(score, [...term].length) : score;
  }, 0);
}

export function findKnowledgeExcerpts(rows: readonly KnowledgeRetrieval[], input: string): KnowledgeRetrieval[] {
  const query = input.normalize("NFKC").toLowerCase().trim();
  if ([...query].length < 2 || [...query].length > 160) return [];
  return rows.map(row => ({ row, score: rank(row, query) })).filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0))
    .slice(0, 5).map(entry => entry.row);
}
