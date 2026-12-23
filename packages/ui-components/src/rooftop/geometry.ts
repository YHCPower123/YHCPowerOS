import clipping, { type MultiPolygon, type Polygon } from "polygon-clipping";

export type RooftopPoint = { x: number; y: number };
export type ImageSize = { width: number; height: number };
export type RooftopRegion = { id: string; ring: RooftopPoint[]; heightM: number };
export type RooftopInput = {
  image: ImageSize;
  planimetric: boolean;
  reference: readonly RooftopPoint[];
  referenceMetres: number;
  roof: readonly RooftopPoint[];
  exclusions: readonly (readonly RooftopPoint[])[];
  regions?: readonly RooftopRegion[];
  northDegrees?: number;
};
export type Placement = {
  specification: { name: string; width: number; length: number; watts: number };
  setback: number;
  gap: number;
  angle: number;
  limit?: number;
};
type RoofAssessment = {
  metresPerPixel: number;
  roof: RooftopPoint[];
  excluded: MultiPolygon;
  roofArea: number;
  excludedArea: number;
  usableArea: number;
};
type RoofRegionAssessment = RoofAssessment & { id: string; heightM: number };
type PlacedModule = { id: string; center: RooftopPoint; corners: RooftopPoint[]; regionId?: string };
export type RooftopScene = RoofAssessment & {
  formatVersion: 1;
  placement: Placement;
  modules: PlacedModule[];
  installedKwp: number;
  regions?: RoofRegionAssessment[];
  northDegrees?: number;
};

const tolerance = 0.0000001;
const distance = (a: RooftopPoint, b: RooftopPoint) => Math.hypot(b.x - a.x, b.y - a.y);
const cross = (a: RooftopPoint, b: RooftopPoint, c: RooftopPoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const edges = (ring: readonly RooftopPoint[]) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]!] as const);
const positive = (value: number) => Number.isFinite(value) && value > 0;
const nonnegative = (value: number) => Number.isFinite(value) && value >= 0;

function within(a: RooftopPoint, b: RooftopPoint, p: RooftopPoint) {
  return p.x >= Math.min(a.x, b.x) - tolerance && p.x <= Math.max(a.x, b.x) + tolerance &&
    p.y >= Math.min(a.y, b.y) - tolerance && p.y <= Math.max(a.y, b.y) + tolerance;
}

function intersects(a: RooftopPoint, b: RooftopPoint, c: RooftopPoint, d: RooftopPoint) {
  const side = (v: number) => Math.abs(v) <= tolerance ? 0 : Math.sign(v);
  const p = side(cross(a, b, c)), q = side(cross(a, b, d)), r = side(cross(c, d, a)), s = side(cross(c, d, b));
  return p * q < 0 && r * s < 0 || p === 0 && within(a, b, c) || q === 0 && within(a, b, d) ||
    r === 0 && within(c, d, a) || s === 0 && within(c, d, b);
}

function insideImage(p: RooftopPoint, image: ImageSize) {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x <= image.width && p.y <= image.height;
}

const polygon = (ring: readonly RooftopPoint[]): Polygon => [ring.map(({ x, y }) => [x, y])];
function ringArea(ring: Polygon[number]) {
  return Math.abs(ring.reduce((sum, [x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length]!;
    return sum + x * v - y * u;
  }, 0)) / 2;
}
function multiArea(parts: MultiPolygon) {
  return parts.reduce((total, rings) => total + rings.reduce((area, ring, i) => area + ringArea(ring) * (i ? -1 : 1), 0), 0);
}

function validateRing(ring: readonly RooftopPoint[], image: ImageSize, label: string) {
  if (ring.length < 3 || ring.some(p => !insideImage(p, image))) throw Error(`${label}须有三个以上图内顶点。`);
  const sides = edges(ring);
  for (const [i, [a, b]] of sides.entries()) {
    if (distance(a, b) < tolerance) throw Error(`${label}存在重复顶点。`);
    for (let j = i + 2; j < sides.length; j++) {
      if (i === 0 && j === sides.length - 1) continue;
      if (intersects(a, b, ...sides[j]!)) throw Error(`${label}在第 ${i + 1} 和 ${j + 1} 条边自交。`);
    }
  }
  if (ringArea(polygon(ring)[0]!) < tolerance) throw Error(`${label}面积为零。`);
}

