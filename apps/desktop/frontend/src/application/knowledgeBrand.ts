import { teamArticlePrefix } from "../../../../../packages/domain/src/platformKnowledge";
import { shippedName } from "./desktopBrand";

export const knowledgeBrandToken = "{{brandName}}";

// These are the platform guides published before the brand slot was available.
const legacyPlatformGuides = new Set([
  "SG-INTRO", "SG-PROJECTS", "SG-TARIFFS", "SG-BILLS", "SG-LOAD", "SG-GENERATION",
  "SG-DISPATCH", "SG-COUPLING", "SG-FINANCE", "SG-PROPOSALS", "SG-REFERENCES", "SG-AI",
  "SG-READ-PRODUCT", "SG-READ-TUTORIAL", "SG-SERIES-SYSTEM", "SG-SERIES-PV", "SG-SERIES-STORAGE",
  "SG-SERIES-WIND", "SG-SERIES-CHARGE", "SG-SERIES-VPP",
]);

export function knowledgeBrandText(text: string, brandName: string, articleId: string, kind?: "KNOWLEDGE" | "WECHAT") {
  // What a team wrote itself stays as it is.
  if (kind === "WECHAT" || articleId.startsWith(teamArticlePrefix)) return text;
  const template = legacyPlatformGuides.has(articleId) ? text.replaceAll(shippedName, knowledgeBrandToken) : text;
  return template.replaceAll(knowledgeBrandToken, () => brandName);
}

export function knowledgeSourceTitle(source: { id: string; title: string; url: string | null }, brandName: string,
  articleId: string, kind?: "KNOWLEDGE" | "WECHAT") {
  // An attributed document keeps its original title, even when the file is local.
  if (source.url || source.id === "SG-READ-PRODUCT-H5") return source.title;
  return knowledgeBrandText(source.title, brandName, articleId, kind);
}
