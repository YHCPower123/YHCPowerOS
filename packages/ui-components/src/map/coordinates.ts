/** The maps here take longitude and latitude in WGS 84. 天地图 uses CGCS2000, which differs from it by centimetres. */
export type Point = readonly [longitude: number, latitude: number];

const a = 6378245, ee = 0.006693421622965943, rad = Math.PI / 180;
function shift([x, y]: Point): Point {
  const u = x - 105, v = y - 35, wave = (k: number) => Math.sin(k * Math.PI), both = (20 * wave(6 * u) + 20 * wave(2 * u)) * 2 / 3;
  const north = -100 + 2 * u + 3 * v + .2 * v * v + .1 * u * v + .2 * Math.sqrt(Math.abs(u)) + both + (20 * wave(v) + 40 * wave(v / 3)) * 2 / 3 + (160 * wave(v / 12) + 320 * wave(v / 30)) * 2 / 3;
  const east = 300 + u + 2 * v + .1 * u * u + .1 * u * v + .1 * Math.sqrt(Math.abs(u)) + both + (20 * wave(u) + 40 * wave(u / 3)) * 2 / 3 + (150 * wave(u / 12) + 300 * wave(u / 30)) * 2 / 3;
  const s = Math.sin(y * rad), magic = 1 - ee * s * s;
  return [east / (a / Math.sqrt(magic) * Math.cos(y * rad) * rad), north / (a * (1 - ee) / (magic * Math.sqrt(magic)) * rad)];
}
/** From the coordinates of 高德 and 腾讯 maps (GCJ-02). Only for places in mainland China; exact to about a metre. */
export function fromGcj02(point: Point): Point {
  let [x, y] = point;
  for (let i = 0; i < 4; i++) { const [dx, dy] = shift([x, y]); x = point[0] - dx; y = point[1] - dy; }
  return [x, y];
}
export const isPoint = (x: unknown, y: unknown) => typeof x === 'number' && typeof y === 'number' && Math.abs(x) <= 180 && Math.abs(y) <= 85;
/** What people type or paste, such as "113.3821, 22.5211". */
export function readPoint(text: string): Point | null {
  const [x, y, ...rest] = text.trim().split(/[\s,，;；]+/).map(Number);
  return !rest.length && isPoint(x, y) ? [x!, y!] : null;
}
