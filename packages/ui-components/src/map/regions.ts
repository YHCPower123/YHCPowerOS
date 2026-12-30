/**
 * Provinces, cities and counties with their six-digit codes, and where provinces and cities lie.
 * It only knows centres and extents, no borders: a border may only come from the approved base map.
 * Extents of counties are in counties.json, for the pages that need them (echarts-china-counties-js 1.0.2, MIT).
 * Names and codes: @vant/area-data 2.2.0; centres and extents worked out from cn-atlas 0.1.2 (both MIT).
 */
/** West, south, east, north in degrees. */
export type Bounds = readonly [number, number, number, number];
export interface Region { code: string; name: string; level: 'country' | 'province' | 'city' | 'county'; parent: string; center?: readonly [number, number]; bounds?: Bounds }

export const country = '000000';
const all = new Map<string, Region>(), kids = new Map<string, Region[]>();
function add(region: Region) {
  all.set(region.code, region);
  if (region.code !== country) (kids.get(region.parent) ?? kids.set(region.parent, []).get(region.parent)!).push(region);
}
add({ code: country, name: '全国', level: 'country', parent: '', center: [104, 35.8], bounds: [73.4, 17.8, 135.1, 53.6] });

type Box = [number, number, number, number, number, number];
type County = [number, string];
const at = ([x, y, ...box]: Box) => ({ center: [x, y] as const, bounds: box as Bounds });
let loading: Promise<void> | undefined;
/** Reads the list once. Everything below knows only the country until then. */
export const loadRegions = () => loading ??= import('./regions.json').then(({ default: rows }) => {
  for (const [code, name, box, cities, counties] of rows as unknown as [number, string, Box, [number, string, Box, County[]][], County[]][]) {
    const province = String(code), put = (list: County[], parent: string) => { for (const [id, text] of list) add({ code: String(id), name: text, level: 'county', parent }); };
    add({ code: province, name, level: 'province', parent: country, ...at(box) });
    put(counties, province);
    for (const [id, text, where, below] of cities) { add({ code: String(id), name: text, level: 'city', parent: province, ...at(where) }); put(below, String(id)); }
  }
});
export const regionOf = (code: string | undefined): Region | undefined => code ? all.get(code) : undefined;
export const below = (code: string): readonly Region[] => kids.get(code) ?? [];
/** From the country down to the region itself. */
export function pathTo(code: string | undefined): Region[] {
  const path: Region[] = [];
  for (let region = regionOf(code); region; region = regionOf(region.parent)) path.unshift(region);
  return path;
}
export const isIn = (code: string | undefined, region: string) => region === country || pathTo(code).some(row => row.code === region);
/** The part of the way that the map can show: a county without an extent is seen as its city. */
export const seen = (code: string | undefined): Region | undefined => pathTo(code).filter(row => row.bounds).at(-1);
/** The smallest region that holds all of these. */
export function common(codes: readonly (string | undefined)[]): string {
  const [first, ...rest] = codes.map(code => pathTo(code).filter(row => row.bounds));
  return first?.filter((row, i) => rest.every(path => path[i]?.code === row.code)).at(-1)?.code ?? country;
}
/** Provinces whose extent touches this one; a few more than are really in sight. */
export const provincesIn = ([w, s, e, n]: Bounds) => below(country).filter(({ bounds: b }) => b && b[0] <= e && b[2] >= w && b[1] <= n && b[3] >= s).map(row => row.code);
const within = ([w, s, e, n]: Bounds, [x, y]: readonly [number, number]) => x >= w && x <= e && y >= s && y <= n;
/** The smallest region that fills the view: its middle lies in it, and it takes up more than half of the width or height. Extents overlap, so near a border it can name the neighbour; ask for data by the extent of the view. */
export function regionAt(view: Bounds): Region {
  const [w, s, e, n] = view, point = [(w + e) / 2, (s + n) / 2] as const;
  let region = regionOf(country)!;
  for (;;) {
    const far = ({ center: [x, y] = [0, 0], bounds: [a, b, c, d] = [0, 0, 1, 1] }: Region) => ((x - point[0]) / (c - a)) ** 2 + ((y - point[1]) / (d - b)) ** 2;
    const next = below(region.code).filter(row => row.bounds && within(row.bounds, point)).sort((a, b) => far(a) - far(b))[0];
    if (!next || Math.max((next.bounds![2] - next.bounds![0]) / (e - w), (next.bounds![3] - next.bounds![1]) / (n - s)) < .55) return region;
    region = next;
  }
}
