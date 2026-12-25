import { catalogFetch } from '../lib/acceptanceSession';

export type Band = 'PEAK' | 'FLAT' | 'VALLEY';
export const bandNames: Readonly<Record<Band, string>> = { PEAK: '峰', FLAT: '平', VALLEY: '谷' };
export const bands = ['PEAK', 'FLAT', 'VALLEY'] as const;
export interface PriceTier { upTo: string | null; price: string | null; PEAK: string | null; FLAT: string | null; VALLEY: string | null }
export interface PriceSeason { months: number[]; tiers: PriceTier[]; hours: Partial<Record<Band, [number, number][]>> }
/** One place, one price: the same shape in the page, the workbook and the store. */
export interface ResidentialPrice {
  name: string; priceAreaObjectId: string; regionObjectIds: string[]; fromMonth: string; toMonth: string | null;
  tierBasis: 'YEAR' | 'MONTH'; timeOfUse: 'YES' | 'NONE' | 'UNKNOWN'; seasons: PriceSeason[]; source: string; sourceUrl: string; note: string;
}
export type PriceItem = Readonly<{ id: string; objectId: string; status: 'DRAFT' | 'PUBLISHED' | 'INACTIVE'; changedAt: string; price: ResidentialPrice }>;
export type PriceArea = Readonly<{ id: string; name: string; code: string; provinces: readonly string[] }>;
export type PriceRegion = Readonly<{ id: string; name: string; level: string; province: string | null }>;
export type PriceBook = Readonly<{ items: readonly PriceItem[]; areas: readonly PriceArea[]; regions: readonly PriceRegion[];
  provinces: readonly Readonly<{ id: string; name: string; code: string }>[]; earlier: number }>;
export type ImportRow = Readonly<{ lines: readonly number[]; name: string; price: ResidentialPrice | null; problem: string | null; change: 'NEW' | 'CHANGED' | 'SAME' | 'PROBLEM' }>;

const base = '/api/v2/admin/catalog/retail-tou-tariffs/book';

async function send(path: string, init?: RequestInit): Promise<Response> {
  const response = await catalogFetch(base + path, init);
  if (response.ok) return response;
  const value = await response.json().catch(() => null) as { detail?: unknown } | null;
  // The server answers in sentences; anything else is not meant for the page.
  const sentence = typeof value?.detail === 'string' && /[\u4e00-\u9fff]/.test(value.detail) ? value.detail : '';
  throw new Error(sentence ? sentence + '。' : response.status === 401 || response.status === 403 ? '当前账号不能修改居民电价。'
    : response.status === 422 ? '有内容没有填对，请核对后再保存。' : '暂时无法读取或保存，请稍后重试。');
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const readPriceBook = async () => (await send('')).json() as Promise<PriceBook>;
export const savePrice = async (price: ResidentialPrice, publish: boolean) => { await send(publish ? '/publish' : '/draft', json(publish ? 'POST' : 'PUT', price)); };
export const stopPrice = async (objectId: string) => { await send(`/${encodeURIComponent(objectId)}/stop`, { method: 'POST' }); };
export const discardPriceDraft = async (id: string) => { await send(`/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }); };
export const downloadPrices = async () => (await send('/workbook')).blob();
export const comparePrices = async (file: Blob) => (await (await send('/workbook-preview', { method: 'POST',
  headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, body: file })).json() as { items: ImportRow[] }).items;
