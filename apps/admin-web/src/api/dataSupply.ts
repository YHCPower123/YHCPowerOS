import { catalogFetch } from '../lib/acceptanceSession';

export type DataKind = Readonly<{ key: string; title: string; text: string; regional: boolean }>;
export type Province = Readonly<{ code: string; name: string }>;
/** `ready`: prices, weather or the like of this country can be given out already. */
export type Country = Readonly<{ code: string; name: string; ready: boolean; provinces: readonly Province[] }>;

/** What one site may load. `provinces` has the code of a whole country or of single provinces. `hint` is the end of its licence code; the code itself is shown only once. */
export type DataGrant = Readonly<{ id: string; name: string; sample: boolean; hint: string; kinds: readonly string[]; provinces: readonly string[]; expiresOn: string | null;
  active: boolean; expired: boolean; note: string; revision: number; bytes: number | null; monthBytes: number; last: Readonly<{ at: string; site: string; address: string }> | null }>;
export type DataGrants = Readonly<{ builtAt: string | null; kinds: readonly DataKind[]; countries: readonly Country[]; grants: readonly DataGrant[]; code?: string }>;
export type GrantInput = Readonly<{ name: string; kinds: readonly string[]; provinces: readonly string[]; expiresOn: string | null; active: boolean; note: string }>;

export type DataJob = Readonly<{ state: 'RUNNING' | 'DONE' | 'FAILED'; step: 'CHECK' | 'DOWNLOAD' | 'PUT'; by: string; startedAt: string; finishedAt?: string; received: number; total: number;
  put: number; parts: number; message: string | null; counts: Readonly<{ added: number; changed: number; same: number; removed: number; kept: number }> | null }>;
export type DataUpdate = Readonly<{ issuing: true } | { issuing: false; address: string; hint: string | null; auto: boolean; succeededAt: string | null; checkedAt: string | null;
  grant: Readonly<{ name: string; sample: boolean; expiresOn: string | null; kinds: readonly string[]; provinces: readonly string[]; names: Readonly<Record<string, string>>; country?: Readonly<Record<string, string>>; builtAt: string }> | null;
  job: DataJob | null; kinds: readonly DataKind[];
  received: readonly Readonly<{ key: string; title: string; places: readonly Readonly<{ name: string; provinces: readonly string[] }>[]; kept: number; receivedAt: string }>[] }>;

const refusals: Readonly<Record<string, string>> = {
  DATA_ISSUER_OFF: '这个网站不对外发放数据。',
  DATA_GRANT_INPUT: '请填写名称，并至少选一类数据。',
  DATA_GRANT_PROVINCE: '请至少选一个国家或省份。',
  DATA_GRANT_CHANGED: '这项授权刚被别人修改过，请刷新页面再改。',
  DATA_SUPPLY_STORAGE_UNAVAILABLE: '暂时读不到数据库，请稍后再试。',
  DATA_CODE_FORMAT: '授权码不完整，请重新复制。授权码以 YHC 开头。',
  DATA_CODE_NOT_SAVED: '授权码没有保存成功，请检查服务器的硬盘空间。',
  DATA_UPDATE_RUNNING: '正在更新数据，请等它完成。',
  DATA_UPDATE_OFF: '这台服务器还不能在线更新数据，请先更新系统。',
  ADMIN_OWNER_REQUIRED: '这一项由负责人操作。',
};

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await catalogFetch('/api/v2/admin/' + path, method === 'GET' ? undefined : { method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok && value) return value as T;
  throw new Error((typeof value?.detail === 'string' && refusals[value.detail]) || (response.status === 422 ? '有内容没有填对，请核对后再试。' : '没有成功，请稍后再试。'));
}

export const dataGrants = {
  load: () => request<DataGrants>('data-grants'),
  create: (input: GrantInput) => request<DataGrants>('data-grants', 'POST', input),
  change: (id: string, expectedRevision: number, input: GrantInput) => request<DataGrants>('data-grants/' + id, 'PUT', { ...input, expectedRevision }),
  newCode: (id: string) => request<DataGrants>(`data-grants/${id}/code`, 'POST'),
};
export const dataUpdates = {
  load: () => request<DataUpdate>('data-updates'),
  source: (address: string, code?: string) => request<DataUpdate>('data-updates/source', 'PUT', { address, ...(code === undefined ? {} : { code }) }),
  auto: (auto: boolean) => request<DataUpdate>('data-updates/auto', 'PUT', { auto }),
  run: (overwrite: readonly string[] = []) => request<DataUpdate>('data-updates/run', 'POST', { overwrite }),
};

/** 中国、越南（河内市、胡志明市） */
export const placeNames = (countries: readonly Readonly<{ name: string; provinces: readonly string[] }>[], most = 100): string =>
  countries.map(row => !row.provinces.length ? row.name : row.name + (row.provinces.length > most ? ` ${row.provinces.length} 个省` : `（${row.provinces.join('、')}）`)).join('、');

export const size = (bytes: number): string => bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB` : `${Math.ceil(bytes / 1024)} KB`;
