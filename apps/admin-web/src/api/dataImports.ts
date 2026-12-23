import { catalogFetch } from '../lib/acceptanceSession';

export type ImportKind = Readonly<{ key: string; title: string; page: string;
  parameters: readonly { name: string; label: string; example: string; value?: string }[] }>;
export type ImportRowStatus = 'NEW' | 'CHANGED' | 'SAME' | 'ERROR';
export type ImportRow = Readonly<{ line: number; label: string; status: ImportRowStatus; message: string;
  changes: readonly { label: string; before: string; after: string }[] }>;
export type ImportBatch = Readonly<{ batchId: string; kind: string; kindTitle: string; parameters: Readonly<Record<string, string>>;
  status: 'PREVIEW' | 'WAITING' | 'PUBLISHED' | 'WITHDRAWN'; fileName: string;
  counts: Readonly<{ added: number; changed: number; same: number; errors: number; untouched: number }>;
  uploadedByName: string; uploadedAt: string; publishedByName: string | null; publishedAt: string | null;
  revertOf: string | null; rows?: readonly ImportRow[]; moreRows?: number }>;

const base = '/api/v2/admin/data-imports/';
const refused: Readonly<Record<string, string>> = {
  ADMIN_OWNER_REQUIRED: '发布需要负责人操作。您可以提交给负责人。',
  ADMIN_ROLE_REQUIRED: '您没有维护基础数据的权限，请联系负责人。',
};
async function failure(response: Response): Promise<Error> {
  const value = await response.json().catch(() => null) as { detail?: string | { message?: string } } | null;
  const detail = value?.detail;
  return new Error(typeof detail === 'object' && detail?.message ? detail.message
    : typeof detail === 'string' && refused[detail] ? refused[detail]! : '暂时无法完成，请稍后重试。');
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await catalogFetch(base + path, init);
  if (!response.ok) throw await failure(response);
  return await response.json() as T;
}
const query = (parameters: Readonly<Record<string, string>>, more: Record<string, string> = {}) =>
  new URLSearchParams({ ...parameters, ...more }).toString();

export const fetchImportKinds = async () => (await request<{ items: ImportKind[] }>('kinds')).items;
export const fetchImportBatches = async () => (await request<{ items: ImportBatch[] }>('batches')).items;
export const fetchImportBatch = (id: string) => request<ImportBatch>(`batches/${id}`);
export const submitImport = (id: string) => request<ImportBatch>(`batches/${id}/submit`, { method: 'POST' });
export const publishImport = (id: string) => request<ImportBatch>(`batches/${id}/publish`, { method: 'POST' });
export const withdrawImport = (id: string) => request<ImportBatch>(`batches/${id}`, { method: 'DELETE' });
export const prepareImportRevert = (id: string) => request<ImportBatch>(`batches/${id}/revert-preview`, { method: 'POST' });
export const previewImport = (kind: string, parameters: Readonly<Record<string, string>>, file: File) =>
  request<ImportBatch>(`${kind}/preview?${query(parameters, { fileName: file.name })}`,
    { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });

/** The spreadsheet to fill in: with what is published now, or empty. */
export async function downloadImportWorkbook(kind: string, parameters: Readonly<Record<string, string>>, filled: boolean): Promise<void> {
  const response = await catalogFetch(`${base}${kind}/workbook?${query(parameters, { filled: String(filled) })}`);
  if (!response.ok) throw await failure(response);
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = name ? decodeURIComponent(name) : `${kind}.xlsx`;
  link.click();
  URL.revokeObjectURL(link.href);
}
