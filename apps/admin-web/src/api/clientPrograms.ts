import { catalogFetch } from '../lib/acceptanceSession';
import { uploadTransport } from '../lib/uploadTransport';
import type { SiteVersion } from './systemUpdate';

/** What the installer carries. PROVINCE: the hours of a district are fetched when it is used. */
export type DesktopOptions = Readonly<{ data: 'NONE' | 'PROVINCE' | 'ALL'; countries: readonly string[]; language: string; simulator: boolean; projects: boolean;
  /** Recognition of electricity bills; without it the program fetches it when it is used first. */
  reader: boolean }>;
/** `province`, `all`: this site has that data. `supported`: the desktop knows this country. */
export type DesktopCountry = Readonly<{ code: string; name: string; supported: boolean; province: boolean; all: boolean }>;
export type DesktopPackage = DesktopOptions & Readonly<{ id: string; version: string; name: string; origin: string; fileName: string; sizeBytes: number; sha256: string; createdAt: string; by: string;
  /** The company whose certificate signed it. */
  signedBy: string | null }>;
export type DesktopJob = Readonly<{ state: 'RUNNING' | 'DONE' | 'FAILED'; step: 'DOWNLOAD' | 'DATA' | 'SIGN' | 'PACK' | null; version?: string | null; percent: number | null; received: string | null; message: string | null;
  /** Of a download: what is fetched, from where, since how many minutes nothing came, and whether it can be stopped. */
  phase?: 'LOOK' | 'DIFFERENCE' | 'WHOLE' | 'CHECK' | null; line?: string | null; stillMinutes?: number; stoppable?: boolean;
  /** When the site tries again by itself. */
  retryAt?: string }>;
export type MiniJob = Readonly<{ state: 'RUNNING' | 'DONE' | 'FAILED'; step: 'TOOL' | 'UPLOAD' | null; percent: number | null; message: string | null }>;
/** `trialOnly`: made by a test site. `changed`: address, name, app id or program differ from what was uploaded. */
export type MiniProgram = Readonly<{ ready: boolean; appId: string | null; uploadKey: boolean; trialOnly: boolean; version: string | null;
  /** The trial version of a public site works with this test site; sign-in codes for the trial version then lead astray. */
  testOrigin: string | null; trialCodesConflict: boolean;
  /** The note WeChat will show with the next upload. */
  description: string | null; changed: boolean; job: MiniJob | null;
  uploaded: Readonly<{ version: string; appId: string; uploadedAt: string; by: string }> | null }>;
/** For a day: downloads of one account, of one address, and the amount of the whole site. `updates`, `installs`: the amounts for programs that are installed and for the small installer. */
export type DownloadLimits = Readonly<{ enabled: boolean; account: number; address: number; gigabytes: number; updates: number; installs: number }>;
export type ClientPrograms = Readonly<{
  updater: 'MISSING' | 'SILENT' | 'READY'; checking: boolean; checkedAt: string | null;
  site: Readonly<{ name: string; origin: string; current: SiteVersion | null; available: SiteVersion | null }>;
  desktop: DesktopPrograms;
  mini: MiniProgram;
}>;
export type DesktopPrograms = Readonly<{
    /** The general program without this site's name; `outdated`: why the package should be made again. */
    available: Readonly<{ version: string; builtAt: string | null; sizeBytes: number | null }> | null; outdated: 'VERSION' | 'BRAND' | 'SIGNATURE' | null;
    /** `ready`: the site has a certificate; `publisher`: the one that signed last. */
    signing: Readonly<{ ready: boolean; publisher: Readonly<{ name: string; until: string }> | null }>;
    /** All that are kept, the newest first; `each`: bytes of the biggest one. */
    packages: readonly DesktopPackage[]; keep: number; space: Readonly<{ used: number; each: number; free: number }>;
    /** The bucket that hands out the published one. */
    storage: Readonly<{ state: 'NONE' | 'RUNNING' | 'READY' | 'FAILED'; percent: number | null; message: string | null }>;
    /** `behind`: the net disks on the download page that still hold an older installer. */
    disks: Readonly<{ any: boolean; version: string; behind: readonly Readonly<{ name: string; version: string }>[] }>;
    /** The spare download after a WeChat scan, with what was used today. */
    limits: DownloadLimits & Readonly<{ times: number; bytes: number; updateBytes: number; installBytes: number }>;
    /** The small installer for the download page; `ready`: a package that it can fetch is published. */
    starter?: Readonly<{ fileName: string; sizeBytes: number; signedBy: string | null; createdAt: string; address: string; ready: boolean }> | null;
    package: DesktopPackage | null; published: DesktopPackage | null; previous: DesktopPackage | null; job: DesktopJob | null;
    /** Newer versions reach the download page by themselves; WAITING: from the next publication by hand on. */
    automatic: 'ON' | 'OFF' | 'WAITING';
    /** Saved for the next installer; new versions that are made by themselves use them too. */
    options: DesktopOptions; countries: readonly DesktopCountry[]; languages: readonly Readonly<{ code: string; name: string; ready: boolean }>[]; sampleReady: boolean; stationsReady?: boolean; examplesReady: boolean;
    /** Comes along with base data: product pictures, 3D files, lessons. `advanced` is for ALL only. */
    contents: readonly Readonly<{ name: string; ready: boolean; sizeBytes: number }>[]; advanced: readonly Readonly<{ code: string; name: string; ready: boolean }>[] }>;

