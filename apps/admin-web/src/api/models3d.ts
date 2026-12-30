import { mergeLibrary, type LibraryModel, type ModelChange } from '../../../../packages/ui-components/src/model3d/library';
import type { TwinChange, TwinSite } from '../../../../packages/ui-components/src/model3d/twins';
import { catalogFetch } from '../lib/acceptanceSession';

export interface ModelLibraryRule { models: ModelChange[] }
export interface SceneRule { scenes: { id: string; name: string; hidden: boolean }[] }
export interface TwinRule { twins: TwinChange[] }
export interface UserTwin { name: string; site: TwinSite; user: string; updatedAt: string }
export interface VisualRule { generate: boolean; hour: number; surroundings: 'NONE' | 'BLOCKS'; extra: string }

/** The library that ships with the applications; the admin site carries the same files. */
export async function fetchShippedLibrary(): Promise<LibraryModel[]> {
  const response = await fetch('/models3d/library.json');
  if (!response.ok) throw new Error('暂时无法读取模型库，请稍后重试。');
  return (await response.json() as { models: LibraryModel[] }).models;
}
const uploaded = (file: string) => `/api/v2/models-3d/files/${file}`;
export const thumbUrl = (model: LibraryModel) => model.thumb ? uploaded(model.thumb) : `/models3d/thumbs/${model.file}.webp`;
export async function fetchModelFile(model: LibraryModel): Promise<ArrayBuffer> {
  const response = await fetch(model.thumb ? uploaded(model.file) : `/models3d/files/${model.file}.glbz`);
  if (!response.ok) throw new Error('模型没有打开，请稍后重试。');
  return response.arrayBuffer();
}
/** The inside of a model; user pages open it for members only. */
export async function fetchModelInterior(file: string): Promise<ArrayBuffer> {
  const response = await catalogFetch(`/api/v2/admin/models-3d/interior/${file}`);
  if (!response.ok) throw new Error('内部结构没有打开，请稍后重试。');
  return response.arrayBuffer();
}
export async function uploadModelFile(data: Uint8Array): Promise<{ file: string; bytes: number }> {
  const response = await catalogFetch('/api/v2/admin/models-3d/files', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: data as Uint8Array<ArrayBuffer> });
  if (!response.ok) throw new Error(response.status === 413 ? '缩小后的模型仍然太大，请先简化模型。' : '模型没有上传成功，请稍后重试。');
  return response.json() as Promise<{ file: string; bytes: number }>;
}
/** The model each product has now: what ships with the applications plus what was published since. */
export async function fetchProductModels(): Promise<Map<string, LibraryModel>> {
  const [shipped, published] = await Promise.all([fetchShippedLibrary(), catalogFetch('/api/v2/models-3d')
    .then(async response => response.ok ? (await response.json() as { models: ModelChange[] }).models : []).catch(() => [])]);
  return new Map(mergeLibrary(shipped, published).filter(model => !model.hidden)
    .flatMap(model => model.products.map(id => [id, model] as const)));
}
/** The twins that users made of their own projects; they are changed on the user's desktop only. */
export async function fetchUserTwins(): Promise<UserTwin[]> {
  const response = await catalogFetch('/api/v2/admin/twins-3d');
  if (!response.ok) throw new Error('用户的孪生图暂时无法读取，请稍后重试。');
  return (await response.json() as { items: UserTwin[] }).items;
}
