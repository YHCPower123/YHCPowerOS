import { buildFault, prepare } from '../application/buildRecords';
import { isWebEdition } from '../application/webEdition';
import { teamArticlePrefix, type KnowledgeCard, type KnowledgeSnapshot } from '../../../../../packages/domain/src/platformKnowledge';
import { base64 } from './buildRecords';
import { invokeDesktopCommand } from './desktopBridge';

/** 团队知识库 (server: teams/library.py): the team's own articles in the form of those of the platform library. */
export interface TeamFile { id: string; name: string; mime: string; bytes: number }
export interface TeamEntry { id: string; title: string; summary: string; shown: boolean; version: number; updatedAt: string; files: number }
export interface TeamLibrary { manages: boolean; /** The team edition runs: without it nothing is added. */ active: boolean; most: number; mostFiles: number; articles: TeamEntry[] }
export interface TeamArticle { card: KnowledgeCard; shown: boolean; files: TeamFile[] }
export const teamCategory = { id: 'TEAM', label: '团队知识库', position: 0 } as const;
export const isTeamArticle = (id: string) => id.startsWith(teamArticlePrefix);

const ask = <T>(accountEpoch: number, method: string, tail = '', body?: object) => invokeDesktopCommand<T>('account_team', { accountEpoch, method, tail: `/knowledge${tail}`, body: body ?? null });
export const teamLibrary = {
  list: (epoch: number) => ask<TeamLibrary>(epoch, 'GET'),
  read: (epoch: number, id: string) => ask<TeamArticle>(epoch, 'GET', `/${id}`),
  add: (epoch: number, text: { title: string; summary: string; text: string }) => ask<TeamArticle>(epoch, 'POST', '', text),
  change: (epoch: number, card: KnowledgeCard, text: { title: string; summary: string; text: string }) => ask<TeamArticle>(epoch, 'PUT', `/${card.id}`, { ...text, expectedVersion: card.version }),
  show: (epoch: number, id: string, shown: boolean) => ask<TeamLibrary>(epoch, 'PUT', `/${id}/shown`, { shown }),
  remove: (epoch: number, id: string) => ask<TeamLibrary>(epoch, 'DELETE', `/${id}`),
  removeFile: (epoch: number, id: string, file: string) => ask<TeamArticle>(epoch, 'DELETE', `/${id}/files/${file}`),
  readFile: (accountEpoch: number, article: string, file: string) => invokeDesktopCommand<ArrayBuffer>('read_team_file', { accountEpoch, article, file }),
  async addFile(accountEpoch: number, article: string, chosen: File) {
    const { name, mime, data } = await prepare(chosen, false);
    return invokeDesktopCommand<TeamArticle>('add_team_file', { accountEpoch, article, name, mime, ...(isWebEdition() ? { data } : { base64: await base64(data) }) });
  },
};

/** The platform library with the shown articles of the reader's team as a group of its own; null takes them out. */
export function withTeamArticles<T extends KnowledgeSnapshot>(snapshot: T, entries: readonly TeamEntry[] | null): T {
  const known = new Map(snapshot.cards.filter(card => isTeamArticle(card.id)).map(card => [card.id, card]));
  const cards = (entries ?? []).filter(entry => entry.shown).map((entry, order): KnowledgeCard => {
    const reader = { order }, before = known.get(entry.id);
    if (before?.version === entry.version) return { ...before, reader };
    return { id: entry.id, version: entry.version, title: entry.title, summary: entry.summary, categoryId: teamCategory.id, visibility: 'TEAM', kind: 'KNOWLEDGE', sourceVersion: null,
      publishedAt: entry.updatedAt, layers: [], sources: [], externalSource: null, contents: 'OUTLINE', reader };
  });
  return { ...snapshot, categories: [...(cards.length ? [teamCategory] : []), ...snapshot.categories.filter(row => row.id !== teamCategory.id)],
    cards: [...cards, ...snapshot.cards.filter(card => !known.has(card.id))] };
}

const faults: Readonly<Record<string, string>> = {
  TEAM_NONE: '您现在不在团队里。', TEAM_NOT_ALLOWED: '文章由团队负责人和管理员管理。', TEAM_EDITION_REQUIRED: '团队版已到期，续费后才能添加和修改。', TEAM_ARTICLE_UNKNOWN: '这篇文章已经不在了，请刷新后再看。',
  TEAM_ARTICLE_CHANGED: '别人刚改过这篇文章。请先复制您写的内容，再重新打开文章修改。', TEAM_ARTICLES_FULL: '团队知识库的文章已达到上限，请先删除不用的。', TEAM_ARTICLE_FILES_FULL: '这篇文章的图片和文件已达到上限。',
};
export const teamLibraryFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? buildFault(reason);
