import type { KnowledgeCard, KnowledgeSnapshot } from "../../../../../../packages/domain/src/platformKnowledge";

const topicTerms = {
  光伏: ["光伏", "太阳能发电"],
  储能: ["储能", "充放电"],
  风电: ["风电", "风力发电"],
  充电桩: ["充电桩", "充电站", "充电设施"],
  虚拟电厂: ["虚拟电厂", "VPP"],
  电价: ["电价", "峰谷价差"],
  负荷: ["负荷", "用电曲线"],
  光储: ["光储", "光伏储能", "光伏与储能"],
  光储充: ["光储充", "光伏储能充电", "光伏储能充电桩"],
  电网: ["电网", "并网", "接网"],
  变压器: ["变压器", "配变", "变配电"],
} as const;

export const knowledgeTopics = Object.keys(topicTerms) as (keyof typeof topicTerms)[];

function compact(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function orderedKnowledgeCards(snapshot: KnowledgeSnapshot | null) {
  const order = new Map(snapshot?.categories.map((item, index) => [item.id, index]));
  const guide = (card: KnowledgeCard) => card.title.includes("从入门到精通") ? 0 : 1;
  const cards = snapshot?.cards ?? [];
  // The articles of a team come on top and say nothing about the edition of the platform library.
  const published = cards.some(card => card.visibility !== "TEAM" && card.reader?.order !== undefined);
  return cards.filter(card => !published || card.reader?.order !== undefined).sort((a, b) =>
    (order.get(a.categoryId) ?? order.size) - (order.get(b.categoryId) ?? order.size)
    || (a.reader?.order ?? 1001) - (b.reader?.order ?? 1001) || guide(a) - guide(b));
}

export function articleMatches(snapshot: KnowledgeSnapshot | null, category: string, topic: string, input: string,
  canRead: (card: KnowledgeCard) => boolean, display: (card: KnowledgeCard, text: string) => string): KnowledgeCard[] {
  if (!snapshot) return [];
  const query = compact(input);
  const tokens = input.split(/[\s、，,；;]+/).map(compact).filter(Boolean);
  const terms = knowledgeTopics.find(key => key === topic);
  const aliases = new Map(snapshot.retrieval.map(row => [row.id, row.aliases]));
  const categories = new Map(snapshot.categories.map(row => [row.id, row.label]));
  return orderedKnowledgeCards(snapshot).flatMap(card => {
    if (category && card.categoryId !== category) return [];
    const categoryLabel = categories.get(card.categoryId) ?? "";
    const visibleAliases = canRead(card) ? aliases.get(card.id) ?? [] : [];
    if (terms && !topicTerms[terms].some(term => [card.title, card.summary, categoryLabel, ...visibleAliases]
      .some(field => compact(field).includes(compact(term))))) return [];
    const title = compact(display(card, card.title));
    const summary = compact(display(card, card.summary));
    const names = [compact(categoryLabel), ...visibleAliases.map(alias => compact(display(card, alias)))];
    const searchable = [title, summary, ...names];
    if (!query) return [{ card, score: 1 }];
    const partial = (field: string) => field.includes(query) || (field.length >= 2 && query.includes(field));
    const score = title === query ? 50 : partial(title) ? 40 : names.some(partial) ? 30 : partial(summary) ? 20
      : tokens.length > 1 && tokens.every(token => searchable.some(field => field.includes(token))) ? 10 : 0;
    return score ? [{ card, score }] : [];
  }).sort((a, b) => b.score - a.score).map(({ card }) => card);
}
