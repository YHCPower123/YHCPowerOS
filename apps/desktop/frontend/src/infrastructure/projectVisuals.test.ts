import { describe, expect, it } from "vitest";
import { drawingCapacityForProject, visualScope } from "./projectVisuals";

describe("V62 project handoff", () => {
  it("uses a confirmed photovoltaic drawing capacity at the existing precision", () => {
    expect(drawingCapacityForProject({ pvKw: 54.999999999, moduleCount: 100, qualified: true })).toBe("55");
  });

  it("keeps unverified and empty layouts out of the recommendation", () => {
    expect(drawingCapacityForProject({ pvKw: 55, moduleCount: 100, qualified: false })).toBeNull();
    expect(drawingCapacityForProject({ pvKw: 0, moduleCount: 0, qualified: true })).toBeNull();
    expect(drawingCapacityForProject({ pvKw: Infinity, moduleCount: 100, qualified: true })).toBeNull();
  });

  it("isolates independent drafts, projects, and accounts", () => {
    expect(new Set([
      visualScope("account-1"),
      visualScope("account-1", "project-1"),
      visualScope("account-1", "project-2"),
      visualScope("account-2", "project-1"),
    ]).size).toBe(4);
  });
});