const reasons: Readonly<Record<string, string>> = {
  UPDATER_NOT_RUNNING: '服务器上的更新助手没有运行，请联系维护人员。',
  UPDATE_IN_PROGRESS: '正在更新或检查，请等它完成。',
  UPDATE_CHOICE_CHANGED: '桌面程序刚有新版本，请再点一次。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
  DESKTOP_STOPPED: '已停止，已经下载好的部分都留着，原来的安装包不受影响。',
  DESKTOP_JOB_RUNNING: '正在生成，请等它完成。',
  DESKTOP_NOT_AVAILABLE_HERE: '这个环境不能生成安装包。',
  DESKTOP_PROGRAM_MISSING: '还没有可用的桌面程序，请先点“检查新版本”。',
  DESKTOP_PROGRAM_DAMAGED: '桌面程序的文件和清单对不上，没有生成。请点“检查新版本”，再试一次。',
  DESKTOP_PROGRAM_TOO_OLD: '现在的桌面程序太旧，还不能带这些内容。请先点“检查新版本”，再重新生成。',
  DESKTOP_DATA_MISSING: '选中的国家在本站还没有这些数据，请到“生成设置”重新选择。',
  DESKTOP_DATA_FAILED: '基础数据没有整理成功，没有生成。请再试一次，仍然这样时请联系维护人员。',
  DESKTOP_SAMPLE_MISSING: '服务器上还没有样例仿真数据，请先添加。',
  DESKTOP_SAMPLE_INVALID: '这个文件不是需要的样例仿真数据，请重新选择。',
  DESKTOP_EXAMPLES_MISSING: '服务器上还没有示例项目，请先添加。',
  DESKTOP_DISK_FULL: '服务器硬盘空间不够，没有生成，原来的安装包都还在。请先减少保留的安装包或旧版本。',
  SIGN_SETTINGS_UNREADABLE: '保存过的签名配置不能读取，没有生成。请联系维护人员检查服务器上的密钥文件。',
  SIGN_PROGRAM_MISSING: '现在的桌面程序太旧，还不能自动签名。请先点“检查新版本”，再重新生成。',
  SIGN_LOGIN: '没有签上，所以没有生成：Certum 没有接受登录。请到系统配置的“代码签名”核对邮箱和二维码。',
  SIGN_NO_CERTIFICATE: '没有签上，所以没有生成：这个账号里没有代码签名证书。',
  SIGN_EXPIRED: '没有签上，所以没有生成：代码签名证书已经过期。请先续期，或到系统配置清除“代码签名”。',
  SIGN_NO_ANSWER: '没有签上，所以没有生成：服务器暂时连不上 Certum。请稍后再试，原来的安装包不受影响。',
  SIGN_FAILED: '签名后的文件没有通过核对，没有生成。请再试一次。',
  STORAGE_KEY: '腾讯云不接受填写的密钥，或者这个密钥没有存储桶的读写权限。',
  STORAGE_BUCKET: '腾讯云找不到这个存储桶，请核对名称和地域。',
  STORAGE_NO_ANSWER: '暂时连不上腾讯云，稍后会自动再试。',
  DESKTOP_PACK_FAILED: '安装包没有生成成功，请再试一次。',
  DESKTOP_PACKAGE_NOT_FOUND: '这个安装包已经不在了，请重新生成。',
  DESKTOP_NOTHING_PUBLISHED: '下载页上没有本站生成的安装包。',
  MINI_NOT_AVAILABLE_HERE: '这个环境不能生成小程序，请先更新网站。',
  MINI_APP_ID_MISSING: '还没有填写小程序的 AppID，请先到系统配置填写。',
  MINI_UPLOAD_KEY_MISSING: '还没有填写小程序上传密钥，请先到系统配置填写。',
  MINI_JOB_RUNNING: '正在上传，请等它完成。',
  MINI_TOOL_NOT_FETCHED: '微信的上传工具没有下载完整，请稍后再试。',
  MINI_TOOL_OTHER_SERVER: '微信的上传工具不能在这种服务器上运行。请下载小程序项目，用微信开发者工具上传。',
  MINI_DISK_FULL: '服务器硬盘空间不够，至少要留出 1 GB。',
  MINI_UPLOAD_TIMEOUT: '五分钟内没有传完，请稍后再试。',
  MINI_UPLOAD_FAILED: '小程序没有上传成功，请再试一次。',
  MINI_WECHAT_NOT_REACHED: '服务器暂时连不上微信，请稍后再试。',
  DOWNLOAD_SETTINGS_REVISION_CONFLICT: '下载页设置刚被别人改过，请再试一次。',
};
/** Codes of the server in words; the updater sends its reasons as sentences. */
export const reason = (code: string): string => reasons[code] ?? (/^[A-Z_]+$/.test(code) ? '操作没有完成，请稍后重试。' : code);

