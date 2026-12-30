import { beforeAll, describe, expect, it } from 'vitest';
import { below, common, country, isIn, loadRegions, pathTo, provincesIn, regionAt, regionOf, seen } from './regions';
import { fromGcj02, readPoint } from './coordinates';

beforeAll(() => loadRegions());

describe('regions', () => {
  it('knows the way from the country to a county', () => {
    expect(below(country)).toHaveLength(34);
    const city = below('440000').find(row => row.name === '佛山市')!, county = below(city.code)[0]!;
    expect(pathTo(county.code).map(row => row.level)).toEqual(['country', 'province', 'city', 'county']);
    expect(seen(county.code)?.code).toBe(city.code);
    expect(isIn(county.code, '440000')).toBe(true);
    expect(isIn(county.code, '330000')).toBe(false);
  });
  it('finds the smallest region that holds several places', () => {
    expect(common(['440600', '440600'])).toBe('440600');
    expect(common(['440600', '440100'])).toBe('440000');
    expect(common(['440600', '330200'])).toBe(country);
    expect(common([])).toBe(country);
    expect(common(['999999', '440100'])).toBe(country);
  });
  it('names what fills the view and the provinces to load', () => {
    expect(regionAt([73, 17, 135, 54]).code).toBe(country);
    for (const code of ['440000', '370000', '650000', '440600']) expect(regionAt(regionOf(code)!.bounds!).code).toBe(code);
    expect(provincesIn([73, 17, 135, 54])).toHaveLength(34);
    expect(provincesIn(regionOf('440600')!.bounds!)).toContain('440000');
    expect(provincesIn(regionOf('440600')!.bounds!)).not.toContain('370000');
  });
});
describe('coordinates', () => {
  it('reads what people type', () => {
    expect(readPoint('113.3821，22.5211')).toEqual([113.3821, 22.5211]);
    expect(readPoint(' 113.3821 22.5211 ')).toEqual([113.3821, 22.5211]);
    for (const text of ['22.5211', '113.38,22.52,1', '北京', '113.38,95', '']) expect(readPoint(text)).toBeNull();
  });
  it('turns GCJ-02 into WGS 84', () => {
    const [x, y] = fromGcj02([116.397428, 39.90923]);
    expect(x).toBeCloseTo(116.39119, 3); expect(y).toBeCloseTo(39.90782, 3);
  });
});
