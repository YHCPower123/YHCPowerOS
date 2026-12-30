import { expect, it, vi } from 'vitest';
import { createModels3d, type Models3dPort, type Models3dStore } from './models3d';

const model = (id: string, file: string, products: string[]) => ({ id, name: id, group: 'INVERTER', products, file, size: [1, 1, 1], floor: 0 });
const encoded = (text: string) => ({ contentBase64: btoa(text) });
const read = (data: ArrayBuffer) => new TextDecoder().decode(data);

function setup(published: unknown = { revision: '0', models: [], visual: {} }) {
  const kept = new Map<string, unknown>();
  const store: Models3dStore = {
    get: async <T>(key: string) => kept.get(key) as T | undefined,
    set: async (key, value) => { kept.set(key, value); },
    keep: async (prefix, names) => { for (const key of kept.keys()) if (key.startsWith(prefix) && !names.has(key.slice(prefix.length))) kept.delete(key); },
  };
  const port = {
    shipped: vi.fn(async () => [model('inverter', 'shipped-1', ['INV-1', 'INV-2'])]),
    shippedFile: vi.fn(async () => new TextEncoder().encode('shipped').buffer),
    published: vi.fn(async () => published),
    file: vi.fn(async () => new TextEncoder().encode('published').buffer),
    account: vi.fn(async (_epoch: number, path: string) => path.endsWith('/file') ? encoded('mine')
      : { items: [{ id: 'own-1', name: '我的逆变器', products: ['INV-1'], file: 'own-file', thumb: 'data:image/webp;base64,', size: [1, 1, 1], floor: 0 }] }),
  };
  const models = createModels3d(port as unknown as Models3dPort, store);
  return { models, port, kept };
}
const settled = () => new Promise(resolve => setTimeout(resolve));

it('shows the shipped model, also for a copy of the product', async () => {
  const { models } = setup();
  await models.start();
  expect(models.find({ productId: 'INV-1' })?.file).toBe('shipped-1');
  expect(models.find({ productId: 'copy', draft: { model: 'INV-2' } })?.file).toBe('shipped-1');
  expect(models.find({ productId: 'unknown' })).toBeNull();
});

it('replaces a shipped model with a published one and fetches its file once', async () => {
  const { models, port, kept } = setup({ revision: '2', visual: { hour: 9 }, models: [model('inverter', 'new-1', ['INV-1'])] });
  await models.start();
  await settled();
  const found = models.find({ productId: 'INV-1' })!;
  expect(found).toMatchObject({ file: 'new-1', shipped: false });
  expect(models.visual.value).toEqual({ generate: true, hour: 9, surroundings: 'NONE' });
  expect(read(await models.load(found))).toBe('published');
  await models.load(found);
  expect(port.file).toHaveBeenCalledTimes(1);
  expect(kept.has('file:new-1')).toBe(true);
});

it('keeps the last library when the server cannot be reached', async () => {
  const { models, port, kept } = setup();
  kept.set('published', { revision: '5', visual: {}, models: [model('inverter', 'saved-1', ['INV-1'])] });
  port.published.mockRejectedValue(new Error('offline'));
  await models.start();
  await settled();
  expect(models.find({ productId: 'INV-1' })?.file).toBe('saved-1');
  expect(await models.refresh()).toBe(false);
});

it("prefers the user's own model and forgets it after signing out", async () => {
  const { models } = setup();
  await models.start();
  await models.useAccount({ userId: 'a', epoch: 1 });
  const mine = models.find({ productId: 'INV-1' })!;
  expect(mine).toMatchObject({ own: true, name: '我的逆变器' });
  expect(read(await models.load(mine))).toBe('mine');
  await models.useAccount(null);
  expect(models.find({ productId: 'INV-1' })?.own).toBe(false);
});

it('keeps the own twins of an account and shows them before the published ones', async () => {
  const { models, port, kept } = setup({ revision: '1', models: [], visual: {}, twins: [{ id: 'example', name: '示例', site: 'factory', projects: ['p'], hidden: false }] });
  await models.start(); await settled();
  expect(models.twinOf('p')?.id).toBe('example');
  let items: unknown[] = [];
  port.account.mockImplementation((async (_epoch: number, path: string, save?: object, remove?: boolean) => {
    if (save) items = [{ id: path.split('/').at(-1), ...save }];
    if (remove) items = [];
    return { items: path.includes('twins-3d') ? items : [] };
  }) as never);
  await models.useAccount({ userId: 'a', epoch: 1 });
  await models.changeOwnTwin('t', { name: '我的', site: 'pv', projects: ['p'], units: {} });
  expect(models.twinOf('p')).toMatchObject({ id: 't', site: 'pv' });
  expect(kept.get('own-twins:a')).toHaveLength(1);
  await models.changeOwnTwin('t', null);
  expect(models.twinOf('p')?.id).toBe('example');
  await models.useAccount(null);
  expect(models.ownTwins.value).toEqual([]);
});