async function send(path: string, init?: RequestInit, transport?: typeof fetch): Promise<Response> {
  try { return await catalogFetch(`/api/v2/admin/clients${path}`, init, transport); }
  catch (error) { throw error instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : error; }
}
async function refused(response: Response): Promise<Error> {
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  return new Error(response.status === 401 ? '登录已失效，请重新登录后查看。' : reason(typeof value?.detail === 'string' ? value.detail : 'FAILED'));
}
async function request<T = ClientPrograms>(path = '', body?: object): Promise<T> {
  const response = await send(path, path ? { method: 'POST', ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) } : undefined);
  if (response.ok) return await response.json() as T;
  throw await refused(response);
}

export const clientPrograms = {
  load: () => request(),
  check: () => request('/check'),
  generate: (options: DesktopOptions) => request('/desktop/generate', options),
  stop: () => request('/desktop/stop'),
  options: (options: DesktopOptions) => request('/desktop/options', options),
  async addSample(file: File, progress: (sent: number) => void, signal: AbortSignal): Promise<ClientPrograms> {
    const name = file.name.endsWith('.sqlite3') ? 'projects.sqlite3' : file.name;
    if (!['public-4.dat.gz', 'reference.gz', 'sites.gz', 'projects.sqlite3'].includes(name) || file.size > 1 << 25) throw new Error(reason('DESKTOP_SAMPLE_INVALID'));
    const response = await send(`/desktop/sample/${name}`, { method: 'PUT', body: file, signal }, uploadTransport(progress));
    if (!response.ok) throw await refused(response);
    return await response.json() as ClientPrograms;
  },
  link: async (id: string) => (await request<{ url: string }>(`/desktop/packages/${id}/link`)).url,
  publish: (id: string) => request(`/desktop/packages/${id}/publish`),
  keep: (count: number) => request('/desktop/keep', { count }),
  limits: (value: DownloadLimits) => request('/desktop/limits', value),
  automatic: (on: boolean) => request(`/desktop/automatic/${on ? 'on' : 'off'}`),
  withdraw: () => request('/desktop/withdraw'),
  miniUpload: () => request('/mini/upload'),
  miniProject: async (): Promise<Blob> => {
    const response = await send('/mini/project');
    if (!response.ok) throw await refused(response);
    return await response.blob();
  },
};
