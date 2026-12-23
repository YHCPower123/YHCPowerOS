import { expect, it, vi } from "vitest";
import { CatalogReviewRequestCoordinator, catalogReviewRequestKey } from "./catalogReviewRequest";

it("normalizes key order and empty selections without losing zero or null", () => {
  const left = catalogReviewRequestKey({ month: 0, city: "", province: null, filters: { b: 2, a: 1 } });
  const right = catalogReviewRequestKey({ filters: { a: 1, b: 2 }, province: null, month: 0, city: undefined });
  expect(left).toBe(right);
  expect(left).toContain('"month":0');
  expect(left).toContain('"province":null');
});

it("aborts the previous channel request and rejects stale response tokens", () => {
  const coordinator = new CatalogReviewRequestCoordinator();
  const oldRequest = coordinator.begin("list", "province=44", 1);
  const current = coordinator.begin("list", "province=13", 1);
  const commit = vi.fn();

  expect(oldRequest.signal.aborted).toBe(true);
  expect(coordinator.commit(oldRequest, "province=13", 1, commit)).toBe(false);
  expect(coordinator.commit(current, "province=13", 1, commit)).toBe(true);
  expect(commit).toHaveBeenCalledTimes(1);
});

it("keeps channels independent and rejects an obsolete edit session", () => {
  const coordinator = new CatalogReviewRequestCoordinator();
  const list = coordinator.begin("list", "list-key", 4);
  const detail = coordinator.begin("detail", "detail-key", 4);
  const commit = vi.fn();

  expect(coordinator.commit(list, "list-key", 5, commit)).toBe(false);
  expect(coordinator.commit(detail, "detail-key", 4, commit)).toBe(true);
  coordinator.invalidate("detail");
  expect(detail.signal.aborted).toBe(true);
  expect(coordinator.commit(detail, "detail-key", 4, commit)).toBe(false);
});
