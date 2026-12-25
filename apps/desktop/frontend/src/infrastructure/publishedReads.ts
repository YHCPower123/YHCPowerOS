// What the admin publishes changes rarely and is read again and again. The browser
// keeps every answer together with the publication counter it was read under. While
// that counter stands, a page gets the answer without asking the server; after a
// publication the server is asked, and says "unchanged" when this answer is the same.
import { parsePublicationHeads, type PublicationHeads } from '../application/publicationSync';

export interface KeptAnswer { text: string; mark: string; tag: string | null; at: number }
export interface AnswerStore {
  get(key: string): Promise<KeptAnswer | undefined>;
  put(key: string, answer: KeptAnswer): Promise<void>;
  clear(): Promise<void>;
}
export interface PublishedReads {
  /** The answer of a GET address. `contents` names what it depends on; without it, on every publication. */
  text(path: string, options?: { contents?: readonly string[]; refresh?: boolean }): Promise<string>;
  /** Asks whether something was published, and tells the listeners. The next read waits for the answer. */
  check(): Promise<void>;
  onPublished(listener: (contents: string[]) => void): () => void;
  clear(): Promise<void>;
}

const CHECK_AFTER_MS = 60_000;
const ASK_AGAIN_AFTER_MS = 24 * 3_600_000; // For the few answers that also follow the calendar.
const IN_MEMORY = 200;

export function createPublishedReads({ heads: readHeads, send, store, owner, now = () => Date.now() }: {
  heads: () => Promise<unknown>;
  /** Answers 200 or 304; anything else is thrown. */
  send: (path: string, tag: string | null) => Promise<Response>;
  store: AnswerStore;
  /** Answers belong to one signed-in person. */
  owner: () => string;
  now?: () => number;
}): PublishedReads {
  const memory = new Map<string, KeptAnswer>();
  const reading = new Map<string, Promise<string>>();
  const listeners = new Set<(contents: string[]) => void>();
  let heads: PublicationHeads | null = null, checkedAt = -Infinity, checking: Promise<void> | null = null, waitForCheck = true;

  const mark = (known: PublicationHeads, contents?: readonly string[]) =>
    contents ? contents.map(name => `${name}:${known.contents[name] ?? 0}`).join() : `all:${known.sequence}`;

  function ask(): Promise<void> {
    return checking ??= (async () => {
      try {
        const next = parsePublicationHeads(await readHeads()), before = heads;
        heads = next;
        if (before && before.sequence !== next.sequence) {
          // A read that is still under way may carry what was published before.
          reading.clear();
          const changed = Object.keys(next.contents).filter(name => next.contents[name] !== before.contents[name]);
          for (const listener of listeners) listener(changed);
        }
      } catch {
        // Offline or a server restart. Without counters nothing kept is trusted.
        heads = null;
      } finally { checkedAt = now(); checking = null; waitForCheck = false; }
    })();
  }

  async function current(): Promise<PublicationHeads | null> {
    if (waitForCheck || !heads) await ask();
    // The page is shown at once; if something was published meanwhile, the listeners read it again.
    else if (now() - checkedAt >= CHECK_AFTER_MS) void ask();
    return heads;
  }

  function remember(key: string, answer: KeptAnswer) {
    memory.delete(key);
    memory.set(key, answer);
    if (memory.size > IN_MEMORY) memory.delete(memory.keys().next().value!);
  }

  async function read(key: string, path: string, contents?: readonly string[], refresh = false): Promise<string> {
    const known = await current(), wanted = known && mark(known, contents);
    const kept = memory.get(key) ?? await store.get(key).catch(() => undefined);
    const good = kept && wanted !== null && kept.mark === wanted && now() - kept.at < ASK_AGAIN_AFTER_MS;
    if (kept && good && !refresh) { remember(key, kept); return kept.text; }
    const response = await send(path, kept?.tag ?? null);
    const text = response.status === 304 && kept ? kept.text : await response.text();
    if (wanted !== null) {
      const answer = { text, mark: wanted, tag: response.headers.get('etag'), at: now() };
      remember(key, answer);
      void store.put(key, answer).catch(() => {});
    }
    return text;
  }

  return {
    text(path, { contents, refresh } = {}) {
      const key = `${owner()}|${path}`;
      const already = reading.get(key);
      if (already && !refresh) return already;
      const task = read(key, path, contents, refresh);
      reading.set(key, task);
      const done = () => { if (reading.get(key) === task) reading.delete(key); };
      task.then(done, done);
      return task;
    },
    check() { waitForCheck = true; return ask(); },
    onPublished(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async clear() { memory.clear(); reading.clear(); await store.clear().catch(() => {}); },
  };
}

/** Kept in this browser between visits. Where that is not possible, only until the page is closed. */
export function browserAnswers(): AnswerStore {
  const table = 'answers', most = 600;
  let opened: Promise<IDBDatabase | null> | undefined;
  const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const open = () => opened ??= new Promise<IDBDatabase | null>(resolve => {
    try {
      const request = indexedDB.open('yhcpower-web-published', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(table); };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opened = undefined; };
        // Addresses change over time; a store that has grown too large starts again.
        const count = db.transaction(table).objectStore(table).count();
        count.onsuccess = () => { if (count.result > most) db.transaction(table, 'readwrite').objectStore(table).clear(); resolve(db); };
        count.onerror = () => resolve(db);
      };
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return {
    async get(key) {
      const db = await open();
      return db ? answer(db.transaction(table).objectStore(table).get(key)) as Promise<KeptAnswer | undefined> : undefined;
    },
    async put(key, value) {
      const db = await open();
      if (db) await answer(db.transaction(table, 'readwrite').objectStore(table).put(value, key));
    },
    async clear() {
      const db = await open();
      if (db) await answer(db.transaction(table, 'readwrite').objectStore(table).clear());
    },
  };
}
