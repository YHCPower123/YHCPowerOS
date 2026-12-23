export type CatalogReviewChannel = "metadata" | "list" | "detail" | "candidate" | "publication" | "save" | "publish";

type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

function normalized(value: unknown): JsonValue | undefined {
  if (value === undefined || value === "") return undefined;
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => normalized(item) ?? null);
  if (typeof value === "object") {
    const result: Record<string, JsonValue> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = normalized((value as Record<string, unknown>)[key]);
      if (item !== undefined) result[key] = item;
    }
    return result;
  }
  return String(value);
}

export function catalogReviewRequestKey(value: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(normalized(value) ?? {});
}

export type CatalogReviewRequestHandle = Readonly<{
  channel: CatalogReviewChannel;
  token: number;
  requestKey: string;
  editSessionToken: number;
  signal: AbortSignal;
}>;

type ActiveRequest = { token: number; requestKey: string; editSessionToken: number; controller: AbortController };

export class CatalogReviewRequestCoordinator {
  private readonly counters: Record<CatalogReviewChannel, number> = { metadata: 0, list: 0, detail: 0, candidate: 0, publication: 0, save: 0, publish: 0 };
  private readonly active = new Map<CatalogReviewChannel, ActiveRequest>();

  begin(channel: CatalogReviewChannel, requestKey: string, editSessionToken: number): CatalogReviewRequestHandle {
    this.active.get(channel)?.controller.abort();
    const controller = new AbortController();
    const current = { token: ++this.counters[channel], requestKey, editSessionToken, controller };
    this.active.set(channel, current);
    return { channel, token: current.token, requestKey, editSessionToken, signal: controller.signal };
  }

  isCurrent(handle: CatalogReviewRequestHandle, currentRequestKey: string, currentEditSessionToken: number): boolean {
    const active = this.active.get(handle.channel);
    return active !== undefined
      && active.token === handle.token
      && active.requestKey === handle.requestKey
      && handle.requestKey === currentRequestKey
      && active.editSessionToken === handle.editSessionToken
      && handle.editSessionToken === currentEditSessionToken
      && !handle.signal.aborted;
  }

  commit(handle: CatalogReviewRequestHandle, currentRequestKey: string, currentEditSessionToken: number, callback: () => void): boolean {
    if (!this.isCurrent(handle, currentRequestKey, currentEditSessionToken)) return false;
    callback();
    return true;
  }

  invalidate(channel: CatalogReviewChannel): void {
    this.active.get(channel)?.controller.abort();
    this.active.delete(channel);
    this.counters[channel] += 1;
  }

  invalidateAll(): void {
    for (const channel of ["metadata", "list", "detail", "candidate", "publication", "save", "publish"] as const) this.invalidate(channel);
  }
}
