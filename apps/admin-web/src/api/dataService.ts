import { request } from './settlement';

/** 数据服务合同: written down by the owner; the customer pays by bank transfer. Money is whole 分, rates are basis points. */
export type ServiceState = 'DRAFT' | 'SIGNED' | 'ENDED';
export type ServiceReceipt = Readonly<{ id: string; fen: number; day: string; bankRef: string; note: string; by: string; /** Takes another line back. */ back: boolean; takenBack: boolean }>;
export type ServiceContract = Readonly<{ id: string; partyId: string | null; customer: string; title: string; basis: 'CONTRACT' | 'FINANCING'; baseFen: number; rateBps: number; dueFen: number; receivedFen: number; openFen: number;
  state: ServiceState; signedOn: string | null; note: string; revision: number; changedBy: string; projects: readonly Readonly<{ code: string; name: string }>[]; receipts: readonly ServiceReceipt[] }>;
export type Services = Readonly<{ today: string; contracts: readonly ServiceContract[]; parties: readonly Readonly<{ id: string; name: string }>[] }>;
export type ServiceInput = { partyId: string | null; company: string | null; title: string; basis: 'CONTRACT' | 'FINANCING'; baseFen: number; rateBps: number; projects: string[]; note: string };
/** The public page that checks a pack of 融资资料. */
export type CheckPage = Readonly<{ open: boolean; changedBy: string; changedAt: string; packs: number; revoked: number; last30Days: Readonly<{ same: number; different: number; gone: number }> }>;

const base = 'settlement/services';
export const dataService = {
  load: () => request<Services>(base),
  create: (input: ServiceInput) => request<Services>(base, 'POST', input),
  change: (id: string, input: ServiceInput & { expectedRevision: number }) => request<Services>(`${base}/${id}`, 'PUT', input),
  state: (id: string, input: { state: ServiceState; signedOn: string | null; expectedRevision: number }) => request<Services>(`${base}/${id}/state`, 'PUT', input),
  receive: (id: string, input: { amountFen: number; day: string; bankRef: string; note: string }) => request<Services>(`${base}/${id}/receipts`, 'POST', input),
  takeBack: (id: string, line: string) => request<Services>(`${base}/${id}/receipts/${line}/back`, 'POST', { note: '' }),
  check: () => request<CheckPage>('settlement/financing-check'),
  setCheck: (open: boolean) => request<CheckPage>('settlement/financing-check', 'PUT', { open }),
};
export const basisNames = { CONTRACT: '合同金额', FINANCING: '融资金额' } as const;
export const stateNames = { DRAFT: '草稿', SIGNED: '已签约', ENDED: '已结束' } as const;
/** As on the server: half a 分 goes up. */
export const feeOf = (baseFen: number, rateBps: number) => Number((BigInt(baseFen) * BigInt(rateBps) + 5000n) / 10000n);
/** Codes of projects, one after another, divided by anything. */
export const codesFrom = (text: string) => [...new Set(text.toUpperCase().split(/[\s,，、;；]+/).filter(Boolean))];