function assessSingleRoof(input: RooftopInput): RoofAssessment {
  if (!input.planimetric) throw Error("透视照片或待确认底图不能用一条线定标。请选择等比例底图。");
  const { image, reference, referenceMetres } = input;
  const [a, b] = reference;
  if (reference.length !== 2 || !a || !b || !insideImage(a, image) || !insideImage(b, image) ||
      distance(a, b) < 2 || !positive(referenceMetres)) throw Error("请画一条至少 2 像素的参考线，并输入实际米数。");
  validateRing(input.roof, image, "屋顶轮廓");
  input.exclusions.forEach((ring, i) => validateRing(ring, image, `禁布区 ${i + 1}`));
  const metresPerPixel = referenceMetres / distance(a, b);
  if (!positive(metresPerPixel) || Math.max(image.width, image.height) * metresPerPixel > 10000) throw Error("请检查参考线实际米数。");
  const scale = (ring: readonly RooftopPoint[]) => ring.map(({ x, y }) => ({ x: x * metresPerPixel, y: y * metresPerPixel }));
  const roof = scale(input.roof);
  const boundary = polygon(roof);
  const excluded = input.exclusions.length ? clipping.intersection(boundary, clipping.union(...input.exclusions.map(ring => polygon(scale(ring))) as [Polygon, ...Polygon[]])) : [];
  const roofArea = ringArea(boundary[0]!);
  const excludedArea = multiArea(excluded);
  return { metresPerPixel, roof, excluded, roofArea, excludedArea, usableArea: Math.max(0, roofArea - excludedArea) };
}

export function assessRooftop(input: RooftopInput): RoofAssessment & { regions?: RoofRegionAssessment[] } {
  if (!input.regions) return assessSingleRoof(input);
  if (!input.regions.length) throw Error("请绘制至少一个屋顶区域。");
  const regions = input.regions.map(({ id, heightM, ring }, index) => {
    if (!nonnegative(heightM)) throw Error(`屋顶区域 ${index + 1} 的建筑高度须为非负数。`);
    return { ...assessSingleRoof({ ...input, roof: ring }), id, heightM };
  });
  for (const [index, region] of regions.entries()) {
    if (regions.slice(0, index).some(other =>
      multiArea(clipping.intersection(polygon(region.roof), polygon(other.roof))) > tolerance)) {
      throw Error(`屋顶区域 ${index + 1} 与其他区域重叠。`);
    }
  }
  return {
    metresPerPixel: regions[0]!.metresPerPixel,
    roof: regions[0]!.roof,
    regions,
    excluded: regions.flatMap(region => region.excluded),
    roofArea: regions.reduce((sum, region) => sum + region.roofArea, 0),
    excludedArea: regions.reduce((sum, region) => sum + region.excludedArea, 0),
    usableArea: regions.reduce((sum, region) => sum + region.usableArea, 0),
  };
}

function rotate(point: RooftopPoint, degrees: number) {
  const radians = degrees % 360 * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

function moduleAt(id: string, center: RooftopPoint, placement: Placement): PlacedModule {
  const { width, length } = placement.specification;
  const offsets = [{ x: -width/2, y: -length/2 }, { x: width/2, y: -length/2 }, { x: width/2, y: length/2 }, { x: -width/2, y: length/2 }];
  return { id, center, corners: offsets.map(p => rotate(p, placement.angle)).map(p => ({ x: center.x + p.x, y: center.y + p.y })) };
}

function pointSegmentDistance(point: RooftopPoint, a: RooftopPoint, b: RooftopPoint) {
  const x = b.x - a.x, y = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * x + (point.y - a.y) * y) / (x * x + y * y)));
  return distance(point, { x: a.x + t * x, y: a.y + t * y });
}

function validateModule(module: PlacedModule, site: RoofAssessment, placement: Placement) {
  const footprint = polygon(module.corners);
  const area = placement.specification.width * placement.specification.length;
  if (area - multiArea(clipping.intersection(footprint, polygon(site.roof))) > tolerance) return "组件超出屋顶轮廓。";
  if (site.excluded.length && multiArea(clipping.intersection(footprint, site.excluded)) > tolerance) return "组件与禁布区相交。";
  if (placement.setback > 0) {
    for (const [a, b] of edges(site.roof)) for (const [c, d] of edges(module.corners)) {
      const separation = Math.min(pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b),
        pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d));
      if (separation + tolerance < placement.setback) return "组件不满足屋边退距。";
    }
  }
  return "";
}

