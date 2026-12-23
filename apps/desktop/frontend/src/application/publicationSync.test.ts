import { expect, it } from 'vitest';
import { PublicationSync, changedContents, localSeenStore, parsePublicationHeads, type SyncClock } from './publicationSync';

function setup(first: Record<string, number> | null = null) {
  let now = 0, remembered = first, pending: { run: () => void; at: number } | null = null;
  const heads = { sequence: 1, contents: { tou: 1, products: 2 } as Record<string, number>, checkAfterSeconds: 300 };
  const applied: string[][] = [];
  const state = { ok: true, offline: false };
  const clock: SyncClock = { now: () => now, set: (run, ms) => (pending = { run, at: now + ms }), clear: () => { pending = null; } };
  const sync = new PublicationSync(
    async () => { if (state.offline) throw new Error('offline'); return structuredClone(heads); },
    async changed => { applied.push(changed); return state.ok; },
    { read: () => remembered, write: contents => { remembered = contents; } }, clock);
  const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };
  return { sync, heads, applied, state, settle, remembered: () => remembered, pending: () => pending,
    async advance(ms: number) { now += ms; if (pending && pending.at <= now) { const { run } = pending; pending = null; run(); } await settle(); } };
}

it('brings a new computer up to date once, then only what was published', async () => {
  const t = setup();
  t.sync.start(); await t.settle();
  expect(t.applied).toEqual([['products', 'tou']]);
  expect(t.remembered()).toEqual({ tou: 1, products: 2 });
  await t.advance(300_000);
  expect(t.applied).toHaveLength(1);
  t.heads.contents.tou = 2;
  await t.advance(300_000);
  expect(t.applied[1]).toEqual(['tou']);
  expect(t.remembered()!.tou).toBe(2);
});

it('tries again when the update did not finish or the network was away', async () => {
  const t = setup({ tou: 1, products: 1 });
  t.state.ok = false;
  t.sync.start(); await t.settle();
  expect(t.applied).toEqual([['products']]);
  expect(t.remembered()).toEqual({ tou: 1, products: 1 });
  expect(t.pending()!.at).toBe(60_000);
  t.state.offline = true;
  await t.advance(60_000);
  expect(t.applied).toHaveLength(1);
  t.state.offline = false; t.state.ok = true;
  await t.advance(300_000);
  expect(t.applied).toHaveLength(2);
  expect(t.remembered()!.products).toBe(2);
});

it('asks at once when the window comes back, but not twice within a minute', async () => {
  const t = setup({ tou: 1, products: 2 });
  t.sync.start(); await t.settle();
  t.heads.contents.products = 3;
  await t.advance(10_000); t.sync.wake(); await t.settle();
  expect(t.applied).toEqual([]);
  await t.advance(60_000); t.sync.wake(); await t.settle();
  expect(t.applied).toEqual([['products']]);
});

it('stops asking after sign-out', async () => {
  const t = setup({ tou: 1, products: 2 });
  t.sync.start(); await t.settle();
  t.sync.stop();
  expect(t.pending()).toBeNull();
  t.heads.contents.tou = 9;
  t.sync.wake(); await t.advance(600_000);
  expect(t.applied).toEqual([]);
});

it('never waits less than a minute, whatever the server says', async () => {
  const t = setup({ tou: 1, products: 2 });
  t.heads.checkAfterSeconds = 1;
  t.sync.start(); await t.settle();
  expect(t.pending()!.at).toBe(60_000);
});

it('refuses an answer that is not a list of counters', () => {
  expect(() => parsePublicationHeads({ sequence: 1, contents: { tou: '1' }, checkAfterSeconds: 300 })).toThrow();
  expect(() => parsePublicationHeads(null)).toThrow();
  expect(changedContents({ tou: 1 }, { tou: 1, carbon: 0 })).toEqual([]);
  expect(changedContents({ tou: 1 }, { tou: 1, carbon: 1 })).toEqual(['carbon']);
});

it('remembers counters per account', () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
  localSeenStore('a', storage).write({ tou: 1 });
  expect(localSeenStore('a', storage).read()).toEqual({ tou: 1 });
  expect(localSeenStore('b', storage).read()).toBeNull();
});
