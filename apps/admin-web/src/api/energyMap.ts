import { catalogFetch } from '../lib/acceptanceSession';

/** 电力地图: what the staff keep. Positions are whole thousandths of a degree. */
export type MapContent = 'LINE' | 'STATION' | 'PLANT' | 'STORAGE' | 'LOAD';
type Names = Readonly<Record<string, string>>;
export type MapNames = Readonly<{ contents: Names; kinds: Readonly<Record<MapContent, Names>>; statuses: Names; licences: Names; reliabilities: Names; figures: Names; categories: Names; tiers: readonly string[] }>;
export type MapItem = Readonly<{ no: number; content: MapContent; kind: string; name: string; region: string; place: string; alsoIn: readonly string[]; x: number | null; y: number | null; exact: boolean;
  voltageKv: number | null; powerKw: number | null; energyKwh: number | null; status: string; startYear: number | null; remark: string; source: string; sourceDate: string | null;
  licence: string; reliability: string; shown: boolean; edited: boolean; changedAt: string; changedBy: string }>;
export type MapItemDetail = MapItem & Readonly<{ shape: readonly number[] | null;
  history: readonly Readonly<{ at: string; by: string; before: Readonly<{ name: string; status: string; voltage_kv: number | null; source: string; shown: boolean }> }>[] }>;
export type MapItemForm = Omit<MapItemDetail, 'no' | 'place' | 'edited' | 'changedAt' | 'changedBy' | 'history'>;
export type MapFigure = Readonly<{ value: number; asOf: string; source: string; licence: string }>;
export type MapFigureRow = Readonly<{ region: string; name: string; figures: Readonly<Record<string, MapFigure>> }>;
export type MapCompany = Readonly<{ id: string; fullName: string; creditCode: string; category: string; products: string; region: string; place: string; serves: readonly string[]; website: string; phone: string;
  source: string; sourceDate: string | null; licence: string; checked: boolean; shown: boolean; changedAt: string; changedBy: string }>;
export type MapCompanyForm = Omit<MapCompany, 'id' | 'place' | 'changedAt' | 'changedBy'>;
export type MapOutcome = 'NEW' | 'CHANGED' | 'SAME' | 'KEPT' | 'NEAR' | 'PROBLEM';
export type MapBatch = Readonly<{ id: string; fileName: string; status: 'PREVIEW' | 'APPLIED'; counts: Readonly<Partial<Record<MapOutcome, number>>>; by: string; createdAt: string; appliedAt: string | null }>;
export type MapBatchDetail = MapBatch & Readonly<{ rows: readonly Readonly<{ outcome: MapOutcome; message: string; name: string; kind: string; place: string; source: string; value?: number; voltageKv?: number | null }>[] }>;
export type MapOverview = Readonly<{ counts: Readonly<Partial<Record<MapContent, number>>>; figures: number; companies: number; contributions: number; waiting: number;
  published: Readonly<{ version: number; at: string; by: string }> | null }>;
export type MapPublication = Readonly<{ provinces: readonly Readonly<{ code: string; name: string; changes: number }>[]; settingsChanged: boolean;
  history: readonly Readonly<{ version: number; at: string; by: string; items: number; changedFiles: number; changedKb: number }>[] }>;
export type MapView = 'TOTALS' | 'BACKBONE' | 'FULL';
export type MapSettings = Readonly<{ exampleProvince: string; backboneKv: number; levels: Readonly<Record<'VISITOR' | 'REGISTERED' | 'OEM' | 'TEAM_OEM', MapView>>; localNuclear?: boolean }>;
export type SavedMapSettings = Readonly<{ revision: number; content: MapSettings }>;

export type PrivateTopic = 'NODE_PRICE' | 'SECTION' | 'TRANSFORMER';
export type PrivateGrant = Readonly<{ userId: string; name: string; topics: readonly PrivateTopic[]; until: string | null; ended: boolean; note: string; looks: number; lookedAt: string | null; changedBy: string }>;
export type PrivateOverview = Readonly<{ topics: readonly Readonly<{ topic: PrivateTopic; title: string; count: number; changedAt: string | null }>[]; grants: readonly PrivateGrant[]; taken?: number }>;
export type PrivateEntry = Readonly<{ topic: PrivateTopic; title: string; region: string; rows: readonly (readonly [string, string])[]; source: string; asOf: string }>;

