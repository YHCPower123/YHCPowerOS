import { catalogFetch } from '../lib/acceptanceSession';

/** What the updater on the server reports. It downloads, checks and installs; the page only asks. */
export type SiteVersion = Readonly<{ release: string; version: string | null; builtAt: string | null }>;
/** A former version that is still on the server. `safe`: the database still fits it. */
export type KeptVersion = SiteVersion & Readonly<{ safe: boolean }>;
/** Bytes. `each`: the biggest version; `needed`: what an update asks for. */
export type ServerSpace = Readonly<{ versions: number; each: number; desktop: number; backups: number; free: number; total: number; needed: number }>;
export type FileGroup = 'web' | 'admin' | 'app' | 'migrations' | 'tools';
/** The files of a version and which of them differ from the running one; during an update also the result of comparing each with the signed list. */
export type UpdateFiles = Readonly<{ total: number; changed: number; groups?: readonly Readonly<{ key: FileGroup; total: number; changed: number }>[];
  list?: readonly Readonly<{ name: string; change: 'NEW' | 'CHANGED' }>[]; checked?: number;
  wrong?: readonly Readonly<{ name: string; problem: 'MISSING' | 'DIFFERENT' | 'EXTRA' }>[] }>;
export type OfferedVersion = Readonly<{ release: string; version: string; builtAt: string; publishedAt: string; notes: readonly string[]; files?: UpdateFiles | null }>;
export type LineKey = 'github' | 'gitee';
export type UpdateLine = Readonly<{ key: LineKey; name: string; state: 'UNKNOWN' | 'READY' | 'DOWN'; speed: number | null; measuredAt: string | null }>;
export type UpdateStep = 'START' | 'DOWNLOAD' | 'VERIFY' | 'BACKUP' | 'SWITCH' | 'CHECK' | 'RESTORE';
export type UpdateJob = Readonly<{ id: string; action: 'update' | 'rollback'; release: string; version: string | null; fromVersion: string | null; by: string;
  state: 'RUNNING' | 'DONE' | 'FAILED'; step: UpdateStep | null; percent: number | null; startedAt: string; finishedAt: string | null; message: string | null; files?: UpdateFiles | null; received?: string | null }>;
export type SystemUpdate = Readonly<{ state: 'MISSING' | 'SILENT' | 'READY'; waiting?: boolean; checking?: boolean; channel?: string; lines?: readonly UpdateLine[]; route?: 'auto' | LineKey; using?: LineKey | null; current?: SiteVersion | null; previous?: SiteVersion | null;
  versions?: readonly KeptVersion[] | null; keep?: number; space?: ServerSpace | null;
  available?: OfferedVersion | null; checkedAt?: string | null; checkError?: string | null; job?: UpdateJob | null; history?: readonly UpdateJob[] }>;

const refusals: Readonly<Record<string, string>> = {
  UPDATER_NOT_RUNNING: '服务器上的更新助手没有运行，请联系维护人员。',
  UPDATE_IN_PROGRESS: '正在更新，请等它完成。',
  UPDATE_CHOICE_CHANGED: '可选的版本刚有变化，请核对后再操作。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
};
/** While the version is being exchanged the site does not answer; that is no failure. */
export class SiteAway extends Error {}

async function request(path = '', body?: unknown): Promise<SystemUpdate> {
  let response: Response;
  try {
    response = await catalogFetch(`/api/v2/admin/system-update${path}`, path ? { method: 'POST',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } : undefined);
  } catch { throw new SiteAway('暂时连不上服务器，请稍后刷新页面。'); }
  const value = await response.json().catch(() => null) as (SystemUpdate & { detail?: unknown }) | null;
  if (response.ok && value) return value;
  if (response.ok || [502, 503, 504].includes(response.status) && typeof value?.detail !== 'string') throw new SiteAway('暂时连不上服务器，请稍后刷新页面。');
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail]) || (response.status === 401 ? '登录已失效，请重新登录后查看。' : '操作没有完成，请稍后重试。'));
}

export const systemUpdate = {
  load: () => request(),
  check: () => request('/check'),
  route: (route: 'auto' | LineKey) => request('/route', { route }),
  keep: (count: number) => request('/keep', { count }),
  update: (release: string) => request('/update', { release }),
  rollback: (release: string) => request('/rollback', { release }),
};
