import { expect, it, vi } from "vitest";
import { getOrCreateLocalAuditActor } from "./localAuditActor";

it("creates one stable session-scoped local audit reference", () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };
  const generate = vi.fn(() => "00000000-0000-4000-8000-000000000009");
  expect(getOrCreateLocalAuditActor(storage, generate)).toBe("00000000-0000-4000-8000-000000000009");
  expect(getOrCreateLocalAuditActor(storage, generate)).toBe("00000000-0000-4000-8000-000000000009");
  expect(generate).toHaveBeenCalledTimes(1);
});

it("replaces an invalid saved audit reference", () => {
  const storage = { value: "not-a-uuid", getItem() { return this.value; }, setItem(_key: string, value: string) { this.value = value; } };
  expect(getOrCreateLocalAuditActor(storage, () => "00000000-0000-4000-8000-000000000010")).toBe("00000000-0000-4000-8000-000000000010");
});

it("falls back to memory when session storage is restricted", () => {
  const storage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  const generate = vi.fn(() => "00000000-0000-4000-8000-000000000011");
  expect(getOrCreateLocalAuditActor(storage, generate)).toBe("00000000-0000-4000-8000-000000000011");
  expect(getOrCreateLocalAuditActor(storage, generate)).toBe("00000000-0000-4000-8000-000000000011");
  expect(generate).toHaveBeenCalledTimes(1);
});
