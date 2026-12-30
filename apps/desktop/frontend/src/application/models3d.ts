/**
 * The one 3D model library of the application. Product pages, the site design and the AI renderings
 * all ask here for the model of a product.
 *
 * Models that ship with the application are read from its own files. What the admin published since
 * then, and the user's own models, are fetched once and kept on this computer.
 */
import { computed, ref, shallowRef } from 'vue';
import { mergeLibrary, type LibraryModel, type ModelChange, type OwnModel } from '../../../../../packages/ui-components/src/model3d/library';
import type { SceneChange } from '../../../../../packages/ui-components/src/model3d/scenes';
import { twinFor, type Twin, type TwinChange, type TwinSite } from '../../../../../packages/ui-components/src/model3d/twins';
import type { ProductRecord } from './productCatalog';

export type { LibraryModel, OwnModel };
export interface VisualSettings { generate: boolean; hour: number; surroundings: 'NONE' | 'BLOCKS' }
interface Published { revision: string; models: ModelChange[]; visual: VisualSettings; scenes?: SceneChange[]; twins?: TwinChange[] }
/** A digital twin that the user keeps of an own project. */
export interface OwnTwinInput { name: string; site: TwinSite; projects: string[]; units: Record<string, number> }
export interface OwnModelInput { name: string; products: string[]; file?: { model: string; thumb: string; size: number[]; floor: number } }
export interface Models3dPort {
  shipped(): Promise<LibraryModel[]>;
  shippedFile(file: string): Promise<ArrayBuffer>;
  published(): Promise<unknown>;
  file(file: string): Promise<ArrayBuffer>;
  account(epoch: number, path: string, save?: OwnModelInput | OwnTwinInput, remove?: boolean): Promise<unknown>;
}
export interface Models3dStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  keep(prefix: string, names: ReadonlySet<string>): Promise<void>;
}
export interface ModelAccount { userId: string; epoch: number }
/** What a page needs to show the model of one product. */
export interface ProductModel {
  key: string; id: string; name: string; own: boolean; size: readonly number[]; floor: number;
  body?: readonly number[]; products?: readonly string[]; interior?: string; topology?: string; section?: { cores: readonly number[]; armoured?: boolean }; shipped: boolean; file: string; thumb?: string;
}
export type ProductOfModel = Pick<ProductRecord, 'productId'> & { draft?: { model?: string } };

const defaults: VisualSettings = { generate: true, hour: 10, surroundings: 'NONE' };
const OWN = '/api/v2/account/models-3d', OWN_TWINS = '/api/v2/account/twins-3d';
const bytesOf = (value: unknown) => {
  const text = (value as { contentBase64?: unknown } | null)?.contentBase64;
  if (typeof text !== 'string') throw new Error('MODEL_3D_FILE_INVALID');
  return Uint8Array.from(atob(text), part => part.charCodeAt(0)).buffer;
};
export function toBase64(data: Uint8Array): string {
  let text = '';
  for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
  return btoa(text);
}
function parsePublished(value: unknown): Published {
  const answer = value as Partial<Published> | null;
  if (!answer || typeof answer.revision !== 'string' || !Array.isArray(answer.models)) throw new Error('MODELS_3D_INVALID');
  return { revision: answer.revision, models: answer.models, visual: { ...defaults, ...answer.visual }, ...(Array.isArray(answer.scenes) && { scenes: answer.scenes }), ...(Array.isArray(answer.twins) && { twins: answer.twins }) };
}