function layoutRoof(site: RoofAssessment, placement: Placement, remaining: number, regionId?: string): PlacedModule[] {
  const { specification: { width, length }, setback, gap, angle } = placement;
  const axes = site.roof.map(point => rotate(point, -angle));
  const minX = Math.min(...axes.map(p => p.x)), maxX = Math.max(...axes.map(p => p.x));
  const minY = Math.min(...axes.map(p => p.y)), maxY = Math.max(...axes.map(p => p.y));
  const columns = Math.max(0, Math.floor((maxX - minX - 2 * setback + gap + tolerance) / (width + gap)));
  const rows = Math.max(0, Math.floor((maxY - minY - 2 * setback + gap + tolerance) / (length + gap)));
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) ||
      columns > 20000 || rows > 20000 || columns * rows > 20000) {
    throw Error("候选位置过多。请缩小圈选范围或检查组件尺寸。");
  }
  const modules: PlacedModule[] = [];
  for (let row = 0; row < rows && modules.length < remaining; row++) {
    for (let column = 0; column < columns && modules.length < remaining; column++) {
      const center = rotate({ x: minX + setback + width/2 + column * (width + gap), y: minY + setback + length/2 + row * (length + gap) }, angle);
      const id = `pv-${row + 1}-${column + 1}`;
      const candidate = moduleAt(regionId ? `${regionId}-${id}` : id, center, placement);
      if (regionId) candidate.regionId = regionId;
      if (!validateModule(candidate, site, placement)) modules.push(candidate);
    }
  }
  return modules;
}

export function buildRooftopScene(input: RooftopInput, placement: Placement): RooftopScene {
  const site = assessRooftop(input);
  const { specification: { width, length, watts, name }, setback, gap, angle, limit } = placement;
  if (!name.trim() || ![width, length, watts].every(positive) || width < .001 || length < .001 || watts < 1) {
    throw Error("请输入组件型号、至少 1 mm 的长宽和至少 1 W 的额定功率。");
  }
  if (![setback, gap].every(nonnegative) || !Number.isFinite(angle) ||
      limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw Error("请核对退距、间距、方向或排布数量上限。");
  const north = input.northDegrees;
  if (north !== undefined && !Number.isFinite(north)) throw Error("请检查指北角度。");
  const modules: PlacedModule[] = [];
  const remaining = limit ?? Infinity;
  if (site.regions) {
    for (const region of site.regions) {
      if (modules.length >= remaining) break;
      modules.push(...layoutRoof(region, placement, remaining - modules.length, region.id));
    }
  } else {
    modules.push(...layoutRoof(site, placement, remaining));
  }
  return { ...site, formatVersion: 1, placement, modules, installedKwp: modules.length * watts / 1000,
    ...(north === undefined ? {} : { northDegrees: (north % 360 + 360) % 360 }) };
}

export function moveModule(scene: RooftopScene, id: string, center: RooftopPoint): RooftopScene {
  const original = scene.modules.find(module => module.id === id);
  if (!original) throw Error("未找到所选组件。");
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) throw Error("组件位置无效。");
  const { specification, gap, angle } = scene.placement;
  const updated = moduleAt(id, center, scene.placement);
  const region = scene.regions?.find(item => item.id === original.regionId);
  if (region) updated.regionId = region.id;
  const failure = validateModule(updated, region ?? scene, scene.placement);
  if (failure) throw Error(failure);
  const overlaps = scene.modules.some(other => {
    if (other.id === id || other.regionId !== original.regionId) return false;
    const delta = rotate({ x: other.center.x - center.x, y: other.center.y - center.y }, -angle);
    return Math.abs(delta.x) < specification.width + gap - tolerance && Math.abs(delta.y) < specification.length + gap - tolerance;
  });
  if (overlaps) throw Error("组件会重叠或不满足间距。");
  return { ...scene, modules: scene.modules.map(module => module.id === id ? updated : module) };
}
