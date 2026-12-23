/**
 * Keeps this computer in step with what the admin publishes.
 *
 * The server keeps one counter per content, which grows with every publication. This asks for
 * the counters when the app starts, then every few minutes and when the window comes back, and
 * hands the contents whose counter moved to `apply`. Counters are remembered only after `apply`
 * succeeded, so an interrupted update is simply tried again at the next check.
 */
export interface PublicationHeads { sequence: number; contents: Record<string, number>; checkAfterSeconds: number }
export interface SeenStore { read(): Record<string, number> | null; write(contents: Record<string, number>): void }
export interface SyncClock {
  now(): number;
  set(run: () => void, milliseconds: number): unknown;
  clear(timer: unknown): void;
}

const SHORTEST_WAIT_MS = 60_000;
const DEFAULT_WAIT_MS = 300_000;
const systemClock: SyncClock = {
  now: () => Date.now(),
  set: (run, milliseconds) => setTimeout(run, milliseconds),
  clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export function parsePublicationHeads(value: unknown): PublicationHeads {
  const heads = value as Partial<PublicationHeads> | null;
  const whole = (number: unknown) => Number.isSafeInteger(number) && Number(number) >= 0;
  if (!heads || !whole(heads.sequence) || !whole(heads.checkAfterSeconds) || !heads.contents
      || typeof heads.contents !== 'object' || Array.isArray(heads.contents)
      || !Object.values(heads.contents).every(whole)) throw new Error('PUBLICATION_HEADS_INVALID');
  return { sequence: heads.sequence!, contents: { ...heads.contents }, checkAfterSeconds: heads.checkAfterSeconds! };
}

/** Contents whose counter differs from the remembered one; everything on a computer that remembers nothing. */
export function changedContents(seen: Record<string, number> | null, contents: Record<string, number>): string[] {
  return Object.keys(contents).filter(key => contents[key] !== (seen ? seen[key] ?? 0 : -1)).sort();
}

export class PublicationSync {
  private timer: unknown = null;
  private running: Promise<void> | null = null;
  private stopped = true;
  private checkedAt = -Infinity;
  private waitMs = DEFAULT_WAIT_MS;

  constructor(
    private readonly readHeads: () => Promise<unknown>,
    /** Brings the named contents up to date; false when it could not, so that it is tried again. */
    private readonly apply: (changed: string[]) => Promise<boolean>,
    private readonly seen: SeenStore,
    private readonly clock: SyncClock = systemClock,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.check();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) this.clock.clear(this.timer);
    this.timer = null;
  }

  /** The window came back or the network returned: ask now, unless that was done a moment ago. */
  wake(): void {
    if (!this.stopped && this.clock.now() - this.checkedAt >= SHORTEST_WAIT_MS) void this.check();
  }

  check(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) return this.running;
    if (this.timer !== null) this.clock.clear(this.timer);
    this.timer = null;
    const task = (async () => {
      this.checkedAt = this.clock.now();
      try {
        const heads = parsePublicationHeads(await this.readHeads());
        this.waitMs = Math.max(SHORTEST_WAIT_MS, heads.checkAfterSeconds * 1000);
        const changed = changedContents(this.seen.read(), heads.contents);
        if (changed.length && !this.stopped) {
          if (await this.apply(changed)) this.seen.write(heads.contents);
          else this.waitMs = SHORTEST_WAIT_MS; // Busy or interrupted: sooner than the usual wait.
        }
      } catch {
        // Offline or a server restart: the next check asks again.
      }
    })();
    this.running = task;
    void task.finally(() => {
      this.running = null;
      if (!this.stopped) this.timer = this.clock.set(() => { this.timer = null; void this.check(); }, this.waitMs);
    });
    return task;
  }
}

/** Remembered counters, kept apart per account and content scope. */
export function localSeenStore(scopeKey: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): SeenStore {
  const name = 'yhcpower.publication.seen';
  return {
    read() {
      try {
        const value = JSON.parse(storage.getItem(name) ?? 'null') as { scope?: string; contents?: Record<string, number> } | null;
        return value?.scope === scopeKey && value.contents && typeof value.contents === 'object' ? value.contents : null;
      } catch { return null; }
    },
    write(contents) {
      try { storage.setItem(name, JSON.stringify({ scope: scopeKey, contents })); } catch { /* A full disk only costs one more check. */ }
    },
  };
}