export function createModels3d(port: Models3dPort, store: Models3dStore) {
  const shipped = shallowRef<LibraryModel[]>([]), published = shallowRef<Published | null>(null);
  const own = shallowRef<OwnModel[]>([]), ownTwins = shallowRef<Twin[]>([]), account = shallowRef<ModelAccount | null>(null), ready = ref(false);
  const library = computed(() => mergeLibrary(shipped.value, published.value?.models ?? []).filter(model => !model.hidden));
  const visual = computed(() => published.value?.visual ?? defaults);
  const scenes = computed(() => published.value?.scenes);
  const shippedFiles = computed(() => new Set(shipped.value.map(model => model.file)));
  const byProduct = computed(() => new Map(library.value.flatMap(model => model.products.map(id => [id, model] as const))));
  const ownByProduct = computed(() => new Map(own.value.flatMap(model => model.products.map(id => [id, model] as const))));
  const pictures = new Map<string, Promise<string>>(), files = new Map<string, Promise<ArrayBuffer>>();
  let starting: Promise<void> | null = null;

  const fromLibrary = (model: LibraryModel): ProductModel => ({
    key: model.file, id: model.id, name: model.name, own: false, size: model.size, floor: model.floor, file: model.file, products: model.products,
    shipped: shippedFiles.value.has(model.file), ...(model.body && { body: model.body }),
    ...(model.interior && { interior: model.interior }), ...(model.topology && { topology: model.topology }), ...(model.section && { section: model.section }), ...(model.thumb && { thumb: model.thumb }),
  });
  const fromOwn = (model: OwnModel): ProductModel => ({
    key: `own-${model.file}`, id: model.id, name: model.name, own: true, size: model.size, floor: model.floor, file: model.file, products: model.products,
    shipped: false, thumb: model.thumb,
  });
  /** The user's own model first, then the platform's; a copied product keeps the look of its original. */
  function find(product: ProductOfModel): ProductModel | null {
    const mine = ownByProduct.value.get(product.productId);
    if (mine) return fromOwn(mine);
    const model = byProduct.value.get(product.productId) ?? (product.draft?.model ? byProduct.value.get(product.draft.model) : undefined);
    return model ? fromLibrary(model) : null;
  }

  async function kept(key: string, read: () => Promise<ArrayBuffer>) {
    const saved = await store.get<ArrayBuffer>(key).catch(() => undefined);
    if (saved) return saved;
    const data = await read();
    await store.set(key, data).catch(() => undefined);
    return data;
  }
  function load(model: Pick<ProductModel, 'file' | 'own' | 'id' | 'shipped'>): Promise<ArrayBuffer> {
    const name = `${model.own ? 'own' : 'file'}:${model.file}`, known = files.get(name);
    if (known) return known;
    const user = account.value;
    const task = model.shipped ? port.shippedFile(model.file)
      : model.own ? kept(`own-file:${user?.userId}:${model.file}`, async () => {
        if (!user) throw new Error('ACCOUNT_SESSION_REQUIRED');
        return bytesOf(await port.account(user.epoch, `${OWN}/${model.id}/file`));
      })
        : kept(`file:${model.file}`, () => port.file(model.file));
    files.set(name, task);
    void task.catch(() => files.delete(name));
    // A few recent models stay in memory; the rest is read from disk again.
    if (files.size > 24) files.delete(files.keys().next().value!);
    return task;
  }
  /** Where the small picture of a model is found; a published one is fetched once. */
  function picture(model: ProductModel): string | Promise<string> {
    if (model.own) return model.thumb!;
    if (!model.thumb) return `/models3d/thumbs/${model.file}.webp`;
    const file = model.thumb;
    let url = pictures.get(file);
    if (!url) {
      url = kept(`file:${file}`, () => port.file(file)).then(data => URL.createObjectURL(new Blob([data], { type: 'image/webp' })));
      pictures.set(file, url);
      void url.catch(() => pictures.delete(file));
    }
    return url;
  }
  /** Inside views belong to members; the server decides. */
  async function interior(file: string): Promise<ArrayBuffer> {
    const user = account.value;
    if (!user) throw new Error('ACCOUNT_SESSION_REQUIRED');
    return bytesOf(await port.account(user.epoch, `/api/v2/models-3d/interior/${file}`));
  }

  function start(): Promise<void> {
    return starting ??= (async () => {
      published.value = await store.get<Published>('published').then(value => value ? parsePublished(value) : null).catch(() => null);
      try { shipped.value = await port.shipped(); } catch { starting = null; }
      ready.value = true;
      void refresh();
    })();
  }
  /** False when the server could not be asked; the present library stays in use. */
  async function refresh(): Promise<boolean> {
    try {
      const next = parsePublished(await port.published());
      // An answer kept by an earlier version has no scenes or twins yet.
      if (next.revision !== published.value?.revision || next.scenes && !published.value.scenes || next.twins && !published.value.twins) {
        published.value = next;
        await store.set('published', next).catch(() => undefined);
        await store.keep('file:', new Set(next.models.flatMap(model => [model.file, model.thumb].filter(Boolean) as string[]))).catch(() => undefined);
      }
      return true;
    } catch { return false; }
  }

  async function useAccount(next: ModelAccount | null) {
    const changed = next?.userId !== account.value?.userId;
    account.value = next;
    if (changed) {
      own.value = []; ownTwins.value = [];
      for (const name of files.keys()) if (name.startsWith('own:')) files.delete(name);
    }
    if (!next) return;
    if (changed) {
      const saved = await store.get<OwnModel[]>(`own:${next.userId}`).catch(() => undefined);
      const twins = await store.get<Twin[]>(`own-twins:${next.userId}`).catch(() => undefined);
      if (account.value?.userId === next.userId) { if (saved) own.value = saved; if (twins) ownTwins.value = twins; }
    }
    await Promise.all([refreshOwn(), refreshOwnTwins()]);
  }
  async function refreshOwn(): Promise<boolean> {
    const user = account.value;
    if (!user) return false;
    try {
      const answer = await port.account(user.epoch, OWN) as { items: OwnModel[] };
      if (account.value?.userId !== user.userId) return false;
      own.value = answer.items;
      await store.set(`own:${user.userId}`, answer.items).catch(() => undefined);
      await store.keep(`own-file:${user.userId}:`, new Set(answer.items.map(model => model.file))).catch(() => undefined);
      return true;
    } catch { return false; }
  }
  async function saveOwn(id: string | null, input: OwnModelInput): Promise<void> {
    const user = account.value;
    if (!user) throw new Error('ACCOUNT_SESSION_REQUIRED');
    await port.account(user.epoch, `${OWN}/${id ?? crypto.randomUUID()}`, input);
    await refreshOwn();
  }
  async function removeOwn(id: string): Promise<void> {
    const user = account.value;
    if (!user) throw new Error('ACCOUNT_SESSION_REQUIRED');
    await port.account(user.epoch, `${OWN}/${id}`, undefined, true);
    await refreshOwn();
  }

  /** The twin of a project: the user's own first, then the published one. */
  const twinOf = (project: string) => twinFor(project, ownTwins.value, published.value?.twins);
  async function refreshOwnTwins(): Promise<boolean> {
    const user = account.value;
    if (!user) return false;
    try {
      const { items } = await port.account(user.epoch, OWN_TWINS) as { items: Twin[] };
      if (!Array.isArray(items) || account.value?.userId !== user.userId) return false;
      ownTwins.value = items;
      await store.set(`own-twins:${user.userId}`, items).catch(() => undefined);
      return true;
    } catch { return false; }
  }
  /** Saves a twin, or removes it when nothing is given. */
  async function changeOwnTwin(id: string, input: OwnTwinInput | null): Promise<void> {
    const user = account.value;
    if (!user) throw new Error('ACCOUNT_SESSION_REQUIRED');
    await port.account(user.epoch, `${OWN_TWINS}/${id}`, input ?? undefined, !input);
    // Shown at once, also when the list cannot be read again.
    const others = ownTwins.value.filter(twin => twin.id !== id).map(twin => ({ ...twin, projects: twin.projects.filter(project => !input?.projects.includes(project)) }));
    ownTwins.value = input ? [{ id, ...input }, ...others] : others;
    await refreshOwnTwins();
  }

  return { ready, twinOf, ownTwins, refreshOwnTwins, changeOwnTwin, library, own, account, visual, scenes, find, fromLibrary, fromOwn, load, picture, interior, start, refresh, useAccount, refreshOwn, saveOwn, removeOwn };
}
export type Models3d = ReturnType<typeof createModels3d>;

export function modelProblem(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  if (code.includes('LIMIT_REACHED')) return '您的 3D 模型已经放满了，请先删除不用的模型。';
  if (code.includes('SESSION_REQUIRED')) return '请先登录，登录后模型会保存在您的账号里。';
  if (code.includes('STALE')) return '账号已改变，请重新打开。';
  if (code.includes('MEMBERSHIP')) return '内部结构仅对会员开放。';
  if (code.includes('TOO_LARGE')) return '模型文件太大了，请先简化。';
  return '没有保存成功，请检查网络后重试。';
}
