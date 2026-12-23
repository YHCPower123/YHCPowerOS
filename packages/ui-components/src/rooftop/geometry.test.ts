import { describe, expect, it } from "vitest";
import { assessRooftop, buildRooftopScene, moveModule, type RooftopInput } from "./geometry";

const rectangle = (x: number, y: number, w: number, h: number) => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h },
];
const annotation: RooftopInput = {
  image: { width: 600, height: 400 }, planimetric: true,
  reference: [{ x: 0, y: 0 }, { x: 600, y: 0 }], referenceMetres: 60,
  roof: rectangle(0, 0, 600, 400), exclusions: [rectangle(100, 100, 100, 100)],
};
const placement = { specification: { name: "650 W 样例", width: 2, length: 4, watts: 650 }, setback: 0, gap: 0, angle: 0, limit: 10 };

describe("rooftop geometry", () => {
  it("scales the reference in original image coordinates and clips overlapping exclusions once", () => {
    const first = assessRooftop(annotation);
    expect(first).toMatchObject({ metresPerPixel: 0.1, roofArea: 2400, excludedArea: 100, usableArea: 2300 });
    const overlapping = assessRooftop({ ...annotation, exclusions: [...annotation.exclusions, rectangle(150, 100, 100, 100), rectangle(550, 350, 50, 50)] });
    expect(overlapping).toMatchObject({ excludedArea: 175, usableArea: 2225 });
  });

  it("rejects perspective, zero calibration and self-intersecting boundaries", () => {
    expect(() => assessRooftop({ ...annotation, planimetric: false })).toThrow("透视");
    expect(() => assessRooftop({ ...annotation, reference: [{ x: 0, y: 0 }, { x: 0, y: 0 }] })).toThrow("参考线");
    expect(() => assessRooftop({ ...annotation, roof: [{ x: 0, y: 0 }, { x: 600, y: 400 }, { x: 0, y: 400 }, { x: 600, y: 0 }] })).toThrow("自交");
  });

  it("builds stable module positions and capacity and rejects a move into an exclusion", () => {
    const scene = buildRooftopScene(annotation, placement);
    expect(scene.modules).toHaveLength(10);
    expect(scene.installedKwp).toBe(6.5);
    expect(buildRooftopScene(annotation, placement)).toEqual(scene);
    const first = scene.modules[0]!;
    expect(() => moveModule(scene, first.id, { x: 15, y: 15 })).toThrow("禁布区");
    expect(() => moveModule(scene, first.id, { ...scene.modules[1]!.center })).toThrow("重叠");
    expect(moveModule(scene, first.id, { x: 2, y: 30 }).modules[0]?.id).toBe(first.id);
  });

  it("rejects module dimensions below the one-millimetre input minimum", () => {
    expect(() => buildRooftopScene(annotation, {
      ...placement, specification: { ...placement.specification, width: 0.0001, length: 0.0001 },
    })).toThrow("至少 1 mm");
  });

  it("lays out separate buildings with their own heights, one shared scale and a north bearing", () => {
    const regions = [
      { id: "a", heightM: 7.5, ring: rectangle(0, 0, 100, 100) },
      { id: "b", heightM: 14, ring: rectangle(200, 0, 100, 100) },
    ];
    const scene = buildRooftopScene({ ...annotation, regions, northDegrees: 35 }, { ...placement, limit: 30 });
    expect(scene.northDegrees).toBe(35);
    expect(scene.regions?.map(region => region.heightM)).toEqual([7.5, 14]);
    expect(scene.roofArea).toBe(200);
    expect(scene.modules.filter(module => module.regionId === "a")).toHaveLength(10);
    expect(scene.modules.filter(module => module.regionId === "b")).toHaveLength(10);
    expect(scene.installedKwp).toBe(13);
    expect(() => moveModule(scene, scene.modules[0]!.id, { x: 25, y: 5 })).toThrow("超出屋顶");
    expect(() => buildRooftopScene({ ...annotation, regions: [regions[0]!, { ...regions[1]!, ring: rectangle(50, 0, 100, 100) }] }, placement)).toThrow("重叠");
  });
});
