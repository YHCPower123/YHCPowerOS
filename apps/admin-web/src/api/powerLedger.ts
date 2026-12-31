import { catalogFetch } from '../lib/acceptanceSession';
import type { GreenUse, LedgerDetail, LedgerListed, LedgerPort, LedgerTrace, MeterRole, ProjectKind, RightKind } from '../../../../packages/ui-components/src/ledger/types';
import type { LedgerProof } from '../../../../packages/domain/src/powerLedger';

export type Company = Readonly<{ id: string; name: string; creditCode: string | null; checked: boolean }>;
export type ProjectForm = { name: string; kind: ProjectKind; place: string; pvKw: number; windKw: number; storageKwh: number; ownerId: string | null };
export type MeterForm = { name: string; meterNo: string; ratio: number; checkedUntil: string | null };
export type RightForm = Partial<Record<RightKind, { basis: string; parties: { company: string; share: number }[] }>>;

const refusals: Readonly<Record<string, string>> = {
  COMPANY_EXISTS: '这个统一社会信用代码已经登记过，请直接查找那家公司。',
  POWER_RIGHT_SHARES_INVALID: '每种电量的比例合计要等于 100%，同一家公司只能写一次。',
  POWER_RIGHT_TOO_EARLY: '开始日期要晚于上一次登记和已经记好的台账。以前的权属不能改。',
  POWER_GREEN_USED_TWICE: '这份绿证已经登记过，同一份绿证只能用一次。',
  POWER_GREEN_BY_OWNER: '有绿证是项目业主自己登记的，不能在这里删除或修改，请业主在项目档案的“绿证”里处理。',
  POWER_GREEN_TOO_MUCH: '绿证对应的电量不能超过当月卖出的光伏电量或买入的电量。',
  POWER_GREEN_MONTH_OPEN: '这个月还没有结束，或者还没有电量记录。',
  POWER_METER_IN_USE: '这块电表已经有记录，表号和倍率不能再改。',
  POWER_LEDGER_SAMPLE_IS_FIXED: '示例项目不能修改。',
  POWER_LEDGER_NOT_FOUND: '没有找到这个项目，请刷新后重试。',
};
async function request<T>(path = '', init?: RequestInit): Promise<T> {
  const response = await catalogFetch(`/api/v2/admin/power-ledger${path}`, init);
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  if (response.ok) return value as T;
  const code = String(value?.detail);
  throw new Error(code === 'POWER_READING_NOT_FOUND' ? code : refusals[code] ?? (response.status === 403 ? '只有负责人可以登记和修改。' : response.status === 422 ? '有内容没有填对，请检查后重试。' : '暂时无法读取或保存，请稍后重试。'));
}
const send = (method: 'POST' | 'PUT', body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const ledgerPort: LedgerPort = {
  project: id => request<LedgerDetail>(`/${id}`),
  day: (id, day) => request<LedgerProof>(`/${id}/days/${day}`),
  trace: (id, role, wh) => request<LedgerTrace>(`/${id}/readings/${role}/${wh}`),
};
export const fetchLedgerProjects = async () => (await request<{ items: LedgerListed[] }>()).items;
export const fetchCompanies = async (search = '') => (await request<{ items: Company[] }>(`/companies?${new URLSearchParams({ search })}`)).items;
export const addCompany = (value: { name: string; creditCode: string; checked: boolean }) => request<{ id: string }>('/companies', send('POST', value));
export const saveProject = (id: string | null, value: ProjectForm) => id ? request(`/${id}`, send('PUT', value)) : request<{ id: string }>('', send('POST', value));
export const saveMeter = (id: string, role: MeterRole, value: MeterForm) => request(`/${id}/meters/${role}`, send('PUT', value));
export const addRight = (id: string, start: string, energy: RightForm) => request(`/${id}/rights`, send('POST', { start, energy }));
export const saveBill = (id: string, month: string, boughtKwh: number, soldKwh: number) => request(`/${id}/bills/${month}-01`, send('PUT', { boughtKwh, soldKwh }));
export const saveGreen = (id: string, month: string, items: readonly { kind: GreenUse['kind']; count: number; document: string }[]) => request(`/${id}/green/${month}-01`, send('PUT', { items }));
