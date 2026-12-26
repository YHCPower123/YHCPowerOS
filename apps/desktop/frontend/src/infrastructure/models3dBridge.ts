import { createModels3d, type LibraryModel, type Models3dPort, type Models3dStore } from '../application/models3d';
import { invokeDesktopCommand } from './desktopBridge';

async function shippedAsset(path: string): Promise<Response> {
  const response = await fetch(`/models3d/${path}`);
  // The desktop answers with its start page when a file is not there.
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error('MODEL_3D_NOT_FOUND');
  return response;
}
const port: Models3dPort = {
  shipped: async () => (await (await shippedAsset('library.json')).json() as { models: LibraryModel[] }).models,
  shippedFile: async file => (await shippedAsset(`files/${file}.glbz`)).arrayBuffer(),
  published: () => invokeDesktopCommand('read_models_3d'),
  file: file => invokeDesktopCommand<ArrayBuffer>('read_model_3d_file', { file }),
  account: (accountEpoch, path, save, remove = false) => invokeDesktopCommand('account_models_3d', { accountEpoch, path, save: save ?? null, remove }),
};

let opened: Promise<IDBDatabase> | null = null;
const database = () => opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('yhcpower-models-3d', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('kept');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => { opened = null; reject(request.error); };
});
async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const transaction = (await database()).transaction('kept', mode);
  return new Promise((resolve, reject) => {
    const request = action(transaction.objectStore('kept'));
    transaction.oncomplete = () => resolve(request ? request.result : undefined);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}
const store: Models3dStore = {
  get: <T>(key: string) => run<T>('readonly', kept => kept.get(key) as IDBRequest<T>),
  set: async (key, value) => { await run('readwrite', kept => { kept.put(value, key); }); },
  keep: async (prefix, names) => {
    await run('readwrite', kept => {
      const keys = kept.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      keys.onsuccess = () => { for (const key of keys.result) if (!names.has(String(key).slice(prefix.length))) kept.delete(key); };
    });
  },
};

/** One library for the whole application. */
export const models3d = createModels3d(port, store);