const refusals: Names = {
  ENERGY_MAP_ITEM_NOT_FOUND: '这一条已经删除，请重新读取。',
  ENERGY_MAP_COMPANY_NOT_FOUND: '没有找到这家公司，请重新读取。',
  ENERGY_MAP_BATCH_NOT_FOUND: '这次上传已经撤回，请重新上传。',
  ENERGY_MAP_BATCH_DONE: '这次上传已经导入过了。',
  ENERGY_MAP_NOTHING_TO_PUBLISH: '还没有可以发布的内容，请先导入数据。',
  ENERGY_MAP_SETTINGS_CHANGED: '设置刚被其他人改过，请重新读取后再保存。',
  ADMIN_OWNER_REQUIRED: '这一步由负责人操作。',
  ADMIN_ROLE_REQUIRED: '您没有维护基础数据的权限，请联系负责人。',
};
async function send(path: string, method = 'GET', body?: BodyInit | object): Promise<Response> {
  const response = await catalogFetch(`/api/v2/admin/energy-map${path}`, body === undefined ? { method } : body instanceof Blob
    ? { method, headers: { 'Content-Type': 'application/octet-stream' }, body } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (response.ok) return response;
  const detail = (await response.json().catch(() => null) as { detail?: unknown } | null)?.detail;
  // Checks of the server that are written for the person at the screen.
  const said = Array.isArray(detail) ? /[\u4e00-\u9fff].*/.exec(String((detail[0] as { msg?: unknown } | undefined)?.msg ?? ''))?.[0] : (detail as { message?: string } | null)?.message;
  throw new Error(said || (typeof detail === 'string' && refusals[detail]) || (response.status === 422 ? '填写的内容不完整或格式不对，请核对后再保存。' : '操作没有完成，请稍后重试。'));
}
const request = async <T>(...args: Parameters<typeof send>): Promise<T> => await (await send(...args)).json() as T;
const query = (values: Readonly<Record<string, string | number>>) => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '').map(([key, value]) => [key, String(value)]));

let names: Promise<MapNames> | undefined;
export const energyMapApi = {
  names: () => names ??= request<MapNames>('/names').catch(reason => { names = undefined; throw reason; }),
  overview: () => request<MapOverview>(''),
  items: (find: Readonly<Record<string, string | number>>) => request<{ total: number; items: MapItem[] }>(`/items?${query(find)}`),
  item: (no: number) => request<MapItemDetail>(`/items/${no}`),
  saveItem: (no: number | null, form: MapItemForm) => no === null ? request<MapItemDetail>('/items', 'POST', form) : request<MapItemDetail>(`/items/${no}`, 'PUT', form),
  removeItem: (no: number) => request(`/items/${no}`, 'DELETE'),
  figures: async (region: string) => (await request<{ items: MapFigureRow[] }>(`/figures?${query({ region })}`)).items,
  saveFigure: (figure: MapFigure & { region: string; figure: string }) => request('/figures', 'PUT', figure),
  removeFigure: (region: string, figure: string) => request(`/figures/${region}/${figure}`, 'DELETE'),
  companies: (find: Readonly<Record<string, string | number>>) => request<{ total: number; items: MapCompany[] }>(`/companies?${query(find)}`),
  saveCompany: (id: string | null, form: MapCompanyForm) => id === null ? request<MapCompany>('/companies', 'POST', form) : request<MapCompany>(`/companies/${id}`, 'PUT', form),
  batches: async () => (await request<{ items: MapBatch[] }>('/batches')).items,
  upload: (file: File) => request<MapBatchDetail>(`/batches?${query({ fileName: file.name })}`, 'POST', file),
  batch: (id: string, outcome: string, page: number) => request<MapBatchDetail>(`/batches/${id}?${query({ outcome, page })}`),
  apply: (id: string, withNear: boolean) => request<MapBatchDetail>(`/batches/${id}/apply`, 'POST', { withNear }),
  withdraw: (id: string) => request(`/batches/${id}`, 'DELETE'),
  private: () => request<PrivateOverview>('/private'),
  privateEntries: async (topic: PrivateTopic, province: string) => (await request<{ items: PrivateEntry[] }>(`/private/${topic}/${province}`)).items,
  importPrivate: (file: File) => request<PrivateOverview>('/private/import', 'POST', file),
  clearPrivate: (topic: PrivateTopic) => request<PrivateOverview>(`/private/${topic}`, 'DELETE'),
  give: (userId: string, grant: { topics: readonly PrivateTopic[]; until: string | null; note: string }) => request<PrivateOverview>(`/private/grants/${userId}`, 'PUT', grant),
  take: (userId: string) => request<PrivateOverview>(`/private/grants/${userId}`, 'DELETE'),
  publication: () => request<MapPublication>('/publication'),
  publish: () => request<MapPublication>('/publish', 'POST'),
  settings: () => request<SavedMapSettings>('/settings'),
  saveSettings: (expectedRevision: number, content: MapSettings) => request<SavedMapSettings>('/settings', 'PUT', { expectedRevision, content }),
  async template(kind: 'points' | 'figures' | 'companies', title: string): Promise<void> {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await (await send(`/templates/${kind}`)).blob());
    link.download = `电力地图-${title}.xlsx`;
    link.click();
    URL.revokeObjectURL(link.href);
  },
};
