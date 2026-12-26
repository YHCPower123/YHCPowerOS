import { catalogFetch } from '../lib/acceptanceSession';
import type { SiteVersion } from './systemUpdate';

export type DesktopPackage = Readonly<{ id: string; version: string; name: string; origin: string; fileName: string; sizeBytes: number; sha256: string; createdAt: string; by: string }>;
export type DesktopJob = Readonly<{ state: 'RUNNING' | 'DONE' | 'FAILED'; step: 'DOWNLOAD' | 'PACK' | null; percent: number | null; received: string | null; message: string | null }>;
export type ClientPrograms = Readonly<{
  updater: 'MISSING' | 'SILENT' | 'READY'; checking: boolean; checkedAt: string | null;
  site: Readonly<{ name: string; origin: string; current: SiteVersion | null; available: SiteVersion | null }>;
  desktop: Readonly<{
    /** The general program without this site's name; `outdated`: why the package should be made again. */
    available: Readonly<{ version: string; builtAt: string | null; sizeBytes: number | null }> | null; outdated: 'VERSION' | 'BRAND' | null;
    package: DesktopPackage | null; published: DesktopPackage | null; previous: DesktopPackage | null; job: DesktopJob | null;
    /** Newer versions reach the download page by themselves; WAITING: from the next publication by hand on. */
    automatic: 'ON' | 'OFF' | 'WAITING' }>;
}>;

const reasons: Readonly<Record<string, string>> = {
  UPDATER_NOT_RUNNING: '服务器上的更新助手没有运行，请联系维护人员。',
  UPDATE_IN_PROGRESS: '正在更新或检查，请等它完成。',
  UPDATE_CHOICE_CHANGED: '桌面程序刚有新版本，请再点一次。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
  DESKTOP_JOB_RUNNING: '正在生成，请等它完成。',
  DESKTOP_NOT_AVAILABLE_HERE: '这个环境不能生成安装包。',
  DESKTOP_PROGRAM_MISSING: '还没有可用的桌面程序，请先点“检查新版本”。',
  DESKTOP_PROGRAM_DAMAGED: '桌面程序的文件和清单对不上，没有生成。请点“检查新版本”，再试一次。',
  DESKTOP_DISK_FULL: '服务器硬盘空间不够，没有生成。请先清理硬盘。',
  DESKTOP_PACK_FAILED: '安装包没有生成成功，请再试一次。',
  DESKTOP_PACKAGE_NOT_FOUND: '这个安装包已经不在了，请重新生成。',
  DESKTOP_NOTHING_PUBLISHED: '下载页上没有本站生成的安装包。',
  DOWNLOAD_SETTINGS_REVISION_CONFLICT: '下载页设置刚被别人改过，请再试一次。',
};
/** Codes of the server in words; the updater sends its reasons as sentences. */
export const reason = (code: string): string => reasons[code] ?? (/^[A-Z_]+$/.test(code) ? '操作没有完成，请稍后重试。' : code);

async function request<T = ClientPrograms>(path = ''): Promise<T> {
  let response: Response;
  try { response = await catalogFetch(`/api/v2/admin/clients${path}`, path ? { method: 'POST' } : undefined); }
  catch (error) { throw error instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : error; }
  const value = await response.json().catch(() => null) as (T & { detail?: unknown }) | null;
  if (response.ok && value) return value;
  throw new Error(response.status === 401 ? '登录已失效，请重新登录后查看。' : reason(typeof value?.detail === 'string' ? value.detail : 'FAILED'));
}

export const clientPrograms = {
  load: () => request(),
  check: () => request('/check'),
  generate: () => request('/desktop/generate'),
  link: async (id: string) => (await request<{ url: string }>(`/desktop/packages/${id}/link`)).url,
  publish: (id: string) => request(`/desktop/packages/${id}/publish`),
  automatic: (on: boolean) => request(`/desktop/automatic/${on ? 'on' : 'off'}`),
  withdraw: () => request('/desktop/withdraw'),
};
