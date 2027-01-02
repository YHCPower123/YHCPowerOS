// The assistant of the browser edition. Conversations and habits stay in this browser, apart for every account.
// It answers the same commands as assistant.rs on the desktop.
type Args = Record<string, any>;
type Send = (path: string, init?: RequestInit) => Promise<Response>;
interface Row { owner: string; place: number; value: unknown }
const database = 'yhcpower-web-assistant', table = 'documents', gap = '\u0001';
const wait = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** Reads lines such as {"text":…} and at last {"done":…} from a streamed answer. */
export async function readLines(response: Response, heard: (text: string) => void): Promise<unknown> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw Error('AI_NETWORK_FAILED');
    rest += value;
    for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
      const line = rest.slice(0, end).trim();
      rest = rest.slice(end + 1);
      if (!line) continue;
      const item = JSON.parse(line) as { text?: string; done?: object; error?: string; sourcePointsLow?: boolean };
      if (item.error) throw Error(/^[A-Z][A-Z0-9_]{2,80}$/u.test(item.error) ? item.error : 'AI_REQUEST_FAILED');
      if (item.done) return { ...item.done, ...(item.sourcePointsLow ? { sourcePointsLow: true } : {}) };
      if (item.text) heard(item.text);
    }
  }
}

export function createWebAssistant({ send, owner, idb = () => indexedDB }: { send: Send; owner: () => string; idb?: () => IDBFactory }) {
  const running = new Map<string, AbortController>(), stopped = new Set<string>();
  let opened: Promise<IDBDatabase> | undefined, last = 0;
  const open = () => opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb().open(database, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(table); };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); opened = undefined; }; resolve(request.result); };
    request.onerror = () => { opened = undefined; reject(request.error); };
  });
  const prefix = ({ kind, scope }: Args) => [owner(), kind, scope, ''].join(gap);
  const range = (args: Args) => IDBKeyRange.bound(prefix(args), `${prefix(args)}\uffff`);
  const write = async (task: (store: IDBObjectStore) => void) => {
    const transaction = (await open()).transaction(table, 'readwrite');
    const done = new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = transaction.onerror = () => reject(transaction.error); });
    task(transaction.objectStore(table));
    await done;
  };
  const commands: Record<string, (args: Args) => unknown> = {
    async list_assistant_documents(args) {
      const rows = await wait<Row[]>((await open()).transaction(table).objectStore(table).getAll(range(args)));
      return rows.sort((a, b) => a.place - b.place).map(row => row.value);
    },
    put_assistant_document: args => {
      const key = prefix(args) + args.id, own = owner();
      return write(store => { const known = store.get(key); known.onsuccess = () => { last = Math.max(Date.now() * 1000, last + 1); store.put({ owner: own, place: (known.result as Row | undefined)?.place ?? last, value: args.value } satisfies Row, key); }; });
    },
    remove_assistant_documents: args => write(store => { store.delete(args.id ? prefix(args) + args.id : range(args)); }),
    async ask_assistant({ requestId, body, onText }) {
      const control = new AbortController();
      running.set(requestId, control);
      if (stopped.has(requestId)) control.abort();
      try {
        const response = await send('/api/v2/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: control.signal });
        if (response.headers.get('content-type')?.startsWith('application/x-ndjson')) return await readLines(response, onText);
        return { ...await response.json() as object, ...(response.headers.get('x-yhc-source-points-low') === '1' ? { sourcePointsLow: true } : {}) };
      } catch (reason) {
        if (control.signal.aborted) throw Error('AI_STOPPED');
        throw reason instanceof TypeError ? Error('AI_NETWORK_FAILED') : reason;
      } finally { running.delete(requestId); }
    },
    stop_assistant({ requestId }) { stopped.add(requestId); running.get(requestId)?.abort(); },
  };
  return { commands };
}
