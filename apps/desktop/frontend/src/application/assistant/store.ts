/** Where conversations and memory are kept: on the user's own computer, or in the own browser. Never on the server. */
export type Kind = 'conversation' | 'entry' | 'memory' | 'setting';
export interface DocumentStore {
  /** In the order in which they were first put. */
  list<T>(kind: Kind, scope: string): Promise<T[]>;
  put(kind: Kind, scope: string, id: string, value: unknown): Promise<void>;
  remove(kind: Kind, scope: string, id: string): Promise<void>;
  clear(kind: Kind, scope: string): Promise<void>;
}
/** Lasts as long as the page; for tests, and where a browser refuses to keep anything. */
export function memoryStore(): DocumentStore {
  const rows = new Map<string, Map<string, string>>(), key = (kind: Kind, scope: string) => `${kind}/${scope}`;
  return {
    list: async <T>(kind: Kind, scope: string) => [...rows.get(key(kind, scope))?.values() ?? []].map(text => JSON.parse(text) as T),
    async put(kind, scope, id, value) { const at = key(kind, scope); (rows.get(at) ?? rows.set(at, new Map()).get(at)!).set(id, JSON.stringify(value)); },
    async remove(kind, scope, id) { rows.get(key(kind, scope))?.delete(id); },
    async clear(kind, scope) { rows.delete(key(kind, scope)); },
  };
}
