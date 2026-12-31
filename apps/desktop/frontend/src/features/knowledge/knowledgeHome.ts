import type { KnowledgeCard, KnowledgeCategory, KnowledgeScene, KnowledgeSnapshot } from "../../../../../../packages/domain/src/platformKnowledge";
import { withTeamArticles } from "../../infrastructure/teamLibrary";
import { orderedKnowledgeCards } from "./knowledgeDiscovery";

/** What the library shows before its articles have arrived: the same for every reader, and without any article text. */
export interface KnowledgeHome {
  schemaVersion: 1;
  revision: number;
  categories: Array<KnowledgeCategory & { count: number; scene?: KnowledgeScene }>;
  featured: KnowledgeCard[];
}

// A library this small is easier to read as one list.
const shortLibrary = 12;
const storageKey = "yhcpower.knowledge.home.v1";

function outline(card: KnowledgeCard): KnowledgeCard {
  const { order, thumbnail, scene } = card.reader ?? {};
  return {
    id: card.id, version: card.version, title: card.title, summary: card.summary, categoryId: card.categoryId, kind: card.kind,
    visibility: card.visibility ?? "LOGIN", sourceVersion: null, publishedAt: "", layers: [], sources: [], externalSource: null,
    reader: { ...(order === undefined ? {} : { order }), ...(thumbnail === undefined ? {} : { thumbnail }), ...(scene ? { scene } : {}) },
  };
}

export function acceptKnowledgeHome(value: unknown): KnowledgeHome | null {
  const home = value as KnowledgeHome | null;
  if (home?.schemaVersion !== 1 || !Number.isSafeInteger(home.revision) || !Array.isArray(home.categories) || !Array.isArray(home.featured)
    || !home.categories.every(row => typeof row?.id === "string" && typeof row.label === "string" && Number.isSafeInteger(row.count))
    || !home.featured.every(card => typeof card?.id === "string" && typeof card.title === "string" && typeof card.summary === "string")
    || home.categories.reduce((sum, row) => sum + row.count, 0) <= shortLibrary) return null;
  return { ...home, featured: home.featured.map(outline) };
}

export function knowledgeHomeOf(library: KnowledgeSnapshot): KnowledgeHome | null {
  // This is kept in the browser and shown to whoever comes next: nothing of a team's own articles.
  const snapshot = withTeamArticles(library, null);
  const cards = orderedKnowledgeCards(snapshot);
  const chosen = snapshot.featured?.flatMap(id => snapshot.cards.find(card => card.id === id) ?? []) ?? [];
  const firsts = snapshot.categories.flatMap(row => cards.find(card => card.categoryId === row.id) ?? []).slice(0, 8);
  return acceptKnowledgeHome({
    schemaVersion: 1, revision: snapshot.revision, featured: chosen.length ? chosen : firsts,
    categories: snapshot.categories.map(row => {
      const own = cards.filter(card => card.categoryId === row.id);
      const scene = own.find(card => card.reader?.scene)?.reader?.scene;
      return { ...row, count: own.length, ...(scene ? { scene } : {}) };
    }),
  });
}

export function readKnowledgeHome(): KnowledgeHome | null {
  try { return acceptKnowledgeHome(JSON.parse(localStorage.getItem(storageKey) ?? "null")); }
  catch { return null; }
}

export function keepKnowledgeHome(home: KnowledgeHome | null) {
  try {
    if (home) localStorage.setItem(storageKey, JSON.stringify(home));
    else localStorage.removeItem(storageKey);
  } catch { /* The next visit then waits for the library once more. */ }
}
